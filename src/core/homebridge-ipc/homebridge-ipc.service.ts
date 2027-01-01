/* global NodeJS */
import type { ChildProcess } from 'node:child_process'

import { EventEmitter } from 'node:events'

import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common'

import { ConfigService } from '../config/config.service.js'
import { Logger } from '../logger/logger.service.js'

@Injectable()
export class HomebridgeIpcService extends EventEmitter {
  private homebridge: ChildProcess
  private attachedProcesses = 0
  // Tracks the active SIGKILL fallback timer so rapid restart() calls
  // don't stack independent timers and don't pile new `once('close')`
  // listeners onto the same ChildProcess.
  private pendingShutdownTimer: NodeJS.Timeout | null = null

  private permittedEvents = [
    'childBridgeMetadataResponse',
    'childBridgeStatusUpdate',
    'serverStatusUpdate',
    'matterEvent',
  ]

  constructor(
    @Inject(Logger) private readonly logger: Logger,
    @Inject(ConfigService) private readonly configService: ConfigService,
  ) {
    super()
  }

  /**
   * How many Homebridge processes have been attached since the UI started.
   * Homebridge reads config.json as it starts...a count that has moved means
   * the file has been read again.
   */
  public get processCount(): number {
    return this.attachedProcesses
  }

  /**
   * Set the current homebridge process.
   * This method is called from hb-service.
   */
  public setHomebridgeProcess(process: ChildProcess) {
    this.homebridge = process
    this.attachedProcesses += 1
    // Drop any stale pending-shutdown timer belonging to the previous
    // process — otherwise the next restartHomebridge() call would be a
    // no-op and the new process would never get SIGTERM.
    if (this.pendingShutdownTimer) {
      clearTimeout(this.pendingShutdownTimer)
      this.pendingShutdownTimer = null
    }

    this.homebridge.setMaxListeners(this.homebridge.getMaxListeners() + 2)

    // Any plugin in the Homebridge process can call process.send(). This listener runs outside any request, so a
    // throw here (a `null` message, or a listener that trips over odd data) would end the whole UI process.
    this.homebridge.on('message', (message: unknown) => {
      if (!message || typeof message !== 'object' || typeof (message as { id?: unknown }).id !== 'string') {
        return
      }
      const { id, data } = message as { id: string, data: unknown }
      if (!this.permittedEvents.includes(id)) {
        return
      }
      try {
        this.emit(id, data)
      } catch (e) {
        this.logger.error(`Failed to handle the ${id} message from Homebridge: ${e?.message ?? e}.`)
      }
    })

    this.homebridge.on('close', () => {
      this.emit('serverStatusUpdate', { status: 'down' })
    })
  }

  /**
   * Set the current homebridge version, and optionally the module path it was
   * launched from so the UI can tell which install is really running
   */
  public setHomebridgeVersion(version: string, modulePath?: string) {
    this.configService.homebridgeVersion = version
    if (modulePath) {
      this.configService.runningHomebridgeModulePath = modulePath
    }
  }

  /**
   * Send a data request to homebridge and wait for the reply
   */
  public async requestResponse(requestEvent: string, responseEvent: string) {
    return new Promise((resolve, reject) => {
      const actionTimeout = setTimeout(() => {
        // eslint-disable-next-line ts/no-use-before-define
        this.removeListener(responseEvent, listener)
        this.setMaxListeners(this.getMaxListeners() - 1)
        reject(new Error('The Homebridge service did not respond'))
      }, 3000)

      const listener = (data: any) => {
        clearTimeout(actionTimeout)
        this.setMaxListeners(this.getMaxListeners() - 1)
        resolve(data)
      }

      this.setMaxListeners(this.getMaxListeners() + 1)
      this.once(responseEvent, listener)
      try {
        this.sendMessage(requestEvent)
      } catch (e) {
        // Without this cleanup the once-listener and timer would sit on
        // the bus for 3 s and a later caller of `requestResponse` (or
        // any handler that happened to emit `responseEvent` with stale
        // data) would have its reply consumed by us instead.
        clearTimeout(actionTimeout)
        this.removeListener(responseEvent, listener)
        this.setMaxListeners(this.getMaxListeners() - 1)
        reject(e)
      }
    })
  }

