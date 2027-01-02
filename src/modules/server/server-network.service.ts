import type { NetworkInterfaceData } from 'systeminformation/common/types'

import type { ResolvedBindEntry } from '../../core/bridge-bind.js'
import type { AccessoryConfig, HomebridgeConfig, PlatformConfig } from '../../core/config/config.interfaces.js'
import type { NetworkOverviewEntry } from '../../core/matter/matter.interfaces.js'

import { randomInt } from 'node:crypto'
import { join } from 'node:path'

import {
  BadRequestException,
  Inject,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common'
import { pathExists, readJson } from 'fs-extra/esm'
import NodeCache from 'node-cache'
import { networkInterfaces } from 'systeminformation'
import { check as tcpCheck } from 'tcp-port-used'

import { resolveBindEntries } from '../../core/bridge-bind.js'
import { ConfigService } from '../../core/config/config.service.js'
import { Logger } from '../../core/logger/logger.service.js'
import {
  RE_COLON,
} from '../../core/regex.constants.js'
import { ConfigEditorService } from '../config-editor/config-editor.service.js'
import { HomebridgeMdnsSettingDto } from './server.dto.js'

/**
 * A port from config.json as a number, or undefined if it is not a usable port.
 * Ports are sometimes written as text ("51826"); counting those as taken is the
 * safe side, as offering one again could put two bridges on the same port.
 */
function toPortNumber(value: unknown): number | undefined {
  const port = typeof value === 'string' && value.trim() !== ''
    ? Number(value)
    : value
  return typeof port === 'number' && Number.isInteger(port) && port > 0 && port <= 65535
    ? port
    : undefined
}

const CHILD_BRIDGE_PORT_MIN = 30000
const CHILD_BRIDGE_PORT_MAX = 60000

/**
 * The network and port settings of Homebridge: the network interfaces, mDNS, the ports of the bridges and the port ranges.
 */
@Injectable()
export class ServerNetworkService {
  private serverServiceCache = new NodeCache({ stdTTL: 300 })

  constructor(
    @Inject(ConfigService) private readonly configService: ConfigService,
    @Inject(ConfigEditorService) private readonly configEditorService: ConfigEditorService,
    @Inject(Logger) private readonly logger: Logger,
  ) {}

  /**
   * Returns a list of network adapters on the current host
   */
  public async getSystemNetworkInterfaces(): Promise<NetworkInterfaceData[]> {
    const fromCache: NetworkInterfaceData[] | undefined = this.serverServiceCache.get('network-interfaces')

    const interfaces = fromCache || (await networkInterfaces()).filter((adapter: any) => {
      return !adapter.internal
        && (adapter.ip4 || (adapter.ip6))
    })

    if (!fromCache) {
      this.serverServiceCache.set('network-interfaces', interfaces)
    }

    return interfaces
  }

  /**
   * Returns a list of network adapters the bridge is currently configured to listen on
   */
  public async getHomebridgeNetworkInterfaces() {
    const config = await this.configEditorService.getConfigFile()

    if (!config.bridge?.bind) {
      return []
    }

    if (Array.isArray(config.bridge?.bind)) {
      return config.bridge.bind
    }

    if (typeof config.bridge?.bind === 'string') {
      return [config.bridge.bind]
    }

    return []
  }

  /**
   * Returns the `bridge.bind` entries, each with the network adapter it stands for on this host.
   * An entry may be an IP address instead of an adapter name: Homebridge then uses the adapter
   * that owns the address when it starts, so the UI has to look the address up the same way.
   */
  public async getHomebridgeNetworkInterfacesResolved(): Promise<ResolvedBindEntry[]> {
    return resolveBindEntries(await this.getHomebridgeNetworkInterfaces())
  }

  /**
   * Return the current setting for the config.bridge.advertiser value
   */
  public async getHomebridgeMdnsSetting(): Promise<HomebridgeMdnsSettingDto> {
    const config = await this.configEditorService.getConfigFile()

    if (!config.bridge.advertiser) {
      config.bridge.advertiser = 'bonjour-hap'
    }

    return {
      advertiser: config.bridge.advertiser,
    }
  }

  /**
   * Return the current setting for the config.bridge.advertiser value
   */
  public async setHomebridgeMdnsSetting(setting: HomebridgeMdnsSettingDto) {
    const config = await this.configEditorService.getConfigFile()

    config.bridge.advertiser = setting.advertiser

    await this.configEditorService.updateConfigFile(config)
  }

  /**
   * Set the bridge interfaces
   */
  public async setHomebridgeNetworkInterfaces(adapters: string[]) {
    const config = await this.configEditorService.getConfigFile()

    if (!config.bridge) {
      config.bridge = {} as HomebridgeConfig['bridge']
    }

    if (!adapters.length) {
      delete config.bridge.bind
    } else {
      config.bridge.bind = adapters
    }

    await this.configEditorService.updateConfigFile(config)
  }

  /**
   * Generate an unused HAP port for a child bridge and return it
   * The port is picked from 30000-60000, outside the configured `ports` range, because Homebridge hands
   * that range to external accessories without checking which ports child bridges already use.
   * Ports already written in config.json (main bridge, child bridges, UI) are skipped too.
   * @returns Object containing an available port number
   * @throws InternalServerErrorException if no ports are available
   */
  public async lookupUnusedPort(): Promise<{ port: number }> {
    const config = await this.configEditorService.getConfigFile()
    const externalPortRange = this.getExternalAccessoryPortRange(config)
    const configuredPorts = this.collectConfiguredHapPorts(config)

    const candidates: number[] = []
    for (let port = CHILD_BRIDGE_PORT_MIN; port <= CHILD_BRIDGE_PORT_MAX; port += 1) {
      const isInExternalRange = externalPortRange && port >= externalPortRange.start && port <= externalPortRange.end
      if (!isInExternalRange && !configuredPorts.has(port)) {
        candidates.push(port)
      }
    }

    // Start at a random candidate, so two bridges enabled before either is saved are unlikely to get the same port
    const offset = candidates.length > 0
      ? randomInt(candidates.length)
      : 0
    for (let i = 0; i < candidates.length; i += 1) {
      const port = candidates[(offset + i) % candidates.length]
      if (!await tcpCheck(port)) {
        return { port }
      }
    }

    const excludedRange = externalPortRange
      ? ` outside the ports range (${externalPortRange.start}-${externalPortRange.end})`
      : ''
    throw new InternalServerErrorException(`No available child bridge ports in ${CHILD_BRIDGE_PORT_MIN}-${CHILD_BRIDGE_PORT_MAX}${excludedRange}`)
  }

  /**
   * Return the `ports` range that Homebridge uses for external accessories, or undefined if Homebridge would ignore it
   * Homebridge ignores `ports` when `start` or `end` is missing, or when start > end
   */
  private getExternalAccessoryPortRange(config: HomebridgeConfig): { start: number, end: number } | undefined {
    const start = config.ports?.start
    const end = config.ports?.end
    if (typeof start !== 'number' || typeof end !== 'number' || !Number.isInteger(start) || !Number.isInteger(end) || start > end) {
      return undefined
    }

    return { start, end }
  }

  /**
   * Collect the HAP ports already written in config.json: the main bridge, every child bridge and the UI
   */
  private collectConfiguredHapPorts(config: HomebridgeConfig): Set<number> {
    const uiConfig = config.platforms?.find(x => x.platform === 'config')
    const blocks = [
      ...(config.accessories || []),
      ...(config.platforms || []),
    ] as (AccessoryConfig | PlatformConfig)[]

    const ports = [
      config.bridge?.port,
      uiConfig?.port || this.configService.ui.port,
      ...blocks.map(block => block._bridge?.port),
    ]

    return new Set(ports.map(toPortNumber).filter((port): port is number => port !== undefined))
  }

  /**
   * Generate a random, unused port from the Matter port range (5530-5541) and return it
   * Checks existing Matter port usage in config.json and verifies port availability
   * @returns Object containing an available port number
   * @throws InternalServerErrorException if no ports are available in the range
   */
  public async lookupUnusedMatterPort(): Promise<{ port: number }> {
    const config = await this.configEditorService.getConfigFile()
    const min = config.matterPorts?.start ?? 5530
    const max = config.matterPorts?.end ?? 5541

    // Matter ports already in config.json. Homebridge skips these when it hands
    // out Matter ports to external accessories, so the range itself is safe to
    // pick from - unlike the HAP `ports` range (see lookupUnusedPort)
    const usedMatterPorts = new Set<number>()
    const mainBridgeMatterPort = toPortNumber(config.bridge?.matter?.port)
    if (mainBridgeMatterPort !== undefined) {
      usedMatterPorts.add(mainBridgeMatterPort)
    }

    // Check child bridges
    for (const block of [
      ...(config.accessories || []),
      ...(config.platforms || []),
    ] as (AccessoryConfig | PlatformConfig)[]) {
      const port = toPortNumber(block._bridge?.matter?.port)
      if (port !== undefined) {
        // Only count Matter ports from platform-based plugins (not accessory-based)
        if ('accessory' in block) {
          this.logger.warn(`Found Matter configuration on accessory-based plugin block, skipping port ${port}`)
          continue
        }
        usedMatterPorts.add(port)
      }
    }

    // A matterPorts range that overlaps the HAP ports would otherwise hand out
    // a port a bridge or the UI already listens on
    const configuredHapPorts = this.collectConfiguredHapPorts(config)

    const candidates: number[] = []
    for (let port = min; port <= max; port += 1) {
      if (!usedMatterPorts.has(port) && !configuredHapPorts.has(port)) {
        candidates.push(port)
      }
    }

    // Start at a random candidate, so two bridges enabled before either is saved are unlikely to get the same port
    const offset = candidates.length > 0
      ? randomInt(candidates.length)
      : 0
    for (let i = 0; i < candidates.length; i += 1) {
      const port = candidates[(offset + i) % candidates.length]
      if (!await tcpCheck(port)) {
        return { port }
      }
    }

    throw new InternalServerErrorException(`No available ports in the Matter port range (${min}-${max})`)
  }

  /**
   * Get the Homebridge port
   */
  public async getHomebridgePort(): Promise<{ port: number }> {
    const config = await this.configEditorService.getConfigFile()

    return { port: config.bridge.port }
  }

  /**
   * Get the usable ports
   */
  public async getUsablePorts(): Promise<{ start?: number, end?: number }> {
    const config = await this.configEditorService.getConfigFile()

    // config.ports may not exist
    let start: number | undefined
    let end: number | undefined

    if (config.ports && typeof config.ports === 'object') {
      if (config.ports.start) {
        start = config.ports.start
      }
      if (config.ports.end) {
        end = config.ports.end
      }
    }

    return { start, end }
  }

  /**
   * Set the Homebridge port
   */
  public async setHomebridgePort(port: number): Promise<void> {
    // Validate port is between 1 and 65535
    if (!port || typeof port !== 'number' || !Number.isInteger(port) || port < 1025 || port > 65533) {
      throw new BadRequestException('Invalid port number')
    }

    const config = await this.configEditorService.getConfigFile()

    config.bridge.port = port

    await this.configEditorService.updateConfigFile(config)
  }

  /**
   * Set the usable ports in the config file
   */
  public async setUsablePorts(value: { start?: number | null, end?: number | null }) {
    // 1. Get the current config
    let config = await this.configEditorService.getConfigFile()

    // 2. Validate the input
    if (value.start === null) {
      delete value.start
    }
    if (value.end === null) {
      delete value.end
    }

    if ('start' in value && (typeof value.start !== 'number' || value.start < 1025 || value.start > 65533)) {
      throw new BadRequestException('Port start must be a number between 1025 and 65533.')
    }
    if ('end' in value && (typeof value.end !== 'number' || value.end < 1025 || value.end > 65533)) {
      throw new BadRequestException('Port end must be a number between 1025 and 65533.')
    }
    if (typeof value.start === 'number' && typeof value.end === 'number' && value.start >= value.end) {
      throw new BadRequestException('Ports start must be less than end.')
    }
    if (typeof value.start === 'number' && !('end' in value) && config.ports?.end && value.start >= config.ports.end) {
      throw new BadRequestException('Ports start must be less than end.')
    }
    if (typeof value.end === 'number' && !('start' in value) && config.ports?.start && config.ports.start >= value.end) {
      throw new BadRequestException('Ports start must be less than end.')
    }

    // 3. Update the config with the new ports
    // Remove ports if neither start nor end is specified
    if (!value.start && !value.end) {
      delete config.ports
    } else {
      config.ports = {}
      if (value.start) {
        config.ports.start = value.start
      }
      if (value.end) {
        config.ports.end = value.end
      }
    }

    // 4. Bring the ports object to the front of the config, after the bridge object
    const { bridge, ports, ...rest } = config
    config = ports
      ? { bridge, ports, ...rest }
      : { bridge, ...rest }

    // 5. Save the config file
    await this.configEditorService.updateConfigFile(config)
  }

  /**
   * Get a unified network overview of all port assignments, Matter diagnostics, and detect conflicts
   */
  public async getNetworkOverview(): Promise<{ entries: NetworkOverviewEntry[], conflicts: string[] }> {
    const config = await this.configEditorService.getConfigFile()
    const entries: NetworkOverviewEntry[] = []
    const portMap = new Map<number, string[]>()
    const matterDir = join(this.configService.storagePath, 'matter')

    const trackPort = (port: number, label: string, protocol: string) => {
      if (!port) {
        return
      }
      let users = portMap.get(port)
      if (!users) {
        users = []
        portMap.set(port, users)
      }
      users.push(`${label} (${protocol})`)
    }

    const readMatterDiagnostics = async (username: string): Promise<{ commissioned: boolean, deviceCount: number }> => {
      const deviceId = username.replace(RE_COLON, '').toUpperCase()
      let commissioned = false
      let deviceCount = 0

      if (await pathExists(matterDir)) {
        const commissioningPath = join(matterDir, deviceId, 'commissioning.json')
        if (await pathExists(commissioningPath)) {
          try {
            const info = await readJson(commissioningPath)
            commissioned = info.commissioned || false
          } catch {
            // Corrupted file, default to false
          }
        }

        const accessoriesPath = join(matterDir, deviceId, 'accessories.json')
        if (await pathExists(accessoriesPath)) {
          try {
            const accessories = await readJson(accessoriesPath)
            deviceCount = Array.isArray(accessories)
              ? accessories.length
              : 0
          } catch {
            // Corrupted file, default to 0
          }
        }
      }

      return { commissioned, deviceCount }
    }

    // Main bridge
    const mainBridgeName = config.bridge.name || 'Homebridge'
    const mainEntry: NetworkOverviewEntry = {
      service: 'Homebridge',
      port: config.bridge.port,
      protocol: 'HAP',
      bridge: mainBridgeName,
      status: 'ok',
    }
    trackPort(config.bridge.port, mainBridgeName, 'HAP')

    if (config.bridge.matter?.port) {
      mainEntry.matterPort = config.bridge.matter.port
      trackPort(config.bridge.matter.port, mainBridgeName, 'Matter')
      const diag = await readMatterDiagnostics(config.bridge.username)
      mainEntry.commissioned = diag.commissioned
      mainEntry.deviceCount = diag.deviceCount
    }
    entries.push(mainEntry)

    // Child bridges
    for (const block of [
      ...(config.accessories || []),
      ...(config.platforms || []),
    ] as (AccessoryConfig | PlatformConfig)[]) {
      if (block._bridge) {
        const bridgeName = block._bridge.name || block.name || ('platform' in block
          ? block.platform
          : block.accessory)
        const entry: NetworkOverviewEntry = {
          service: bridgeName,
          port: block._bridge.port || 0,
          protocol: 'HAP',
          bridge: bridgeName,
          status: 'ok',
        }
        if (block._bridge.port) {
          trackPort(block._bridge.port, bridgeName, 'HAP')
        }

        if (block._bridge.matter?.port && !('accessory' in block)) {
          entry.matterPort = block._bridge.matter.port
          trackPort(block._bridge.matter.port, bridgeName, 'Matter')
          const diag = await readMatterDiagnostics(block._bridge.username)
          entry.commissioned = diag.commissioned
          entry.deviceCount = diag.deviceCount
        }
        entries.push(entry)
      }
    }

    // UI port
    const uiConfig = config.platforms?.find(x => x.platform === 'config')
    const uiPort = uiConfig?.port || this.configService.ui.port
    entries.push({
      service: 'Config UI',
      port: uiPort,
      protocol: 'UI',
      bridge: 'UI',
      status: 'ok',
    })
    trackPort(uiPort, 'UI', 'UI')

    // Detect conflicts
    const conflicts: string[] = []
    for (const [port, services] of portMap) {
      if (services.length > 1) {
        conflicts.push(`Port ${port} is used by: ${services.join(', ')}`)
      }
    }

    // Mark conflicting ports
    for (const entry of entries) {
      if ((portMap.get(entry.port)?.length ?? 0) > 1) {
        entry.status = 'conflict'
      }
      if (entry.matterPort && (portMap.get(entry.matterPort)?.length ?? 0) > 1) {
        entry.status = 'conflict'
      }
    }

    return { entries, conflicts }
  }
}
