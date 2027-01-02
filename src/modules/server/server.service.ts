import type { MultipartFile } from '@fastify/multipart'

import type { AccessoryConfig, HomebridgeConfig, NormalisedConfig, PlatformConfig } from '../../core/config/config.interfaces.js'
import type { BridgeHapConfig, StoredMatterAccessory } from '../../core/matter/matter.interfaces.js'

import { Buffer } from 'node:buffer'
import { exec, spawn } from 'node:child_process'
import { randomInt } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { readdir, readFile, rename, unlink } from 'node:fs/promises'
import { basename, extname, join, resolve } from 'node:path'
import process from 'node:process'
import { pipeline } from 'node:stream'
import { promisify } from 'node:util'

import { Categories } from '@homebridge/hap-client/hap-types'
import {
  BadRequestException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common'
import { pathExists, readJson, remove } from 'fs-extra/esm'

import { ConfigService } from '../../core/config/config.service.js'
import { JsonFileStoreService } from '../../core/fs/json-file-store.service.js'
import { HomebridgeIpcService } from '../../core/homebridge-ipc/homebridge-ipc.service.js'
import { Logger } from '../../core/logger/logger.service.js'
import {
  RE_ACCESSORY_INFO_FILE,
  RE_CACHED_ACCESSORIES,
  RE_CACHED_ACCESSORIES_EXACT,
  RE_CHAR_PAIRS,
  RE_DEVICE_ID,
  RE_EXTERNAL_ACCESSORIES_EXACT,
  RE_HEX_12,
  RE_HEX_ANY,
  RE_HYPHEN_GLOBAL,
  RE_SAFE_RESTART_CMD,
  RE_VALID_NAME,
  RE_WHITESPACE,
} from '../../core/regex.constants.js'
import { AccessoriesService } from '../accessories/accessories.service.js'
import { ConfigEditorService } from '../config-editor/config-editor.service.js'
import { PluginsService } from '../plugins/plugins.service.js'

const pump = promisify(pipeline)

/** What is installed and in config.json, to tell Matter storage that nothing uses any more */
interface MatterUsageContext {
  /** Names of the installed plugins, or null when the list can not be trusted just now */
  installedPlugins: Set<string> | null
  /** The `platform` of each platform block in config.json */
  platformAliases: Set<string>
  /** The username of the main bridge and of each child bridge in config.json, in upper case */
  bridgeUsernames: Set<string>
}

@Injectable()
export class ServerService {
  private readonly accessoryId: string
  private readonly accessoryInfoPath: string

  public setupCode: string | null = null
  // As Homebridge last reported it over IPC, so it can be missing
  public paired: boolean | null | undefined = false

  constructor(
    @Inject(ConfigService) private readonly configService: ConfigService,
    @Inject(ConfigEditorService) private readonly configEditorService: ConfigEditorService,
    @Inject(AccessoriesService) private readonly accessoriesService: AccessoriesService,
    @Inject(HomebridgeIpcService) private readonly homebridgeIpcService: HomebridgeIpcService,
    @Inject(JsonFileStoreService) private readonly jsonStore: JsonFileStoreService,
    @Inject(Logger) private readonly logger: Logger,
    @Inject(PluginsService) private readonly pluginsService: PluginsService,
  ) {
    this.accessoryId = ServerService.macToHex(this.configService.homebridgeConfig.bridge.username)
    this.accessoryInfoPath = join(this.configService.storagePath, 'persist', `AccessoryInfo.${this.accessoryId}.json`)
  }

  /** Convert a MAC address to a hex string: `'0E:3C:22:18:EC:79'` → `'0E3C2218EC79'` */
  private static macToHex(mac: string): string {
    return mac.split(':').join('').toUpperCase()
  }

  /**
   * Whether config.json keeps the HAP side of a bridge from being published. Both shapes of `hap` are read:
   * the boolean of older Homebridge versions, and the object with `enabled` and `externalsOnly`.
   */
  private static isHapOff(bridge: { hap?: boolean | BridgeHapConfig } | undefined): boolean {
    const hap = bridge?.hap
    return typeof hap === 'object' && hap !== null
      ? hap.enabled === false || hap.externalsOnly === true
      : hap === false
  }

  /** Convert a hex string to MAC address format: `'0E3C2218EC79'` → `'0E:3C:22:18:EC:79'` */
  private static hexToMac(hex: string): string {
    return hex.match(RE_CHAR_PAIRS)?.join(':').toUpperCase() || hex.toUpperCase()
  }

  /**
   * Delete the cached accessory files for a single bridge.
   * @param id
   * @param cachedAccessoriesDir
   * @param protocol - Which protocol to clean: 'hap', 'matter', or 'both'
   * @private
   */
  private async deleteSingleDeviceAccessories(id: string, cachedAccessoriesDir: string, protocol: 'hap' | 'matter' | 'both' = 'both') {
    // Clean HAP accessories
    if (protocol === 'hap' || protocol === 'both') {
      const cachedAccessories = resolve(cachedAccessoriesDir, `cachedAccessories.${id}`)
      const cachedAccessoriesBackup = resolve(cachedAccessoriesDir, `.cachedAccessories.${id}.bak`)

      if (cachedAccessories.startsWith(cachedAccessoriesDir) && await pathExists(cachedAccessories)) {
        await unlink(cachedAccessories)
        this.logger.warn(`Bridge ${id} HAP accessory removal: removed ${cachedAccessories}.`)
      }

      if (cachedAccessoriesBackup.startsWith(cachedAccessoriesDir) && await pathExists(cachedAccessoriesBackup)) {
        await unlink(cachedAccessoriesBackup)
        this.logger.warn(`Bridge ${id} HAP accessory removal: removed ${cachedAccessoriesBackup}.`)
      }
    }

    // Clean Matter cached accessories only (preserve commissioning state)
    if (protocol === 'matter' || protocol === 'both') {
      const matterDeviceId = ServerService.macToHex(id)
      const matterDir = resolve(this.configService.storagePath, 'matter')
      const matterAccessoriesPath = resolve(matterDir, matterDeviceId, 'accessories.json')

      if (matterAccessoriesPath.startsWith(matterDir) && await pathExists(matterAccessoriesPath)) {
        await unlink(matterAccessoriesPath)
        this.logger.warn(`Bridge ${id} Matter accessory removal: removed ${matterAccessoriesPath}.`)
      }
    }
  }

  /**
   * Delete the pairing information for a single bridge.
   * @param id
   * @param resetPairingInfo
   * @private
   */
  private async deleteSingleDevicePairing(id: string, resetPairingInfo: boolean) {
    const persistPath = resolve(this.configService.storagePath, 'persist')
    const accessoryInfo = resolve(persistPath, `AccessoryInfo.${id}.json`)
    const identifierCache = resolve(persistPath, `IdentifierCache.${id}.json`)

    // Handle both formats: with colons (0E:3C:22:18:EC:79) and without (0E3C2218EC79)
    const deviceId = id.includes(':')
      ? ServerService.macToHex(id)
      : id.toUpperCase()
    const matterDir = resolve(this.configService.storagePath, 'matter')
    const matterPath = resolve(matterDir, deviceId)

    try {
      // Format username with colons if not already present
      const configFile = await this.configEditorService.getConfigFile()
      const username = id.includes(':')
        ? id.toUpperCase()
        : ServerService.hexToMac(id)

      // Check if the original username is in the access list, if so, update it to the new username.
      // config.json can be without a block for the UI: then there is no such list to bring up to date
      const uiConfig = configFile.platforms.find(x => x.platform === 'config')
      let blacklistChanged = false
      let bridgesChanged = false
      if (uiConfig?.accessoryControl?.instanceBlacklist?.includes(username)) {
        // Remove the old username from the blacklist
        blacklistChanged = true
        uiConfig.accessoryControl.instanceBlacklist = uiConfig.accessoryControl.instanceBlacklist
          .filter((x: string) => x.toUpperCase() !== username)
      }

      // Check if the original username is in the config.bridges list (as a username property with colons)
      let oldBridgeConfig: { username: string, hideHapAlert?: boolean, scheduledRestartCron?: string } | undefined
      if (uiConfig?.bridges && Array.isArray(uiConfig.bridges)) {
        const bridgeIndex = uiConfig.bridges.findIndex(x => x.username?.toUpperCase() === username)
        if (bridgeIndex > -1) {
          bridgesChanged = true
          oldBridgeConfig = uiConfig.bridges[bridgeIndex]
          uiConfig.bridges.splice(bridgeIndex, 1)
        }
      }

      // Only available for child bridges
      if (resetPairingInfo) {
        // An error thrown here should not interrupt the process, this is a convenience feature
        const pluginBlocks = ([
          ...(configFile.accessories || []),
          ...(configFile.platforms || []),
          { _bridge: configFile.bridge },
        ] as (AccessoryConfig | PlatformConfig | { _bridge: any })[])
          .filter((block: any) => block._bridge?.username?.toUpperCase() === username.toUpperCase())

        // The port is optional, and only the block that holds the bridge settings has one
        const pluginBlock = pluginBlocks.find((block: any) => block._bridge?.port) ?? pluginBlocks[0]
        const otherBlocks = pluginBlocks.filter((block: any) => !block._bridge?.port)

        if (pluginBlock) {
          // Generate new random username and pin, and save the config file
          pluginBlock._bridge.username = this.configEditorService.generateUsername()
          pluginBlock._bridge.pin = this.configEditorService.generatePin()

          // Multiple blocks may share the same username, for accessory blocks that are part of the same bridge
          otherBlocks.forEach((block: any) => {
            block._bridge.username = pluginBlock._bridge.username
          })

          // Add the new username to the blacklist if it was previously there
          if (blacklistChanged && uiConfig) {
            uiConfig.accessoryControl.instanceBlacklist = [...uiConfig.accessoryControl.instanceBlacklist, pluginBlock._bridge.username]
          }

          // Add an entry to the bridges list mirroring the new username and original object
          if (bridgesChanged && uiConfig) {
            uiConfig.bridges.push({
              ...oldBridgeConfig,
              username: pluginBlock._bridge.username,
            })
          }

          this.logger.warn(`Bridge ${id} reset: new username: ${pluginBlock._bridge.username} and new pin: ${pluginBlock._bridge.pin}.`)
        } else {
          this.logger.error(`Failed to reset username and pin for child bridge ${id} as the plugin block could not be found.`)
        }
      }

      if (blacklistChanged && uiConfig) {
        uiConfig.accessoryControl.instanceBlacklist = uiConfig.accessoryControl.instanceBlacklist
          .sort((a: string, b: string) => a.localeCompare(b))
      }

      await this.configEditorService.updateConfigFile(configFile)
    } catch (e) {
      this.logger.error(`Failed to reset username and pin for child bridge ${id} as ${e.message}.`)
    }

    if (accessoryInfo.startsWith(persistPath) && await pathExists(accessoryInfo)) {
      await unlink(accessoryInfo)
      this.logger.warn(`Bridge ${id} reset: removed ${accessoryInfo}.`)
    }

    if (identifierCache.startsWith(persistPath) && await pathExists(identifierCache)) {
      await unlink(identifierCache)
      this.logger.warn(`Bridge ${id} reset: removed ${identifierCache}.`)
    }

    if (matterPath.startsWith(matterDir) && await pathExists(matterPath)) {
      await remove(matterPath)
      this.logger.warn(`Bridge ${id} reset: removed Matter bridge storage at ${matterPath}.`)
    }

    // The callers stopped Homebridge already: the public deleteDeviceAccessories() would stop it a second time,
    // and with several bridges that could kill the Homebridge hb-service had just started again
    await this.deleteSingleDeviceAccessories(id, join(this.configService.storagePath, 'accessories'))
  }

  /**
   * Restart the server
   */
  public async restartServer() {
    this.logger.debug('Homebridge restart request received.')

    if (!await this.configService.uiRestartRequired() && !await this.nodeVersionChanged()) {
      this.logger.log('UI/Bridge settings have not changed - only restarting Homebridge process.')
      // Restart homebridge by killing child process
      this.homebridgeIpcService.restartHomebridge()

      // Reset the pool of discovered homebridge instances
      this.accessoriesService.resetInstancePool()
      return { ok: true, command: 'SIGTERM', restartingUI: false }
    }

    setTimeout(() => {
      const restartCmd = this.configService.ui.restart
      if (!restartCmd) {
        this.logger.debug('Sending SIGTERM to process...')
        process.kill(process.pid, 'SIGTERM')
        return
      }
      this.logger.log(`Executing restart command ${restartCmd}.`)
      // Docker mode sets a multi-statement shell command in the loader
      // (`killall ... ; sleep ... ; killall ... ; kill -9 $(pidof ...)`),
      // which intentionally relies on shell semantics — that path stays
      // on `exec`. User-supplied commands flow through the allowlist
      // (RE_SAFE_RESTART_CMD), parsed to argv and run with
      // `spawn({ shell: false })` so an admin who edits config.json
      // can't inject arbitrary shell.
      if (this.configService.runningInDocker) {
        exec(restartCmd, (err) => {
          if (err) {
            this.logger.log('Restart command exited with an error, failed to restart Homebridge.')
          }
        })
        return
      }
      if (!RE_SAFE_RESTART_CMD.test(restartCmd)) {
        this.logger.error(`Refusing to run restart command — not on the allowlist: "${restartCmd}". Edit ui.restart to use a supported form (e.g. "sudo systemctl restart homebridge"). Falling back to SIGTERM.`)
        process.kill(process.pid, 'SIGTERM')
        return
      }
      const argv = restartCmd.split(/\s+/).filter(Boolean)
      const child = spawn(argv[0], argv.slice(1), { stdio: 'ignore', shell: false })
      child.on('error', () => {
        this.logger.log('Restart command exited with an error, failed to restart Homebridge.')
      })
    }, 500)

    return { ok: true, command: this.configService.ui.restart, restartingUI: true }
  }

  /**
   * Resets homebridge accessory and deletes all accessory cache.
   * Preserves plugin config.
   */
  public async resetHomebridgeAccessory() {
    // Restart ui on next restart
    this.configService.hbServiceUiRestartRequired = true

    const configFile = await this.configEditorService.getConfigFile()
    const oldUsername = configFile.bridge.username

    // Generate new random username and pin
    configFile.bridge.pin = this.configEditorService.generatePin()
    configFile.bridge.username = this.configEditorService.generateUsername()

    // Check if the original username is in the access list, if so, update it to the new username
    const uiConfig = configFile.platforms.find(x => x.platform === 'config')
    if (uiConfig?.accessoryControl?.instanceBlacklist?.includes(oldUsername.toUpperCase())) {
      // Remove the old username from the blacklist, add the new one, and sort the blacklist alphabetically
      uiConfig.accessoryControl.instanceBlacklist = [
        ...uiConfig.accessoryControl.instanceBlacklist
          .filter((x: string) => x.toUpperCase() !== oldUsername.toUpperCase()),
        configFile.bridge.username,
      ]
        .sort((a: string, b: string) => a.localeCompare(b))
    }

    this.logger.warn(`Homebridge bridge reset: new username ${configFile.bridge.username} and new pin ${configFile.bridge.pin}.`)

    // Save the config file
    await this.configEditorService.updateConfigFile(configFile)

    // Remove accessories, persist, and all matter directories
    await remove(resolve(this.configService.storagePath, 'accessories'))
    await remove(resolve(this.configService.storagePath, 'persist'))

    const matterDir = join(this.configService.storagePath, 'matter')
    if (await pathExists(matterDir)) {
      await remove(matterDir)
      this.logger.warn('Homebridge bridge reset: removed all Matter storage.')
    }

    this.logger.log('Homebridge bridge reset: accessories, persist, and matter directories were removed.')
  }

  /**
   * Return a list of the device pairings in the homebridge persist folder
   */
  public async getDevicePairings() {
    const persistPath = join(this.configService.storagePath, 'persist')

    // A storage folder where homebridge has never run has no persist folder: that is no pairings, not an error
    const persistFiles = await pathExists(persistPath)
      ? await readdir(persistPath)
      : []

    const devices = persistFiles
      .filter(x => x.match(RE_ACCESSORY_INFO_FILE) && RE_HEX_12.test(x.split('.')[1]))

    const configFile = await this.configEditorService.getConfigFile()
    const externalAttribution = await this.getExternalAccessoryAttribution()

    // Get HAP devices
    const hapDevices = await Promise.all(devices.map(async (x) => {
      return await this.getDevicePairingById(x.split('.')[1], configFile, externalAttribution)
    }))

    // A left-over child bridge has no block in config.json to say it had Matter: its storage folder does
    await Promise.all(hapDevices.filter(device => device._couldBeStale).map(async (device) => {
      device._matter = await pathExists(join(this.configService.storagePath, 'matter', device._id))
    }))

    // Get Matter external published accessories, and Matter storage that nothing uses any more
    const matterExternalDevices = await this.getMatterExternalAccessories(hapDevices, configFile)

    // Combine and sort by name
    return [
      ...hapDevices,
      ...matterExternalDevices,
    ].sort((a, b) => a.name.localeCompare(b.name))
  }

  /**
   * Read the externalAccessories index files written by the homebridge runtime so we can
   * attribute each external HAP accessory to the plugin that published it (HAP-NodeJS
   * AccessoryInfo files do not store plugin attribution). Older homebridge versions don't
   * write these files, in which case this returns an empty map.
   * @returns Map keyed by uppercase MAC username
   * @private
   */
  private async getExternalAccessoryAttribution(): Promise<Map<string, { plugin: string, displayName?: string, category?: number, port?: number }>> {
    const attribution = new Map<string, { plugin: string, displayName?: string, category?: number, port?: number }>()
    const cachedAccessoriesDir = join(this.configService.storagePath, 'accessories')

    if (!await pathExists(cachedAccessoriesDir)) {
      return attribution
    }

    const externalFiles = (await readdir(cachedAccessoriesDir))
      .filter(x => x.match(RE_EXTERNAL_ACCESSORIES_EXACT) || x === 'externalAccessories')

    for (const file of externalFiles) {
      try {
        const entries = await readJson(join(cachedAccessoriesDir, file))
        if (!Array.isArray(entries)) {
          continue
        }
        for (const entry of entries) {
          if (typeof entry?.username === 'string' && typeof entry?.plugin === 'string') {
            attribution.set(entry.username.toUpperCase(), {
              plugin: entry.plugin,
              displayName: entry.displayName,
              category: entry.category,
              port: entry.port,
            })
          }
        }
      } catch (e) {
        this.logger.warn(`Failed to read external accessory attribution file ${file}: ${e.message}`)
      }
    }

    return attribution
  }

  /**
   * What config.json and the installed plugins say is in use, to tell Matter storage that is left over.
   * @param configFile - the config.json as it is on disk
   * @private
   */
  private async getMatterUsageContext(configFile: HomebridgeConfig): Promise<MatterUsageContext> {
    const blocks: any[] = [
      ...(configFile.accessories || []),
      ...(configFile.platforms || []),
    ]

    // The plugin folders are not complete while npm is installing or removing one
    let installedPlugins: Set<string> | null = null
    if (!this.pluginsService.isPluginManagementInProgress) {
      try {
        installedPlugins = await this.pluginsService.getInstalledModuleNames()
      } catch (e) {
        this.logger.warn(`Could not read the installed plugins to check for left-over Matter storage: ${e.message}`)
      }
    }

    return {
      installedPlugins,
      platformAliases: new Set(blocks.map(block => block?.platform).filter(alias => typeof alias === 'string')),
      bridgeUsernames: new Set([
        this.configService.homebridgeConfig.bridge.username,
        ...blocks.map(block => block?._bridge?.username),
      ].filter(username => typeof username === 'string').map(username => username.toUpperCase())),
    }
  }

  /**
   * Whether Homebridge is running a Matter node from this storage folder now. matter.js locks the node's own
   * folder (one level down) with `matter.lock` and `matter.pid` while it runs, and removes them when it stops.
   *
   * A lock left by a killed Homebridge names a process that is gone, or one that another program has since.
   * The second case reads as "in use" here, which is the safe mistake: the folder is then not offered for removal.
   * @param folder - `matter/<id>`
   * @private
   */
  private async isMatterStorageLocked(folder: string): Promise<boolean> {
    let nodeFolders: string[]
    try {
      nodeFolders = (await readdir(folder, { withFileTypes: true }))
        .filter(entry => entry.isDirectory())
        .map(entry => join(folder, entry.name))
    } catch {
      return false
    }

    for (const nodeFolder of nodeFolders) {
      try {
        const pid = Number.parseInt((await readFile(join(nodeFolder, 'matter.pid'), 'utf-8')).trim().split(RE_WHITESPACE)[0], 10)
        if (!Number.isInteger(pid) || pid <= 0 || !await pathExists(join(nodeFolder, 'matter.lock'))) {
          continue
        }
        // Signal 0 sends nothing: it only asks whether the process is there
        process.kill(pid, 0)
        return true
      } catch (e) {
        // EPERM: the process is there, and belongs to another user
        if (e?.code === 'EPERM') {
          return true
        }
      }
    }

    return false
  }

  /**
   * Whether what Homebridge saved about a Matter accessory points at a plugin, a platform or a bridge that is gone.
   * Only a clear sign counts. With none, the storage is taken to be in use.
   * @param accessory - the cached accessory, when there is one
   * @param owner - the `homebridge-owner.json` of an external accessory, when Homebridge wrote one
   * @param context - what is installed and in config.json
   * @private
   */
  private static matterStoragePointsAtNothing(
    accessory: { plugin?: unknown, platform?: unknown } | undefined,
    owner: { bridge?: unknown, plugin?: unknown, platform?: unknown } | null,
    context: MatterUsageContext,
  ): boolean {
    const plugin = [accessory?.plugin, owner?.plugin].find(name => typeof name === 'string' && name) as string | undefined
    if (plugin && context.installedPlugins && !context.installedPlugins.has(plugin)) {
      return true
    }

    // Homebridge saves 'ExternalMatter' when a plugin published the accessory without naming its platform
    const platform = [accessory?.platform, owner?.platform]
      .find(alias => typeof alias === 'string' && alias && alias !== 'ExternalMatter') as string | undefined
    if (platform && !context.platformAliases.has(platform)) {
      return true
    }

    return typeof owner?.bridge === 'string' && !context.bridgeUsernames.has(owner.bridge.toUpperCase())
  }

  /**
   * Get the Matter nodes that have no HAP side: child bridges with HAP off, external accessories a plugin
   * published, and storage folders that nothing uses any more (`_couldBeStale`).
   *
   * Homebridge never deletes a node's storage (`matter/<id>/`, which holds its pairing). A folder stays behind
   * when its plugin is uninstalled, its child bridge is taken out of config.json, or its accessory is no longer
   * published (homebridge#4026).
   * @param hapDevices - List of HAP devices to check against
   * @param configFile - the config.json as it is on disk
   * @returns Array of Matter-only devices
   * @private
   */
  private async getMatterExternalAccessories(hapDevices: { _id: string }[], configFile: HomebridgeConfig): Promise<Record<string, unknown>[]> {
    const matterPath = join(this.configService.storagePath, 'matter')

    // Check if matter directory exists
    if (!await pathExists(matterPath)) {
      return []
    }

    const matterDirs = (await readdir(matterPath))
      .filter(x => x.match(RE_HEX_12)) // Match 12 hex character device IDs

    if (!matterDirs.length) {
      return []
    }

    const context = await this.getMatterUsageContext(configFile)
    const mainBridgeId = ServerService.macToHex(this.configService.homebridgeConfig.bridge.username)
    const matterExternalDevices: Record<string, unknown>[] = []
    const childBridgeBlocks = [
      ...(configFile.accessories || []),
      ...(configFile.platforms || []),
    ].filter((block): block is typeof block & { _bridge: NonNullable<PlatformConfig['_bridge']> } => typeof block?._bridge?.username === 'string')

    for (const deviceId of matterDirs) {
      try {
        // Check if this is a HAP device (has AccessoryInfo file)
        const hasHapAccessoryInfo = hapDevices.some(d => d._id === deviceId)
        if (hasHapAccessoryInfo) {
          // This is a HAP device with Matter enabled, not a Matter-only external accessory
          continue
        }

        // Check if this is the main bridge
        if (deviceId.toUpperCase() === mainBridgeId) {
          // This is the main bridge, skip it
          continue
        }

        const folder = join(matterPath, deviceId)
        const username = ServerService.hexToMac(deviceId)

        // In use for certain: a bridge in config.json, or a node Homebridge is running now
        const inUse = context.bridgeUsernames.has(username) || await this.isMatterStorageLocked(folder)

        const accessories = await this.readJsonOr<unknown>(join(folder, 'accessories.json'), [])
        const owner = await this.readJsonOr<any>(join(folder, 'homebridge-owner.json'), null)
        const accessory: any = Array.isArray(accessories)
          ? accessories[0]
          : undefined

        // Read commissioning info if available
        const commissioningPath = join(folder, 'commissioning.json')
        let commissioned = false
        let qrCode: string | undefined
        let manualPairingCode: string | undefined
        if (await pathExists(commissioningPath)) {
          try {
            const commissioningInfo = await readJson(commissioningPath)
            commissioned = commissioningInfo.commissioned || false
            qrCode = typeof commissioningInfo.qrCode === 'string'
              ? commissioningInfo.qrCode
              : undefined
            manualPairingCode = typeof commissioningInfo.manualPairingCode === 'string'
              ? commissioningInfo.manualPairingCode
              : undefined
          } catch (parseError) {
            this.logger.warn(`Malformed commissioning.json at ${commissioningPath}, removing corrupted file`)
            try {
              await remove(commissioningPath)
            } catch (removeError) {
              this.logger.warn(`Failed to remove corrupted commissioning.json: ${removeError.message}`)
            }
          }
        }

        // A child bridge with HAP off has no HAP record either, so config.json is what tells it from an external
        // accessory. It is listed with no accessories too, as it can be paired already. With HAP on and no
        // accessories it has not run yet, and stays out of the list
        const bridgeBlock = childBridgeBlocks.find(block => block._bridge.username.toUpperCase() === username)
        const isHapOff = ServerService.isHapOff(bridgeBlock?._bridge)
        if (bridgeBlock && (accessory || isHapOff)) {
          const name = bridgeBlock._bridge.name || bridgeBlock.name || accessory?.plugin || bridgeBlock.platform || 'Matter Bridge'
          matterExternalDevices.push({
            _id: deviceId,
            _username: username,
            _main: false,
            _category: 'bridge',
            _matter: true,
            _matterOnly: isHapOff,
            _isExternal: false,
            _isPaired: commissioned,
            _couldBeStale: false,
            _plugin: accessory?.plugin,
            _setupCode: qrCode,
            pincode: manualPairingCode,
            name,
            displayName: name,
            category: Categories.BRIDGE,
          })
          continue
        }

        if (!accessory) {
          // No cached accessory. This is the storage of a child bridge that has none yet, or of an external
          // accessory whose plugin publishes it again at the next start: both stay out of the list
          const comesBack = owner !== null && typeof owner === 'object' && !ServerService.matterStoragePointsAtNothing(undefined, owner, context)
          if (inUse || comesBack) {
            continue
          }

          // Nothing says what this was, so it is listed by its id, to be seen and removed
          matterExternalDevices.push({
            _id: deviceId,
            _username: username,
            _main: false,
            _category: 'other',
            _matter: true,
            _matterOnly: true,
            _isExternal: false,
            _isPaired: commissioned,
            _couldBeStale: true,
            _plugin: typeof owner?.plugin === 'string'
              ? owner.plugin
              : undefined,
            name: 'Unknown Matter Bridge',
            displayName: 'Unknown Matter Bridge',
            manufacturer: 'Unknown',
            model: 'Unknown',
            serialNumber: deviceId,
            category: 1,
          })
          continue
        }

        // For Matter external accessories, we create one device entry per accessory
        // But since they're published as external, each has its own Matter server
        // We'll just use the first accessory's info for the device name

        // Create a device object similar to HAP devices
        const device: Record<string, unknown> = {
          _id: deviceId,
          _username: username, // Format as MAC address
          _main: false,
          _category: 'other', // Matter external accessories don't have HAP categories
          _matter: true,
          _matterOnly: true, // Flag to indicate this is Matter-only
          _isExternal: true,
          _isPaired: commissioned,
          _couldBeStale: !inUse && ServerService.matterStoragePointsAtNothing(accessory, owner, context),
          _plugin: accessory.plugin, // Plugin identifier for filtering
          _setupCode: qrCode, // Matter QR-code payload string (encodes the commissioning info)
          pincode: manualPairingCode, // Human-readable manual pairing code
          name: accessory.displayName || 'Matter External Accessory',
          displayName: accessory.displayName || 'Matter External Accessory',
          manufacturer: accessory.manufacturer || 'Unknown',
          model: accessory.model || 'Unknown',
          serialNumber: accessory.serialNumber || deviceId,
          category: 1, // Fallback category
        }

        matterExternalDevices.push(device)
      } catch (e) {
        this.logger.error(`Failed to read Matter external accessory ${deviceId}: ${e.message}`)
      }
    }

    return matterExternalDevices
  }

  /** Read a json file, or give the fallback when it is missing or is not json */
  private async readJsonOr<T>(file: string, fallback: T): Promise<T> {
    try {
      return await readJson(file)
    } catch {
      return fallback
    }
  }

  /**
   * Return a single device pairing
   * @param deviceId
   * @param configFile
   * @param externalAttribution - optional pre-computed map of external accessory plugin
   * attribution (use when calling in a loop to avoid re-reading the same files)
   */
  public async getDevicePairingById(
    deviceId: string,
    configFile: NormalisedConfig | null = null,
    externalAttribution: Map<string, { plugin: string, displayName?: string, category?: number, port?: number }> | null = null,
  ) {
    // The id comes from the url (decoded, so `..%2F..%2Fx` is `../../x`): a 12 hex digit id only, as the
    // other pairing routes check, or any json file on the host could be read
    if (typeof deviceId !== 'string' || !RE_HEX_12.test(deviceId)) {
      throw new BadRequestException('Invalid device id.')
    }

    const persistPath = join(this.configService.storagePath, 'persist')

    let device: any
    try {
      device = await readJson(join(persistPath, `AccessoryInfo.${deviceId}.json`))
    } catch (e) {
      throw new NotFoundException()
    }

    if (!configFile) {
      configFile = await this.configEditorService.getConfigFile()
    }

    if (!externalAttribution) {
      externalAttribution = await this.getExternalAccessoryAttribution()
    }

    const username = ServerService.hexToMac(deviceId)
    const isMain = this.configService.homebridgeConfig.bridge.username.toUpperCase() === username.toUpperCase()
    const blocks: (AccessoryConfig | PlatformConfig | { _bridge: HomebridgeConfig['bridge'], name?: string })[] = [
      ...configFile.accessories,
      ...configFile.platforms,
      { _bridge: configFile.bridge },
    ]
    const pluginBlock = blocks
      .find((block: any) => block._bridge?.username?.toUpperCase() === username.toUpperCase())

    const category = Object.entries(Categories).find(([, value]) => value === device.category)
    device._category = category
      ? category[0].toLowerCase()
      : 'Other'

    device.name = pluginBlock?._bridge?.name || pluginBlock?.name || device.displayName
    device._id = deviceId
    device._username = username
    device._main = isMain
    device._isPaired = device.pairedClients && Object.keys(device.pairedClients).length > 0
    device._setupCode = this.generateSetupCode(device)
    device._couldBeStale = !device._main && device._category === 'bridge' && !pluginBlock
    device._matter = !!(pluginBlock?._bridge?.matter)
    // The HAP record stays behind when HAP is turned off, so having one does not mean that HAP is on
    device._matterOnly = device._matter && ServerService.isHapOff(pluginBlock?._bridge)

    const externalMeta = externalAttribution.get(username.toUpperCase())
    if (externalMeta && !isMain) {
      device._plugin = externalMeta.plugin
      device._isExternal = true
      if (typeof externalMeta.port === 'number') {
        device._port = externalMeta.port
      }
      // An attributed external is by definition not a stale orphan
      device._couldBeStale = false
    }

    // Validate that Matter should not be on accessory-based plugins
    if (device._matter && pluginBlock && 'accessory' in pluginBlock) {
      this.logger.warn(`Device ${deviceId} has Matter configuration on an accessory-based plugin. Matter is only supported for platform-based plugins.`)
    }

    // Filter out some properties
    delete device.signSk
    delete device.signPk
    delete device.configHash
    delete device.pairedClients
    delete device.pairedClientsPermission

    return device
  }

  /**
   * Remove a device pairing
   */
  public async deleteDevicePairing(id: string, resetPairingInfo: boolean) {
    if (!RE_DEVICE_ID.test(id)) {
      throw new BadRequestException('Invalid device ID.')
    }

    this.logger.warn(`Shutting down Homebridge before resetting paired bridge ${id}...`)

    // Wait for homebridge to stop
    await this.homebridgeIpcService.restartAndWaitForClose()

    // Remove the bridge cache files
    await this.deleteSingleDevicePairing(id, resetPairingInfo)

    return { ok: true }
  }

  /**
   * Remove Matter configuration from a child bridge
   * Removes the matter config from config.json and deletes the Matter storage directory
   * @param id - The bridge device ID (can be with or without colons)
   * @returns Success status object
   * @throws InternalServerErrorException if removal fails
   */
  public async deleteDeviceMatterConfig(id: string): Promise<{ ok: boolean }> {
    if (!RE_DEVICE_ID.test(id)) {
      throw new BadRequestException('Invalid device ID.')
    }

    // 1. Shutdown first to prevent Homebridge from reacting to partial config
    this.logger.warn(`Shutting down Homebridge before removing Matter config for bridge ${id}...`)
    await this.homebridgeIpcService.restartAndWaitForClose()

    // 2. Update config
    try {
      const configFile = await this.configEditorService.getConfigFile()
      // Format username with colons if not already present
      const username = id.includes(':')
        ? id.toUpperCase()
        : ServerService.hexToMac(id)

      // Find the child bridge plugin block
      const pluginBlocks = ([
        ...(configFile.accessories || []),
        ...(configFile.platforms || []),
      ] as (AccessoryConfig | PlatformConfig)[])
        .filter((block: any) => block._bridge?.username?.toUpperCase() === username.toUpperCase())

      const pluginBlock = pluginBlocks.find((block: any) => block._bridge?.matter)

      if (!pluginBlock) {
        this.logger.warn(`Matter configuration already removed from config.json for child bridge ${id}, skipping config update.`)
      } else {
        // Validate that Matter should not be on accessory-based plugins
        if ('accessory' in pluginBlock) {
          this.logger.warn(`Removing Matter configuration from accessory-based plugin block for bridge ${id}. Matter is only supported for platform-based plugins.`)
        }

        // Remove the matter configuration from the bridge
        delete pluginBlock._bridge?.matter
        this.logger.warn(`Bridge ${id} Matter configuration removed from config.json.`)

        // Save the config file
        await this.configEditorService.updateConfigFile(configFile)
      }
    } catch (e) {
      this.logger.error(`Failed to remove Matter configuration for child bridge ${id} as ${e.message}.`)
      throw new InternalServerErrorException(`Failed to remove Matter configuration: ${e.message}`)
    }

    // 3. Delete storage
    const deviceId = id.includes(':')
      ? ServerService.macToHex(id)
      : id.toUpperCase()
    const matterPath = join(this.configService.storagePath, 'matter', deviceId)

    if (await pathExists(matterPath)) {
      await remove(matterPath)
      this.logger.warn(`Bridge ${id} Matter storage removed at ${matterPath}.`)
    }

    return { ok: true }
  }

  /**
   * Remove multiple device pairings
   */
  public async deleteDevicesPairing(bridges: { id: string, resetPairingInfo: boolean }[] | undefined) {
    if (!Array.isArray(bridges)) {
      throw new BadRequestException('A list of bridges is required.')
    }
    if (bridges.some(x => !RE_DEVICE_ID.test(x.id))) {
      throw new BadRequestException('Invalid device ID.')
    }

    this.logger.warn(`Shutting down Homebridge before resetting paired bridges ${bridges.map(x => x.id).join(', ')}...`)

    // Wait for homebridge to stop
    await this.homebridgeIpcService.restartAndWaitForClose()

    for (const { id, resetPairingInfo } of bridges) {
      try {
        // Remove the bridge cache files
        await this.deleteSingleDevicePairing(id, resetPairingInfo)
      } catch (e) {
        this.logger.error(`Failed to reset paired bridge ${id} as ${e.message}.`)
      }
    }

    return { ok: true }
  }

  /**
   * Remove a device's accessories
   */
  public async deleteDeviceAccessories(id: string) {
    if (!RE_DEVICE_ID.test(id)) {
      throw new BadRequestException('Invalid device ID.')
    }

    this.logger.warn(`Shutting down Homebridge before removing accessories for paired bridge ${id}...`)

    // Wait for homebridge to stop.
    await this.homebridgeIpcService.restartAndWaitForClose()

    const cachedAccessoriesDir = join(this.configService.storagePath, 'accessories')

    await this.deleteSingleDeviceAccessories(id, cachedAccessoriesDir)
  }

  /**
   * Remove multiple devices' accessories
   * @param bridges - Array of bridge objects with id and optional protocol ('hap', 'matter', or 'both')
   */
  public async deleteDevicesAccessories(bridges: { id: string, protocol?: 'hap' | 'matter' | 'both' }[] | undefined): Promise<void> {
    if (!Array.isArray(bridges)) {
      throw new BadRequestException('A list of bridges is required.')
    }
    if (bridges.some(x => !RE_DEVICE_ID.test(x.id))) {
      throw new BadRequestException('Invalid device ID.')
    }

    this.logger.warn(`Shutting down Homebridge before removing accessories for paired bridges ${bridges.map(x => x.id).join(', ')}...`)

    // Wait for homebridge to stop.
    await this.homebridgeIpcService.restartAndWaitForClose()

    const cachedAccessoriesDir = join(this.configService.storagePath, 'accessories')

    for (const { id, protocol } of bridges) {
      try {
        await this.deleteSingleDeviceAccessories(id, cachedAccessoriesDir, protocol || 'both')
      } catch (e) {
        this.logger.error(`Failed to remove accessories for bridge ${id} as ${e.message}.`)
      }
    }
  }

  /**
   * Aggregated snapshot used by accessory-management modals — bundles
   * cached HAP accessories, cached Matter accessories, and HAP pairings
   * into a single response so modal opens are a single round-trip.
   */
  public async getAccessoryOverview() {
    const [hapAccessories, matterAccessories, pairings] = await Promise.all([
      this.getCachedAccessories(),
      this.getMatterAccessories(),
      this.getDevicePairings(),
    ])
    return { hapAccessories, matterAccessories, pairings }
  }

  /**
   * Returns all cached accessories
   */
  public async getCachedAccessories() {
    const cachedAccessoriesDir = join(this.configService.storagePath, 'accessories')

    // A storage folder where homebridge has never run has no accessories folder: that is an empty list, not an error
    if (!await pathExists(cachedAccessoriesDir)) {
      return []
    }

    const cachedAccessoryFiles = (await readdir(cachedAccessoriesDir))
      .filter(x => x.match(RE_CACHED_ACCESSORIES_EXACT) || x === 'cachedAccessories')

    const cachedAccessories: any[] = []

    await Promise.all(cachedAccessoryFiles.map(async (x) => {
      const accessories = await readJson(join(cachedAccessoriesDir, x))
      for (const accessory of accessories) {
        accessory.$cacheFile = x
        cachedAccessories.push(accessory)
      }
    }))

    return cachedAccessories
  }

  /**
   * Remove a single cached accessory
   */
  public async deleteCachedAccessory(uuid: string, cacheFile?: string) {
    cacheFile = basename(cacheFile || 'cachedAccessories')

    if (cacheFile !== 'cachedAccessories' && !RE_CACHED_ACCESSORIES_EXACT.test(cacheFile)) {
      throw new BadRequestException('Invalid cache file name.')
    }

    const cachedAccessoriesPath = resolve(this.configService.storagePath, 'accessories', cacheFile)

    this.logger.warn(`Shutting down Homebridge before removing cached accessory ${uuid}...`)

    // Wait for homebridge to stop.
    await this.homebridgeIpcService.restartAndWaitForClose()

    let found = false
    await this.jsonStore.mutate<Array<any>>(cachedAccessoriesPath, (current) => {
      if (current === null) {
        // A missing cache file is treated as not-found (matching
        // readJson()'s ENOENT exit path), not auto-created — also
        // keeps the path-traversal-blocked-via-basename test happy.
        throw new NotFoundException()
      }
      const accessoryIndex = current.findIndex(x => x.UUID === uuid)
      if (accessoryIndex > -1) {
        current.splice(accessoryIndex, 1)
        found = true
        this.logger.warn(`Removed cached accessory with UUID ${uuid} from file ${cacheFile}.`)
      }
      return current
    })

    if (!found) {
      this.logger.error(`Cannot find cached accessory with UUID ${uuid} from file ${cacheFile}.`)
      throw new NotFoundException()
    }

    return { ok: true }
  }

  /**
   * Remove multiple cached accessories
   */
  public async deleteCachedAccessories(accessories: { uuid: string, cacheFile: string }[] | undefined) {
    if (!Array.isArray(accessories)) {
      throw new BadRequestException('A list of accessories is required.')
    }

    const accessoriesByCacheFile = new Map<string, { uuid: string }[]>()

    // Group accessories by cacheFile, and check every name before Homebridge is stopped: a bad name must not cost
    // a restart for nothing
    for (const { cacheFile, uuid } of accessories) {
      const accessoryCacheFile = basename(cacheFile || 'cachedAccessories')
      if (accessoryCacheFile !== 'cachedAccessories' && !RE_CACHED_ACCESSORIES_EXACT.test(accessoryCacheFile)) {
        throw new BadRequestException(`Invalid cache file name: ${accessoryCacheFile}.`)
      }
      let inCacheFile = accessoriesByCacheFile.get(accessoryCacheFile)
      if (!inCacheFile) {
        inCacheFile = []
        accessoriesByCacheFile.set(accessoryCacheFile, inCacheFile)
      }
      inCacheFile.push({ uuid })
    }

    this.logger.warn(`Shutting down Homebridge before removing cached accessories ${accessories.map(x => x.uuid).join(', ')}.`)

    // Wait for homebridge to stop.
    await this.homebridgeIpcService.restartAndWaitForClose()

    // Process each group of accessories
    for (const [cacheFile, accessories] of accessoriesByCacheFile.entries()) {
      const cachedAccessoriesPath = resolve(this.configService.storagePath, 'accessories', cacheFile)
      await this.jsonStore.mutate<Array<any>>(cachedAccessoriesPath, (current) => {
        if (current === null) {
          // Don't auto-create a fresh cache file just because a caller
          // pointed at a path that doesn't exist (e.g. an attempted
          // path-traversal that basename() flattened to an unrelated
          // name). Skip this cacheFile (returning null writes nothing) and let the other groups proceed.
          this.logger.error(`Cached accessories file not found: ${cacheFile}.`)
          return null
        }
        for (const { uuid } of accessories) {
          try {
            const accessoryIndex = current.findIndex(x => x.UUID === uuid)
            if (accessoryIndex > -1) {
              current.splice(accessoryIndex, 1)
              this.logger.warn(`Removed cached accessory with UUID ${uuid} from file ${cacheFile}.`)
            } else {
              this.logger.error(`Cannot find cached accessory with UUID ${uuid} from file ${cacheFile}.`)
            }
          } catch (e) {
            this.logger.error(`Failed to remove cached accessory with UUID ${uuid} from file ${cacheFile} as ${e.message}.`)
          }
        }
        return current
      })
    }

    return { ok: true }
  }

  /**
   * Clears the Homebridge Accessory Cache
   */
  public async deleteAllCachedAccessories() {
    const cachedAccessoriesDir = join(this.configService.storagePath, 'accessories')
    const cachedAccessoryPaths = (await readdir(cachedAccessoriesDir))
      .filter(x => x.match(RE_CACHED_ACCESSORIES) || x === 'cachedAccessories' || x === '.cachedAccessories.bak')
      .map(x => resolve(cachedAccessoriesDir, x))

    const cachedAccessoriesPath = resolve(this.configService.storagePath, 'accessories', 'cachedAccessories')

    // Wait for homebridge to stop.
    await this.homebridgeIpcService.restartAndWaitForClose()

    this.logger.warn('Shutting down Homebridge before removing cached accessories')

    try {
      // Remove HAP cached accessories
      this.logger.log('Clearing all HAP cached accessories...')
      for (const thisCachedAccessoriesPath of cachedAccessoryPaths) {
        if (await pathExists(thisCachedAccessoriesPath)) {
          await unlink(thisCachedAccessoriesPath)
          this.logger.warn(`Removed ${thisCachedAccessoriesPath}.`)
        }
      }

      // Remove Matter cached accessories only (preserve commissioning state)
      const matterDir = join(this.configService.storagePath, 'matter')
      if (await pathExists(matterDir)) {
        this.logger.log('Clearing all Matter cached accessories...')
        const matterBridges = (await readdir(matterDir)).filter(x => x.match(RE_HEX_12))
        for (const deviceId of matterBridges) {
          const accessoriesPath = join(matterDir, deviceId, 'accessories.json')
          if (await pathExists(accessoriesPath)) {
            await unlink(accessoriesPath)
            this.logger.warn(`Removed Matter cached accessories for bridge ${deviceId}.`)
          }
        }
      }
    } catch (e) {
      this.logger.error(`Failed to clear all cached accessories at ${cachedAccessoriesPath} as ${e.message}.`)
      console.error(e)
      throw new InternalServerErrorException('Failed to clear Homebridge accessory cache - see logs.')
    }

    return { ok: true }
  }

  /**
   * Returns all Matter accessories from all bridges
   * @returns Array of Matter accessories with metadata ($deviceId and $protocol)
   */
  public async getMatterAccessories(): Promise<StoredMatterAccessory[]> {
    const matterDir = join(this.configService.storagePath, 'matter')

    // Check if matter directory exists
    if (!await pathExists(matterDir)) {
      return []
    }

    const matterBridges = (await readdir(matterDir))
      .filter(x => x.match(RE_HEX_ANY)) // Match 12-char bridge device IDs

    const matterAccessories: StoredMatterAccessory[] = []

    await Promise.all(matterBridges.map(async (deviceId) => {
      try {
        const accessoriesPath = join(matterDir, deviceId, 'accessories.json')
        if (await pathExists(accessoriesPath)) {
          const accessories = await readJson(accessoriesPath)
          if (Array.isArray(accessories)) {
            for (const accessory of accessories) {
              // Add metadata to identify which bridge this accessory belongs to
              accessory.$deviceId = deviceId
              accessory.$protocol = 'matter'
              matterAccessories.push(accessory)
            }
          }
        }
      } catch (e) {
        this.logger.error(`Failed to read Matter accessories for bridge ${deviceId}: ${e.message}`)
      }
    }))

    return matterAccessories
  }

  /**
   * Remove a single Matter accessory
   * @param deviceId - The bridge device ID (12 hex characters)
   * @param uuid - The accessory UUID to remove
   * @returns Success status object
   */
  public async deleteMatterAccessory(deviceId: string, uuid: string): Promise<{ ok: boolean }> {
    // Matter device IDs are always 12 hex chars; reject anything else so a
    // request-supplied value can't traverse out of the matter storage dir.
    if (!RE_HEX_12.test(deviceId)) {
      throw new BadRequestException('Invalid device ID.')
    }

    const matterAccessoriesPath = join(this.configService.storagePath, 'matter', deviceId, 'accessories.json')

    if (!await pathExists(matterAccessoriesPath)) {
      this.logger.error(`Matter accessories file not found for bridge ${deviceId}`)
      throw new NotFoundException()
    }

    this.logger.warn(`Shutting down Homebridge before removing Matter accessory ${uuid} from bridge ${deviceId}...`)

    // Wait for homebridge to stop
    await this.homebridgeIpcService.restartAndWaitForClose()

    let found = false
    await this.jsonStore.mutate<StoredMatterAccessory[]>(matterAccessoriesPath, (current) => {
      const matterAccessories = current ?? []
      const accessoryIndex = matterAccessories.findIndex(x => x.uuid === uuid)
      if (accessoryIndex > -1) {
        matterAccessories.splice(accessoryIndex, 1)
        found = true
        this.logger.warn(`Removed Matter accessory with UUID ${uuid} from bridge ${deviceId}.`)
      }
      return matterAccessories
    }, { spaces: 2 })

    if (!found) {
      this.logger.error(`Cannot find Matter accessory with UUID ${uuid} in bridge ${deviceId}.`)
      throw new NotFoundException()
    }

    return { ok: true }
  }

  /**
   * Remove multiple Matter accessories
   * @param accessories - Array of objects containing deviceId and uuid to remove
   * @returns Success status object
   */
  public async deleteMatterAccessories(accessories: { deviceId: string, uuid: string }[] | undefined): Promise<{ ok: boolean }> {
    if (!Array.isArray(accessories)) {
      throw new BadRequestException('A list of accessories is required.')
    }
    // Matter device IDs are always 12 hex chars; reject anything else (before
    // restarting Homebridge) so a request-supplied value can't traverse out of
    // the matter storage dir.
    if (accessories.some(({ deviceId }) => !RE_HEX_12.test(deviceId))) {
      throw new BadRequestException('Invalid device ID.')
    }

    this.logger.warn(`Shutting down Homebridge before removing Matter accessories ${accessories.map(x => x.uuid).join(', ')}.`)

    // Wait for homebridge to stop
    await this.homebridgeIpcService.restartAndWaitForClose()

    // Group accessories by deviceId
    const accessoriesByBridge = new Map<string, { uuid: string }[]>()

    for (const { deviceId, uuid } of accessories) {
      let onBridge = accessoriesByBridge.get(deviceId)
      if (!onBridge) {
        onBridge = []
        accessoriesByBridge.set(deviceId, onBridge)
      }
      onBridge.push({ uuid })
    }

    // Process each bridge's accessories
    for (const [deviceId, bridgeAccessories] of accessoriesByBridge.entries()) {
      const matterAccessoriesPath = join(this.configService.storagePath, 'matter', deviceId, 'accessories.json')

      try {
        if (!await pathExists(matterAccessoriesPath)) {
          this.logger.error(`Matter accessories file not found for bridge ${deviceId}`)
          continue
        }

        await this.jsonStore.mutate<StoredMatterAccessory[]>(matterAccessoriesPath, (current) => {
          const matterAccessories = current ?? []
          for (const { uuid } of bridgeAccessories) {
            try {
              const accessoryIndex = matterAccessories.findIndex(x => x.uuid === uuid)
              if (accessoryIndex > -1) {
                matterAccessories.splice(accessoryIndex, 1)
                this.logger.warn(`Removed Matter accessory with UUID ${uuid} from bridge ${deviceId}.`)
              } else {
                this.logger.error(`Cannot find Matter accessory with UUID ${uuid} in bridge ${deviceId}.`)
              }
            } catch (e) {
              this.logger.error(`Failed to remove Matter accessory with UUID ${uuid} from bridge ${deviceId} as ${e.message}.`)
            }
          }
          return matterAccessories
        }, { spaces: 2 })
      } catch (e) {
        this.logger.error(`Failed to process Matter accessories for bridge ${deviceId} as ${e.message}.`)
      }
    }

    return { ok: true }
  }

  /**
   * Returns existing setup code if cached, or requests one
   */
  public async getSetupCode(): Promise<string | null> {
    if (this.setupCode) {
      return this.setupCode
    } else {
      if (!await pathExists(this.accessoryInfoPath)) {
        return null
      }

      const accessoryInfo = await readJson(this.accessoryInfoPath)
      this.setupCode = this.generateSetupCode(accessoryInfo)
      return this.setupCode
    }
  }

  /**
   * Generates the setup code
   */
  private generateSetupCode(accessoryInfo: any): string {
    const buffer = Buffer.allocUnsafe(8)
    let valueLow = Number.parseInt(accessoryInfo.pincode.replace(RE_HYPHEN_GLOBAL, ''), 10)
    const valueHigh = accessoryInfo.category >> 1

    valueLow |= 1 << 28 // Supports IP;

    buffer.writeUInt32BE(valueLow, 4)

    if (accessoryInfo.category & 1) {
      buffer[4] = buffer[4] | 1 << 7
    }

    buffer.writeUInt32BE(valueHigh, 0)

    let encodedPayload = (buffer.readUInt32BE(4) + (buffer.readUInt32BE(0) * 2 ** 32)).toString(36).toUpperCase()

    if (encodedPayload.length !== 9) {
      for (let i = 0; i <= 9 - encodedPayload.length; i += 1) {
        encodedPayload = `0${encodedPayload}`
      }
    }

    return `X-HM://${encodedPayload}${accessoryInfo.setupID}`
  }

  /**
   * Return the current pairing information for the main bridge
   */
  public async getBridgePairingInformation() {
    if (!await pathExists(this.accessoryInfoPath)) {
      throw new ServiceUnavailableException('Pairing Information Not Available Yet')
    }

    const accessoryInfo = await readJson(this.accessoryInfoPath)

    return {
      displayName: accessoryInfo.displayName,
      pincode: accessoryInfo.pincode,
      setupCode: await this.getSetupCode(),
      isPaired: accessoryInfo.pairedClients && Object.keys(accessoryInfo.pairedClients).length > 0,
    }
  }

  /**
   * Set the Homebridge name
   */
  public async setHomebridgeName(name: string): Promise<void> {
    // https://github.com/homebridge/HAP-NodeJS/blob/ee41309fd9eac383cdcace39f4f6f6a3d54396f3/src/lib/util/checkName.ts#L12
    if (!name || !RE_VALID_NAME.test(name)) {
      throw new BadRequestException('Invalid name')
    }

    const config = await this.configEditorService.getConfigFile()

    config.bridge.name = name

    await this.configEditorService.updateConfigFile(config)
  }

  /**
   * Upload and set a new wallpaper. Will delete an old wallpaper if it exists.
   * File upload handler
   */
  public async uploadWallpaper(data: MultipartFile) {
    // Get the config file and find the UI config block
    const configFile = await this.configEditorService.getConfigFile()
    const uiConfigBlock = configFile.platforms.find(x => x.platform === 'config')

    if (uiConfigBlock) {
      // Write the upload to a temp file first, and only then put it in place and remove the old wallpaper: a
      // failed upload must leave the old wallpaper (and the config that names it) as they were
      const fileExtension = extname(data.filename).toLowerCase().replace(/[^.a-z0-9]/g, '')
      const newPath = join(this.configService.storagePath, `ui-wallpaper${fileExtension}`)
      const tmpPath = `${newPath}.upload-${randomInt(1e9)}`
      try {
        await pump(data.file, createWriteStream(tmpPath))
        await rename(tmpPath, newPath)
      } catch (e) {
        await unlink(tmpPath).catch(() => undefined)
        throw e
      }

      // Delete the old wallpaper if it was another file
      // Only a plain file name in the storage folder is ever deleted (see `getWallpaperPath`)
      const oldPath = this.configService.getWallpaperPath(uiConfigBlock.wallpaper)
      if (oldPath && oldPath !== newPath && await pathExists(oldPath)) {
        try {
          await unlink(oldPath)
          this.logger.log(`Old wallpaper file ${oldPath} deleted successfully.`)
        } catch (e) {
          this.logger.error(`Failed to delete old wallpaper ${oldPath} as ${e.message}.`)
        }
      }

      // Update the config file with the new wallpaper path
      uiConfigBlock.wallpaper = `ui-wallpaper${fileExtension}`
      await this.configEditorService.updateConfigFile(configFile)
      this.logger.log('Wallpaper uploaded and set in the config file.')
    }
  }

  /**
   * Delete the current wallpaper if it exists.
   */
  public async deleteWallpaper(): Promise<void> {
    // Get the config file and find the UI config block
    const configFile = await this.configEditorService.getConfigFile()
    const uiConfigBlock = configFile.platforms.find(x => x.platform === 'config')

    // Delete the wallpaper file if it exists. Only a plain file name in the storage folder is ever deleted.
    if (uiConfigBlock && uiConfigBlock.wallpaper) {
      const fullPath = this.configService.getWallpaperPath(uiConfigBlock.wallpaper)
      if (fullPath && await pathExists(fullPath)) {
        try {
          await unlink(fullPath)
          this.logger.log(`Wallpaper file ${uiConfigBlock.wallpaper} deleted successfully.`)
        } catch (e) {
          this.logger.error(`Failed to delete wallpaper file (${uiConfigBlock.wallpaper}) as ${e.message}.`)
        }
      }

      // Remove the wallpaper path from the config file
      delete uiConfigBlock.wallpaper
      await this.configEditorService.updateConfigFile(configFile)
      this.configService.removeWallpaperCache()
      this.logger.log('Wallpaper reference removed from the config file.')
    }
  }

  /**
   * Check if the system Node.js version has changed
   */
  private async nodeVersionChanged(): Promise<boolean> {
    return new Promise((res) => {
      let result = false

      const child = spawn(process.execPath, ['-v'])

      child.stdout.once('data', (data) => {
        result = data.toString().trim() !== process.version
      })

      child.on('error', () => {
        result = true
      })

      child.on('close', () => {
        return res(result)
      })
    })
  }
}
