import type { CameraIids, TierCameraIids, WebRTCCameraIids } from '@homebridge/camera-utils/webrtc'
import type { HapInstance, ServiceType as HapServiceType } from '@homebridge/hap-client'
import type { Socket } from 'socket.io'

import type { MatterAccessoriesResponse, MatterAccessory, MatterAccessoryInfo, MatterAccessoryPart, MatterControlResponse, MatterEvent, MatterService, MatterStateUpdate } from '../../core/matter/matter.interfaces.js'
import type { AccessoryControlMessage } from './accessories.interfaces.js'
import type { AccessoryMetadata } from './accessory-metadata.dto.js'

import { Buffer } from 'node:buffer'
import { join } from 'node:path'

import { isOverloaded } from '@homebridge/camera-utils/webrtc'
import { HapClient } from '@homebridge/hap-client'
import { BadGatewayException, BadRequestException, ForbiddenException, Inject, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common'
import { mkdirp, pathExists, readJson } from 'fs-extra/esm'
import NodeCache from 'node-cache'

import { ConfigService } from '../../core/config/config.service.js'
import { JsonFileStoreService } from '../../core/fs/json-file-store.service.js'
import { HomebridgeIpcService } from '../../core/homebridge-ipc/homebridge-ipc.service.js'
import { Logger } from '../../core/logger/logger.service.js'
/**
 * Whether a hap-client error is a characteristic answering with a HAP error
 * status (a device that is off or not responding), rather than a failed request.
 *
 * Since hap-client 5.4.0 a refresh throws this after it has applied every value
 * that did answer, so the service is still current apart from the parts that
 * did not. The class is not exported, so it is recognised by its name.
 */
function isNotRespondingError(error: unknown): boolean {
  return (error as Error | undefined)?.name === 'HapCharacteristicError'
}

/** Text that goes on inside a word: "OC" after "TV" in "TVOC", but not " Fan" after "Bathroom" */
const RE_STARTS_INSIDE_WORD = /^[\p{L}\p{M}\p{N}]/u

/**
 * The name shown for a part of a Matter accessory: "accessory - part", or the part's name alone when it already
 * says the accessory's name (the same name, or one that starts with it as a whole word, in any case).
 *
 * A part with no name is shown by its id, like Homebridge does. A part keeps the long form when its short name
 * is what another part of the accessory is shown as ("Bathroom - Fan" next to a part "Fan").
 */
function matterPartName(accessory: MatterAccessory, part: MatterAccessoryPart): string {
  const accessoryName = accessory.displayName?.trim() || ''
  const nameOf = (p: MatterAccessoryPart) => p.displayName?.trim() || p.id
  const longName = (p: MatterAccessoryPart) => accessoryName
    ? `${accessoryName} - ${nameOf(p)}`
    : nameOf(p)

  const partName = nameOf(part)
  const repeats = partName.toLowerCase().startsWith(accessoryName.toLowerCase())
    && !RE_STARTS_INSIDE_WORD.test(partName.slice(accessoryName.length))
  const taken = accessory.parts?.some(other => other.id !== part.id && longName(other) === partName)

  return repeats && !taken
    ? partName
    : longName(part)
}

/** The HAP service type a camera's tile is built on */
const CAMERA_STREAM_TYPE = 'CameraRTPStreamManagement'
/** An iOS 27 camera's stream service, in place of RTP Stream Management */
const CAMERA_TIER_STREAM_TYPE = 'CameraMultiTierRTPStreamManagement'
const CAMERA_WEBRTC_TYPE = 'CameraWebRTCStreamManagement'
/** On a camera's accessory: it can be talked to */
const SPEAKER_TYPE = 'Speaker'

/** How long no further bridge must be discovered before the clients are told to reload */
const RELOAD_DEBOUNCE_MS = 2000

/**
 * A service as hap-client hands it out. Its own type has the id and the helper functions as optional, because
 * hap-client builds the object in steps. Every service in the list that `getAllServices()` returns has them.
 */
type ServiceType = HapServiceType & Required<Pick<HapServiceType, 'getCharacteristic' | 'refreshCharacteristics' | 'setCharacteristic' | 'uniqueId'>>

/** One accessory on one bridge */
function accessoryKey(service: ServiceType): string {
  return `${service.instance?.username}|${service.aid}`
}

/** How long a camera snapshot is reused before the camera is asked again */
const SNAPSHOT_CACHE_MS = 10_000
/** How long the camera lookup list is kept before Homebridge is asked again */
const CAMERA_SERVICE_CACHE_MS = 60_000
/** At most one warning per camera for failed snapshots in this time; repeats are logged at debug */
const SNAPSHOT_WARN_GAP_MS = 5 * 60_000
/** Camera snapshots asked for at once, across all cameras; the rest wait */
const SNAPSHOT_CONCURRENCY = 2
/** A snapshot slower than this is a failure */
const SNAPSHOT_TIMEOUT_MS = 5000
/** How long a client is asked to wait when the machine is busy */
const BUSY_RETRY_AFTER_S = 60

/** The machine is too busy for a camera snapshot now */
export class CameraBusyError extends Error {
  public readonly retryAfter = BUSY_RETRY_AFTER_S
}

/** Why a camera could not give a snapshot, as sent in the X-Snapshot-Reason header */
export type CameraSnapshotFailure = 'unreachable' | 'hap-error' | 'timeout'

/** The camera failed to give a snapshot: its bridge is unreachable, its HAP reply was an error, or it timed out */
export class CameraSnapshotError extends Error {
  public readonly reason: CameraSnapshotFailure

  constructor(reason: CameraSnapshotFailure, message: string) {
    super(message)
    this.reason = reason
  }
}

function withSnapshotTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`snapshot timed out after ${SNAPSHOT_TIMEOUT_MS} ms`)), SNAPSHOT_TIMEOUT_MS)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/** The failure kind of a snapshot, for the X-Snapshot-Reason header */
function snapshotFailureKind(error: any): CameraSnapshotFailure {
  const reason = snapshotFailureReason(error)
  if (reason === 'bridge unreachable') {
    return 'unreachable'
  }
  if (reason === 'timeout') {
    return 'timeout'
  }
  return 'hap-error'
}

/** Names why a snapshot failed, for the log: the camera's reply, or the network's */
function snapshotFailureReason(error: any): string {
  const message = String(error?.message ?? '')
  const code = String(error?.code ?? '')
  if (message === 'no image returned') {
    return 'empty image'
  }
  if (/ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|ECONNRESET|EPIPE/.test(`${code} ${message}`)) {
    return 'bridge unreachable'
  }
  if (code === 'ETIMEDOUT' || /timed? ?out/i.test(message)) {
    return 'timeout'
  }
  if (error?.name === 'HapCharacteristicError' || /\bHAP\b|status/i.test(message)) {
    return 'HAP error'
  }
  return 'error'
}

@Injectable()
export class AccessoriesService {
  public hapClient: HapClient
  public accessoriesCache = new NodeCache({ stdTTL: 0 })

  // Matter monitoring state
  private matterMonitoringActive = false
  private matterUpdateListener: ((event: MatterEvent) => void) | null = null
  // Cached promise for the one-shot Matter monitoring start. Concurrent
  // first-client connects all await the same promise so we only ever send
  // one startMatterMonitoring IPC per UI process lifetime. Cleared on
  // failure so a subsequent client can retry.
  private matterMonitoringStartPromise: Promise<void> | null = null
  // Cached promise for the single shared HAP characteristic monitor. Each call
  // to hapClient.monitorCharacteristics() FINISHES the previous monitor before
  // creating a new one, so the pre-fix per-client monitor meant a second
  // browser tab silently froze live updates in the first. Cleared on failure
  // so a later client can retry.
  private hapMonitorPromise: Promise<Awaited<ReturnType<HapClient['monitorCharacteristics']>>> | null = null
  private activeClients = new Set<Socket>()
  // Per-socket reload entry point. Lets a repeat `get-accessories` for an
  // already-connected socket re-fetch data instead of stacking a second set
  // of listeners/timers on top of the live session.
  private clientSessions = new Map<Socket, { reload: () => Promise<void> }>()
  private matterAccessories: MatterService[] = []
  // Single shared dispatcher for `matterEvent` IPC replies. Each in-flight
  // request stores `{ eventType, resolve, reject, timer }` keyed by its
  // correlation id; the dispatcher routes incoming events to the right
  // waiter instead of every request registering its own listener.
  private matterRequests = new Map<string, {
    eventType: string
    resolve: (v: any) => void
    reject: (e: Error) => void
    timer: ReturnType<typeof setTimeout>
    matchUncorrelated?: (data: any) => boolean
  }>()

