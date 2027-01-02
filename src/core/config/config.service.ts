import type { ReadStream } from 'node:fs'

import type { HomebridgeConfig, HomebridgeUiConfig } from './config.interfaces.js'

import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, createReadStream, renameSync, statSync, writeFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { homedir, platform, totalmem } from 'node:os'
import { basename, extname, resolve } from 'node:path'
import process from 'node:process'
import { isDeepStrictEqual } from 'node:util'

import { Injectable } from '@nestjs/common'
import { pathExists, pathExistsSync, readJson, readJSONSync, readJsonSync } from 'fs-extra/esm'
import { satisfies } from 'semver'

import { uiBasePath } from '../base-path.js'
import { FEATURE_FLAGS } from '../feature-flags/feature-flags.registry.js'
import { activeWebRoot } from '../web-root.js'
import { readLinuxSystem } from './linux-system.js'

const WALLPAPER_EXTENSIONS = new Set([
  '.avif',
  '.bmp',
  '.gif',
  '.heic',
  '.ico',
  '.jfif',
  '.jpe',
  '.jpeg',
  '.jpg',
  '.png',
  '.svg',
  '.tif',
  '.tiff',
  '.webp',
])

@Injectable()
export class ConfigService {
  public name = 'homebridge-config-ui-x'

  // Homebridge env
  public configPath = process.env.UIX_CONFIG_PATH || resolve(homedir(), '.homebridge/config.json')
  public storagePath = process.env.UIX_STORAGE_PATH || resolve(homedir(), '.homebridge')
  public customPluginPath = process.env.UIX_CUSTOM_PLUGIN_PATH
  public strictPluginResolution = (process.env.UIX_STRICT_PLUGIN_RESOLUTION === '1')
  public secretPath = resolve(this.storagePath, '.uix-secrets')
  public authPath = resolve(this.storagePath, 'auth.json')
  public accessoryLayoutPath = resolve(this.storagePath, 'accessories', 'uiAccessoriesLayout.json')
  public accessoryMetadataPath = resolve(this.storagePath, 'accessory-metadata.json')
  // Read-only: the pre-release views file, still read for a user's labels and floors until they save
  public legacyAccessoryViewsPath = resolve(this.storagePath, 'accessory-views.json')
  public kioskDevicesPath = resolve(this.storagePath, 'kiosk-devices.json')
  public configBackupPath = resolve(this.storagePath, 'backups/config-backups')
  public instanceBackupPath = resolve(this.storagePath, 'backups/instance-backups')
  public homebridgeInsecureMode = Boolean(process.env.UIX_INSECURE_MODE === '1')
  public homebridgeVersion: string

  // The module path of the Homebridge install hb-service launched, sent over
  // IPC at startup — only set when running under hb-service
  public runningHomebridgeModulePath?: string

  // Server env
  public minimumNodeVersion = '22.12.0'
  public runningInDocker = Boolean(process.env.HOMEBRIDGE_CONFIG_UI === '1')
  public runningInSynologyPackage = Boolean(process.env.HOMEBRIDGE_SYNOLOGY_PACKAGE === '1')
  public runningInPackageMode = Boolean(process.env.HOMEBRIDGE_APT_PACKAGE === '1')
  // Newer apt packages have jobs to update themselves and to change their channel. This is the file that came last, so a
  // package that has it has both. The first is 2.0.32-beta.20261226.1, and each channel gets it at its own version.
  // The Docker image is made from the apt package, so it has the file too, but it is updated as an image
  public canUpdateAptPackage = this.runningInPackageMode
    && !this.runningInDocker
    && !this.runningInSynologyPackage
    && pathExistsSync('/usr/lib/homebridge/package-channel')

  // Newer apt packages than those also have a job to look for updates of the system itself
  public canCheckSystemUpdates = this.canUpdateAptPackage && pathExistsSync('/usr/lib/homebridge/system-update-check')
  public linuxSystem = this.canCheckSystemUpdates
    ? readLinuxSystem()
    : null

