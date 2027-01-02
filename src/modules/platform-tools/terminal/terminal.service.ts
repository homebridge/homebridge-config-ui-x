import type { IPty } from '@homebridge/node-pty-prebuilt-multiarch'

import type { TermSize, WsEventEmitter } from './terminal.interfaces.js'

import os from 'node:os'
import process from 'node:process'

import { Inject, Injectable } from '@nestjs/common'
import { pathExists } from 'fs-extra/esm'

import { ConfigService } from '../../../core/config/config.service.js'
import { Logger } from '../../../core/logger/logger.service.js'
import { NodePtyService } from '../../../core/node-pty/node-pty.service.js'

@Injectable()
export class TerminalService {
  private static persistentTerminal: IPty | null = null
  private static connectedClients: Set<WsEventEmitter> = new Set()
  // Ends the shell a socket started (non-persistent mode), if it has one
  private sessionEnders = new WeakMap<WsEventEmitter, () => void>()
  private static dataListenerAttached = false
  private static terminalBuffer: string = ''
  private static persistentAptHintInjected = false
  private instanceId: string

  constructor(
    @Inject(ConfigService) private readonly configService: ConfigService,
    @Inject(Logger) private readonly logger: Logger,
    @Inject(NodePtyService) private readonly nodePtyService: NodePtyService,
  ) {
    this.instanceId = Math.random().toString(36).substring(2, 11)
    this.logger.debug(`TerminalService instance created: ${this.instanceId}`)
  }

  private shouldInjectAptPackageCommandHint(): boolean {
    return this.configService.runningInPackageMode && !this.configService.runningInSynologyPackage
  }

  private getAptPackageCommandHintLine(): string {
    return '\x1B[37mUpdate Homebridge APT package: \x1B[92mhb-service update-homebridge\x1B[0m\r\n'
  }

  private injectAptHintBeforeNodeUpdateLine(data: string): string {
    if (!data.includes('Update Node.js:')) {
      return data
    }

    return data.replace('Update Node.js:', `${this.getAptPackageCommandHintLine()}Update Node.js:`)
  }

  /**
   * Get the preferred shell for the current platform
   */
  private async getPreferredShell(): Promise<'/bin/zsh' | '/bin/bash' | '/bin/sh'> {
    // On macOS, prefer zsh if available
    if (os.platform() === 'darwin' && await pathExists('/bin/zsh')) {
      return '/bin/zsh'
    }

    // Fallback to bash if available, otherwise sh
    return await pathExists('/bin/bash')
      ? '/bin/bash'
      : '/bin/sh'
  }

  /**
   * Create a new terminal session
   * @param client
   * @param size
   */
  async startSession(client: WsEventEmitter, size: TermSize) {
    // If terminal is not enabled, disconnect the client
    if (!this.configService.enableTerminalAccess) {
      this.logger.warn('Terminal is not enabled, disconnecting client...')
      client.disconnect()
      return
    }

    // Check if terminal persistence is enabled
    const terminalPersistence = Boolean(this.configService.ui.terminal?.persistence)

    if (terminalPersistence) {
      return this.attachToPersistentTerminal(client, size)
    } else {
      return this.createNewTerminal(client, size)
    }
  }