  private matterDispatcherInstalled = false
  private snapshotCache = new Map<string, { image: Buffer, expires: number }>()
  private snapshotRequests = new Map<string, Promise<Buffer | null>>()
  private cameraCache: { loadedAt: number, list: ServiceType[], cameras: Map<string, ServiceType>, webrtc: Map<string, ServiceType>, speakers: Set<string> } | null = null
  private cameraLoad: Promise<ServiceType[] | null> | null = null
  /** The services relabelled as an iOS 27 camera's stream, by uniqueId: see markTierCameras() */
  private tierCameraIds = new Set<string>()
  private snapshotWarnedAt = new Map<string, number>()
  private snapshotSlots = 0
  private snapshotQueue: Array<() => void> = []
  private busyWarnedAt?: number

  constructor(
    @Inject(ConfigService) private readonly configService: ConfigService,
    @Inject(Logger) private readonly logger: Logger,
    @Inject(HomebridgeIpcService) private readonly homebridgeIpcService: HomebridgeIpcService,
    @Inject(JsonFileStoreService) private readonly jsonStore: JsonFileStoreService,
  ) {
    if (this.configService.homebridgeInsecureMode) {
      this.hapClient = new HapClient({
        pin: this.configService.homebridgeConfig.bridge.pin,
        pins: this.getChildBridgePins(),
        ownUsernames: this.getOwnBridgeUsernames(),
        logger: this.logger,
        config: this.configService.ui.accessoryControl || {},
      })
    }

    // Core loses its Matter monitoring switch whenever the Homebridge process
    // restarts, while this process's one-shot (see
    // ensureMatterMonitoringStarted) still believes monitoring is armed — so
    // external (e.g. Matter controller) changes silently stop reaching the
    // accessories page until the UI itself restarts (#3993). Track the
    // process lifecycle instead: reset the one-shot when Homebridge goes
    // down, and re-arm as soon as it is back up while viewers are still
    // connected.
    this.homebridgeIpcService.on('serverStatusUpdate', this.onServerStatusUpdate)
  }

  /**
   * The usernames of every bridge that belongs to THIS Homebridge: the main
   * bridge plus each child bridge in the config.
   *
   * Discovery finds every Homebridge on the network, and another install's
   * bridges refuse our pin by design - their pin belongs to whoever runs them.
   * Telling hap-client which bridges are ours lets it log those refusals at
   * debug instead of warning the owner to fix a pin that is not theirs
   * (#2979, #3001). A child bridge of ours that refuses the pin still warns.
   */
  private getOwnBridgeUsernames(): string[] {
    const config = this.configService.homebridgeConfig
    const blocks = [
      ...(Array.isArray(config?.platforms)
        ? config.platforms
        : []),
      ...(Array.isArray(config?.accessories)
        ? config.accessories
        : []),
    ]

    const usernames = new Set<string>()
    if (config?.bridge?.username) {
      usernames.add(config.bridge.username)
    }
    for (const block of blocks) {
      if (block?._bridge?.username) {
        usernames.add(block._bridge.username)
      }
    }
    return [...usernames]
  }

  /**
   * The pin for each child bridge that sets its own, keyed by username.
   *
   * ⚠️ Even in insecure mode a bridge checks the `Authorization` header against
   * ITS OWN pincode, so sending the main bridge's pin to every instance only
   * works while every child bridge inherits it. A child bridge with a `pin` in
   * its `_bridge` block answered 470, was dropped during discovery, and its
   * accessories silently never appeared on the Accessories page (#2936).
   *
   * Bridges without their own pin are left out, so hap-client falls back to the
   * main bridge pin for them.
   */
  private getChildBridgePins(): Record<string, string> {
    const config = this.configService.homebridgeConfig
    const blocks = [
      ...(Array.isArray(config?.platforms)
        ? config.platforms
        : []),
      ...(Array.isArray(config?.accessories)
        ? config.accessories
        : []),
    ]

    const pins: Record<string, string> = {}
    for (const block of blocks) {
      const bridge = block?._bridge
      if (bridge?.username && bridge?.pin) {
        pins[bridge.username] = bridge.pin
      }
    }
    return pins
  }

