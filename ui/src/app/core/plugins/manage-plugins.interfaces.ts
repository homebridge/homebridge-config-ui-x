import type { MatterFabricInfo } from '../server.interfaces'

// The lines of the official list of checks, see `CHECKS.md` in the plugins repo
export type PluginCheckLine = 'install' | 'versions' | 'start' | 'crash' | 'settings' | 'safe' | 'open' | 'details'
  | 'current' | 'review'

// A version between the installed one and the new one, with its release notes
export interface SkippedRelease {
  version: string
  notes: string
}

export interface PluginFundingOption {
  type: string
  url: string
}

export interface Plugin {
  author: string
  description: string
  disabled: boolean
  displayName: string
  engines?: {
    node?: string
    homebridge?: string
  }
  funding?: PluginFundingOption[] | PluginFundingOption
  globalInstall: boolean
  hasChildBridges: boolean
  hasChildBridgesUnpaired: boolean
  hasExternalAccessories: boolean
  icon?: string
  installPath: string
  installedVersion: string
  isConfigured: boolean
  isConfiguredDynamicPlatform: boolean
  isUnmaintained: boolean
  isHbScoped: boolean
  lastUpdated?: string
  latestVersion: string
  links: {
    npm?: string
    homepage?: string
    bugs?: string
    author?: string
  }
  multipleInstances?: boolean
  name: string
  newHbScope?: {
    from: string
    switch: string
    to: string
  }
  private: boolean
  publicPackage: boolean
  recommendChildBridge: boolean
  settingsSchema: boolean
  updateAvailable: boolean
  updateEngines?: null | {
    homebridge?: string
    node?: string
  }
  updateTag: null | string
  checks?: {
    // What is not fine yet. Empty means certified, and not set means that the plugin is not in the program
    open?: string[]
    // The open points that wait for the Homebridge team, and not for the author
    wait?: string[]
    // The newest version that was checked, and the day that it was last looked at
    version?: string
    checked?: string
    hold?: string
    reviewed?: string
    forkOf?: string
    forkNote?: string
    // The lines that are not fine. All others are
    list?: Partial<Record<PluginCheckLine, 'fix' | 'wait'>>
  }
  // Of its GitHub repo. Only for plugins on the plugin list
  stars?: number
  // From npm and of its bundles. Only for search results
  weeklyDownloads?: number
  // From npm and of its bundles. Only for plugins on the plugin list
  totalDownloads?: number
  supportsMatter?: boolean
  supportsHap?: boolean
  // Present when the plugin came from GET /plugins?include=config (admin
  // only). Holds the plugin's saved config.json blocks; the plugins page
  // reads it instead of fetching per-plugin via /config-editor/plugin/:name.
  config?: any[]
}

export type PluginSort = 'best' | 'downloads' | 'total' | 'stars' | 'updated'

export interface ChildBridge {
  identifier: string
  manuallyStopped: boolean
  name: string
  paired: boolean
  pid: number
  pin: string
  plugin: string
  port?: number
  setupUri: string
  status: string
  username: string
  /**
   * HAP config. Older Homebridge sends a boolean; >= 2.0.3-beta.26 sends the
   * nested object form. Both shapes are typed so the UI can read either;
   * feature flags determine which nested properties are available.
   */
  hap?: boolean | { enabled?: boolean, externalsOnly?: boolean, disableIdentifyingMaterial?: boolean }
  matterConfig?: {
    port?: number
    enabled?: boolean
    /** When true, Matter bridge node is suppressed but external Matter accessories may still publish. */
    externalsOnly?: boolean
  }
  matterIdentifier?: string
  matterSerialNumber?: string
  matterDeviceCount?: number
  matterCommissioned?: boolean
  matterSetupUri?: string
  matterPin?: string
  /** Matter is on for this bridge but its server failed to start (Homebridge >= 2.5.1) */
  matterStartFailed?: boolean
  matterFabricCount?: number
  matterFabrics?: MatterFabricInfo[]
}

export interface DeviceInfo {
  category: number
  configVersion: number
  displayName: string
  lastFirmwareVersion: string
  pincode: string
  setupID: string
  _category: string
  _id: string
  _isPaired: boolean
  _main: boolean
  _setupCode: string
  _username: string
}

/** What the server answers to a save of config.json, or of one plugin's blocks in it, made with `?include=restart-info` */
export interface ConfigSaveResponse<T = any[]> {
  config: T
  affectedBridges: ChildBridge[]
  /** On a save of one plugin's blocks: false where the running plugin takes up the change, true where it needs a restart */
  restartRequired?: boolean
  /** On a save of the whole file: the `accessory` and `platform` values of the blocks whose plugins take up a change as they run */
  liveBlocks?: { accessory: string[], platform: string[] }
}

export interface PluginConfigBlock {
  config: Record<string, any>
  name: string
  __uuid__: string
}

export interface PluginEditorContext {
  pluginName: string
  alias: {
    pluginAlias: string | null
    pluginType: 'platform' | 'accessory' | null
  }
  configSchema: any | null
  config: any[]
  childBridges: ChildBridge[]
}

export interface VersionData {
  version: string
  engines?: {
    homebridge?: string
    node?: string
  } | null
}