  public runningInLinux = (!this.runningInDocker && !this.runningInSynologyPackage && !this.runningInPackageMode && platform() === 'linux')
  public runningInFreeBSD = (platform() === 'freebsd')
  public canShutdownRestartHost = (this.runningInLinux || process.env.UIX_CAN_SHUTDOWN_RESTART_HOST === '1')
  public enableTerminalAccess = (this.runningInDocker && process.env.HOMEBRIDGE_CONFIG_UI_TERMINAL !== '0')
    || (this.runningInPackageMode && process.env.HOMEBRIDGE_CONFIG_UI_TERMINAL !== '0')
    || this.runningInSynologyPackage
    || Boolean(process.env.HOMEBRIDGE_CONFIG_UI_TERMINAL === '1')

  // The Homebridge log is readable by any signed-in user by default, which
  // is long-standing behaviour. Plugin output routinely contains credentials
  // in the clear, so an admin can restrict the log to administrators with
  // `restrictLogsToAdmins` in the UI config.
  public restrictLogsToAdmins = false

  // Plugin management
  public usePluginBundles = (process.env.UIX_USE_PLUGIN_BUNDLES === '1')

  // Recommend child bridges on platforms with > 2GB ram
  public recommendChildBridges = (totalmem() > 2e+9)

  // Check this async
  public runningOnRaspberryPi = false
  public runningOnRaspbianImage = false

  // Docker settings
  public startupScript = resolve(this.storagePath, 'startup.sh')

  // package.json
  public package = readJsonSync(resolve(uiBasePath(), 'package.json'))

  // Startup settings
  public hbStartupSettings = pathExistsSync(resolve(this.storagePath, '.uix-hb-service-homebridge-startup.json'))
    ? readJsonSync(resolve(this.storagePath, '.uix-hb-service-homebridge-startup.json'))
    : {}

  // First user setup wizard
  public setupWizardComplete = true

  // Custom wallpaper
  public customWallpaperHash?: string

  // Set true to force the ui to restart on next restart request
  public hbServiceUiRestartRequired = false

  public homebridgeConfig: HomebridgeConfig

  public ui: HomebridgeUiConfig

  private bridgeFreeze: this['homebridgeConfig']['bridge']
  private uiFreeze: this['ui']

  public secrets: {
    secretKey: string
  }

  public instanceId: string

  /** `ui.restart` as config.json has it (the run-time `ui.restart` is replaced by setConfig) */
  public savedUiRestart: string | undefined

  /**
   * The path the UI is served under (see core/web-root.ts), as it was when the UI started. A saved change is in
   * `ui.webRoot`, and is not used until a restart: the server keeps answering on the path it started with, and
   * the page and the cookies must go on matching it.
   */
  public readonly webRoot: string

  constructor() {
    const homebridgeConfig = readJSONSync(this.configPath)
    this.parseConfig(homebridgeConfig)
    this.webRoot = activeWebRoot(this.ui.webRoot)
    this.checkIfRunningOnRaspberryPi()
    this.checkIfRunningOnRaspbianImage()
  }

  /**
   * Loads the config from the config.json
   */
  public parseConfig(homebridgeConfig: HomebridgeConfig) {
    this.homebridgeConfig = homebridgeConfig

    if (!this.homebridgeConfig.bridge) {
      this.homebridgeConfig.bridge = {} as this['homebridgeConfig']['bridge']
    }

    this.ui = Array.isArray(this.homebridgeConfig.platforms)
      ? this.homebridgeConfig.platforms.find(x => x.platform === 'config')
      : undefined as any

    if (!this.ui) {
      this.ui = {
        name: 'Config',
      } as any
    }

    process.env.UIX_PLUGIN_NAME = this.ui.name || 'homebridge-config-ui-x'

    // setConfig() and setConfigForDocker() replace `ui.restart` at run time, so keep the value config.json has: a
    // save compares against it to let an older custom command stay (see assertRestartCommandsSafe)
    this.savedUiRestart = this.ui.restart

    if (this.runningInDocker) {
      this.setConfigForDocker()
    }

    this.setConfig()

    if (!this.ui.port) {
      this.ui.port = 8080
    }

    // A number of seconds. Typed as text in the JSON editor ("28800"), jsonwebtoken reads it as milliseconds, which
    // gives a token that lasts 28 seconds and logs the user out in a loop
    const sessionTimeout = Number(this.ui.sessionTimeout)
    this.ui.sessionTimeout = Number.isFinite(sessionTimeout) && sessionTimeout > 0
      ? sessionTimeout
      : undefined
    if (!this.ui.sessionTimeout) {
      this.ui.sessionTimeout = this.ui.auth === 'none'
        ? 1296000
        : 28800
    }

    if (this.ui.scheduledBackupPath) {
      this.instanceBackupPath = this.ui.scheduledBackupPath
    } else {
      this.instanceBackupPath = resolve(this.storagePath, 'backups/instance-backups')
    }

    // Off by default: the log has always been readable by any signed-in user,
    // and turning that off for everyone on upgrade would be a surprise.
    this.restrictLogsToAdmins = Boolean(this.ui.restrictLogsToAdmins)

    // The signing key is read once. Every config save runs parseConfig, and the REST auth captured the key at
    // start-up: a key read again here (after a restore copied in another one) would make new tokens pass on REST
    // and fail on every socket until the UI restarts.
    if (!this.secrets) {
      this.secrets = this.getSecrets()
      this.instanceId = this.getInstanceId()
    }

    this.freezeUiSettings()
    this.getCustomWallpaperHash()
  }