  private async createNewTerminal(client: WsEventEmitter, size: TermSize) {
    this.logger.debug('Starting new terminal session.')

    // Per-session closure flag. This service is a singleton serving every
    // client, so a shared instance-level `ending` let one client's disconnect
    // suppress the process-exit notification for every other client's shell.
    // (The log service fixed the identical pattern the same way.)
    let ending = false

    // Get the preferred shell for the current platform
    const shell = await this.getPreferredShell()

    // A socket asking again ends its first shell: two shells on one socket both got every keystroke. Done after
    // the await, with nothing awaited from here to where this shell is recorded, so two asks close together
    // can not both miss each other
    this.sessionEnders.get(client)?.()

    // Spawn a new shell
    const term = this.nodePtyService.spawn(shell, [], {
      name: 'xterm-color',
      cols: size.cols,
      rows: size.rows,
      cwd: this.configService.storagePath,
      env: process.env,
    })

    let aptHintInjected = false

    // Write to the client
    term.onData((data) => {
      let output = data

      if (!aptHintInjected && this.shouldInjectAptPackageCommandHint()) {
        const injectedOutput = this.injectAptHintBeforeNodeUpdateLine(data)
        aptHintInjected = injectedOutput !== data
        output = injectedOutput
      }

      client.emit('stdout', output)
    })

    // Let the client know when the session ends
    term.onExit((exitInfo: { exitCode: number, signal?: number }) => {
      try {
        if (!ending) {
          client.emit('process-exit', exitInfo.exitCode)
        }
      } catch (e) {
        // The client socket probably closed
      }
    })

    // Write input to the terminal
    // Only text: node-pty throws for anything else, and a throw in a socket listener ends the whole UI process
    client.on('stdin', (data) => {
      if (typeof data === 'string') {
        term.write(data)
      }
    })

    // capture resize events
    client.on('resize', (resize: TermSize) => {
      try {
        term.resize(resize.cols, resize.rows)
      } catch {
        // The terminal has probably already exited
      }
    })

    // cleanup on disconnect
    const onEnd = () => {
      ending = true

      client.removeAllListeners('stdin')
      client.removeAllListeners('resize')
      // Take off only this session's own handlers. The socket has other 'disconnect' handlers (the gateway's, and the
      // one that forgets a closed socket), and removing every handler would remove those too
      client.off('end', onEnd)
      client.off('disconnect', onEnd)

      try {
        this.logger.debug('Terminal session ended.')
        term.kill()
      } catch {
        // The terminal has probably already exited
      }
    }

    client.on('end', onEnd)
    client.on('disconnect', onEnd)
    this.sessionEnders.set(client, () => {
      this.sessionEnders.delete(client)
      onEnd()
    })
  }

