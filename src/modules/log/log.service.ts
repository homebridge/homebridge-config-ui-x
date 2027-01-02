import type { EventEmitter } from 'node:events'

import type { } from '../../core/regex.constants.js'
import type { TermSize } from '../platform-tools/terminal/terminal.interfaces.js'

import { exec, spawn } from 'node:child_process'
import { createReadStream, existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { platform } from 'node:os'
import process from 'node:process'

import { Inject, Injectable } from '@nestjs/common'
import { cyan, green, red, yellow } from 'bash-color'
import { satisfies } from 'semver'
import { Tail } from 'tail'

import { ConfigService } from '../../core/config/config.service.js'
import { NodePtyService } from '../../core/node-pty/node-pty.service.js'
import { RE_SUPERVISOR_DEBUG_LINE, RE_SUPERVISOR_LEVEL_TAG } from '../../core/regex.constants.js'
// How long a trailing partial line is held back waiting for its terminator
// before being flushed to the client anyway
const PARTIAL_LINE_FLUSH_MS = 50

@Injectable()
export class LogService {
  // The command that follows the log. `undefined` for the native method, `null` when the log is not set up
  private command?: string[] | null
  private useNative = false
  private nativeTail: Tail
  private activeClients = new WeakSet<EventEmitter>()
  private logBuffers = new WeakMap<EventEmitter, { buffer: string, flushTimeout: ReturnType<typeof setTimeout> }>()

  constructor(
    @Inject(ConfigService) private readonly configService: ConfigService,
    @Inject(NodePtyService) private readonly nodePtyService: NodePtyService,
  ) {
    this.setLogMethod()
  }

  /**
   * Set the log method
   */
  public setLogMethod() {
    this.useNative = false
    const log = this.configService.ui.log
    if (typeof log !== 'object') {
      this.logNotConfigured()
    } else if (log.method === 'file' && log.path) {
      this.logFromFile(log.path)
    } else if (log.method === 'native' && log.path) {
      this.useNative = true
      this.command = undefined
    } else if (log.method === 'systemd') {
      this.logFromSystemd(log.service)
    } else if (log.method === 'custom' && log.command) {
      this.logFromCommand(log.command)
    } else {
      this.logNotConfigured()
    }
  }

  /**
   * Socket handler
   * @param client
   * @param size
   */
  public connect(client: EventEmitter, size: TermSize) {
    // Guard against a single socket asking for a log stream twice. Without this,
    // duplicate `tail-log` events attach two listeners to the shared native Tail
    // / spawn two child processes, and every line is delivered to the client
    // twice (see #2806). The matching `delete` happens in the per-method `onEnd`
    // cleanups for paths that actually start a stream, or inline on the
    // early-exit paths below (no log file / unreadable / not configured). If an
    // early-exit path forgot to release the guard, the socket would stay
    // "active" forever and every later `tail-log` on the same (reused) socket
    // would be silently dropped — leaving the logs panel blank after the user
    // navigates away and back (common in dev/watch, where no log file exists).
    if (this.activeClients.has(client)) {
      return
    }
    this.activeClients.add(client)

    if (!satisfies(process.version, `>=${this.configService.minimumNodeVersion}`)) {
      client.emit('stdout', yellow(`Node.js v${this.configService.minimumNodeVersion} higher is required for ${this.configService.name}.\n\r`))
      client.emit('stdout', yellow(`You may experience issues while running on Node.js ${process.version}.\n\r\n\r`))
    }

    if (this.command) {
      client.emit('stdout', cyan(`Loading logs using ${this.configService.ui.log?.method} method...\r\n`))
      client.emit('stdout', cyan(`CMD: ${this.command.join(' ')}\r\n\r\n`))
      this.tailLog(client, size, this.command)
    } else if (this.useNative) {
      client.emit('stdout', cyan('Loading logs using native method...\r\n'))
      client.emit('stdout', cyan(`File: ${this.configService.ui.log?.path}\r\n\r\n`))
      this.tailLogFromFileNative(client)
    } else {
      client.emit('stdout', red('Cannot show logs. The log option is not configured correctly in your Homebridge config.json file.\r\n\r\n'))
      client.emit('stdout', cyan('See https://homebridge.io/w/JtHrm for instructions or use hb-service.\r\n'))
      // No stream was started here, so no `onEnd` will ever run to release the
      // guard — release it now so a later `tail-log` on this socket isn't dropped.
      this.activeClients.delete(client)
    }
  }

  /**
   * Connect pty
   * @param client
   * @param size
   */
  private tailLog(client: EventEmitter, size: TermSize, logCommand: string[]) {
    const command = [...logCommand]
    // Per-client closure flag. A shared instance-level `ending` would
    // let one client's disconnect suppress the "tail exited" diagnostic
    // for every other client's tail process.
    let ending = false

    // On Windows, avoid PTY for PowerShell to prevent ConPTY attach failures
    if (platform() === 'win32') {
      const proc = spawn(command[0], command.slice(1), {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        cwd: this.configService.storagePath,
        env: process.env,
      })

      // Send stdout data from the process to the client
      proc.stdout?.on('data', (data) => {
        try {
          this.emitMessage(client, data.toString('utf8').split('\n').join('\n\r'))
        } catch (e) {
          // The client socket probably closed
        }
      })

      // Send stderr data from the process to the client
      proc.stderr?.on('data', (data) => {
        try {
          this.emitMessage(client, data.toString('utf8').split('\n').join('\n\r'))
        } catch (e) {
          // The client socket probably closed
        }
      })

      // Send an error message to the client if the log tailing process exits early
      proc.on('exit', (code) => {
        try {
          if (!ending) {
            this.flushMessage(client)
            client.emit('stdout', '\n\r')
            client.emit('stdout', red(`The log tail command ${command.join(' ')} exited with code ${code}.\n\r`))
            client.emit('stdout', red('Please check the command in your config.json is correct.\n\r\n\r'))
            client.emit('stdout', cyan('See https://github.com/homebridge/homebridge-config-ui-x/wiki/Manual-Configuration#log-viewer-configuration for instructions.\r\n'))
          }
        } catch (e) {
          // The client socket probably closed
        }
      })

      // Cleanup on disconnect, taking off only its own listeners.
      const onEnd = () => {
        ending = true
        this.activeClients.delete(client)
        this.discardMessageBuffer(client)

        client.off('end', onEnd)
        client.off('disconnect', onEnd)

        try {
          proc.kill()
        } catch (e) { }
      }

      client.on('end', onEnd)
      client.on('disconnect', onEnd)
    } else {
      // PTY mode for non-Windows platforms
      // The program is always the first item of the command (see the logFrom... functions)
      const term = this.nodePtyService.spawn(command.shift()!, command, {
        name: 'xterm-color',
        cols: size.cols,
        rows: size.rows,
        cwd: this.configService.storagePath,
        env: process.env,
      })

      // Send stdout data from the process to the client
      term.onData((data) => {
        this.emitMessage(client, data)
      })

      // Send an error message to the client if the log tailing process exits early
      term.onExit((code) => {
        try {
          if (!ending) {
            this.flushMessage(client)
            client.emit('stdout', '\n\r')
            client.emit('stdout', red(`The log tail command ${command.join(' ')} exited with code ${code.exitCode}.\n\r`))
            client.emit('stdout', red('Please check the command in your config.json is correct.\n\r\n\r'))
            client.emit('stdout', cyan('See https://github.com/homebridge/homebridge-config-ui-x/wiki/Manual-Configuration#log-viewer-configuration for instructions.\r\n'))
          }
        } catch (e) {
          // The client socket probably closed
        }
      })

      // Handle resize events
      const onResize = (resize: { rows: number, cols: number }) => {
        try {
          term.resize(resize.cols, resize.rows)
        } catch (e) { }
      }
      client.on('resize', onResize)

      // Cleanup on disconnect, taking off only its own listeners.
      const onEnd = () => {
        ending = true
        this.activeClients.delete(client)
        this.discardMessageBuffer(client)

        client.off('resize', onResize)
        client.off('end', onEnd)
        client.off('disconnect', onEnd)

        try {
          term.kill()
        } catch (e) { }
        // Really make sure the log tail command is killed when using sudo mode
        if (this.configService.ui.sudo && term && term.pid) {
          exec(`sudo -n kill -9 ${term.pid}`)
        }
      }

      client.on('end', onEnd)
      client.on('disconnect', onEnd)
    }
  }

  /**
   * Construct the logs from file command
   */
  private logFromFile(path: string) {
    let command: string[]
    if (platform() === 'win32') {
      // Windows - use powershell to tail log
      command = ['powershell.exe', '-command', `Get-Content -Path '${path}' -Wait -Tail 200`]
    } else {
      // Linux / macos etc
      command = [
        'tail',
        '-n',
        '500',
        '-f',
        path,
      ]

      // Sudo mode is requested in plugin config
      if (this.configService.ui.sudo) {
        command.unshift('sudo', '-n')
      }
    }

    this.command = command
  }

  /**
   * Construct the logs from systemd command
   */
  private logFromSystemd(service: string | undefined) {
    const command = [
      'journalctl',
      '-o',
      'cat',
      '-n',
      '500',
      '-f',
      '-u',
      service || 'homebridge',
    ]

    // Sudo mode is requested in plugin config
    if (this.configService.ui.sudo) {
      command.unshift('sudo', '-n')
    }

    this.command = command
  }

  /**
   * Logs from a file without spawning a child_process
   */
  private async tailLogFromFileNative(client: EventEmitter) {
    // The native method is only chosen with a path (see setLogMethod). No path is handled like a missing file
    const logPath = this.configService.ui.log?.path ?? ''
    if (!existsSync(logPath)) {
      client.emit('stdout', '\n\r')
      client.emit('stdout', red(`No log file exists at path: ${logPath}\n\r`))
    }

    // The socket can leave while the file is checked below, before its clean-up handler exists: note it here
    let disconnected = false
    const markDisconnected = () => {
      disconnected = true
    }
    client.once('end', markDisconnected)
    client.once('disconnect', markDisconnected)

    // The read below sends the last 50000 bytes of the log, so it starts that
    // far from the end, or at the start of a shorter file.
    let logStartPosition: number
    try {
      const logStats = await stat(logPath)
      client.removeListener('end', markDisconnected)
      client.removeListener('disconnect', markDisconnected)
      if (disconnected) {
        this.activeClients.delete(client)
        return
      }
      logStartPosition = logStats.size <= 50000
        ? 0
        : logStats.size - 50000
    } catch (e) {
      client.removeListener('end', markDisconnected)
      client.removeListener('disconnect', markDisconnected)
      client.emit('stdout', red(`Failed to read log file: ${e.message}\n\r`))
      // No tail was started (the file is missing or unreadable), so no `onEnd`
      // will run to release the guard. Release it here, otherwise this socket
      // stays in activeClients forever and every later `tail-log` on it is
      // dropped — the logs panel goes blank after navigating away and back.
      this.activeClients.delete(client)
      return
    }

    if (!this.nativeTail) {
      this.nativeTail = new Tail(logPath, {
        fromBeginning: false,
        useWatchFile: true,
        fsWatchOptions: {
          interval: 200,
        },
      })
    } else {
      // @ts-expect-error - TS2339: Property listenerCount does not exist on type Tail
      if (this.nativeTail.listenerCount('line') === 0) {
        this.nativeTail.watch()
      }
    }

    // Watch for lines and emit to client
    const onLine = (line: string) => {
      this.emitMessage(client, `${line}\n\r`)
    }

    const onError = (err: Error) => {
      client.emit('stdout', `${err.message}\n\r`)
    }

    this.nativeTail.on('line', onLine)
    this.nativeTail.on('error', onError)

    // Ends the session when the socket goes or the read fails, taking off only
    // its own listeners, as others on this socket (the auth guard's tracking
    // among them) still need the disconnect.
    const onEnd = () => {
      this.activeClients.delete(client)
      this.discardMessageBuffer(client)

      // @ts-expect-error - TS2339: Property removeListener does not exist on type Tail
      this.nativeTail.removeListener('line', onLine)

      // @ts-expect-error - TS2339: Property removeListener does not exist on type Tail
      this.nativeTail.removeListener('error', onError)

      // Stop watching the file if there are no other watchers
      // @ts-expect-error - TS2339: Property listenerCount does not exist on type Tail
      if (this.nativeTail.listenerCount('line') === 0) {
        this.nativeTail.unwatch()
      }

      client.off('end', onEnd)
      client.off('disconnect', onEnd)
    }

    client.on('end', onEnd)
    client.on('disconnect', onEnd)

    // The read starts once the session can end, so a read that fails has
    // `onEnd` to call.
    const logStream = createReadStream(logPath, { start: logStartPosition })

    logStream.on('data', (buffer) => {
      this.emitMessage(client, buffer.toString('utf8').split('\n').join('\n\r'))
    })

    logStream.on('end', () => {
      // The initial dump is done, so flush any held partial line right away
      // (e.g. when the log file does not end with a newline)
      this.flushMessage(client)
      logStream.close()

      // The tail of the file is sent, so the client can tell it apart from
      // the lines that follow, which a screen reader hears. A socket keeps
      // its emits in order, so every line of the read reaches it first.
      client.emit('live')
    })

    // A file that passed the checks above can still fail to read, as a
    // directory or a file this process may not read does. The session ends
    // as a disconnect ends it, after saying why, and the log is never marked
    // live, since no line follows.
    logStream.on('error', (error) => {
      this.flushMessage(client)
      client.emit('stdout', red(`Failed to read log file: ${error.message}\n\r`))
      onEnd()
    })
  }

  /**
   * Construct the logs from custom command
   */
  private logFromCommand(command: string) {
    this.command = command.split(' ')
  }

  /**
   * Logs are not configured
   */
  private logNotConfigured() {
    this.command = null
  }

  private emitMessage(client: EventEmitter, msg: string) {
    // Chunks from the pty/stream can split a log line in two, which would let
    // half a supervisor line slip past the tag handling in processMessage().
    // Emit up to the last complete line and hold the remainder until its
    // terminator arrives — or until a short idle timeout, so output that
    // legitimately ends without a newline still reaches the client.
    const pending = this.logBuffers.get(client)
    if (pending) {
      clearTimeout(pending.flushTimeout)
    }

    const data = (pending?.buffer ?? '') + msg
    const lastNewline = data.lastIndexOf('\n')

    // Keep a `\r` directly after the last `\n` with the complete part so
    // `\n\r` line endings are not split in half
    const splitAt = lastNewline === -1
      ? 0
      : (data[lastNewline + 1] === '\r'
          ? lastNewline + 2
          : lastNewline + 1)
    const partial = data.slice(splitAt)

    if (partial) {
      this.logBuffers.set(client, {
        buffer: partial,
        flushTimeout: setTimeout(() => this.flushMessage(client), PARTIAL_LINE_FLUSH_MS).unref(),
      })
    } else {
      this.logBuffers.delete(client)
    }

    if (splitAt > 0) {
      this.processMessage(client, data.slice(0, splitAt))
    }
  }

  /**
   * Emit any held partial line through the normal processing path
   */
  private flushMessage(client: EventEmitter) {
    const pending = this.logBuffers.get(client)
    if (!pending) {
      return
    }
    clearTimeout(pending.flushTimeout)
    this.logBuffers.delete(client)
    this.processMessage(client, pending.buffer)
  }

  /**
   * Discard any held partial line without emitting it (client is disconnecting)
   */
  private discardMessageBuffer(client: EventEmitter) {
    const pending = this.logBuffers.get(client)
    if (pending) {
      clearTimeout(pending.flushTimeout)
      this.logBuffers.delete(client)
    }
  }

  private processMessage(client: EventEmitter, msg: string) {
    let output = msg

    // Only lines written by the hb-service supervisor carry the level tags —
    // Homebridge core and plugin output must pass through untouched, even if
    // it happens to contain text like `[DEBUG]`.
    if (process.env.UIX_DEBUG_LOGGING !== '1') {
      output = output.replace(RE_SUPERVISOR_DEBUG_LINE, '')
    }

    output = output.replace(RE_SUPERVISOR_LEVEL_TAG, (_match, prefix, level, content) => {
      switch (level) {
        case 'SUCCESS':
          return prefix + green(content)
        case 'WARN':
          return prefix + yellow(content)
        case 'ERROR':
          return prefix + red(content)
        default:
          return prefix + content
      }
    })

    if (output) {
      client.emit('stdout', output)
    }
  }
}
