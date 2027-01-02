import type { OnApplicationBootstrap } from '@nestjs/common'
import type { } from 'node:path'

import type { AccessoryConfig, HomebridgeConfig, HomebridgeUiBridgeConfig, NormalisedConfig, PlatformConfig } from '../../core/config/config.interfaces.js'
import type { } from '../../core/logger/logger.service.js'
import type { MatterConfig } from '../../core/matter/matter.interfaces.js'
import type { ChildBridgeMetadata } from '../child-bridges/child-bridges.interfaces.js'
import type { PluginAlias } from '../plugins/plugins.interfaces.js'

import { randomInt } from 'node:crypto'
import { copyFile, readdir, readFile, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { isDeepStrictEqual } from 'node:util'

import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common'
import dayjs from 'dayjs'
import { ensureDir, move, pathExists, readJson, remove } from 'fs-extra/esm'
import { gte } from 'semver'

import { ConfigService } from '../../core/config/config.service.js'
import { JsonFileStoreService } from '../../core/fs/json-file-store.service.js'
import { HomebridgeIpcService } from '../../core/homebridge-ipc/homebridge-ipc.service.js'
import { Logger } from '../../core/logger/logger.service.js'
import { RE_COLON, RE_CONFIG_BACKUP, RE_PIN, RE_PLUGIN_NAME, RE_SAFE_RESTART_CMD, RE_USERNAME } from '../../core/regex.constants.js'
import { SchedulerService } from '../../core/scheduler/scheduler.service.js'
import { BackupService } from '../backup/backup.service.js'
import { ChildBridgesService } from '../child-bridges/child-bridges.service.js'
import { PluginsService } from '../plugins/plugins.service.js'

// The Matter port of a bridge: what Homebridge itself takes (`validatePort` in its `matter/configValidator.ts`).
// The page reads the same two numbers from `ui/src/app/core/port-limits.ts`
const MATTER_PORT_MIN = 1025
const MATTER_PORT_MAX = 65534

export interface ConfigEditorRestartInfo<T> {
  config: T
  affectedBridges: ChildBridgeMetadata[]
  /** On a save of one plugin's blocks: false where the running plugin takes up the change, true where it needs a restart */
  restartRequired?: boolean
  /** On a save of the whole file: the `accessory` and `platform` values of the blocks whose plugins take up a change as they run */
  liveBlocks?: { accessory: string[], platform: string[] }
}

/** What Homebridge settles for a plugin as it starts, which the plugin cannot take up a change of while it runs */
interface PluginStanding {
  /** Whether Homebridge would load the plugin */
  loads: boolean
  /** The `_bridge` of each of its blocks, in the order the blocks stand in, undefined for a block on the main bridge */
  bridges: unknown[]
}

/** The lists of config.json that decide which plugins Homebridge loads */
type PluginLists = Pick<HomebridgeConfig, 'disabledPlugins' | 'plugins'>

/** A plugin that states `liveConfig`, with its blocks and its standing in the config just saved */
interface LiveConfigPlugin {
  alias: PluginAlias
  blocks: Record<string, any>[]
  name: string
  standing: PluginStanding
}

@Injectable()
export class ConfigEditorService implements OnApplicationBootstrap {
  // Resolves after start() has finished, so updateConfigFile() can await
  // it and never race with the in-flight backup migration that
  // start() runs at boot. Resolves immediately if no save lands.
  private readonly ready: Promise<void>
  private resolveReady!: () => void

  constructor(
    @Inject(Logger) private readonly logger: Logger,
    @Inject(ConfigService) private readonly configService: ConfigService,
    @Inject(SchedulerService) private readonly schedulerService: SchedulerService,
    @Inject(PluginsService) private readonly pluginsService: PluginsService,
    @Inject(HomebridgeIpcService) private readonly homebridgeIpcService: HomebridgeIpcService,
    @Inject(ChildBridgesService) private readonly childBridgesService: ChildBridgesService,
    @Inject(BackupService) private readonly backupService: BackupService,
    @Inject(JsonFileStoreService) private readonly jsonStore: JsonFileStoreService,
  ) {
    this.ready = new Promise((res) => {
      this.resolveReady = res
    })
    this.scheduleConfigBackupCleanup()
  }

  async onApplicationBootstrap(): Promise<void> {
    // Run start() through Nest's lifecycle so the migration completes
    // before any request-driven save can land. Otherwise
    // updateConfigFile()'s backup-snapshot and migrateConfigBackups()'s
    // move/remove pass could touch the same files concurrently.
    await this.start()
    this.resolveReady()
  }

  /**
   * Executed when the UI starts
   */
  private async start() {
    await this.ensureBackupPathExists()
    await this.migrateConfigBackups()
  }

  /**
   * Schedule the job to clean up old config.json backup files
   */
  private scheduleConfigBackupCleanup() {
    const scheduleRule = new this.schedulerService.RecurrenceRule()
    scheduleRule.hour = 1
    scheduleRule.minute = 10
    scheduleRule.second = Math.floor(Math.random() * 59) + 1

    this.logger.debug(`Next config.json backup cleanup scheduled for ${scheduleRule.nextInvocationDate(new Date()).toString()}.`)

    this.schedulerService.scheduleJob('cleanup-config-backups', scheduleRule, () => {
      this.logger.debug('Running job to cleanup config.json backup files older than 60 days...')
      this.cleanupConfigBackups().catch((e) => {
        this.logger.error(`config.json backup cleanup failed as ${e?.message || e}.`)
      })
    })
  }

  /**
   * Returns the config file
   */
  public async getConfigFile(): Promise<NormalisedConfig> {
    const config = await readJson(this.configService.configPath)

    // Ensure bridge is an object
    if (!config.bridge || typeof config.bridge !== 'object') {
      config.bridge = {}
    }

    // Ensure accessories is an array
    if (!config.accessories || !Array.isArray(config.accessories)) {
      config.accessories = []
    }

    // Ensure platforms is an array
    if (!config.platforms || !Array.isArray(config.platforms)) {
      config.platforms = []
    }

    return config
  }

  /**
   * Throw a BadRequestException if a *new* value for `ui.restart`,
   * `ui.linux.restart`, or `ui.linux.shutdown` doesn't match the
   * allowlist regex. Pre-existing values from earlier installs are
   * grandfathered — comparing the incoming value to the in-memory
   * `configService.ui` snapshot lets users with custom legacy commands
   * keep saving unrelated config changes, while still blocking any
   * fresh introduction of shell-injection-capable commands through the
   * settings UI or the full-config JSON editor.
   */
  private assertRestartCommandsSafe(config: HomebridgeConfig): void {
    const newUi = config.platforms?.find(p => p?.platform === 'config') as any
    if (!newUi) {
      return
    }
    const oldUi = this.configService.ui as any
    const checks: Array<{ path: string, newValue: unknown, oldValue: unknown }> = [
      // The run-time `ui.restart` is always replaced at start-up, so compare with the value config.json had
      { path: 'restart', newValue: newUi.restart, oldValue: this.configService.savedUiRestart },
      { path: 'linux.restart', newValue: newUi.linux?.restart, oldValue: oldUi?.linux?.restart },
      { path: 'linux.shutdown', newValue: newUi.linux?.shutdown, oldValue: oldUi?.linux?.shutdown },
    ]
    for (const { path, newValue, oldValue } of checks) {
      if (newValue === oldValue) {
        continue
      }
      if (newValue === undefined || newValue === null || newValue === '') {
        continue
      }
      if (typeof newValue !== 'string' || !RE_SAFE_RESTART_CMD.test(newValue)) {
        throw new BadRequestException(`Refusing to save unsafe restart/shutdown command for "${path}". The command must use systemctl, service, shutdown, reboot, poweroff, halt, or init, optionally prefixed with sudo, and may not contain shell metacharacters.`)
      }
    }
  }

  /**
   * Normalise a config object in place: ensure the bridge block is complete
   * and valid, the array sections are arrays, and the optional sections are
   * well-formed. Shared by the full-file save path and the locked
   * read-modify-write path so both persist the same shape.
   */
  private normaliseConfig(config: HomebridgeConfig | null): NormalisedConfig {
    if (!config) {
      config = {} as HomebridgeConfig
    }

    if (!config.bridge) {
      config.bridge = {} as HomebridgeConfig['bridge']
    }

    // If bridge.port is a string, try and convert to a number
    if (typeof config.bridge.port === 'string') {
      config.bridge.port = Number.parseInt(config.bridge.port, 10)
    }

    // Ensure the bridge.port is valid
    if (!config.bridge.port || typeof config.bridge.port !== 'number' || config.bridge.port > 65533 || config.bridge.port < 1025) {
      config.bridge.port = Math.floor(Math.random() * (52000 - 51000 + 1) + 51000)
    }

    // Ensure bridge.username exists
    if (!config.bridge.username) {
      config.bridge.username = this.generateUsername()
    }

    // Ensure the username matches the required pattern
    if (!RE_USERNAME.test(config.bridge.username)) {
      if (RE_USERNAME.test(this.configService.homebridgeConfig.bridge.username)) {
        config.bridge.username = this.configService.homebridgeConfig.bridge.username
      } else {
        config.bridge.username = this.generateUsername()
      }
    }

    // Ensure bridge.pin exists
    if (!config.bridge.pin) {
      config.bridge.pin = this.generatePin()
    }

    // Ensure the pin matches the required pattern
    if (!RE_PIN.test(config.bridge.pin)) {
      if (RE_PIN.test(this.configService.homebridgeConfig.bridge.pin)) {
        config.bridge.pin = this.configService.homebridgeConfig.bridge.pin
      } else {
        config.bridge.pin = this.generatePin()
      }
    }

    // Ensure the bridge.name exists and is a string
    if (!config.bridge.name || typeof config.bridge.name !== 'string') {
      config.bridge.name = `Homebridge ${config.bridge.username.substring(config.bridge.username.length - 5).replace(RE_COLON, '')}`
    }

    // Ensure accessories is an array
    if (!config.accessories || !Array.isArray(config.accessories)) {
      config.accessories = []
    }

    // Ensure platforms is an array
    if (!config.platforms || !Array.isArray(config.platforms)) {
      config.platforms = []
    }

    // Reject unsafe restart/shutdown commands in the UI platform block.
    // Both save paths land here — the full-config JSON editor (`POST
    // /config-editor`) and the patch-style settings UI (`PUT/PATCH
    // /config-editor/ui` → `setPropertiesForUi`) — so this is the right
    // chokepoint for the allowlist check. Runs after the array-shape
    // coercion above so the find() below can't blow up on bad input.
    this.assertRestartCommandsSafe(config)

    // Ensure config.plugins is an array and not empty
    if (config.plugins && Array.isArray(config.plugins)) {
      if (!config.plugins.length) {
        delete config.plugins
      }
    } else if (config.plugins) {
      delete config.plugins
    }

    // Ensure config.mdns is valid
    if (config.mdns && typeof config.mdns !== 'object') {
      delete config.mdns
    }

    // Ensure config.disabledPlugins is an array
    if (config.disabledPlugins && !Array.isArray(config.disabledPlugins)) {
      delete config.disabledPlugins
    }

    // Both lists were made above where they were missing
    return config as NormalisedConfig
  }

  /**
   * Updates the config file
   */
  public async updateConfigFile(config: HomebridgeConfig) {
    const { previous, saved } = await this.writeConfigFile(config)

    // Most of what saves the whole file changes nothing of a plugin: a name, a port, a wallpaper. Looking up the plugins
    // can wait on npm where the UI has not listed them yet...only a save that can have changed a standing does it.
    if (!previous || !isDeepStrictEqual(this.standingsIn(previous), this.standingsIn(saved))) {
      await this.notePluginStandings(previous, saved)
    }
    return saved
  }

  /**
   * Write the whole config file, and answer it beside the file as it stood
   */
  private async writeConfigFile(config: HomebridgeConfig): Promise<{ previous: HomebridgeConfig | null, saved: HomebridgeConfig }> {
    // Wait until bootstrap-time migration has finished. Otherwise a save
    // landing during start() could race with the backup migration's
    // move/remove of legacy config.json.<ts> files.
    await this.ready
    const now = new Date()

    // There is no file before the first save, and one broken by hand cannot be read
    const previous = await this.getConfigFile().catch((): null => null)

    config = this.normaliseConfig(config)

    // Snapshot the existing config to a timestamped backup path before
    // overwriting. copyFile keeps the live file present (never unlinked)
    // so a crash between snapshot and write can't lose config.json. The
    // ENOENT case here means there isn't a live config yet — first
    // install or first save after wipe — so make sure the backup
    // directory exists ready for the next save and proceed.
    try {
      await copyFile(this.configService.configPath, resolve(this.configService.configBackupPath, `config.json.${now.getTime().toString()}`))
    } catch (e) {
      if (e.code === 'ENOENT') {
        await this.ensureBackupPathExists()
      } else {
        this.logger.warn(`Could not create a backup of the config.json file to ${this.configService.configBackupPath} as ${e.message}.`)
      }
    }

    // Atomic write via shared JsonFileStore: write-temp + fsync + rename
    // under the per-path mutex. Closes both the half-written-file
    // window AND the concurrent read-modify-write race when this method
    // is reached from multiple in-flight save endpoints at once.
    await this.jsonStore.write(this.configService.configPath, config, { spaces: 4 })

    this.logger.log('Changes to config.json saved.')

    // Parse the config for ui settings
    const configCopy = JSON.parse(JSON.stringify(config))
    this.configService.parseConfig(configCopy)

    return { previous, saved: config }
  }

  /**
   * Read-modify-write of config.json inside the JsonFileStore's per-path
   * mutex. The mutator receives the current config, fresh from disk and
   * normalised, and mutates it in place; its return value is handed back to
   * the caller.
   *
   * The targeted mutation endpoints (disable/enable plugin, the ui hide
   * lists, per-bridge properties, per-plugin config) used to read via
   * getConfigFile() outside the lock and then persist the whole file - so
   * two concurrent calls both loaded the same baseline and the second write
   * silently discarded the first's change. Only full-file saves, where the
   * caller intentionally supplies the entire config, stay on
   * updateConfigFile().
   */
  private async mutateConfigFile<R>(mutator: (config: NormalisedConfig) => R | Promise<R>): Promise<R> {
    // Wait until bootstrap-time migration has finished, same as
    // updateConfigFile().
    await this.ready
    const now = new Date()

    // Set before it is read: the store always calls the function before `mutate()` is done
    let result!: R
    await this.jsonStore.mutate<HomebridgeConfig>(
      this.configService.configPath,
      async (current) => {
        const config = this.normaliseConfig(current)
        result = await mutator(config)
        // The mutators here never touch the restart commands, but keep the
        // allowlist chokepoint on every path that persists the file.
        this.assertRestartCommandsSafe(config)
        return config
      },
      {
        spaces: 4,
        backupTo: resolve(this.configService.configBackupPath, `config.json.${now.getTime().toString()}`),
      },
    )

    this.logger.log('Changes to config.json saved.')

    // Re-parse the saved config into the runtime config service so
    // subsequent reads reflect the change.
    const updatedConfig = await this.getConfigFile()
    this.configService.parseConfig(JSON.parse(JSON.stringify(updatedConfig)))

    return result
  }

  /**
   * Return the config for a specific plugin
   */
  public async getConfigForPlugin(pluginName: string) {
    const [plugin, config] = await Promise.all([
      await this.pluginsService.getPluginAlias(pluginName),
      await this.getConfigFile(),
    ])

    if (!plugin.pluginAlias) {
      throw new BadRequestException('Plugin alias could not be determined.')
    }

    return this.pluginsService.filterConfigBlocksForPlugin(config, pluginName, plugin)
  }

  /**
   * Update the config for a specific plugin
   */
  public async updateConfigForPlugin(pluginName: string, pluginConfig: Record<string, any>[]) {
    const { saved } = await this.replacePluginBlocks(pluginName, pluginConfig)
    return saved
  }

  /**
   * Put a plugin's blocks in the place of the ones config.json holds for it, and
   * answer the blocks taken out, the saved ones and the lists that decide whether
   * Homebridge loads the plugin. Every save of a plugin's blocks comes through
   * here, which notes a change of its standing whether or not the caller asks for
   * the restart info.
   */
  private async replacePluginBlocks(pluginName: string, pluginConfig: Record<string, any>[]): Promise<{
    lists: PluginLists
    removed: Record<string, any>[]
    saved: Record<string, any>[]
  }> {
    // The alias lookup does plugin io, so it runs outside the config lock.
    const plugin = await this.pluginsService.getPluginAlias(pluginName)

    if (!plugin.pluginAlias) {
      throw new BadRequestException('Plugin alias could not be determined.')
    }

    const arrayKey = plugin.pluginType === 'accessory'
      ? 'accessories'
      : 'platforms'

    // Ensure the update contains an array
    if (!Array.isArray(pluginConfig)) {
      throw new BadRequestException('Plugin Config must be an array.')
    }

    // Validate each block in the array
    for (const block of pluginConfig) {
      if (typeof block !== 'object' || Array.isArray(block)) {
        throw new BadRequestException('Plugin config must be an array of objects.')
      }
      // A plugin schema that has an alias but no type gives the key `null` here, as it always has
      block[String(plugin.pluginType)] = plugin.pluginAlias
    }

    // Try and keep any _bridge object 'clean'
    pluginConfig.forEach((block) => {
      if (block._bridge) {
        // Matter is only supported for platform-based plugins, not accessory-based plugins
        if (plugin.pluginType === 'accessory' && block._bridge.matter) {
          this.logger.warn(`Removing Matter configuration from accessory-based plugin: ${pluginName}`)
          delete block._bridge.matter
        }

        // The env object is only compatible with homebridge 1.8.0 and above
        const isEnvObjAllowed = gte(this.configService.homebridgeVersion, '1.8.0')

        Object.keys(block._bridge).forEach((key) => {
          if (key === 'env' && isEnvObjAllowed) {
            Object.keys(block._bridge.env).forEach((envKey) => {
              if (block._bridge.env[envKey] === undefined || typeof block._bridge.env[envKey] !== 'string' || block._bridge.env[envKey].trim() === '') {
                delete block._bridge.env[envKey]
              }
            })

            // If the result of env is an empty object, remove it
            if (Object.keys(block._bridge.env).length === 0) {
              delete block._bridge.env
            }
          } else {
            if (block._bridge[key] === undefined || (typeof block._bridge[key] === 'string' && block._bridge[key].trim() === '')) {
              delete block._bridge[key]
            }
          }
        })
      }
    })

    // Remove the existing blocks and put the new ones back in the same
    // location, against a fresh read of the config inside the lock.
    const change = await this.mutateConfigFile((config) => {
      const removed: Record<string, any>[] = []
      let positionIndices: number | undefined

      const removeExisting = (block: Record<string, any>, index: number) => {
        if (this.pluginsService.isPluginBlock(block, pluginName, plugin)) {
          // Where the plugin's first block was: nothing before it is removed, so the same index holds in the
          // filtered list. A later block's index would not (it counts the removed blocks before it).
          positionIndices ??= index
          removed.push(block)
          return false
        } else {
          return true
        }
      }

      if (arrayKey === 'accessories') {
        config.accessories = config.accessories?.filter(removeExisting) || []
        if (positionIndices !== undefined) {
          config.accessories?.splice(positionIndices, 0, ...(pluginConfig as AccessoryConfig[]))
        } else {
          config.accessories?.push(...(pluginConfig as AccessoryConfig[]))
        }
      } else {
        config.platforms = config.platforms?.filter(removeExisting) || []
        if (positionIndices !== undefined) {
          config.platforms?.splice(positionIndices, 0, ...(pluginConfig as PlatformConfig[]))
        } else {
          config.platforms?.push(...(pluginConfig as PlatformConfig[]))
        }
      }

      return {
        lists: { disabledPlugins: config.disabledPlugins, plugins: config.plugins },
        removed,
        saved: pluginConfig,
      }
    })

    this.noteStanding(
      pluginName,
      this.standingOf(pluginName, change.lists, change.removed),
      this.standingOf(pluginName, change.lists, change.saved),
    )
    return change
  }

  /**
   * Set a specific property for the Homebridge UI
   */
  /**
   * Get a property from the UI config
   */
  public async getPropertyForUi(property: string) {
    // 1. Get the current config for the Homebridge UI
    const config = await this.getConfigFile()
    const pluginConfig = config.platforms.find(x => x.platform === 'config')

    // 2. Get the property value, supporting dot notation for nested properties
    if (property.includes('.')) {
      const properties = property.split('.')
      let current = pluginConfig

      for (const prop of properties) {
        if (current && typeof current === 'object') {
          current = current[prop]
        } else {
          return undefined
        }
      }
      return current
    }

    return pluginConfig?.[property]
  }

  public async setPropertyForUi(property: string, value: any) {
    await this.setPropertiesForUi({ [property]: value })
  }

  /**
   * Apply multiple UI config properties in a single read/write of the
   * Homebridge config file. The settings page batches concurrent field
   * changes here so a burst of edits collapses into one disk write.
   */
  public async setPropertiesForUi(properties: Record<string, any>): Promise<void> {
    if (!properties || typeof properties !== 'object' || Array.isArray(properties)) {
      throw new BadRequestException('Properties must be a key/value object.')
    }

    const entries = Object.entries(properties)
    if (entries.length === 0) {
      return
    }

    if (entries.some(([key]) => key === 'platform')) {
      throw new BadRequestException('Cannot update the platform property.')
    }

    const forbiddenKeys = ['__proto__', 'constructor', 'prototype']
    const offending = entries.find(([key]) => key.split('.').some(segment => forbiddenKeys.includes(segment)))
    if (offending) {
      throw new BadRequestException(`Property "${offending[0]}" contains a forbidden key segment.`)
    }

    // Read-modify-write inside the JsonFileStore's per-path mutex so
    // two concurrent PATCH calls (multi-tab settings save, batched
    // field edits) can't both load the same baseline and clobber each
    // other on write. The mutator runs synchronously inside the lock;
    // the mutate() call also handles the atomic write-temp/fsync/
    // rename and the rotating backup snapshot.
    await this.ready
    const now = new Date()
    await this.jsonStore.mutate<HomebridgeConfig>(
      this.configService.configPath,
      (config) => {
        if (!config) {
          config = {} as HomebridgeConfig
        }
        if (!config.platforms || !Array.isArray(config.platforms)) {
          config.platforms = []
        }
        let pluginConfig = config.platforms.find(x => x.platform === 'config') as PlatformConfig | undefined
        if (!pluginConfig) {
          pluginConfig = { platform: 'config' } as PlatformConfig
          config.platforms.push(pluginConfig)
        }
        for (const [property, value] of entries) {
          this.applyPropertyToPluginConfig(pluginConfig, property, value)
        }
        config.platforms[config.platforms.findIndex(x => x.platform === 'config')] = this.cleanUpUiConfig(pluginConfig)
        // Restart-command allowlist runs on the same chokepoint as the
        // full-config save path so a crafted PATCH can't smuggle an
        // unsafe `ui.restart` value past the runtime guard.
        this.assertRestartCommandsSafe(config)
        return config
      },
      {
        spaces: 4,
        backupTo: resolve(this.configService.configBackupPath, `config.json.${now.getTime().toString()}`),
      },
    )

    // Re-parse the saved config into the runtime config service so
    // subsequent reads reflect the patched UI block.
    const updatedConfig = await this.getConfigFile()
    this.configService.parseConfig(JSON.parse(JSON.stringify(updatedConfig)))
    this.logger.log('Changes to config.json saved.')

    // If the scheduled-backup toggle changed, re-register the cron
    // immediately. Otherwise the scheduler keeps using the value
    // captured at module construction and the user's toggle does
    // nothing until the next UI restart.
    if (entries.some(([key]) => key === 'scheduledBackupDisable')) {
      this.backupService.refreshBackupSchedule()
    }
  }

  private applyPropertyToPluginConfig(pluginConfig: any, property: string, value: any): void {
    if (property.includes('.')) {
      const properties = property.split('.')
      let current = pluginConfig

      for (let i = 0; i < properties.length - 1; i += 1) {
        const pathSegment = properties[i]
        const hasOwnSegment = Object.hasOwn(current, pathSegment)
        if (!hasOwnSegment && pathSegment in current) {
          throw new BadRequestException(`Property "${property}" contains an invalid nested key segment.`)
        }
        if (!hasOwnSegment) {
          current[pathSegment] = {}
        }
        if (typeof current[pathSegment] !== 'object' || Array.isArray(current[pathSegment])) {
          throw new BadRequestException(`Property "${property}" cannot traverse through a non-object value.`)
        }
        current = current[pathSegment]
      }

      current[properties[properties.length - 1]] = value
    } else {
      pluginConfig[property] = value
    }
  }

  /**
   * Find the UI's own platform block in the given config, creating it when the
   * config has none. A config.json without a `platform: config` block is a
   * supported state (ConfigService falls back to a stub at startup - the
   * standalone mode), but the mutation endpoints below dereference the block
   * unconditionally and each returned a 500 TypeError in that state.
   */
  private findOrCreateUiConfigBlock(config: NormalisedConfig): PlatformConfig {
    let pluginConfig = config.platforms.find(x => x.platform === 'config') as PlatformConfig | undefined
    if (!pluginConfig) {
      pluginConfig = { platform: 'config' } as PlatformConfig
      config.platforms.push(pluginConfig)
    }
    return pluginConfig
  }

  /**
   * Set the accessory control blacklist (this request is not partial)
   */
  public async setAccessoryControlInstanceBlacklist(value: string[]) {
    await this.mutateConfigFile((config) => {
      const pluginConfig = this.findOrCreateUiConfigBlock(config)

      if (!pluginConfig.accessoryControl) {
        pluginConfig.accessoryControl = {}
      }
      pluginConfig.accessoryControl.instanceBlacklist = (value || [])
        .filter(x => typeof x === 'string' && x.trim() !== '' && RE_USERNAME.test(x.trim()))
        .map(x => x.trim().toUpperCase())
        .sort((a, b) => a.localeCompare(b))

      config.platforms[config.platforms.findIndex(x => x.platform === 'config')] = this.cleanUpUiConfig(pluginConfig)
    })
  }

  /**
   * Get the plugin hide update list
   */
  public async getPluginsHideUpdatesFor(): Promise<string[]> {
    // 1. Get the current config for the Homebridge UI
    const config = await this.getConfigFile()
    const pluginConfig = config.platforms.find(x => x.platform === 'config')

    // 2. Return the hideUpdatesFor list or empty array if not set
    return pluginConfig?.plugins?.hideUpdatesFor || []
  }

  /**
   * Set the plugin hide update list (this request is not partial)
   */
  public async setPluginsHideUpdatesFor(value: string[]) {
    await this.mutateConfigFile((config) => {
      const pluginConfig = this.findOrCreateUiConfigBlock(config)

      if (!pluginConfig.plugins) {
        pluginConfig.plugins = {}
      }
      pluginConfig.plugins.hideUpdatesFor = (value || [])
        .filter(x => typeof x === 'string' && x.trim() !== '' && RE_PLUGIN_NAME.test(x.trim()))
        .map(x => x.trim().toLowerCase())

      config.platforms[config.platforms.findIndex(x => x.platform === 'config')] = this.cleanUpUiConfig(pluginConfig)
    })
  }

  /**
   * Get the plugin hide child-bridge-setup recommendation list
   */
  public async getPluginsHideChildBridgeSetupFor(): Promise<string[]> {
    const config = await this.getConfigFile()
    const pluginConfig = config.platforms.find(x => x.platform === 'config')
    return pluginConfig?.plugins?.hideChildBridgeSetupFor || []
  }

  /**
   * Set the plugin hide child-bridge-setup recommendation list (this request is not partial)
   */
  public async setPluginsHideChildBridgeSetupFor(value: string[]) {
    await this.mutateConfigFile((config) => {
      const pluginConfig = this.findOrCreateUiConfigBlock(config)

      if (!pluginConfig.plugins) {
        pluginConfig.plugins = {}
      }
      pluginConfig.plugins.hideChildBridgeSetupFor = (value || [])
        .filter(x => typeof x === 'string' && x.trim() !== '' && RE_PLUGIN_NAME.test(x.trim()))
        .map(x => x.trim().toLowerCase())

      config.platforms[config.platforms.findIndex(x => x.platform === 'config')] = this.cleanUpUiConfig(pluginConfig)
    })
  }

  /**
   * Get a specific bridge configuration by username
   * Returns an object with username and boolean flags (defaults to false if not set)
   */
  public async getBridge(username: string): Promise<HomebridgeUiBridgeConfig | null> {
    // Validate username format
    if (!username || !RE_USERNAME.test(username.trim())) {
      return null
    }

    const config = await this.getConfigFile()
    const pluginConfig = config.platforms.find(x => x.platform === 'config')
    const normalizedUsername = username.trim().toUpperCase()

    const bridge = pluginConfig?.bridges?.find((b: HomebridgeUiBridgeConfig) => b.username.toUpperCase() === normalizedUsername)

    // Always return an object with consistent structure
    return {
      username: normalizedUsername,
      hideHapAlert: bridge?.hideHapAlert || false,
      hideMatterAlert: bridge?.hideMatterAlert || false,
      scheduledRestartCron: bridge?.scheduledRestartCron || null,
      // Spread any other properties that might exist on the bridge
      ...(bridge
        ? Object.keys(bridge).reduce<Record<string, any>>((acc, key) => {
            if (key !== 'username' && key !== 'hideHapAlert' && key !== 'hideMatterAlert' && key !== 'scheduledRestartCron') {
              acc[key] = bridge[key]
            }
            return acc
          }, {})
        : {}),
    }
  }

  /**
   * Update a specific bridge property
   */
  private async updateBridgeProperty(username: string, property: string, value: any): Promise<void> {
    // Validate username format
    if (!username || !RE_USERNAME.test(username.trim())) {
      throw new NotFoundException('Invalid bridge username format')
    }

    const normalizedUsername = username.trim().toUpperCase()

    await this.mutateConfigFile((config) => {
      const pluginConfig = this.findOrCreateUiConfigBlock(config)

      // Initialize bridges array if it doesn't exist
      if (!pluginConfig.bridges) {
        pluginConfig.bridges = []
      }

      let bridge = pluginConfig.bridges.find((b: HomebridgeUiBridgeConfig) => b.username.toUpperCase() === normalizedUsername)

      // Check if value is "truthy" - for booleans this is true, for strings this is non-empty, for null/undefined this is false
      const shouldSet = value !== null && value !== undefined && value !== false && value !== '' && value !== 'never'

      if (shouldSet) {
        // Set property to the value
        if (!bridge) {
          bridge = { username: normalizedUsername }
          pluginConfig.bridges.push(bridge)
        }
        bridge[property] = value
      } else {
        // Remove the property
        if (bridge) {
          delete bridge[property]

          // Remove bridge if it has no properties other than username
          const hasOtherProps = Object.keys(bridge).some(key => key !== 'username')
          if (!hasOtherProps) {
            pluginConfig.bridges = pluginConfig.bridges.filter((b: HomebridgeUiBridgeConfig) => b.username.toUpperCase() !== normalizedUsername)
          }
        }
      }

      config.platforms[config.platforms.findIndex(x => x.platform === 'config')] = this.cleanUpUiConfig(pluginConfig)
    })
  }

  /**
   * Set hideHapAlert for a specific bridge
   */
  public async setBridgeHideHapAlert(username: string, value: boolean): Promise<void> {
    await this.updateBridgeProperty(username, 'hideHapAlert', value)
  }

  /**
   * Set hideMatterAlert for a specific bridge
   */
  public async setBridgeHideMatterAlert(username: string, value: boolean): Promise<void> {
    await this.updateBridgeProperty(username, 'hideMatterAlert', value)
  }

  /**
   * Set scheduledRestartCron for a specific bridge
   */
  public async setBridgeScheduledRestartCron(username: string, value: string | null): Promise<void> {
    await this.updateBridgeProperty(username, 'scheduledRestartCron', value)
  }

  /**
   * Mark a plugin as disabled
   */
  public async disablePlugin(pluginName: string) {
    if (pluginName === this.configService.name) {
      throw new BadRequestException('Disabling this plugin is now allowed.')
    }

    return this.mutateConfigFile((config) => {
      if (!Array.isArray(config.disabledPlugins)) {
        config.disabledPlugins = []
      }

      config.disabledPlugins.push(pluginName)
      return config.disabledPlugins
    })
  }

  /**
   * Mark a plugin as enabled
   */
  public async enablePlugin(pluginName: string) {
    // The mutator always runs and returns the (possibly untouched) list; the
    // write is a no-op change when the plugin was not in the list, which is
    // the price of doing the check against a fresh read inside the lock.
    const { after, before, disabledPlugins } = await this.mutateConfigFile((config) => {
      // The blocks are left as they are, and only whether Homebridge would load the plugin can change
      const before = this.standingOf(pluginName, config, [])

      if (!Array.isArray(config.disabledPlugins)) {
        config.disabledPlugins = []
      }

      const idx = config.disabledPlugins.findIndex(x => x === pluginName)
      if (idx > -1) {
        config.disabledPlugins.splice(idx, 1)
      }

      return {
        after: this.standingOf(pluginName, config, []),
        before,
        disabledPlugins: config.disabledPlugins,
      }
    })

    this.noteStanding(pluginName, before, after)
    return disabledPlugins
  }

  /**
   * How a plugin stands in a config, by the blocks that are its own. Homebridge
   * loads a plugin that is not in `disabledPlugins` and, where the file holds a
   * `plugins` list, is in that one.
   */
  private standingOf(pluginName: string, { disabledPlugins, plugins }: PluginLists, blocks: Record<string, any>[]): PluginStanding {
    return {
      loads: !(Array.isArray(disabledPlugins) && disabledPlugins.includes(pluginName))
        && (!Array.isArray(plugins) || plugins.includes(pluginName)),
      bridges: blocks.map(block => block._bridge),
    }
  }

  /**
   * What decides how every plugin stands in a config: the lists, and the bridge
   * of each block beside the name the block is there under.
   */
  private standingsIn({ accessories = [], disabledPlugins, platforms = [], plugins }: HomebridgeConfig) {
    return {
      accessories: accessories.map(block => [block?.accessory, block?._bridge]),
      disabledPlugins,
      platforms: platforms.map(block => [block?.platform, block?._bridge]),
      plugins,
    }
  }

  /**
   * Note a save that changed how a plugin stands, once the file is written.
   * `before` is null where the file as it stood could not be read, which counts
   * as a change.
   */
  private noteStanding(pluginName: string, before: PluginStanding | null, after: PluginStanding): void {
    if (!isDeepStrictEqual(before, after)) {
      this.pluginsService.notePluginChange(pluginName)
    }
  }

  /**
   * Note each plugin that states `liveConfig` whose standing a save of the whole
   * file changed, and answer every such plugin with its blocks in the saved file.
   * That file is already written, and nothing here may fail the save: a plugin
   * that cannot be read is left out, and its standing counts as changed.
   */
  private async notePluginStandings(previous: HomebridgeConfig | null, saved: HomebridgeConfig): Promise<LiveConfigPlugin[]> {
    try {
      const names = await this.pluginsService.getLiveConfigPluginNames()
      const plugins = await Promise.all(names.map(async (name): Promise<LiveConfigPlugin | null> => {
        try {
          const alias = await this.pluginsService.getPluginAlias(name)
          const blocksIn = (config: HomebridgeConfig) => this.pluginsService.filterConfigBlocksForPlugin(config, name, alias)
          const blocks = blocksIn(saved)
          const standing = this.standingOf(name, saved, blocks)
          this.noteStanding(name, previous && this.standingOf(name, previous, blocksIn(previous)), standing)
          return { alias, blocks, name, standing }
        } catch (e) {
          this.logger.warn(`Could not read the config blocks of ${name} after saving config.json as ${e.message}.`)
          this.pluginsService.notePluginChange(name)
          return null
        }
      }))
      return plugins.filter(plugin => plugin !== null)
    } catch (e) {
      this.logger.warn(`Could not read the installed plugins after saving config.json as ${e.message}.`)
      return []
    }
  }

  /**
   * Whether the running plugin takes up a save of its config, with no restart.
   * It has to be running as the saved file has it: Homebridge answers, loaded the
   * plugin with these blocks, and has each child bridge they name up. Anything
   * that cannot be told keeps the restart prompt.
   */
  private async takesUpSave(
    pluginName: string,
    { bridges, loads }: PluginStanding,
    childBridges: ChildBridgeMetadata[] | null,
  ): Promise<boolean> {
    if (!loads || !bridges.length || !Array.isArray(childBridges) || this.pluginsService.hasNotedChange(pluginName)) {
      return false
    }

    // The answer is read as it came from the Homebridge process...an entry with no username can match no block, and it is
    // passed over
    const running = new Set(childBridges
      .filter(bridge => bridge?.status === 'ok' && typeof bridge.username === 'string')
      .map(({ username }) => username.toUpperCase()))
    const isRunning = (bridge: any) => bridge === undefined
      || (typeof bridge?.username === 'string' && running.has(bridge.username.toUpperCase()))

    return bridges.every(isRunning) && await this.pluginsService.statesLiveConfig(pluginName)
  }

  /**
   * Compute the restart-info wrapper used by the mutation endpoints when
   * the caller passes `?include=restart-info`. Carries the child bridges
   * Homebridge answered with and, for plugin-scoped mutations, only that
   * plugin's, which spares the frontend a follow-up request to
   * `/status/homebridge/child-bridges` after every save. The config is
   * already on disk here, and nothing in the answer may fail the save: none
   * at all (null), or one that is not a list, leaves `affectedBridges` empty.
   */
  private buildRestartInfo<T>(payload: T, childBridges: ChildBridgeMetadata[] | null, pluginName: string | null): ConfigEditorRestartInfo<T> {
    return {
      config: payload,
      affectedBridges: Array.isArray(childBridges)
        ? childBridges.filter(bridge => pluginName === null || bridge?.plugin === pluginName)
        : [],
    }
  }

  /**
   * Which child bridges must restart after a save that put a plugin's `saved` blocks in the place of the `removed`
   * ones, out of the plugin's `bridges`. An empty list means Homebridge itself, which is what the prompt offers for
   * an empty list. The rules are those of the JSON config editor.
   */
  private childBridgesToRestart(
    removed: Record<string, any>[],
    saved: Record<string, any>[],
    bridges: ChildBridgeMetadata[],
  ): ChildBridgeMetadata[] {
    // Only the main bridge takes up a block or a `_bridge` that was added, changed or removed
    if (!isDeepStrictEqual(removed.map(block => block._bridge), saved.map(block => block._bridge))) {
      return []
    }

    // The blocks stand as they did, so they pair up by position. With no block changed, a restart can still be waiting
    // from an earlier save, and nothing says for which block: every block counts.
    const changed = saved.filter((block, index) => !isDeepStrictEqual(block, removed[index]))
    const toRestart = new Set<ChildBridgeMetadata>()
    for (const { _bridge } of changed.length ? changed : saved) {
      // Homebridge and config.json can differ in the case of a username
      const username = typeof _bridge?.username === 'string'
        ? _bridge.username.toUpperCase()
        : null
      const bridge = bridges.find(x => typeof x?.username === 'string' && x.username.toUpperCase() === username)
      // No bridge: the block is on the main bridge, or on a child bridge that is not running, which only the main
      // bridge can start
      if (!bridge) {
        return []
      }
      toRestart.add(bridge)
    }
    return [...toRestart]
  }

  /**
   * `updateConfigFile` + restart-info wrapper. Used by the controller when
   * the caller opts in via `?include=restart-info`.
   */
  public async updateConfigFileWithRestartInfo(config: HomebridgeConfig): Promise<ConfigEditorRestartInfo<HomebridgeConfig>> {
    const { previous, saved } = await this.writeConfigFile(config)
    const livePlugins = await this.notePluginStandings(previous, saved)
    const childBridges = await this.childBridgesService.askChildBridges()

    const accessory = new Set<string>()
    const platform = new Set<string>()
    for (const { alias, blocks, name, standing } of livePlugins) {
      if (await this.takesUpSave(name, standing, childBridges)) {
        const values = alias.pluginType === 'accessory'
          ? accessory
          : platform
        blocks.forEach(block => values.add(block[String(alias.pluginType)]))
      }
    }

    return {
      ...this.buildRestartInfo(saved, childBridges, null),
      liveBlocks: {
        accessory: [...accessory],
        platform: [...platform],
      },
    }
  }

  public async updateConfigForPluginWithRestartInfo(pluginName: string, pluginConfig: Record<string, any>[]): Promise<ConfigEditorRestartInfo<Record<string, any>[]>> {
    const { lists, removed, saved } = await this.replacePluginBlocks(pluginName, pluginConfig)
    const childBridges = await this.childBridgesService.askChildBridges()
    const restartInfo = this.buildRestartInfo(saved, childBridges, pluginName)
    const restartRequired = !await this.takesUpSave(pluginName, this.standingOf(pluginName, lists, saved), childBridges)

    return {
      ...restartInfo,
      // A save that needs a restart names only the bridges to restart. One that needs none shows no prompt, and its
      // list stays the plugin's bridges.
      affectedBridges: restartRequired
        ? this.childBridgesToRestart(removed, saved, restartInfo.affectedBridges)
        : restartInfo.affectedBridges,
      restartRequired,
    }
  }

  public async disablePluginWithRestartInfo(pluginName: string): Promise<ConfigEditorRestartInfo<string[]>> {
    // Disable first, then capture the snapshot — mirrors the enable path
    // and avoids the case where an IPC failure (e.g. Homebridge
    // restarting) before mutation blocks the user-requested disable from
    // ever running. askChildBridges never throws, and the disable still
    // completes where IPC is unavailable.
    const disabledPlugins = await this.disablePlugin(pluginName)
    return this.buildRestartInfo(disabledPlugins, await this.childBridgesService.askChildBridges(), pluginName)
  }

  public async enablePluginWithRestartInfo(pluginName: string): Promise<ConfigEditorRestartInfo<string[]>> {
    const disabledPlugins = await this.enablePlugin(pluginName)
    return this.buildRestartInfo(disabledPlugins, await this.childBridgesService.askChildBridges(), pluginName)
  }

  /**
   * List config backups (newest first by timestamp suffix).
   */
  public async listConfigBackups() {
    const dirContents = await readdir(this.configService.configBackupPath)

    return dirContents
      .filter(x => x.match(RE_CONFIG_BACKUP))
      .map((x) => {
        const ext = x.split('.')
        if (ext.length === 3 && !Number.isNaN(ext[2] as any)) {
          return {
            id: ext[2],
            timestamp: new Date(Number.parseInt(ext[2], 10)),
            file: x,
          }
        } else {
          return null
        }
      })
      .filter((x): x is NonNullable<typeof x> => !!x && !Number.isNaN(x.timestamp.getTime()))
      .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime())
  }

  /**
   * Returns a config backup
   * @param backupId
   */
  public async getConfigBackup(backupId: number) {
    const requestedBackupPath = resolve(this.configService.configBackupPath, `config.json.${backupId}`)

    // Check backup file exists
    if (!await pathExists(requestedBackupPath)) {
      throw new NotFoundException(`Backup ${backupId} Not Found`)
    }

    // Read source backup
    return await readFile(requestedBackupPath)
  }

  /**
   * Delete a config backup
   * @param backupId
   */
  public async deleteConfigBackup(backupId: number) {
    const requestedBackupPath = resolve(this.configService.configBackupPath, `config.json.${backupId}`)

    // Check backup file exists
    if (!await pathExists(requestedBackupPath)) {
      throw new NotFoundException(`Backup ${backupId} Not Found`)
    }

    // Delete the backup file
    await unlink(resolve(this.configService.configBackupPath, `config.json.${backupId}`))
  }

  /**
   * Delete all config backups
   */
  public async deleteAllConfigBackups() {
    const backups = await this.listConfigBackups()

    // Delete each backup file
    for (const backupFile of backups) {
      await unlink(resolve(this.configService.configBackupPath, backupFile.file))
    }
  }

  /**
   * Ensure the backup file path exists
   */
  private async ensureBackupPathExists() {
    try {
      await ensureDir(this.configService.configBackupPath)
    } catch (e) {
      this.logger.error(`Could not create directory for config backups ${this.configService.configBackupPath} as ${e.message}.`)
      this.logger.error(`Config backups will continue to use ${this.configService.storagePath}.`)
      this.configService.configBackupPath = this.configService.storagePath
    }
  }

  /**
   * Remove config.json backup files older than 60 days
   */
  public async cleanupConfigBackups() {
    try {
      const backups = await this.listConfigBackups()

      for (const backup of backups) {
        if (dayjs().diff(dayjs(backup.timestamp), 'day') >= 60) {
          await remove(resolve(this.configService.configBackupPath, backup.file))
        }
      }
    } catch (e) {
      this.logger.warn(`Failed to cleanup old config.json backup files as ${e.message}`)
    }
  }

  /**
   * This is a one-time script to move config.json.xxxxx backup files to the new location ./backups/config
   */
  private async migrateConfigBackups() {
    try {
      if (this.configService.configBackupPath === this.configService.storagePath) {
        this.logger.error('Skipping migration of existing config.json backups...')
        return
      }

      const dirContents = await readdir(this.configService.storagePath)

      const backups = dirContents
        .filter(x => x.match(RE_CONFIG_BACKUP))
        .sort((a, b) => {
          const ta = Number.parseInt(a.split('.')[2], 10)
          const tb = Number.parseInt(b.split('.')[2], 10)
          return tb - ta
        })

      // Move the last 100 to the new location
      for (const backupFileName of backups.splice(0, 100)) {
        const sourcePath = resolve(this.configService.storagePath, backupFileName)
        const targetPath = resolve(this.configService.configBackupPath, backupFileName)
        await move(sourcePath, targetPath, { overwrite: true })
      }

      // Delete the rest
      for (const backupFileName of backups) {
        const sourcePath = resolve(this.configService.storagePath, backupFileName)
        await remove(sourcePath)
      }
    } catch (e) {
      this.logger.warn(`Migrating config.json backups to new location failed as ${e.message}.`)
    }
  }

  /**
   * Generates a new random pin
   */
  public generatePin() {
    let code: string | Array<any> = `${randomInt(10000000, 100000000)}`
    code = code.split('')
    code.splice(3, 0, '-')
    code.splice(6, 0, '-')
    code = code.join('')
    return code
  }

  /**
   * Generates a new random username
   */
  public generateUsername() {
    const hexDigits = '0123456789ABCDEF'
    let username = '0E:'
    for (let i = 0; i < 5; i += 1) {
      username += hexDigits.charAt(randomInt(0, 16))
      username += hexDigits.charAt(randomInt(0, 16))
      if (i !== 4) {
        username += ':'
      }
    }
    return username
  }

  /**
   * Removes empty objects and arrays from the provided object
   * Warning: This will modify the object in place, so use with caution.
   * @param {Record<string, any>} obj
   * @return {void}
   * @private
   */
  private removeEmpty(obj: Record<string, any>): void {
    Object.keys(obj).forEach((key) => {
      const value = obj[key]
      if (value === '' || value === null || value === undefined || value === false || (Array.isArray(value) && value.length === 0)) {
        // Checking for 'false' is okay for the UI as all defaults are false
        delete obj[key]
      } else if (typeof value === 'object') {
        this.removeEmpty(value)
        if (Object.keys(value).length === 0) {
          delete obj[key]
        }
      }
    })
  }

  /**
   * Cleans up the UI config object
   * - Removes empty objects and arrays
   * - Ensures the name key is first and platform key is last
   * @param {Record<string, any>} uiConfig
   * @return {Record<string, any>}
   * @private
   */
  private cleanUpUiConfig(uiConfig: Record<string, any>): PlatformConfig {
    // Name key first, platform key last
    const { name, platform, ...rest } = uiConfig
    const cleanedUiConfig: PlatformConfig = {
      name,
      platform: platform || 'config',
      ...rest,
    }

    // Clean up bridges array - remove entries without a username
    if (Array.isArray(cleanedUiConfig.bridges)) {
      cleanedUiConfig.bridges = cleanedUiConfig.bridges.filter(bridge => bridge && bridge.username)
    }

    this.removeEmpty(cleanedUiConfig)
    return cleanedUiConfig
  }

  /**
   * Get the Matter port range configuration
   */
  public async getMatterPortRange(): Promise<{ start?: number, end?: number }> {
    const config = await this.getConfigFile()
    return {
      start: config.matterPorts?.start,
      end: config.matterPorts?.end,
    }
  }

  /**
   * Set the Matter port range configuration
   */
  public async setMatterPortRange(value: { start?: number | null, end?: number | null }): Promise<void> {
    this.validateMatterPortRange(value)

    const config = await this.getConfigFile()

    // Clean null values
    if (value.start === null || value.start === undefined) {
      delete value.start
    }
    if (value.end === null || value.end === undefined) {
      delete value.end
    }

    // Remove matterPorts if neither start nor end is specified
    if (!value.start && !value.end) {
      delete config.matterPorts
    } else {
      config.matterPorts = {}
      if (value.start) {
        config.matterPorts.start = value.start
      }
      if (value.end) {
        config.matterPorts.end = value.end
      }
    }

    // Written under the config lock, so a save that lands at the same time is not lost
    const matterPorts = config.matterPorts
    await this.mutateConfigFile((fresh) => {
      delete fresh.matterPorts
      // Bring matterPorts after ports in config ordering
      const { bridge, ports, ...rest } = fresh
      const ordered = matterPorts
        ? (ports
            ? { bridge, ports, matterPorts, ...rest }
            : { bridge, matterPorts, ...rest })
        : (ports
            ? { bridge, ports, ...rest }
            : { bridge, ...rest })
      for (const key of Object.keys(fresh)) {
        delete fresh[key]
      }
      Object.assign(fresh, ordered)
    })
  }

  /**
   * Validate the Matter port range configuration
   */
  private validateMatterPortRange(value: { start?: number | null, end?: number | null }): void {
    if (value.start !== null && value.start !== undefined) {
      if (typeof value.start !== 'number' || value.start < 1025 || value.start > 65533) {
        throw new BadRequestException('Matter port range start must be a number between 1025 and 65533.')
      }
    }
    if (value.end !== null && value.end !== undefined) {
      if (typeof value.end !== 'number' || value.end < 1025 || value.end > 65533) {
        throw new BadRequestException('Matter port range end must be a number between 1025 and 65533.')
      }
    }
    if (value.start && value.end && value.start >= value.end) {
      throw new BadRequestException('Matter port range start must be less than end.')
    }
  }

  /**
   * Get the Matter configuration from config.bridge.matter.
   * Returns null when Matter is not configured at all. When configured the
   * block is returned as-is, including `enabled: false` for the in-place
   * disabled state (callers check `enabled` to tell disabled from absent).
   */
  public async getMatterConfig(): Promise<MatterConfig | null> {
    const config = await this.getConfigFile()
    return config.bridge.matter || null
  }

  /**
   * Update the Matter configuration in config.bridge.matter
   */
  public async updateMatterConfig(matterConfig: MatterConfig): Promise<MatterConfig> {
    // Validate the configuration
    this.validateMatterConfig(matterConfig)

    await this.mutateConfigFile((config) => {
      config.bridge.matter = matterConfig
    })
    return matterConfig
  }

  /**
   * Enable or disable Matter in place on the main bridge, without tearing down
   * the config or commissioning storage. Mirrors setHapEnabled: disabling sets
   * `bridge.matter.enabled = false` (block + storage preserved, so re-enabling
   * keeps commissioning); enabling clears the flag. Requires Matter to already
   * be configured — use updateMatterConfig to configure it from scratch, and
   * deleteMatterConfig to fully remove it (and its storage).
   */
  public async setMatterEnabled(
    enabled: boolean,
    restart = true,
    externalsOnly = false,
  ): Promise<{ enabled: boolean, externalsOnly: boolean }> {
    const config = await this.getConfigFile()
    if (!config.bridge?.matter) {
      throw new BadRequestException('Matter is not configured on the main bridge.')
    }

    const useExternalsOnly = this.configService.getFeatureFlags().protocolExternalsOnly === true
    const currentlyEnabled = config.bridge.matter.enabled !== false
    const currentlyExternalsOnly = config.bridge.matter.externalsOnly === true
    const targetExternalsOnly = useExternalsOnly && !enabled && externalsOnly

    if (enabled === currentlyEnabled && targetExternalsOnly === currentlyExternalsOnly) {
      return { enabled, externalsOnly: currentlyExternalsOnly }
    }

    // Shutdown first so the running server doesn't see a partial config, unless
    // the caller will trigger a (deferred) restart itself.
    if (restart) {
      await this.homebridgeIpcService.restartAndWaitForClose()
    }
    if (enabled) {
      // Re-enable: omit the flag — present-without-`enabled` means enabled.
      // externalsOnly must be cleared too (validation rejects enabled + externalsOnly).
      delete config.bridge.matter.enabled
      delete config.bridge.matter.externalsOnly
    } else {
      config.bridge.matter.enabled = false
      if (targetExternalsOnly) {
        config.bridge.matter.externalsOnly = true
      } else {
        delete config.bridge.matter.externalsOnly
      }
    }
    await this.saveBridgeKey(config, 'matter')
    return { enabled, externalsOnly: targetExternalsOnly }
  }

  /**
   * Delete the Matter configuration from config.bridge.matter
   */
  public async deleteMatterConfig(): Promise<void> {
    const config = await this.getConfigFile()
    const deviceId = config.bridge.username.replace(RE_COLON, '').toUpperCase()

    // 1. Shutdown first to prevent Homebridge from reacting to partial config
    await this.homebridgeIpcService.restartAndWaitForClose()

    // 2. Update config
    delete config.bridge.matter
    await this.saveBridgeKey(config, 'matter')

    // 3. Delete storage
    const matterPath = join(this.configService.storagePath, 'matter', deviceId)
    if (await pathExists(matterPath)) {
      await remove(matterPath)
      this.logger.warn(`Bridge ${deviceId} reset: removed Matter bridge storage at ${matterPath}.`)
    }
  }

  /**
   * Get whether HAP is enabled on the main bridge, plus nested HAP options
   * supported by newer Homebridge versions.
   *
   * HAP is enabled by default; users opt out via either the legacy boolean
   * form (`bridge.hap: false`, older Homebridge) or the nested form
   * (`bridge.hap: { enabled: false, externalsOnly?: true,
   * disableIdentifyingMaterial?: true }`, newer Homebridge versions).
   * Reading tolerates both shapes; writing chooses the appropriate shape
   * based on the applicable feature flags.
   */
  public async getHapEnabled(): Promise<{ enabled: boolean, externalsOnly: boolean, disableIdentifyingMaterial: boolean }> {
    const config = await this.getConfigFile()
    const hap = config.bridge?.hap
    // Legacy: hap === false means disabled.
    if (hap === false) {
      return { enabled: false, externalsOnly: false, disableIdentifyingMaterial: false }
    }
    // Nested: { enabled: false } means disabled; other options are surfaced
    // independently of the running version so manually-authored configs remain visible.
    if (typeof hap === 'object' && hap !== null) {
      const enabled = hap.enabled !== false
      const externalsOnly = hap.externalsOnly === true
      const disableIdentifyingMaterial = hap.disableIdentifyingMaterial === true
      return { enabled, externalsOnly, disableIdentifyingMaterial }
    }
    return { enabled: true, externalsOnly: false, disableIdentifyingMaterial: false }
  }

  /**
   * Enable or disable HAP on the main bridge.
   *
   * Writes either the boolean form or the nested object form based on the
   * running Homebridge version. When disabling, the optional `externalsOnly`
   * flag is honoured only when supported. `disableIdentifyingMaterial` is
   * preserved when older UI clients omit it from a HAP enablement request.
   *
   * @param enabled - Whether HAP should be published.
   * @param restart - Whether to restart Homebridge after the change (deferred to caller when false).
   * @param externalsOnly - Optional. When `enabled: false`, additionally suppress the bridge accessory itself (externals still publish).
   * @param disableIdentifyingMaterial - Optional. Whether HAP-NodeJS should omit username-derived identifying material from published names.
   */
  public async setHapEnabled(
    enabled: boolean,
    restart = true,
    externalsOnly = false,
    disableIdentifyingMaterial?: boolean,
  ): Promise<{ enabled: boolean, externalsOnly: boolean, disableIdentifyingMaterial: boolean }> {
    if (disableIdentifyingMaterial !== undefined && typeof disableIdentifyingMaterial !== 'boolean') {
      throw new BadRequestException('HAP disableIdentifyingMaterial must be a boolean.')
    }

    const config = await this.getConfigFile()
    const featureFlags = this.configService.getFeatureFlags()
    const supportsExternalsOnly = featureFlags.protocolExternalsOnly === true
    const supportsDisableIdentifyingMaterial = featureFlags.hapDisableIdentifyingMaterial === true
    const useNestedShape = supportsExternalsOnly || supportsDisableIdentifyingMaterial
    const currentHap = config.bridge?.hap
    const currentDisableIdentifyingMaterial = typeof currentHap === 'object'
      && currentHap !== null
      && currentHap.disableIdentifyingMaterial === true
    const targetDisableIdentifyingMaterial = supportsDisableIdentifyingMaterial
      && (disableIdentifyingMaterial ?? currentDisableIdentifyingMaterial)
    const targetExternalsOnly = supportsExternalsOnly && !enabled && externalsOnly

    if (!enabled) {
      // Shutdown first so the running server doesn't see a partial config, unless
      // the caller will trigger a (deferred) restart itself.
      if (restart) {
        await this.homebridgeIpcService.restartAndWaitForClose()
      }
      if (useNestedShape) {
        config.bridge.hap = {
          enabled: false,
          ...(targetExternalsOnly
            ? { externalsOnly: true }
            : {}),
          ...(targetDisableIdentifyingMaterial
            ? { disableIdentifyingMaterial: true }
            : {}),
        }
      } else {
        // Legacy runtime: externalsOnly is ignored (the runtime would reject the nested form).
        config.bridge.hap = false
      }
      await this.saveBridgeKey(config, 'hap')
    } else {
      // Re-enable: clear enabled/externalsOnly while retaining the identifying
      // material preference. If it is off, drop the property entirely so the
      // default HAP behavior takes effect.
      if (targetDisableIdentifyingMaterial) {
        config.bridge.hap = { disableIdentifyingMaterial: true }
        await this.saveBridgeKey(config, 'hap')
      } else if (currentHap === false || (typeof currentHap === 'object' && currentHap !== null)) {
        delete config.bridge.hap
        await this.saveBridgeKey(config, 'hap')
      }
    }
    return {
      enabled,
      externalsOnly: targetExternalsOnly,
      disableIdentifyingMaterial: targetDisableIdentifyingMaterial,
    }
  }

  /**
   * Save one key of the bridge block from `config` (a copy read before a restart) into config.json as it is now,
   * under the config lock. Writing the whole old copy back would undo any save made while Homebridge restarted.
   */
  private async saveBridgeKey(config: HomebridgeConfig, key: 'hap' | 'matter'): Promise<void> {
    await this.mutateConfigFile((fresh) => {
      if (config.bridge[key] === undefined) {
        delete fresh.bridge[key]
      } else if (key === 'hap') {
        fresh.bridge.hap = config.bridge.hap
      } else {
        fresh.bridge.matter = config.bridge.matter
      }
    })
  }

  /**
   * Validate Matter configuration
   * @param matterConfig - The Matter configuration to validate
   * @throws BadRequestException if configuration is invalid
   */
  private validateMatterConfig(matterConfig: MatterConfig): void {
    // Validate port
    if (matterConfig.port !== undefined) {
      if (
        typeof matterConfig.port !== 'number'
        || !Number.isInteger(matterConfig.port)
        || matterConfig.port < MATTER_PORT_MIN
        || matterConfig.port > MATTER_PORT_MAX
      ) {
        throw new BadRequestException(`Port must be an integer between ${MATTER_PORT_MIN} and ${MATTER_PORT_MAX}`)
      }

      // Check for reserved ports
      if ([5353, 8080, 8443].includes(matterConfig.port)) {
        throw new BadRequestException('Port 5353, 8080, and 8443 are reserved and cannot be used')
      }
    }

    // Validate disableIpv4
    if (matterConfig.disableIpv4 !== undefined && typeof matterConfig.disableIpv4 !== 'boolean') {
      throw new BadRequestException('disableIpv4 must be a boolean')
    }
  }
}