  /**
   * Connects the client to the homebridge service
   * @param client
   */
  public async connect(client: Socket) {
    if (!this.configService.homebridgeInsecureMode) {
      this.logger.error('Homebridge must be running in insecure mode to control accessories.')
      return
    }

    // If this socket already has a live session, reload its data instead of
    // wiring up a second set of listeners/timers. A client that re-emits
    // `get-accessories` (e.g. a reconnect the server didn't observe as a
    // disconnect) would otherwise stack handlers on the shared hapClient and
    // characteristic monitor, multiplying the work done per update.
    // `activeClients` membership is the synchronous guard: it is set below
    // before the first `await`, so a racing repeat `get-accessories` still
    // short-circuits here.
    if (this.activeClients.has(client)) {
      await this.clientSessions.get(client)?.reload()
      return
    }

    // Track this client (synchronous — closes the race in the guard above)
    this.activeClients.add(client)

    let services: (ServiceType | MatterService)[]
    // Closure-scoped abort flag. `onEnd` flips this when the client
    // disconnects so any in-flight `loadAllAccessories` / control
    // requests can short-circuit at the next `await` boundary instead of
    // burning IPC + HAP work whose result has nowhere to go.
    let disconnected = false
    const notResponding = new Set<string>()

    // The first load below takes a while (Matter start, every bridge). A page reload in that time sends the
    // socket's one-time 'disconnect' before the clean-up handler further down exists, so note it here
    const markDisconnected = () => {
      disconnected = true
    }
    client.once('disconnect', markDisconnected)
    client.once('end', markDisconnected)

    const loadAllAccessories = async (refresh: boolean) => {
      if (disconnected) {
        return
      }
      if (!refresh) {
        const cached = this.accessoriesCache.get<(ServiceType | MatterService)[]>('services')
        if (cached && cached.length) {
          client.emit('accessories-data', cached)
        }
      }

      // Load HAP accessories first
      const hapServices = await this.loadAccessories()
      if (disconnected) {
        return
      }
      this.refreshAndEmitNotResponding(client, hapServices, notResponding, () => disconnected)

      // Emit HAP ready immediately so HAP accessories can be controlled
      client.emit('hap-accessories-ready-for-control')
      client.emit('accessories-data', hapServices)

      // Load Matter accessories (maybe slower due to IPC)
      const matterServices = await this.loadMatterAccessories()
      if (disconnected) {
        return
      }

      // Emit Matter ready
      client.emit('matter-accessories-ready-for-control')
      if (matterServices.length > 0) {
        client.emit('accessories-data', matterServices)
      }

      // Merge both for caching and legacy compatibility
      services = [
        ...hapServices,
        ...matterServices,
      ]
      this.accessoriesCache.set('services', services)
    }

    // Expose this session's reload so a repeat `get-accessories` for this same
    // socket re-fetches in place rather than re-registering listeners.
    this.clientSessions.set(client, {
      reload: () => loadAllAccessories(true),
    })

    // Ensure Matter monitoring is started (idempotent — one-shot per UI
    // process lifetime, shared across concurrent connects). Every client
    // awaits the same promise so loadMatterAccessories can rely on core's
    // monitoring being active by the time it runs, regardless of how many
    // clients have connected before.
    await this.ensureMatterMonitoringStarted()

    // Initial load
    await loadAllAccessories(false)

    // Handling incoming requests. The handler must never reject: socket.io
    // does not await listeners, there is no global unhandledRejection handler,
    // and Node's default response to an unhandled rejection is to exit - so a
    // single malformed `accessory-control` payload would take the whole UI
    // process down.
    const requestHandler = async (msg?: AccessoryControlMessage) => {
      if (!msg || typeof msg !== 'object') {
        return
      }
      if (msg.refresh) {
        // Reload all accessories (typically triggered by Matter accessory changes)
        await loadAllAccessories(true)
      } else if (msg.set) {
        // Check if this is a Matter accessory
        if (msg.set.uniqueId && msg.set.uniqueId.startsWith('matter:')) {
          if (msg.set.cluster && msg.set.attributes) {
            await this.handleMatterControl(client, {
              uniqueId: msg.set.uniqueId,
              cluster: msg.set.cluster,
              attributes: msg.set.attributes,
            })
          }
        } else {
          // HAP accessory (existing logic)
          // A message for a HAP service must name the characteristic and its new value
          const { iid, uniqueId, value } = msg.set
          const service = services.find(x => x.uniqueId === uniqueId)
          if (service && 'serviceCharacteristics' in service && iid !== undefined && value !== undefined) {
            try {
              await service.setCharacteristic(iid, value)
              const hapServices = await this.loadAccessories()

              // Do a refresh to check if any accessories changed after this action
              setTimeout(() => {
                this.refreshAndEmitNotResponding(client, hapServices, notResponding, () => disconnected)
              }, 1500)
              // Update services list with new HAP services
              services = [
                ...hapServices,
                ...this.matterAccessories,
              ]
            } catch (e) {
              client.emit('accessory-control-failure', e.message)
            }
          }
        }
      }
    }
    client.on('accessory-control', (msg?: AccessoryControlMessage) => {
      requestHandler(msg).catch((e) => {
        this.logger.error(`Failed to handle accessory control request as ${e.message}.`)
        client.emit('accessory-control-failure', e.message)
      })
    })

    const monitor = await this.ensureHapMonitor()

    // Gone during the first load: undo what was set up, rather than add listeners nobody would ever remove
    if (disconnected) {
      this.clientSessions.delete(client)
      client.removeAllListeners('accessory-control')
      this.activeClients.delete(client)
      return
    }
    client.removeListener('disconnect', markDisconnected)
    client.removeListener('end', markDisconnected)

    const updateHandler = (data: ServiceType[]) => {
      client.emit('accessories-data', this.relabelTierCameras(data))
    }
    monitor.on('service-update', updateHandler)

    // A reload reads every bridge, and after a restart the bridges are discovered one by one: wait for the
    // last of them and reload once, rather than once per bridge (#3232)
    let reloadTimeout: ReturnType<typeof setTimeout> | undefined
    const instanceUpdateHandler = () => {
      clearTimeout(reloadTimeout)
      reloadTimeout = setTimeout(() => {
        client.emit('accessories-reload-required', services)
      }, RELOAD_DEBOUNCE_MS)
    }
    this.hapClient.on('instance-discovered', instanceUpdateHandler)

    // Load a second time in case anything was missed
    const secondaryLoadTimeout = setTimeout(async () => {
      await loadAllAccessories(true)
    }, 3000)

    // Clean up on disconnect
    const onEnd = () => {
      disconnected = true
      clearTimeout(secondaryLoadTimeout)
      clearTimeout(reloadTimeout)
      this.clientSessions.delete(client)
      // Take off only this watch's own handlers. The socket has other 'disconnect' handlers (the gateway's, and the
      // one that forgets a closed socket), and removing every handler would remove those too
      client.off('end', onEnd)
      client.off('disconnect', onEnd)
      client.removeAllListeners('accessory-control')
      // Only detach THIS client's listener. The monitor is shared by every
      // connected client, so removing all listeners or finishing it here
      // would silence live updates for everyone else (the same reasoning as
      // the Matter monitoring note below - it stays up for the lifetime of
      // the UI process, and hap-client refreshes its connections itself as
      // instances come and go).
      monitor.removeListener('service-update', updateHandler)
      this.hapClient.removeListener('instance-discovered', instanceUpdateHandler)

      // Remove client from active clients
      this.activeClients.delete(client)

      // Intentionally do NOT stop Matter monitoring on the last client
      // disconnect. The pre-fix behaviour started monitoring on first connect
      // and stopped on last disconnect, so every page reload cycled core's
      // Matter state and re-raced its init on the next start — producing
      // 'Matter monitoring not active' spam. Keep monitoring active for the
      // lifetime of the UI process; core's matterMonitoringClients counter
      // stays at >0 and the start-up race only ever happens once.
    }

    client.on('disconnect', onEnd)
    client.on('end', onEnd)

    // Send a refresh instances request
    this.hapClient.refreshInstances()
  }

  /**
   * Create (once) and share the HAP characteristic monitor across every
   * connected client. Concurrent first connects await the same promise so
   * monitorCharacteristics() is only ever called once per UI process - each
   * call finishes the previous monitor, which is exactly the bug this
   * prevents.
   */
  private async ensureHapMonitor(): Promise<Awaited<ReturnType<HapClient['monitorCharacteristics']>>> {
    if (!this.hapMonitorPromise) {
      const attempt = this.allServices().then(services => this.hapClient.monitorCharacteristics(services)).catch((e) => {
        if (this.hapMonitorPromise === attempt) {
          this.hapMonitorPromise = null
        }
        throw e
      })
      this.hapMonitorPromise = attempt
    }
    return this.hapMonitorPromise
  }

  /**
   * Refresh the characteristics from Homebridge
   * @param services
   */
  /**
   * Refresh the services, then send the client the ones with a characteristic
   * that answered with a HAP error status, so the UI can show them as not
   * responding. The refresh is not awaited before the first emit, so that list
   * goes out without statuses.
   */
  private refreshAndEmitNotResponding(client: Socket, services: ServiceType[], notResponding: Set<string>, isDisconnected: () => boolean) {
    void this.refreshCharacteristics(services).then(() => {
      if (isDisconnected()) {
        return
      }
      // Send the services that are failing now, and those that have recovered
      const changed = services.filter((service) => {
        const failing = service.serviceCharacteristics.some(c => c.status)
        const wasFailing = notResponding.has(service.uniqueId)
        if (failing) {
          notResponding.add(service.uniqueId)
        } else {
          notResponding.delete(service.uniqueId)
        }
        return failing || wasFailing
      })
      if (changed.length) {
        client.emit('accessories-data', changed)
      }
    })
  }

  private refreshCharacteristics(services: ServiceType[]): Promise<unknown> {
    return Promise.all(services.map(service =>
      service.refreshCharacteristics().catch((error) => {
        // A device that is off is normal, and this runs on every page load, so
        // say so quietly - its other values were still refreshed
        if (isNotRespondingError(error)) {
          this.logger.debug(`Some characteristics of service ${service.uniqueId} did not respond: ${error.message}`)
          return
        }
        this.logger.error(`Failed to refresh characteristics for service ${service.uniqueId}: ${error.message}`)
      }),
    )).catch((error) => {
      this.logger.warn(`Failed to refresh characteristics: ${error.message}`)
    })
  }

  /** Every HAP service, with each iOS 27 camera relabelled as a camera stream */
  private async allServices(): Promise<ServiceType[]> {
    // hap-client sets the id and the helper functions on every service before it returns the list
    const services = await this.hapClient.getAllServices() as ServiceType[]
    return Array.isArray(services)
      ? this.markTierCameras(services)
      : services
  }