  /**
   * Send a message to the homebridge child process
   */
  public sendMessage(type: string, data?: unknown) {
    if (this.homebridge && this.homebridge.connected) {
      this.homebridge.send({ id: type, data })
    } else {
      throw new ServiceUnavailableException('The Homebridge Service Is Unavailable')
    }
  }

  /**
   * Restarts the main bridge process and any child bridges.
   * @returns whether a restart is actually under way - false means no
   * Homebridge process is attached, so nothing was (or will be) restarted.
   * Callers that record an outcome (Update All's journal) rely on this;
   * the fire-and-forget callers ignore it.
   */
  public restartHomebridge(): boolean {
    if (!this.homebridge) {
      this.logger.error('Cannot restart Homebridge - no Homebridge process is attached.')
      return false
    }
    // If a previous restart is still in flight, don't issue another
    // SIGTERM + stack another SIGKILL timer + another `once('close')`
    // listener — rapid clicks would otherwise trip MaxListenersExceeded
    // warnings and slow the actual shutdown. A restart IS happening, which
    // is what the caller wanted, so this still reports true.
    if (this.pendingShutdownTimer) {
      return true
    }

    this.logger.log('Sending SIGTERM to Homebridge...')
    if (!this.homebridge.kill('SIGTERM')) {
      this.logger.error('Failed to deliver SIGTERM to Homebridge — process may already be gone or kill() was refused.')
    }

    this.pendingShutdownTimer = setTimeout(() => {
      try {
        this.logger.warn('Sending SIGKILL to Homebridge...')
        if (!this.homebridge.kill('SIGKILL')) {
          this.logger.error('Failed to deliver SIGKILL to Homebridge — process may already be gone or kill() was refused.')
          this.emit('serverStatusUpdate', { status: 'killFailed' })
        }
      } catch (e: any) {
        this.logger.error(`Failed to deliver SIGKILL to Homebridge: ${e.message}.`)
        this.emit('serverStatusUpdate', { status: 'killFailed' })
      } finally {
        this.pendingShutdownTimer = null
      }
    }, 7000)

    this.homebridge.once('close', () => {
      if (this.pendingShutdownTimer) {
        clearTimeout(this.pendingShutdownTimer)
        this.pendingShutdownTimer = null
      }
    })
    return true
  }

  /**
   * Restarts and resolves once homebridge is stopped.
   */
  public async restartAndWaitForClose(): Promise<boolean> {
    if (!this.homebridge || !this.homebridge.connected) {
      return true
    } else {
      return new Promise((resolve) => {
        this.homebridge.once('close', () => {
          resolve(true)
        })
        this.restartHomebridge()
      })
    }
  }

  /**
   * Send a SIGKILL to the homebridge process. Returns whether the signal
   * was actually delivered — `kill()` returns false when the process has
   * already exited or when the host refused delivery (no permission,
   * wrong PID). Callers that chain into a self-kill (`postBackupRestore
   * Restart`) need to bail out on `false` so they don't take the UI down
   * while Homebridge keeps running on the old, pre-restore config.
   */
  public async killHomebridge(): Promise<boolean> {
    if (!this.homebridge) {
      return false
    }
    this.logger.log('Sending SIGKILL to Homebridge...')
    const delivered = this.homebridge.kill('SIGKILL')
    if (!delivered) {
      this.logger.error('Failed to deliver SIGKILL to Homebridge — process may already be gone or kill() was refused.')
      this.emit('serverStatusUpdate', { status: 'killFailed' })
    }
    return delivered
  }
}