  private async attachToPersistentTerminal(client: WsEventEmitter, size: TermSize) {
    this.logger.debug(`[${this.instanceId}] attachToPersistentTerminal called`)

    // If we don't have a persistent terminal, create one
    if (!TerminalService.persistentTerminal) {
      this.logger.debug(`[${this.instanceId}] Creating new persistent terminal session.`)

      const shell = await this.getPreferredShell()

      TerminalService.persistentTerminal = this.nodePtyService.spawn(shell, [], {
        name: 'xterm-color',
        cols: size.cols,
        rows: size.rows,
        cwd: this.configService.storagePath,
        env: process.env,
      })
      TerminalService.persistentAptHintInjected = false

      // Set up the SINGLE data listener that routes to current client
      if (!TerminalService.dataListenerAttached) {
        this.logger.debug(`[${this.instanceId}] Attaching data listener`)
        TerminalService.persistentTerminal.onData((data) => {
          try {
            let output = data

            if (!TerminalService.persistentAptHintInjected && this.shouldInjectAptPackageCommandHint()) {
              const injectedOutput = this.injectAptHintBeforeNodeUpdateLine(data)
              TerminalService.persistentAptHintInjected = injectedOutput !== data
              output = injectedOutput
            }

            // Add to buffer for future clients
            TerminalService.terminalBuffer += output

            // Keep buffer size reasonable (configurable)
            const maxBufferSize = this.configService.ui.terminal?.bufferSize || globalThis.terminal.bufferSize
            if (TerminalService.terminalBuffer.length > maxBufferSize) {
              TerminalService.terminalBuffer = TerminalService.terminalBuffer.slice(-maxBufferSize)
            }

            if (TerminalService.connectedClients.size > 0) {
              TerminalService.connectedClients.forEach((client) => {
                try {
                  client.emit('stdout', output)
                } catch (e) {
                  this.logger.error(`[${this.instanceId}] Error sending output to a client: ${e}`)
                  // Remove client if it's no longer valid
                  TerminalService.connectedClients.delete(client)
                }
              })
            }
          } catch (e) {
            this.logger.error(`[${this.instanceId}] Error sending output to client: ${e}`)
          }
        })
        TerminalService.dataListenerAttached = true
      }

      // Handle terminal exit
      TerminalService.persistentTerminal.onExit((exitInfo: { exitCode: number, signal?: number }) => {
        this.logger.debug(`[${this.instanceId}] Persistent terminal exited.`)

        // Notify all connected clients that the process has exited
        TerminalService.connectedClients.forEach((client) => {
          try {
            client.emit('process-exit', exitInfo.exitCode)
          } catch (e) {
            // Client socket probably closed, remove it
            TerminalService.connectedClients.delete(client)
          }
        })

        TerminalService.persistentTerminal = null
        TerminalService.connectedClients.clear()
        TerminalService.dataListenerAttached = false
        TerminalService.terminalBuffer = ''
        TerminalService.persistentAptHintInjected = false
      })
    } else {
      this.logger.debug(`[${this.instanceId}] Attaching to existing persistent terminal.`)
      // Resize to match current client
      try {
        TerminalService.persistentTerminal.resize(size.cols, size.rows)
      } catch {
        // The terminal has probably already exited
      }
    }

    // Clean up any existing listeners on this client before adding new ones
    this.logger.debug(`[${this.instanceId}] Cleaning up existing client listeners`)
    client.removeAllListeners('stdin')
    client.removeAllListeners('resize')

    // Add client to connected clients set
    this.logger.debug(`[${this.instanceId}] Adding client to connected clients`)
    TerminalService.connectedClients.add(client)

    // Send buffer to new client if this is an existing persistent terminal
    if (TerminalService.terminalBuffer && TerminalService.terminalBuffer.length > 0) {
      this.logger.debug(`[${this.instanceId}] Sending ${TerminalService.terminalBuffer.length} chars of buffer to new client`)
      try {
        client.emit('stdout', TerminalService.terminalBuffer)
      } catch (e) {
        this.logger.error(`[${this.instanceId}] Error sending buffer to client: ${e}`)
      }
    } else {
      this.logger.debug(`[${this.instanceId}] No buffer to send to new client`)
    }

    // Always add listeners for the new client (each client needs its own listeners)
    this.logger.debug(`[${this.instanceId}] Adding stdin and resize listeners`)

    client.on('stdin', (data) => {
      // Only text: node-pty throws for anything else, and a throw in a socket listener ends the whole UI process
      if (typeof data !== 'string') {
        return
      }
      if (TerminalService.persistentTerminal) {
        TerminalService.persistentTerminal.write(data)
      } else {
        this.logger.warn(`[${this.instanceId}] No persistent terminal to write to!`)
      }
    })

    client.on('resize', (resize: TermSize) => {
      this.logger.debug(`[${this.instanceId}] Received resize from client`)
      try {
        if (TerminalService.persistentTerminal) {
          TerminalService.persistentTerminal.resize(resize.cols, resize.rows)
        }
      } catch {
        // The terminal has probably already exited
      }
    })

    // Clean up client listeners on disconnect (but keep terminal alive)
    const onEnd = () => {
      this.logger.debug(`[${this.instanceId}] Client disconnecting`)

      // Remove all listeners from this specific client
      client.removeAllListeners('stdin')
      client.removeAllListeners('resize')
      // Take off only this session's own handlers. The socket has other 'disconnect' handlers (the gateway's, and the
      // one that forgets a closed socket), and removing every handler would remove those too
      client.off('end', onEnd)
      client.off('disconnect', onEnd)

      // Remove client from connected clients set
      if (TerminalService.connectedClients.has(client)) {
        TerminalService.connectedClients.delete(client)
        this.logger.debug(`[${this.instanceId}] Removed client from connected clients`)
      }

      this.logger.debug(`[${this.instanceId}] Client cleanup complete`)
    }

    client.on('end', onEnd)
    client.on('disconnect', onEnd)
  }

  /**
   * Check if there's an active persistent terminal session
   * This is the authoritative source of truth for backend state
   */
  hasPersistentSession(): boolean {
    const hasPersistent = TerminalService.persistentTerminal !== null
    this.logger.debug(`[${this.instanceId}] hasPersistentSession: ${hasPersistent}`)
    return hasPersistent
  }

  /**
   * Destroy the persistent terminal session completely
   * This is called when terminal persistence is disabled
   */
  destroyPersistentSession() {
    this.logger.debug(`[${this.instanceId}] Destroying persistent terminal session`)

    if (TerminalService.persistentTerminal) {
      try {
        this.logger.debug(`[${this.instanceId}] Killing persistent terminal process`)
        TerminalService.persistentTerminal.kill()
      } catch (e) {
        this.logger.error(`[${this.instanceId}] Error killing persistent terminal: ${e}`)
      }
      TerminalService.persistentTerminal = null
    }

    // Clear the terminal buffer
    TerminalService.terminalBuffer = ''

    // Clear data listener flag
    TerminalService.dataListenerAttached = false

    // Clear all connected clients
    TerminalService.connectedClients.clear()

    // Reset apt hint insertion state
    TerminalService.persistentAptHintInjected = false

    this.logger.debug(`[${this.instanceId}] Persistent terminal session destroyed`)
  }
}