  /**
   * An iOS 27 camera has a Camera Multi-Tier RTP Stream Management service, one per video sensor, in place of RTP
   * Stream Management. The first of them on a camera with no RTP Stream Management is relabelled as the camera's
   * stream, so the camera gets its tile, snapshot and live view as any other; the UI hides the rest.
   * @param services
   */
  private markTierCameras(services: ServiceType[]): ServiceType[] {
    const accessoryOf = (s: ServiceType) => `${s.instance?.username}:${s.aid}`
    const taken = new Set(services.filter(s => s.type === CAMERA_STREAM_TYPE && !this.tierCameraIds.has(s.uniqueId)).map(accessoryOf))
    const tiers = services.filter(s => s.type === CAMERA_TIER_STREAM_TYPE || this.tierCameraIds.has(s.uniqueId)).sort((a, b) => a.iid - b.iid)
    for (const service of tiers) {
      if (!taken.has(accessoryOf(service))) {
        taken.add(accessoryOf(service))
        this.tierCameraIds.add(service.uniqueId)
      }
    }
    return this.relabelTierCameras(services)
  }

  /**
   * Relabel the services already known to be iOS 27 cameras, as in a service update.
   * @param services
   */
  private relabelTierCameras(services: ServiceType[]): ServiceType[] {
    if (!Array.isArray(services)) {
      return services
    }
    for (const service of services) {
      if (this.tierCameraIds.has(service.uniqueId)) {
        service.type = CAMERA_STREAM_TYPE
        // hap-client gives the snapshot helper only to the services it built as a camera stream
        service.getResource ??= body => this.hapClient.getResource(service, body)
      }
    }
    return services
  }

  /**
   * Load all the accessories from Homebridge
   */
  public async loadAccessories(): Promise<ServiceType[]> {
    if (!this.configService.homebridgeInsecureMode) {
      throw new BadRequestException('Homebridge must be running in insecure mode to access accessories.')
    }

    try {
      return await this.allServices()
    } catch (e) {
      if (e.response?.status === 401) {
        this.logger.warn('Homebridge must be running in insecure mode to view and control accessories from this plugin.')
      } else {
        this.logger.error(`Failed to load accessories from Homebridge as ${e.message}.`)
      }
      return []
    }
  }

  /**
   * Find a HAP service by its uniqueId. hap-client 5.4.1 builds the id differently, so an id saved
   * from an older version (by a script or an app using this API) still finds its service through
   * `legacyUniqueId`, but only when no other service shares that old id.
   * @param services
   * @param uniqueId
   */
  private findService(services: ServiceType[], uniqueId: string): ServiceType | undefined {
    const service = services.find(x => x.uniqueId === uniqueId)
    if (service) {
      return service
    }
    const legacy = services.filter(x => x.legacyUniqueId === uniqueId)
    return legacy.length === 1
      ? legacy[0]
      : undefined
  }

  /**
   * Get a live JPEG snapshot from a camera, for the background of its tile.
   * A snapshot is reused for 10 seconds, and concurrent requests for the same camera share one call to it.
   * Failures are not cached. Resolves to null when the camera has no image to give.
   * @param uniqueId
   */
  public async getCameraSnapshot(uniqueId: string): Promise<Buffer | null> {
    if (this.configService.ui.accessoryCameras === false) {
      throw new ForbiddenException('Camera snapshots are turned off in Settings.')
    }

    const cached = this.snapshotCache.get(uniqueId)
    if (cached && cached.expires > Date.now()) {
      return cached.image
    }

    const pending = this.snapshotRequests.get(uniqueId)
    if (pending) {
      return pending
    }

    const request = this.snapshotFor(uniqueId)
      .finally(() => this.snapshotRequests.delete(uniqueId))
    this.snapshotRequests.set(uniqueId, request)
    return request
  }

  /**
   * Find the camera, then take a snapshot from it. Runs once per camera at a time, behind getCameraSnapshot's caches.
   * @param uniqueId
   */
  private async snapshotFor(uniqueId: string): Promise<Buffer | null> {
    const { service, reachable } = await this.resolveCamera(uniqueId)
    if (!reachable) {
      throw new CameraSnapshotError('unreachable', 'Homebridge could not be reached to find the camera.')
    }
    if (!service) {
      throw new NotFoundException(`Camera with uniqueId of '${uniqueId}' not found.`)
    }

    if (isOverloaded()) {
      this.logger.debug(`[camera] ${service.serviceName} (snapshot) not fetched: the machine is busy`)
      const now = Date.now()
      if (this.busyWarnedAt === undefined || now - this.busyWarnedAt >= SNAPSHOT_WARN_GAP_MS) {
        this.busyWarnedAt = now
        this.logger.warn('[camera] snapshots are paused while this machine is busy (1-minute load is high)')
      }
      throw new CameraBusyError('the machine is busy')
    }

    return this.fetchCameraSnapshot(service, uniqueId)
  }

  /**
   * Load every service from Homebridge for a camera lookup. Concurrent callers share one load.
   * Resolves to null when Homebridge or its bridges cannot be reached or give nothing back. A failed load is not cached.
   */
  private async loadForCameras(): Promise<ServiceType[] | null> {
    if (!this.configService.homebridgeInsecureMode) {
      throw new BadRequestException('Homebridge must be running in insecure mode to access accessories.')
    }
    if (!this.cameraLoad) {
      this.cameraLoad = this.allServices()
        .then((services) => {
          if (!services?.length) {
            this.logger.debug('[camera] Homebridge returned no accessories')
            return null
          }
          return services
        }, (e) => {
          if (e.response?.status === 401) {
            this.logger.warn('Homebridge must be running in insecure mode to view and control accessories from this plugin.')
          } else {
            this.logger.error(`Failed to load accessories from Homebridge as ${e.message}.`)
          }
          return null
        })
        .finally(() => {
          this.cameraLoad = null
        })
    }
    return this.cameraLoad
  }

  /**
   * Find a camera by its uniqueId. Cameras are kept for 60 seconds, so a lookup only loads every service from
   * Homebridge on a miss or when the list is stale. `reachable` is false when that load failed or came back empty.
   * @param uniqueId
   */
  private async resolveCamera(uniqueId: string): Promise<{ service?: ServiceType, reachable: boolean }> {
    const cached = this.cameraCache
    if (cached && Date.now() - cached.loadedAt < CAMERA_SERVICE_CACHE_MS) {
      const hit = cached.cameras.get(uniqueId) ?? this.findService(cached.list, uniqueId)
      if (hit) {
        return { service: hit, reachable: true }
      }
    }

    const services = await this.loadForCameras()
    if (!services) {
      return { reachable: false }
    }

    const list = services.filter(x => x.type === CAMERA_STREAM_TYPE)
    const cameras = new Map<string, ServiceType>()
    for (const camera of list) {
      if (camera.uniqueId) {
        cameras.set(camera.uniqueId, camera)
      }
    }
    // The WebRTC stream service of each iOS 27 camera, by bridge and accessory, for a live view straight from the camera
    const webrtc = new Map<string, ServiceType>()
    for (const service of services) {
      if (service.type === CAMERA_WEBRTC_TYPE && !webrtc.has(accessoryKey(service))) {
        webrtc.set(accessoryKey(service), service)
      }
    }
    const speakers = new Set(services.filter(x => x.type === SPEAKER_TYPE).map(accessoryKey))
    this.cameraCache = {
      loadedAt: Date.now(),
      list,
      cameras,
      webrtc,
      speakers,
    }

    // Forget snapshots of cameras that no longer exist. Only done here, when a load actually happened
    const keep = new Set(list.flatMap(x => [x.uniqueId, x.legacyUniqueId]))
    for (const id of this.snapshotCache.keys()) {
      if (!keep.has(id)) {
        this.snapshotCache.delete(id)
      }
    }

    return {
      service: this.findService(list, uniqueId),
      reachable: true,
    }
  }