  /**
   * Settings that are sent to the UI
   * @param {boolean} authorized - return more settings if the user is authorized
   * @param {boolean} admin - also return the settings only the admin pages use
   */
  public uiSettings(authorized: boolean = false, admin: boolean = false) {
    const toReturn = {
      env: {
        canShutdownRestartHost: this.canShutdownRestartHost,
        customWallpaperHash: this.customWallpaperHash,
        featureFlags: this.getFeatureFlags(),
        homebridgeVersion: this.homebridgeVersion || null,
        homebridgeInstanceName: this.homebridgeConfig.bridge.name,
        instanceId: this.instanceId,
        lang: this.ui.lang === 'auto'
          ? null
          : this.ui.lang,
        packageName: this.package.name,
        packageVersion: this.package.version,
        platform: platform(),
        port: this.ui.port,
        setupWizardComplete: this.setupWizardComplete,
        scheduledBackupDisable: Boolean(this.ui.scheduledBackupDisable),
        // Deliberately in the unauthenticated block: a per-instance display
        // preference (not personal data) that plugins may read without a
        // session to match the UI's temperature unit
        temperatureUnits: this.ui.tempUnits || 'c',
      },
      formAuth: Boolean(this.ui.auth !== 'none'),
      sessionTimeout: this.ui.sessionTimeout || 28800,
      sessionTimeoutInactivityBased: Boolean(this.ui.sessionTimeoutInactivityBased),
      lightingMode: this.ui.lightingMode || 'auto',
      serverTimestamp: new Date().toISOString(),
      theme: this.ui.theme || 'deep-purple',
      menuMode: this.ui.menuMode || 'default',
    }

    if (!authorized) {
      return toReturn
    }

    return {
      ...toReturn,
      env: {
        ...toReturn.env,
        disableServerMetricsMonitoring: this.ui.disableServerMetricsMonitoring,
        enableAccessories: this.homebridgeInsecureMode,
        accessoryCameras: this.ui.accessoryCameras !== false,
        enableTerminalAccess: this.enableTerminalAccess,
        restrictLogsToAdmins: this.restrictLogsToAdmins,
        enableMdnsAdvertise: Boolean(this.ui.enableMdnsAdvertise),
        nodeVersion: process.version,
        recommendChildBridges: this.recommendChildBridges,
        runningInDocker: this.runningInDocker,
        runningInSynologyPackage: this.runningInSynologyPackage,
        runningInPackageMode: this.runningInPackageMode,
        canUpdateAptPackage: this.canUpdateAptPackage,
        canCheckSystemUpdates: this.canCheckSystemUpdates,
        systemName: this.linuxSystem?.name,
        runningInLinux: this.runningInLinux,
        runningInFreeBSD: this.runningInFreeBSD,
        runningOnRaspberryPi: this.runningOnRaspberryPi,
        runningOnRaspbianImage: this.runningOnRaspbianImage,
        log: {
          maxSize: this.ui.log?.maxSize,
          truncateSize: this.ui.log?.truncateSize,
        },
        accessoryControl: {
          debug: this.ui.accessoryControl?.debug,
          ...(admin && { instanceBlacklist: this.ui.accessoryControl?.instanceBlacklist || [] }),
        },
        plugins: {
          hideUpdatesFor: this.ui.plugins?.hideUpdatesFor || [],
          showBetasFor: this.ui.plugins?.showBetasFor || [],
          hideChildBridgeSetupFor: this.ui.plugins?.hideChildBridgeSetupFor || [],
        },
        nodeUpdatePolicy: this.ui.nodeUpdatePolicy || 'all',
        homebridgeUpdatePolicy: this.ui.homebridgeUpdatePolicy || 'all',
        homebridgeUiUpdatePolicy: this.ui.homebridgeUiUpdatePolicy || 'all',
        scheduledRestartCron: this.ui.scheduledRestartCron || null,
        bridges: this.ui.bridges || [],
        ...(admin && {
          scheduledBackupPath: this.ui.scheduledBackupPath || this.instanceBackupPath,
          homebridgePackagePath: this.ui.homebridgePackagePath,
          temp: this.ui.temp,
          ssl: {
            key: this.ui.ssl?.key,
            cert: this.ui.ssl?.cert,
            pfx: this.ui.ssl?.pfx,
            hasPassphrase: Boolean(this.ui.ssl?.passphrase),
            selfSigned: this.ui.ssl?.selfSigned,
            selfSignedHostnames: this.ui.ssl?.selfSignedHostnames,
          },
          linux: {
            shutdown: this.ui.linux?.shutdown,
            restart: this.ui.linux?.restart,
          },
        }),
        terminal: {
          persistence: this.ui.terminal?.persistence,
          hideWarning: this.ui.terminal?.hideWarning,
          bufferSize: this.ui.terminal?.bufferSize || globalThis.terminal.bufferSize,
          fontSize: this.ui.terminal?.fontSize,
          fontWeight: this.ui.terminal?.fontWeight,
          lightingMode: this.ui.terminal?.lightingMode,
        },
      },
      menuMode: this.ui.menuMode || 'default',
      ...(admin && {
        wallpaper: this.ui.wallpaper,
        host: this.ui.host || '',
        proxyHost: this.ui.proxyHost || '',
      }),
      webRoot: this.ui.webRoot || '',
      keepOrphans: this.hbStartupSettings?.keepOrphans || false,
    }
  }

