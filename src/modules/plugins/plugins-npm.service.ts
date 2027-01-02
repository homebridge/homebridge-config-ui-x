/* global NodeJS */

import type {
  INpmRegistryModule,
  IPackageJson,
} from './plugins.interfaces.js'

import { execSync, spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { constants, existsSync } from 'node:fs'
import { access } from 'node:fs/promises'
import { platform, userInfo } from 'node:os'
import {
  basename,
  dirname,
  join,
  resolve,
} from 'node:path'
import process from 'node:process'

import { HttpService } from '@nestjs/axios'
import { Inject, Injectable } from '@nestjs/common'
import { cyan, green, red, yellow } from 'bash-color'
import { ensureDir, pathExists, readJson, remove } from 'fs-extra/esm'
import { firstValueFrom } from 'rxjs'
import { satisfies } from 'semver'

import { ConfigService } from '../../core/config/config.service.js'
import { Logger } from '../../core/logger/logger.service.js'
import { NodePtyService } from '../../core/node-pty/node-pty.service.js'
import {
  RE_CMD_METACHARACTERS,
  RE_ENCODED_AT,
} from '../../core/regex.constants.js'
import { PluginActionDto } from './plugins.dto.js'

/**
 * The first argument cmd.exe would act on (see RE_CMD_METACHARACTERS), if any
 */
export function findCmdUnsafeArgument(args: string[]): string | undefined {
  return args.find(arg => RE_CMD_METACHARACTERS.test(arg))
}

/**
 * Runs npm for the plugins service: where npm is, which install scripts may run, the run itself and the clean-up after it.
 */
@Injectable()
export class PluginsNpmService {
  private _npm: Array<string> | undefined
  private npmMajorVersion: number | null = null

  /**
   * Runs after every npm run, before the run stops counting as in progress.
   * The plugins service sets it, to forget its list of installed plugins (see the end of runNpmCommand).
   */
  public afterNpmRun: () => void = () => {}

  constructor(
    @Inject(HttpService) private readonly httpService: HttpService,
    @Inject(NodePtyService) private readonly nodePtyService: NodePtyService,
    @Inject(Logger) private readonly logger: Logger,
    @Inject(ConfigService) private readonly configService: ConfigService,
  ) {}

  /**
   * Lazy getter for npm path - computed only when first accessed
   */
  public get npm(): Array<string> {
    if (!this._npm) {
      this._npm = this.getNpmPath()
    }
    return this._npm
  }

  /** How long one npm run may take before it is stopped */
  public static NPM_RUN_TIMEOUT_MS = 30 * 60 * 1000

  // Set while runNpmCommand is mid-flight so concurrent reads (notably
  // /auth/settings) can skip the synchronous filesystem walk that would
  // otherwise re-cache a mid-install snapshot.
  private pluginManagementInProgress = 0
  public get isPluginManagementInProgress(): boolean {
    return this.pluginManagementInProgress > 0
  }

  /**
   * Helper function to work out where npm is
   */
  private getNpmPath() {
    if (platform() === 'win32') {
      // If running on windows find the full path to npm
      // Windows sets APPDATA and ProgramFiles for every process
      const windowsNpmPath = [
        join(process.env.APPDATA!, 'npm/npm.cmd'),
        join(process.env.ProgramFiles!, 'nodejs/npm.cmd'),
        join(process.env.NVM_SYMLINK || `${process.env.ProgramFiles}/nodejs`, 'npm.cmd'),
      ].filter(existsSync)

      if (windowsNpmPath.length) {
        return [windowsNpmPath[0]]
      } else {
        this.logger.error('Cannot find npm binary, you will not be able to manage plugins or update Homebridge. You might be able to fix this problem by running:')
        this.logger.error('npm install -g npm')
      }
    }
    // Linux and macOS don't require the full path to npm
    return ['npm']
  }

  /**
   * Returns the major version of the npm binary, cached after the first call.
   * Returns 0 when npm cannot be queried (the caller then skips version-gated
   * flags rather than risking an unknown-flag hard error).
   */
  private getNpmMajorVersion(): number {
    if (this.npmMajorVersion === null) {
      try {
        this.npmMajorVersion = Number.parseInt(execSync('npm --version', { timeout: 10000 }).toString().trim().split('.')[0], 10) || 0
      } catch (error) {
        this.logger.debug(`Could not determine npm version: ${error.message}`)
        this.npmMajorVersion = 0
      }
    }
    return this.npmMajorVersion
  }

  /**
   * npm >= 12 refuses to run dependency lifecycle scripts unless they are
   * explicitly allowlisted (#2909). Build the --allow-scripts list for a
   * plugin install: the plugin itself plus any dependencies the plugin
   * declares in its package.json `allowScripts` field (either an array of
   * package names or an object map of name -> boolean).
   *
   * `withScripts` is the subset expected to actually run an install script -
   * the declared dependencies (they are only declared because they have one)
   * plus the plugin itself only when its manifest shows one - so a
   * project-scoped install can warn about skipped scripts without naming
   * script-less packages.
   *
   * Returns empty lists when the running npm is older than 12 - passing the
   * flag there would hard-error as an unknown option. When the registry
   * lookup fails entirely the plugin's own name is still allowed (installing
   * the plugin is taken as consent for its own script), but `withScripts`
   * stays empty as nothing is known to have a script.
   */
  private async getAllowedInstallScripts(pluginName: string, pluginVersion: string): Promise<{ allowed: string[], withScripts: string[] }> {
    if (this.getNpmMajorVersion() < 12) {
      return { allowed: [], withScripts: [] }
    }

    const allowed = new Set<string>([pluginName])
    const withScripts = new Set<string>()

    try {
      // This fetch must NOT use the minimal-projection accept header
      // (application/vnd.npm.install-v1+json) used elsewhere in this service:
      // that projection strips the `allowScripts` field this lookup exists to read.
      const pkg: INpmRegistryModule = (await firstValueFrom(
        this.httpService.get(`https://registry.npmjs.org/${encodeURIComponent(pluginName).replace(RE_ENCODED_AT, '@')}`),
      )).data
      const manifest = pkg.versions?.[pluginVersion] as (IPackageJson & { allowScripts?: unknown, hasInstallScript?: boolean }) | undefined

      if (manifest?.hasInstallScript === true || ['preinstall', 'install', 'postinstall'].some(script => manifest?.scripts?.[script])) {
        withScripts.add(`${pluginName}@${pluginVersion}`)
      }

      const declared = manifest?.allowScripts
      if (Array.isArray(declared)) {
        for (const name of declared) {
          if (typeof name === 'string' && name.length) {
            allowed.add(name)
            withScripts.add(name)
          }
        }
      } else if (declared && typeof declared === 'object') {
        for (const [name, enabled] of Object.entries(declared)) {
          if (enabled === true) {
            allowed.add(name)
            withScripts.add(name)
          }
        }
      }
    } catch (error) {
      this.logger.debug(`Could not read allowScripts for ${pluginName}@${pluginVersion}: ${error.message}`)
    }

    return {
      allowed: [...allowed],
      withScripts: [...withScripts],
    }
  }

  /**
   * Read the `allowScripts` field of the package.json alongside the custom
   * plugin path, or undefined when the file or field does not exist (yet).
   */
  private async getLocalAllowScripts(): Promise<unknown> {
    if (!this.configService.customPluginPath) {
      return undefined
    }
    try {
      return (await readJson(resolve(this.configService.customPluginPath, '../package.json')))?.allowScripts
    } catch {
      return undefined
    }
  }

  /**
   * For a project-scoped install npm reads script permissions from the
   * `allowScripts` field of the package.json alongside the plugins, so a
   * skipped-script warning is only warranted for packages with no verdict
   * there. An entry matches a package by name; a `false` entry is a
   * deliberate denial whatever version it names, while a `true` entry only
   * counts when it carries no version pin or the exact version being
   * installed - a stale `name@oldversion: true` pin still leaves the
   * script blocked after an update.
   */
  private filterLocallyHandledScripts(scriptPackages: string[], localAllowScripts: unknown): string[] {
    const splitKey = (key: string): { name: string, version?: string } => {
      const at = key.indexOf('@', 1)
      return at === -1
        ? { name: key }
        : {
            name: key.slice(0, at),
            version: key.slice(at + 1),
          }
    }

    const entries: Array<{ name: string, version?: string, enabled: boolean }> = []
    if (Array.isArray(localAllowScripts)) {
      for (const key of localAllowScripts) {
        if (typeof key === 'string' && key.length) {
          entries.push({
            ...splitKey(key),
            enabled: true,
          })
        }
      }
    } else if (localAllowScripts && typeof localAllowScripts === 'object') {
      for (const [key, enabled] of Object.entries(localAllowScripts)) {
        if (typeof enabled === 'boolean') {
          entries.push({
            ...splitKey(key),
            enabled,
          })
        }
      }
    }

    return scriptPackages.filter((packageKey) => {
      const candidate = splitKey(packageKey)
      const matches = entries.filter(x => x.name === candidate.name)
      if (matches.some(x => !x.enabled)) {
        return false
      }
      return !matches.some(x => !x.version || !candidate.version || x.version === candidate.version)
    })
  }

  /**
   * Add `--allow-scripts` to an npm install when the running npm needs it (#2909).
   *
   * npm only accepts the flag for global installs. Passing it to a project-scoped
   * install (a custom plugin path with its own package.json) fails outright with
   * EALLOWSCRIPTS, so there we instead explain what to do - but only when a
   * script would actually be skipped: nothing is printed when neither the plugin
   * nor its declared dependencies run install scripts, or when the package.json
   * alongside the plugins already settles every script either way.
   */
  public async applyAllowScripts(installOptions: string[], client: EventEmitter, pluginAction: PluginActionDto): Promise<void> {
    // As in the label for npm: an install with no version asks for `name@undefined`
    const { allowed, withScripts } = await this.getAllowedInstallScripts(pluginAction.name, String(pluginAction.version))
    if (!allowed.length) {
      return
    }

    if (!installOptions.includes('-g')) {
      const skipped = this.filterLocallyHandledScripts(withScripts, await this.getLocalAllowScripts())
      if (skipped.length) {
        client.emit('stdout', yellow(`Install scripts for ${skipped.join(', ')} will not run: npm only accepts --allow-scripts for global installs. Add an "allowScripts" entry to the package.json alongside your plugins to permit them.\r\n\r\n`))
      }
      return
    }

    installOptions.push(`--allow-scripts=${allowed.join(',')}`)
    client.emit('stdout', yellow(`Allowing install scripts for: ${allowed.join(', ')}.\r\n\r\n`))
  }

  /**
   * Executes an NPM command
   * @param command
   * @param cwd
   * @param client
   * @param cols
   * @param rows
   */
  public async runNpmCommand(command: Array<string>, cwd: string, client: EventEmitter, cols?: number, rows?: number) {
    // Remove synology @eaDir folders from the node_modules
    await this.removeSynologyMetadata()

    let timeoutTimer: NodeJS.Timeout
    command = command.map(x => String(x)).filter(x => x.length)

    if (platform() === 'win32') {
      // Only the arguments: the program path is the install's npm (a user folder such as C:\Users\Bob!\...),
      // not something a request sent, and cmd.exe takes a lone ! or % in it literally
      const unsafe = findCmdUnsafeArgument(command.slice(1))
      if (unsafe !== undefined) {
        throw new Error(`Refused to run npm with the argument "${unsafe}": on Windows it would be read as a command.`)
      }
    }

    // Sudo mode is requested in plugin config
    if (this.configService.ui.sudo) {
      command.unshift('sudo', '-E', '-n')
    } else {
      // Do a pre-check to test for write access when not using sudo mode
      let npmInstallPath: string
      try {
        npmInstallPath = execSync('npm root -g').toString().trim()
      } catch (e) {
        npmInstallPath = resolve(cwd, 'node_modules')
      }
      try {
        await access(npmInstallPath, constants.W_OK)
      } catch (e) {
        client.emit('stdout', yellow(`The user "${userInfo().username}" does not have write access to the target directory:\n\r\n\r`))
        client.emit('stdout', `${npmInstallPath}\n\r\n\r`)
        client.emit('stdout', yellow('This may cause the operation to fail.\n\r'))
        client.emit('stdout', yellow('See the docs for details on how to enable sudo mode:\n\r'))
        client.emit('stdout', yellow('https://github.com/homebridge/homebridge-config-ui-x/wiki/Manual-Configuration#sudo-mode\n\r\n\r'))
      }
    }

    this.logger.log(`Running command ${command.join(' ')}.`)

    if (!satisfies(process.version, `>=${this.configService.minimumNodeVersion}`)) {
      client.emit('stdout', yellow(`Node.js v${this.configService.minimumNodeVersion} higher is required for ${this.configService.name}.\n\r`))
      client.emit('stdout', yellow(`You may experience issues while running on Node.js ${process.version}.\n\r\n\r`))
    }

    // Build the npm-spawn env from a sanitised copy of process.env so a
    // malicious plugin's postinstall script cannot read secret-shaped
    // keys (cloud creds, CI tokens, *_SECRET / *_PASSWORD / *_PRIVATE_KEY)
    // that happened to be set when the UI was launched.
    const env = this.sanitizeNpmEnv(process.env)
    Object.assign(env, {
      npm_config_global_style: 'true',
      npm_config_update_notifier: 'false',
      npm_config_prefer_online: 'true',
      npm_config_foreground_scripts: 'true',
      npm_config_loglevel: 'error',
    })

    // Set global prefix for unix based systems
    if (command.includes('-g') && basename(cwd) === 'lib') {
      cwd = dirname(cwd)
      Object.assign(env, {
        npm_config_prefix: cwd,
      })
    }

    // On windows, we want to ensure the global prefix is the same as the installation path
    if (platform() === 'win32') {
      Object.assign(env, {
        npm_config_prefix: cwd,
      })
    }

    client.emit('stdout', cyan(`USER: ${userInfo().username}\n\r`))
    client.emit('stdout', cyan(`DIR: ${cwd}\n\r`))
    client.emit('stdout', cyan(`CMD: ${command.join(' ')}\n\r\n\r`))

    this.pluginManagementInProgress += 1
    try {
      await new Promise((res, rej) => {
        // Every caller passes a command that starts with the program to run
        const term = this.nodePtyService.spawn(command.shift()!, command, {
          name: 'xterm-color',
          cols: cols || 80,
          rows: rows || 30,
          cwd,
          env,
        })

        // Send stdout data from the process to all clients
        term.onData((data) => {
          client.emit('stdout', data)
        })

        // Send an error message to the client if the command does not exit with code 0
        // node-pty reports a process ended by a signal (as the time limit below does) as exit code 0 with a
        // `signal`: that run did not finish, so it is a failure
        let timedOut = false
        term.onExit(({ exitCode, signal }) => {
          if (timedOut) {
            clearTimeout(timeoutTimer)
            rej(new Error('npm did not finish in time and was stopped.'))
          } else if (exitCode === 0 && !signal) {
            clearTimeout(timeoutTimer)
            client.emit('stdout', green('\n\rOperation succeeded!.\n\r'))
            res(null)
          } else {
            clearTimeout(timeoutTimer)
            rej(new Error(`Operation failed with code ${exitCode}${signal
              ? ` (signal ${signal})`
              : ''}.\n\rYou can download this log file for future reference.\n\rSee https://github.com/homebridge/homebridge-config-ui-x/wiki/Troubleshooting for help.`))
          }
        })

        // Stop a run that hangs. The limit is long: killing npm part-way can leave a package half-unpacked,
        // and on a Raspberry Pi 1 / Zero a UI update can take 15 minutes. If npm ignores SIGTERM it is killed
        // outright, and the run fails either way, so the package queue (and a waiting restart) moves on.
        timeoutTimer = setTimeout(() => {
          timedOut = true
          client.emit('stdout', red(`\n\rnpm did not finish within ${PluginsNpmService.NPM_RUN_TIMEOUT_MS / 60000} minutes and was stopped.\n\r`))
          try {
            term.kill('SIGTERM')
          } catch {}
          timeoutTimer = setTimeout(() => {
            try {
              term.kill('SIGKILL')
            } catch {}
            rej(new Error('npm did not finish in time and was stopped.'))
          }, 10000)
        }, PluginsNpmService.NPM_RUN_TIMEOUT_MS)
      })
    } finally {
      // Only after npm exits, not before: see where the plugins service sets this
      this.afterNpmRun()
      this.pluginManagementInProgress -= 1
    }
  }

  /**
   * When npm removes the last plugin in a custom node_modules location it may delete this location
   * which will cause errors. This function ensures the plugin directory is recreated if it was removed.
   */
  public async ensureCustomPluginDirExists() {
    if (!this.configService.customPluginPath) {
      return
    }

    if (!await pathExists(this.configService.customPluginPath)) {
      this.logger.warn(`Custom plugin directory was removed, re-creating ${this.configService.customPluginPath}.`)
      try {
        await ensureDir(this.configService.customPluginPath)
      } catch (e) {
        this.logger.error(`Failed to re-create custom plugin directory as ${e.message}.`)
      }
    }
  }

  /**
   * Build a copy of `process.env` with secret-shaped keys removed before
   * spawning npm. A malicious plugin's postinstall script runs in this
   * env; without the strip, anything the UI inherited (AWS keys, CI
   * tokens, custom *_PASSWORD vars) would be readable by the script.
   *
   * Conservative strip: drop common cloud / CI credential prefixes plus a
   * pattern match for `SECRET`, `PASSWORD`, `PASSWD`, `PRIVATE_KEY`, and
   * trailing-`_TOKEN`. Everything else (PATH, HOME, locale, npm_*,
   * HOMEBRIDGE_*, UIX_*) passes through unchanged because npm and many
   * plugin postinstall steps legitimately depend on it.
   */
  public sanitizeNpmEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    const droppedPrefixes = [
      'AWS_',
      'AZURE_',
      'GOOGLE_APPLICATION_',
      'GCP_',
    ]
    const droppedExact = new Set(['GITHUB_TOKEN', 'GH_TOKEN', 'NPM_TOKEN'])
    const droppedPattern = /SECRET|PASSWORD|PASSWD|PRIVATE_KEY|_TOKEN$/i
    const result: NodeJS.ProcessEnv = {}
    for (const [key, value] of Object.entries(env)) {
      if (droppedExact.has(key)) {
        continue
      }
      if (droppedPrefixes.some(prefix => key.startsWith(prefix))) {
        continue
      }
      if (droppedPattern.test(key)) {
        continue
      }
      result[key] = value
    }
    return result
  }

  /**
   * Remove the Synology @eaDir directories from the plugin folder
   */
  private async removeSynologyMetadata() {
    if (!this.configService.customPluginPath) {
      return
    }

    const offendingPath = resolve(this.configService.customPluginPath, '@eaDir')

    // Synology DSM writes `@eaDir` metadata folders, and npm stops on one in node_modules. This check was the wrong
    // way round from 2020 to 2026 (it only "removed" the folder when there was none); fixed as decided by BP.
    try {
      if (await pathExists(offendingPath)) {
        await remove(offendingPath)
      }
    } catch (e) {
      this.logger.error(`Failed to remove ${offendingPath} as ${e.message}.`)
    }
  }

  /**
   * Clean the npm cache
   * npm cache clean --force
   */
  public async cleanNpmCache() {
    const command: string[] = [
      ...this.npm,
      'cache',
      'clean',
      '--force',
    ]

    if (this.configService.ui.sudo) {
      command.unshift('sudo', '-E', '-n')
    }

    return new Promise((res) => {
      // Array form: this.npm[0] is derived from env vars on Windows, so
      // shell-mode spawn would let any metacharacters in it be interpreted.
      // Node 20+ throws EINVAL synchronously when spawning a .cmd/.bat
      // without shell:true (CVE-2024-27980), and cache clean is
      // best-effort, so swallow either failure mode and continue.
      let child: ReturnType<typeof spawn>
      try {
        child = spawn(command[0], command.slice(1))
      } catch (e) {
        this.logger.warn(`Skipped npm cache clean as ${e.message}.`)
        res(null)
        return
      }

      child.on('exit', (code) => {
        this.logger.log(`Executed npm cache clear command with exit code ${code}.`)
        res(null)
      })

      child.on('error', () => {
        res(null)
      })
    })
  }
}