  /**
   * The ids of an iOS 27 camera's WebRTC stream service, when its accessory has one with every characteristic a direct view needs.
   * @param camera
   */
  private webrtcIids(camera: ServiceType): WebRTCCameraIids | undefined {
    const service = this.cameraCache?.webrtc.get(accessoryKey(camera))
    const iidOf = (type: string) => service?.serviceCharacteristics.find(c => c.type === type)?.iid
    const [solicit, answer, control] = ['WebRTCSolicitOffer', 'WebRTCProvideAnswer', 'WebRTCStreamingControl'].map(iidOf)
    return service && solicit !== undefined && answer !== undefined && control !== undefined
      ? {
          aid: service.aid,
          solicit,
          answer,
          control,
        }
      : undefined
  }

  /**
   * The PIN of a camera's bridge. hap-client keeps it private (`pinFor`), so a version without it is refused with a clear message.
   * @param instance
   */
  private bridgePin(instance: HapInstance): string {
    const client = this.hapClient as unknown as { pinFor?: (instance: HapInstance) => string }
    if (typeof client.pinFor !== 'function') {
      throw new InternalServerErrorException('This version of hap-client does not expose bridge PINs; update the Homebridge UI')
    }
    return client.pinFor(instance)
  }

  /**
   * Where and how to reach a camera's stream management service over HAP: its bridge's address and PIN, and the
   * ids of the characteristics a stream is set up with.
   * @param uniqueId
   */
  public async getCameraStreamTarget(uniqueId: string): Promise<{ host: string, port: number, pin: string, name: string, camera: CameraIids | TierCameraIids, webrtc?: WebRTCCameraIids, talkback?: boolean }> {
    const { service, reachable } = await this.resolveCamera(uniqueId)
    if (!reachable) {
      throw new BadGatewayException('Homebridge could not be reached to find the camera.')
    }
    if (!service) {
      throw new NotFoundException(`Camera with uniqueId of '${uniqueId}' not found.`)
    }
    if (!service.instance?.ipAddress) {
      throw new BadGatewayException(`The address of camera '${service.serviceName}' is not known.`)
    }
    const iidOf = (type: string) => service.serviceCharacteristics.find(c => c.type === type)?.iid
    if (this.tierCameraIds.has(service.uniqueId)) {
      const [setup, control, videoTiers, audioTiers] = [
        'SetupEndpoints',
        'RTPStreamingControl',
        'SupportedVideoStreamTiers',
        'SupportedAudioStreamTiers',
      ].map(iidOf)
      if (setup === undefined || control === undefined || videoTiers === undefined || audioTiers === undefined) {
        throw new BadRequestException(`Camera '${service.serviceName}' does not offer a live stream.`)
      }
      return {
        host: service.instance.ipAddress,
        port: service.instance.port,
        pin: this.bridgePin(service.instance),
        name: service.serviceName,
        camera: {
          aid: service.aid,
          form: 'tiers',
          setup,
          control,
          videoTiers,
          audioTiers,
          active: iidOf('StreamingEnabled'),
        },
        webrtc: this.webrtcIids(service),
        talkback: this.cameraCache?.speakers.has(accessoryKey(service)) === true,
      }
    }
    const setup = iidOf('SetupEndpoints')
    const selected = iidOf('SelectedRTPStreamConfiguration')
    if (setup === undefined || selected === undefined) {
      throw new BadRequestException(`Camera '${service.serviceName}' does not offer a live stream.`)
    }
    return {
      host: service.instance.ipAddress,
      port: service.instance.port,
      pin: this.bridgePin(service.instance),
      name: service.serviceName,
      camera: {
        aid: service.aid,
        setup,
        selected,
        active: iidOf('Active'),
        audio: iidOf('SupportedAudioStreamConfiguration'),
        video: iidOf('SupportedVideoStreamConfiguration'),
      },
    }
  }

  /**
   * Run one camera call, with at most SNAPSHOT_CONCURRENCY running at once. The slot is held until the call itself
   * finishes, even if the caller has given up on it.
   */
  private async withSnapshotSlot<T>(work: () => Promise<T>): Promise<T> {
    if (this.snapshotSlots < SNAPSHOT_CONCURRENCY) {
      this.snapshotSlots++
    } else {
      await new Promise<void>(resolve => this.snapshotQueue.push(resolve))
    }
    try {
      return await work()
    } finally {
      const next = this.snapshotQueue.shift()
      if (next) {
        next()
      } else {
        this.snapshotSlots--
      }
    }
  }

  /**
   * Ask a camera for a snapshot and cache it on success
   * @param service
   * @param key
   */
  private async fetchCameraSnapshot(service: ServiceType, key: string): Promise<Buffer | null> {
    const started = Date.now()
    const tag = `[camera] ${service.serviceName} (snapshot)`
    try {
      const image = await withSnapshotTimeout(this.withSnapshotSlot(async () => service.getResource?.({
        'resource-type': 'image',
        'image-width': 640,
        'image-height': 360,
      })))
      if (!image || image.length === 0) {
        // Not a failure: the camera has no snapshot to give. Not cached, and not logged above debug
        this.logger.debug(`${tag} no image, after ${Date.now() - started} ms`)
        return null
      }
      this.snapshotCache.set(key, { image, expires: Date.now() + SNAPSHOT_CACHE_MS })
      this.logger.debug(`${tag} ${image.length} bytes in ${Date.now() - started} ms`)
      return image
    } catch (e) {
      const now = Date.now()
      const reason = snapshotFailureReason(e)
      const line = `${tag} failed after ${now - started} ms (${reason}): ${e.message}`
      const lastWarned = this.snapshotWarnedAt.get(key)
      if (lastWarned === undefined || now - lastWarned >= SNAPSHOT_WARN_GAP_MS) {
        this.snapshotWarnedAt.set(key, now)
        this.logger.warn(line)
      } else {
        this.logger.debug(line)
      }
      throw new CameraSnapshotError(snapshotFailureKind(e), `Could not get a snapshot from camera '${service.serviceName}'.`)
    }
  }

  /**
   * Get a single accessory and refresh its characteristics
   * @param uniqueId
   */
  public async getAccessory(uniqueId: string) {
    // Check if this is a Matter accessory
    if (uniqueId.startsWith('matter:')) {
      return this.getMatterAccessory(uniqueId)
    }

    // HAP accessory (existing logic)
    const services = await this.loadAccessories()
    const service = this.findService(services, uniqueId)

    if (!service) {
      throw new BadRequestException(`Service with uniqueId of '${uniqueId}' not found.`)
    }

    try {
      await service.refreshCharacteristics()
      return service
    } catch (e) {
      // Still return the accessory: each characteristic's status says which
      // parts did not respond, and the rest are current
      if (isNotRespondingError(e)) {
        return service
      }
      throw new BadRequestException(e.message)
    }
  }

  /**
   * Get a single Matter accessory with detailed info
   * @param uniqueId
   */
  private async getMatterAccessory(uniqueId: string): Promise<MatterService> {
    if (!this.configService.homebridgeInsecureMode) {
      throw new BadRequestException('Homebridge must be running in insecure mode to access accessories.')
    }

    try {
      const { uuid, partId } = this.parseMatterUniqueId(uniqueId)

      // Request detailed info via IPC using unified Matter event channel
      // Homebridge answers with `accessoryInfoData`. Up to v2.5.0 that reply carries no correlation id, so a reply
      // without one is matched to this request by the accessory uuid instead.
      const response = await this.waitForMatterEvent<MatterAccessoryInfo>('accessoryInfoData', (correlationId) => {
        this.homebridgeIpcService.sendMessage('getMatterAccessoryInfo', { uuid, correlationId })
      }, (data: { uuid?: string }) => !data?.uuid || data.uuid === uuid)

      if (response.error) {
        throw new BadRequestException(response.error)
      }

      // Match the list, which leaves out bridges in `instanceBlacklist`
      if (this.isBridgeBlocked(response.bridge?.username)) {
        throw new BadRequestException(`Accessory with uniqueId of '${uniqueId}' not found.`)
      }

      // If asking for a part, find it
      if (partId) {
        const part = response.parts?.find((p: MatterAccessoryPart) => p.id === partId)
        if (part) {
          return this.transformMatterAccessory(response, part)
        }
        throw new BadRequestException(`Part '${partId}' not found in accessory`)
      }

      return this.transformMatterAccessory(response)
    } catch (error) {
      this.logger.error(`Failed to get Matter accessory info for ${uniqueId}:`, error)
      throw new BadRequestException(error.message || 'Failed to get Matter accessory info')
    }
  }