  /**
   * Checks to see if the UI requires a restart due to changed ui or bridge settings
   */
  public async uiRestartRequired(): Promise<boolean> {
    // If the flag is set, force a restart
    if (this.hbServiceUiRestartRequired) {
      return true
    }

    // If the ui version has changed on disk, a restart is required
    const currentPackage = await readJson(resolve(uiBasePath(), 'package.json'))
    if (currentPackage.version !== this.package.version) {
      return true
    }

    // If the ui or bridge config has changed, a restart is required
    return !(isDeepStrictEqual(this.ui, this.uiFreeze) && isDeepStrictEqual(this.homebridgeConfig.bridge, this.bridgeFreeze))
  }

  /**
   * Freeze a copy of the initial ui config and homebridge port
   */
  private freezeUiSettings() {
    if (!this.uiFreeze) {
      // Freeze ui
      this.uiFreeze = {} as this['ui']
      Object.assign(this.uiFreeze, this.ui)
    }

    if (!this.bridgeFreeze) {
      // Freeze bridge port
      this.bridgeFreeze = {} as this['homebridgeConfig']['bridge']
      Object.assign(this.bridgeFreeze, this.homebridgeConfig.bridge)
    }
  }

  /**
   * Populate the required config for homebridge/homebridge docker
   */
  private setConfigForDocker() {
    // Forced config
    this.ui.restart = 'killall -15 homebridge; sleep 5.1; killall -9 homebridge; kill -9 $(pidof homebridge-config-ui-x);'
    this.homebridgeInsecureMode = Boolean(process.env.HOMEBRIDGE_INSECURE === '1')
    this.ui.sudo = false
    this.ui.log = {
      method: 'file',
      path: '/homebridge/logs/homebridge.log',
      maxSize: this.ui.log?.maxSize,
      truncateSize: this.ui.log?.truncateSize,
    }

    // These options can be overridden using the config.json file
    if (!this.ui.port && process.env.HOMEBRIDGE_CONFIG_UI_PORT) {
      this.ui.port = Number.parseInt(process.env.HOMEBRIDGE_CONFIG_UI_PORT, 10)
    }
    this.ui.theme = this.ui.theme || process.env.HOMEBRIDGE_CONFIG_UI_THEME || 'deep-purple'
    this.ui.auth = this.ui.auth || process.env.HOMEBRIDGE_CONFIG_UI_AUTH as 'form' | 'none' || 'form'
    this.ui.wallpaper = this.ui.wallpaper || process.env.HOMEBRIDGE_CONFIG_UI_LOGIN_WALLPAPER || undefined
  }