  /**
   * Set a characteristics value
   * @param uniqueId
   * @param characteristicType
   * @param value
   */
  public async setAccessoryCharacteristic(uniqueId: string, characteristicType: string, value: number | boolean | string) {
    const services = await this.loadAccessories()
    const service = this.findService(services, uniqueId)

    if (!service) {
      throw new BadRequestException(`Service with uniqueId of '${uniqueId}' not found.`)
    }

    const characteristic = service.getCharacteristic(characteristicType)

    if (!characteristic || !characteristic.canWrite) {
      const types = service.serviceCharacteristics.filter(x => x.canWrite).map(x => `'${x.type}'`).join(', ')
      throw new BadRequestException(`Invalid characteristicType. Valid types are: ${types}.`)
    }

    // Integers
    if (['uint8', 'uint16', 'uint32', 'uint64'].includes(characteristic.format)) {
      value = Number.parseInt(value as string, 10)
      // NaN slips through both range checks below (every comparison against
      // NaN is false), so a non-numeric value would be sent on to Homebridge
      if (Number.isNaN(value)) {
        throw new BadRequestException('Invalid value. The value must be a number.')
      }
      if (characteristic.minValue !== undefined && value < characteristic.minValue) {
        throw new BadRequestException(`Invalid value. The value must be between ${characteristic.minValue} and ${characteristic.maxValue}.`)
      }
      if (characteristic.maxValue !== undefined && value > characteristic.maxValue) {
        throw new BadRequestException(`Invalid value. The value must be between ${characteristic.minValue} and ${characteristic.maxValue}.`)
      }
    }

    // Floats
    if (characteristic.format === 'float') {
      value = Number.parseFloat(value as string)
      if (Number.isNaN(value)) {
        throw new BadRequestException('Invalid value. The value must be a number.')
      }
      if (characteristic.minValue !== undefined && value < characteristic.minValue) {
        throw new BadRequestException(`Invalid value. The value must be between ${characteristic.minValue} and ${characteristic.maxValue}.`)
      }
      if (characteristic.maxValue !== undefined && value > characteristic.maxValue) {
        throw new BadRequestException(`Invalid value. The value must be between ${characteristic.minValue} and ${characteristic.maxValue}.`)
      }
    }

    // Booleans
    if (characteristic.format === 'bool') {
      if (typeof value === 'string') {
        if (['true', '1'].includes(value.toLowerCase())) {
          value = true
        } else if (['false', '0'].includes(value.toLowerCase())) {
          value = false
        }
      } else if (typeof value === 'number') {
        value = value === 1
      }

      if (typeof value !== 'boolean') {
        throw new BadRequestException('Invalid value. The value must be a boolean (true or false).')
      }
    }

    try {
      // hap-client gives every characteristic of a service it returns its `setValue`
      await characteristic.setValue!(value)
      await service.refreshCharacteristics()
      return service
    } catch (e) {
      // The value was set; only the read-back found a part not responding, so
      // reporting a failure here would make a caller retry a change that worked
      if (isNotRespondingError(e)) {
        return service
      }
      throw new BadRequestException(e.message)
    }
  }

  /**
   * Get the accessory layout
   */
  public async getAccessoryLayout(username: string) {
    try {
      const accessoryLayout = await readJson(this.configService.accessoryLayoutPath)
      if (username in accessoryLayout) {
        return accessoryLayout[username]
      } else {
        throw new Error('User not in Accessory Layout')
      }
    } catch (e) {
      return [
        {
          name: 'Default Room',
          isDefault: true,
          services: [],
        },
      ]
    }
  }

  /**
   * Saves the accessory layout
   * @param user
   * @param layout
   */
  public async saveAccessoryLayout(user: string, layout: Record<string, unknown>) {
    // Ensure the accessories dir exists for the first-ever save before
    // we acquire the file lock — pathExists/mkdirp don't touch the
    // accessory-layout.json itself.
    if (!await pathExists(join(this.configService.storagePath, 'accessories'))) {
      await mkdirp(join(this.configService.storagePath, 'accessories'))
    }

    // Per-path mutex on accessory-layout.json so two near-simultaneous
    // save-layout socket events don't both read the same baseline and
    // drop one user's update on top of the other's.
    await this.jsonStore.mutate<Record<string, unknown>>(
      this.configService.accessoryLayoutPath,
      (current) => {
        const accessoryLayout = current ?? {}
        accessoryLayout[user] = layout
        return accessoryLayout
      },
    )
    this.logger.log(`Accessory layout changes saved for ${user}.`)
    return layout
  }

  /**
   * Get a user's accessory labels and floors. If the user has no entry yet but the old accessory-views.json
   * holds labels/floors for them, those are returned (nothing is written until the next save).
   */
  public async getAccessoryMetadata(username: string): Promise<AccessoryMetadata> {
    const readFor = async (path: string): Promise<Partial<AccessoryMetadata> | undefined> => {
      try {
        const all = await readJson(path)
        return all && Object.hasOwn(all, username)
          ? all[username]
          : undefined
      } catch {
        return undefined
      }
    }

    const own = (await readFor(this.configService.accessoryMetadataPath))
      ?? (await readFor(this.configService.legacyAccessoryViewsPath))
    return {
      labels: own?.labels ?? {},
      floors: own?.floors ?? [],
    }
  }

  /**
   * Save a user's labels and floors.
   * @param username - the verified user, never a value from the client message
   * @param data - validated payload
   */
  public async saveAccessoryMetadata(username: string, data: AccessoryMetadata): Promise<AccessoryMetadata> {
    const saved: AccessoryMetadata = {
      labels: data.labels,
      floors: data.floors,
    }

    // Per-path mutex, as for the layout, so two saves cannot drop each other's update
    await this.jsonStore.mutate<Record<string, AccessoryMetadata>>(
      this.configService.accessoryMetadataPath,
      current => ({
        ...(current ?? {}),
        [username]: saved,
      }),
    )
    this.logger.log(`Accessory metadata saved for ${username}.`)
    return saved
  }

  /**
   * Reset the instance pool and do a full scan for Homebridge instances
   */
  public resetInstancePool() {
    if (this.configService.homebridgeInsecureMode) {
      this.hapClient.resetInstancePool()
    }
  }

  /**
   * Parse a Matter uniqueId into its components
   */
  private parseMatterUniqueId(uniqueId: string): { uuid: string, partId?: string } {
    const parts = uniqueId.replace('matter:', '').split(':')
    return {
      uuid: parts[0],
      partId: parts[1],
    }
  }

  /**
   * Build a Matter uniqueId from components
   */
  private buildMatterUniqueId(uuid: string, partId?: string): string {
    return partId
      ? `matter:${uuid}:${partId}`
      : `matter:${uuid}`
  }

  /**
   * Wait for a specific Matter event type
   * Matter events use a unified 'matterEvent' channel with different types.
   * Uses a correlationId to avoid cross-talk between concurrent requests.
   * Retries once on timeout (10s per attempt).
   */
  private async waitForMatterEvent<T = unknown>(
    eventType: string,
    sendRequest: (correlationId: string) => void,
    matchUncorrelated?: (data: any) => boolean,
  ): Promise<T> {
    try {
      return await this.attemptMatterEvent<T>(eventType, sendRequest, 10000, matchUncorrelated)
    } catch {
      this.logger.warn(`Matter IPC request '${eventType}' timed out, retrying...`)
      try {
        return await this.attemptMatterEvent<T>(eventType, sendRequest, 10000, matchUncorrelated)
      } catch (retryError) {
        this.logger.error(`Matter IPC request '${eventType}' failed after retry`)
        throw retryError
      }
    }
  }