  /**
   * Populate the required config
   */
  private setConfig() {
    this.homebridgeInsecureMode = Boolean(process.env.UIX_INSECURE_MODE === '1')
    this.ui.restart = undefined
    this.ui.sudo = (platform() === 'linux' && !this.runningInDocker && !this.runningInSynologyPackage && !this.runningInPackageMode) || platform() === 'freebsd'
    this.ui.log = {
      method: 'native',
      path: resolve(this.storagePath, 'homebridge.log'),
      maxSize: this.ui.log?.maxSize,
      truncateSize: this.ui.log?.truncateSize,
    }
  }

  /**
   * Gets the unique secrets for signing JWTs.
   *
   * The file holds the key that signs every token, so it is kept readable by its owner only (0600).
   * A file that is there but can not be used is set aside as `.uix-secrets.corrupt-<time>`, never overwritten.
   */
  private getSecrets(): { secretKey: string } {
    if (pathExistsSync(this.secretPath)) {
      try {
        const secrets = readJsonSync(this.secretPath)
        if (typeof secrets?.secretKey === 'string' && secrets.secretKey) {
          this.restrictSecretsFileMode()
          return secrets
        }
      } catch (e) {
        // Set aside below
      }
      try {
        renameSync(this.secretPath, `${this.secretPath}.corrupt-${Date.now()}`)
      } catch (e) {
        // Overwritten below
      }
    }
    return this.generateSecretToken()
  }

  /**
   * An older UI wrote the file with the default mode (often 0644, readable by every user on the host)
   */
  private restrictSecretsFileMode() {
    if (platform() === 'win32') {
      return
    }
    try {
      if ((statSync(this.secretPath).mode & 0o077) !== 0) {
        chmodSync(this.secretPath, 0o600)
      }
    } catch (e) {
      // Not the owner of the file: leave it
    }
  }

  /**
   * Generates the secret token for signing JWTs, written through a temp file so a crash can not leave half a key
   */
  private generateSecretToken(): { secretKey: string } {
    const secrets = {
      secretKey: randomBytes(32).toString('hex'),
    }

    // A new temp file every time (`wx` refuses one that is there): `mode` applies only when the file is made, so a
    // temp file left by a crash under the same pid (common in Docker) would give the key its old 0644
    const tmpPath = `${this.secretPath}.tmp.${process.pid}.${randomBytes(6).toString('hex')}`
    writeFileSync(tmpPath, `${JSON.stringify(secrets)}\n`, { mode: 0o600, flag: 'wx' })
    renameSync(tmpPath, this.secretPath)

    return secrets
  }

  /**
   * Generates a public instance id from a sha256 has of the secret key
   */
  private getInstanceId(): string {
    return createHash('sha256').update(this.secrets.secretKey).digest('hex')
  }

  /**
   * Checks to see if custom wallpaper has been set, and generate a sha256 hash to use as the file name
   */
  private async getCustomWallpaperHash(): Promise<void> {
    try {
      const filePath = this.getWallpaperPath(this.ui.wallpaper)
      if (filePath) {
        const fileStat = await stat(filePath)
        const hash = createHash('sha256')
        hash.update(`${fileStat.birthtime}${fileStat.ctime}${fileStat.size}${fileStat.blocks}`)
        this.customWallpaperHash = `${hash.digest('hex')}.jpg`
      }
    } catch (e) {
      // Do nothing
    }
  }

  public removeWallpaperCache() {
    this.customWallpaperHash = undefined
  }

  /**
   * The full path of a wallpaper named in the ui config, or undefined when the name is not a plain image file name
   * (or the `ui-wallpaper.<ext>` the upload route saves) in the storage folder. The wallpaper is served without a login, so a name like `auth.json`, `.uix-secrets` or
   * `/etc/passwd` must never reach the file system.
   */
  public getWallpaperPath(name: unknown): string | undefined {
    if (typeof name !== 'string' || basename(name) !== name || name.includes('\\') || name.startsWith('.')) {
      return undefined
    }
    // The upload route saves `ui-wallpaper` with the uploaded file's extension, so with none for a file that had none
    if (name !== 'ui-wallpaper' && !name.startsWith('ui-wallpaper.') && !WALLPAPER_EXTENSIONS.has(extname(name).toLowerCase())) {
      return undefined
    }
    return resolve(this.storagePath, name)
  }

  /**
   * Stream the custom wallpaper, or undefined when none is set (or the hash in the url is not the current one)
   */
  public streamCustomWallpaper(hash?: string): ReadStream | undefined {
    const filePath = this.getWallpaperPath(this.ui.wallpaper)
    if (!filePath || !this.customWallpaperHash || (hash !== undefined && hash !== this.customWallpaperHash)) {
      return undefined
    }
    return createReadStream(filePath)
  }

  /**
   * Checks to see if we are running on a Raspberry Pi
   */
  private async checkIfRunningOnRaspberryPi() {
    try {
      this.runningOnRaspberryPi = await pathExists('/usr/bin/vcgencmd') && await pathExists('/usr/bin/raspi-config')
    } catch (e) {
      this.runningOnRaspberryPi = false
    }
  }

  /**
   * Checks to see if we are running on the Homebridge Raspbian Image
   * The Raspbian image has nginx proxying the UI and handling SSL
   */
  private async checkIfRunningOnRaspbianImage() {
    try {
      // Check for the marker file that only exists on the Raspbian image
      this.runningOnRaspbianImage = platform() === 'linux' && await pathExists('/etc/hb-ui-port')
    } catch (e) {
      this.runningOnRaspbianImage = false
    }
  }

  /**
   * Evaluates all feature flags based on the current Homebridge version
   * @returns Object with feature flag keys and their enabled/disabled status
   */
  public getFeatureFlags(): Record<string, boolean> {
    const featureFlags: Record<string, boolean> = {}

    if (!this.homebridgeVersion) {
      // If Homebridge version is not available, disable all features
      FEATURE_FLAGS.forEach((flag) => {
        featureFlags[flag.key] = false
      })
      return featureFlags
    }

    // Evaluate each feature flag
    FEATURE_FLAGS.forEach((flag) => {
      try {
        // Use semver to check if the current version satisfies the minimum version
        featureFlags[flag.key] = satisfies(this.homebridgeVersion, flag.range, { includePrerelease: true })
      } catch (error) {
        // If there's an error parsing the version, disable the feature
        featureFlags[flag.key] = false
      }
    })

    return featureFlags
  }

  /**
   * Whether Matter is enabled anywhere in the Homebridge config: on the main
   * bridge (`bridge.matter`) or on any child bridge (`_bridge.matter` in a
   * platform or accessory block). Used to skip Matter IPC chatter — and the
   * timeout/retry log spam it produces — when no Matter server will ever
   * answer. The version-based `matterSupport` feature flag only proves the
   * Homebridge runtime knows about Matter, not that the user turned it on.
   */
  public isMatterEnabled(): boolean {
    const config = this.homebridgeConfig
    if (!config) {
      return false
    }
    // Matter is enabled when a `matter` block is present and not explicitly
    // turned off via `matter.enabled: false` (the in-place-disable state).
    const matterEnabled = (matter?: { enabled?: boolean }) => !!matter && matter.enabled !== false
    if (matterEnabled(config.bridge?.matter)) {
      return true
    }
    if (Array.isArray(config.platforms) && config.platforms.some(p => matterEnabled(p?._bridge?.matter))) {
      return true
    }
    if (Array.isArray(config.accessories) && config.accessories.some(a => matterEnabled(a?._bridge?.matter))) {
      return true
    }
    return false
  }

  /**
   * Get the Node.js update notification policy
   * @returns 'all' (default), 'none', or 'major'
   */
  public getNodeUpdatePolicy(): 'all' | 'none' | 'major' {
    return this.ui?.nodeUpdatePolicy || 'all'
  }
}