  /**
   * Single attempt to wait for a Matter event with the given timeout.
   * Each request gets a correlation id and parks `{ resolve, reject }` in
   * `matterRequests`; the shared dispatcher (installed on first use)
   * routes incoming `matterEvent`s to the right waiter. Pre-fix this
   * registered a fresh listener per request, so N concurrent requests
   * meant N listeners and each emit did O(N) work.
   */
  private async attemptMatterEvent<T = unknown>(
    eventType: string,
    sendRequest: (correlationId: string) => void,
    timeoutMs: number,
    matchUncorrelated?: (data: any) => boolean,
  ): Promise<T> {
    this.ensureMatterDispatcher()
    const correlationId = `${eventType}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.matterRequests.delete(correlationId)) {
          reject(new Error('The Homebridge service did not respond'))
        }
      }, timeoutMs)

      this.matterRequests.set(correlationId, {
        eventType,
        resolve,
        reject,
        timer,
        matchUncorrelated,
      })

      try {
        sendRequest(correlationId)
      } catch (e) {
        if (this.matterRequests.delete(correlationId)) {
          clearTimeout(timer)
          reject(e)
        }
      }
    })
  }

  /**
   * Install the single `matterEvent` listener on first use. Routes each
   * incoming event to the waiter parked under its correlation id.
   * Events whose correlation id is unknown (or whose `eventType` doesn't
   * match the parked request's expectation) are dropped — matches the
   * pre-fix per-listener filter behaviour.
   */
  private ensureMatterDispatcher(): void {
    if (this.matterDispatcherInstalled) {
      return
    }
    this.matterDispatcherInstalled = true
    this.homebridgeIpcService.on('matterEvent', (event: MatterEvent) => {
      if (!event?.correlationId) {
        // An older Homebridge sends some replies without the id: give it to the oldest request that accepts it
        for (const [id, waiter] of this.matterRequests) {
          if (waiter.eventType === event?.type && waiter.matchUncorrelated?.(event.data)) {
            this.matterRequests.delete(id)
            clearTimeout(waiter.timer)
            waiter.resolve(event.data)
            return
          }
        }
        return
      }
      const waiter = this.matterRequests.get(event.correlationId)
      if (!waiter) {
        return
      }
      if (event.type !== waiter.eventType) {
        return
      }
      this.matterRequests.delete(event.correlationId)
      clearTimeout(waiter.timer)
      waiter.resolve(event.data)
    })
  }

  /**
   * Follow the Homebridge process lifecycle (statuses come from core's
   * ServerStatus enum: 'pending' / 'ok' / 'down'). A restarted core comes
   * back with Matter monitoring off, so the one-shot must be cleared on
   * 'down' and re-armed on 'ok' — but only while sockets are connected;
   * with nobody watching, the next client connect re-arms it as normal.
   */
  private readonly onServerStatusUpdate = (data: { status?: string }): void => {
    if (data?.status === 'down') {
      this.resetMatterMonitoringState()
    } else if (data?.status === 'ok' && this.activeClients.size > 0 && !this.matterMonitoringStartPromise) {
      this.rearmMatterMonitoring()
    }
  }

  /**
   * Forget that Matter monitoring was ever started, so the next
   * ensureMatterMonitoringStarted call sends a fresh enable to core. The
   * update listener comes off the IPC bus too — re-arming installs a new
   * one, and leaving the old one attached would double up every event.
   */
  private resetMatterMonitoringState(): void {
    if (this.matterUpdateListener) {
      this.homebridgeIpcService.removeListener('matterEvent', this.matterUpdateListener)
      this.matterUpdateListener = null
    }
    this.matterMonitoringActive = false
    this.matterMonitoringStartPromise = null
  }

  /**
   * Re-arm Matter monitoring for the viewers already connected, then have
   * them re-fetch — the restarted core rebuilt its Matter state from
   * scratch, so this process's cached cluster values can't be trusted.
   */
  private rearmMatterMonitoring(): void {
    this.ensureMatterMonitoringStarted()
      .then(() => {
        // False when the start returned early (Matter unsupported or not
        // enabled) — nothing to reload in that case.
        if (!this.matterMonitoringActive) {
          return
        }
        for (const client of this.activeClients) {
          client.emit('matter-accessories-reload-required')
        }
      })
      .catch((error) => {
        this.logger.warn(`Failed to re-arm Matter monitoring after Homebridge restart: ${error.message}`)
      })
  }

  /**
   * Idempotently start Matter monitoring for the lifetime of this UI process.
   *
   * The actual start is one-shot: concurrent first-client connects all share
   * the same cached promise so we only send one `startMatterMonitoring` IPC
   * regardless of how many sockets arrive. If the start fails the cached
   * promise is cleared so a later client connect can retry — a transient
   * core-side hiccup shouldn't leave Matter monitoring permanently inactive
   * until the UI process restarts.
   */
  private async ensureMatterMonitoringStarted(): Promise<void> {
    if (this.matterMonitoringActive) {
      return
    }
    if (!this.matterMonitoringStartPromise) {
      const attempt = this.startMatterMonitoring().catch((error) => {
        this.logger.error('Failed to start Matter monitoring:', error)
        if (this.matterMonitoringStartPromise === attempt) {
          this.matterMonitoringStartPromise = null
        }
      })
      this.matterMonitoringStartPromise = attempt
    }
    return this.matterMonitoringStartPromise
  }

  /**
   * Start Matter monitoring via IPC.
   *
   * Gates the first `getMatterAccessories` on core's `monitoringStarted` ack
   * so we don't race core's Matter init (which would log
   * 'Matter monitoring not active'). The ack arrives via the shared
   * matterEvent dispatcher, which only routes events that echo back the
   * request's correlationId — so the wait is feature-flagged: against an
   * older Homebridge that doesn't echo, we fall back to flipping the active
   * flag synchronously (the pre-ack behaviour) rather than hanging on a
   * reply that will never be delivered.
   */
  private async startMatterMonitoring(): Promise<void> {
    // Skip if the running Homebridge version pre-dates Matter, or if the user
    // hasn't turned Matter on for any bridge. Without the latter check we'd
    // still fire startMatterMonitoring + getMatterAccessories every time the
    // accessories tab loads, producing timeout/retry/failed log spam.
    const featureFlags = this.configService.getFeatureFlags()
    if (!featureFlags.matterSupport || !this.configService.isMatterEnabled()) {
      return
    }

    this.logger.debug('Starting Matter accessory monitoring')

    // Install the matter event listener BEFORE sending the start request so
    // we don't miss any server-pushed accessoryUpdate/Added/Removed events
    // that core may emit immediately after monitoring becomes active. The
    // correlation-id dispatcher (which handles request/response events like
    // accessoriesData and the monitoring acks) is installed lazily by
    // waitForMatterEvent and runs alongside this listener on the same channel.
    const listener: (event: MatterEvent) => void = (event) => {
      switch (event.type) {
        case 'accessoryUpdate':
          this.handleMatterStateUpdate(event.data)
          break

        case 'accessoryAdded':
        case 'accessoryRemoved':
          this.logger.debug(`Matter accessory ${event.type}: ${event.data.uuid} - triggering reload`)
          // Trigger a reload of only Matter accessories for all connected clients
          for (const client of this.activeClients) {
            client.emit('matter-accessories-reload-required')
          }
          break
      }
    }
    this.matterUpdateListener = listener
    this.homebridgeIpcService.on('matterEvent', listener)

    try {
      if (featureFlags.matterMonitoringAck) {
        // Send with a correlationId and await core's ack before flipping the
        // flag — this is what closes the startup race.
        await this.waitForMatterEvent('monitoringStarted', (correlationId) => {
          this.homebridgeIpcService.sendMessage('startMatterMonitoring', { correlationId })
        })
      } else {
        // Older Homebridge doesn't echo correlationId on the ack, so the
        // dispatcher would drop it. Fall back to fire-and-forget and accept
        // the small startup-race window the ack would otherwise close.
        this.homebridgeIpcService.sendMessage('startMatterMonitoring')
      }

      this.matterMonitoringActive = true
      this.logger.debug('Matter monitoring started successfully')
    } catch (error) {
      // Tear the listener back down so a retry from ensureMatterMonitoringStarted
      // doesn't end up with two listeners attached for accessory updates.
      this.homebridgeIpcService.removeListener('matterEvent', listener)
      if (this.matterUpdateListener === listener) {
        this.matterUpdateListener = null
      }
      throw error
    }
  }

  /**
   * Load Matter accessories via IPC
   */
  private async loadMatterAccessories(): Promise<MatterService[]> {
    const featureFlags = this.configService.getFeatureFlags()
    if (!featureFlags.matterSupport || !this.configService.isMatterEnabled()) {
      return []
    }

    if (!this.matterMonitoringActive) {
      this.logger.warn('Matter monitoring not active, skipping accessory load')
      return []
    }

    try {
      // Request Matter accessories via IPC using unified Matter event channel
      const response = await this.waitForMatterEvent<MatterAccessoriesResponse>('accessoriesData', (correlationId) => {
        this.homebridgeIpcService.sendMessage('getMatterAccessories', { correlationId })
      })

      if (response.error) {
        throw new Error(response.error)
      }

      const accessories = response.accessories || []
      this.logger.debug(`Loaded ${accessories.length} Matter accessories from IPC`)

      // Transform to unified format with protocol marker
      const matterServices = accessories.flatMap((accessory: MatterAccessory) => {
        const services: MatterService[] = []

        // Main accessory
        services.push({
          ...this.transformMatterAccessory(accessory),
          protocol: 'matter',
        })

        // Parts (composed devices)
        if (accessory.parts) {
          for (const part of accessory.parts) {
            services.push({
              ...this.transformMatterAccessory(accessory, part),
              protocol: 'matter',
            })
          }
        }

        return services
      })

      this.logger.debug(`Transformed ${matterServices.length} Matter services (including parts)`)

      // Apply instanceBlacklist filtering to Matter accessories
      const filteredServices = matterServices.filter((s) => {
        if (this.isBridgeBlocked(s.instance.username)) {
          this.logger.debug(`Matter accessory '${s.displayName}' filtered by instanceBlacklist (bridge: ${s.instance.username})`)
          return false
        }
        return true
      })

      this.logger.debug(`${filteredServices.length} Matter services after blacklist filtering`)
      this.matterAccessories = filteredServices
      return filteredServices
    } catch (error) {
      this.logger.warn('Failed to load Matter accessories:', error)
      return []
    }
  }

  /**
   * Transform Matter accessory to unified service format
   */
  private transformMatterAccessory(accessory: MatterAccessory, part?: MatterAccessoryPart): MatterService {
    const targetClusters = part?.clusters || accessory.clusters
    const displayName = part
      ? matterPartName(accessory, part)
      : accessory.displayName
    const uniqueId = this.buildMatterUniqueId(accessory.uuid, part?.id)

    const deviceType = part?.deviceType || accessory.deviceType

    // Verify bridge.username is set for layout caching
    const bridgeUsername = accessory.bridge?.username || 'unknown'
    if (bridgeUsername === 'unknown') {
      this.logger.warn(`Matter accessory '${displayName}' (${uniqueId}) has no bridge.username - layout may not persist correctly`)
    }

    return {
      uniqueId,
      uuid: accessory.uuid,
      serviceName: displayName,
      displayName,
      deviceType,
      clusters: targetClusters,
      partId: part?.id,
      protocol: 'matter',
      instance: {
        name: accessory.bridge?.name || 'Matter Bridge',
        username: bridgeUsername,
      },
      accessoryInformation: {
        'Name': displayName,
        'Manufacturer': accessory.manufacturer || 'Unknown',
        'Model': accessory.model || deviceType,
        'Serial Number': accessory.serialNumber || accessory.uuid,
        'Firmware Revision': accessory.firmwareRevision || '1.0.0',
      },
      // Additional Matter info
      bridge: accessory.bridge,
      plugin: accessory.plugin,
      platform: accessory.platform,
      commissioned: accessory.commissioned,
      fabricCount: accessory.fabricCount,
      fabrics: accessory.fabrics,
      // Aid/iid placeholders (not used for Matter but required by some UI code)
      aid: 0,
      iid: 0,
    }
  }

  /**
   * Whether a bridge is hidden from accessory control by `instanceBlacklist`. Shared by the list, read and control
   * paths of Matter accessories so they cannot disagree
   * @param username - the bridge username
   */
  private isBridgeBlocked(username?: string): boolean {
    if (!username) {
      return false
    }
    const blacklist = this.configService.ui.accessoryControl?.instanceBlacklist || []
    return blacklist.some(b => typeof b === 'string' && b.toLowerCase() === username.toLowerCase())
  }

  /**
   * Handle Matter state updates from IPC
   */
  private handleMatterStateUpdate(data: MatterStateUpdate): void {
    const uniqueId = this.buildMatterUniqueId(data.uuid, data.partId)

    const service = this.matterAccessories.find(s => s.uniqueId === uniqueId)
    if (!service) {
      return
    }

    // Update cluster state
    service.clusters[data.cluster] = {
      ...service.clusters[data.cluster],
      ...data.state,
    }

    // Notify all connected clients
    for (const client of this.activeClients) {
      client.emit('accessories-data', [service])
    }
  }

  /**
   * Handle Matter accessory control commands
   */
  private async handleMatterControl(client: Socket, control: {
    uniqueId: string
    cluster: string
    attributes: Record<string, unknown>
  }): Promise<void> {
    try {
      const { uuid, partId } = this.parseMatterUniqueId(control.uniqueId)

      // Find the accessory in the cache to get the bridge username. By the full id: the parts of a composed
      // device share its uuid, and the uuid alone finds the main accessory, whose tile would then be changed
      const accessory = this.matterAccessories.find(acc => acc.uniqueId === control.uniqueId)
      const bridgeUsername = accessory?.bridge?.username

      // Control only the accessories in the list, and always name their bridge
      if (!accessory || !bridgeUsername || this.isBridgeBlocked(bridgeUsername)) {
        client.emit('accessory-control-failure', 'Accessory not found')
        return
      }

      // Send control command via IPC using unified Matter event channel. Sent once, with no retry: a reply that
      // comes late does not mean the command was lost, and a second send would carry it out twice
      const response = await this.attemptMatterEvent<MatterControlResponse>('accessoryControlResponse', (correlationId) => {
        this.homebridgeIpcService.sendMessage('matterAccessoryControl', {
          uuid,
          cluster: control.cluster,
          attributes: control.attributes,
          bridgeUsername,
          partId,
          correlationId,
        })
      }, 10000)

      if (!response.success) {
        client.emit('accessory-control-failure', response.error || 'Matter control failed')
        return
      }

      // Update local cluster state and notify all clients, mirroring handleMatterStateUpdate
      if (accessory?.clusters?.[control.cluster]) {
        accessory.clusters[control.cluster] = {
          ...accessory.clusters[control.cluster],
          ...control.attributes,
        }

        for (const c of this.activeClients) {
          c.emit('accessories-data', [accessory])
        }
      }
    } catch (error) {
      this.logger.error('Matter control failed:', error)
      client.emit('accessory-control-failure', error.message || 'Matter control failed')
    }
  }
}
