export interface HomebridgePlugin {
  name: string
  private: boolean
  displayName?: string
  description?: string
  keywords?: string[]
  /** It was certified once, or reviewed before there were certified plugins. Custom plugin UIs can read this. */
  verifiedPlugin?: boolean
  /** What the plugin list says about the plugin, for the shield and the info box. Not set when it says nothing. */
  checks?: PluginChecks
  /** Stars of its GitHub repo. Only for plugins on the plugin list. */
  stars?: number
  /** Downloads in the last week, from npm and of its bundles. Only for search results. */
  weeklyDownloads?: number
  /** All downloads, from npm and of its bundles. Only for plugins on the plugin list. */
  totalDownloads?: number
  supportsMatter?: boolean
  supportsHap?: boolean
  icon?: string | null
  publicPackage?: boolean
  /** `null` for a search result that is not installed */
  installedVersion?: string | null
  /** `null` when npm was not asked (a private package, or updates are turned off) or could not be reached */
  latestVersion?: string | null
  lastUpdated?: string
  updateAvailable?: boolean
  updateEngines?: {
    homebridge?: string
    node?: string
  } | null
  updateTag?: string | null
  installPath?: string
  globalInstall?: boolean
  /**
   * Set on the `homebridge` package when more than one install of Homebridge
   * was found on disk — the reported install is the one hb-service launched
   * where that is known, but the extras should be removed (homebridge.io/w/JJSgm)
   */
  multipleInstances?: boolean
  settingsSchema?: boolean
  disabled?: boolean
  links?: {
    npm?: string
    homepage?: string | null
    bugs?: string | null
    author?: string | null
  }
  author?: string | null
  engines?: {
    homebridge?: string
    node?: string
  }
  funding?: NpmFunding
  isHbScoped?: boolean
  isUnmaintained?: boolean
  newHbScope?: {
    from: string
    to: string
    switch: string
  }
  directories?: {
    schemas?: string
  }
  /**
   * Saved config blocks for this plugin from `config.json`. Only populated
   * when `GET /plugins?include=config` is called by an admin user; otherwise
   * the field is omitted.
   */
  config?: any[]
}

/** The lines of the official list of checks, see `CHECKS.md` in the plugins repo. */
export type PluginCheckLine = 'install' | 'versions' | 'start' | 'crash' | 'settings' | 'safe' | 'open' | 'details'
  | 'current' | 'review'

/** What the "Certified by Homebridge" program says about a plugin */
export interface PluginChecks {
  /** What is not fine yet: names of checks, `first-check`, `code-review` or `on-hold`. Empty means certified. Not set when the plugin is not in the program. */
  open?: string[]
  /** The open points that wait for the Homebridge team. The author has to do something about all others. */
  wait?: string[]
  /** The newest version that was checked, and the day that it was last looked at. */
  version?: string
  checked?: string
  /** Why the team put the plugin on hold. */
  hold?: string
  /** The day it was certified for the first time, or reviewed before there were certified plugins. */
  reviewed?: string
  forkOf?: string
  forkNote?: string
  /** The lines that are not fine: `fix` for the author, and `wait` for the Homebridge team. All others are. */
  list?: Partial<Record<PluginCheckLine, 'fix' | 'wait'>>
}

export interface HomebridgePluginUiMetadata {
  devServer: null | string
  publicPath: string
  serverPath: string
  plugin: HomebridgePlugin
  customUiCspDomains: string[]
}

export interface HomebridgePluginVersions {
  tags: Record<string, string>
  versions: {
    [key: string]: IPackageJson
  }
}

export interface INpmPerson {
  name?: string
  email?: string
  homepage?: string
  username?: string
  url?: string
}

export interface INpmRegistryModule {
  '_id': string
  '_rev': string
  'name': string
  'dist-tags': {
    latest: string
    [key: string]: string
  }
  'versions': {
    [key: string]: IPackageJson
  }
  'time': {
    created: string
    modified: string
    [key: string]: string
  }
  'maintainers': INpmPerson[]
  'description': string
  'homepage': string
  'keywords': string[]
  'repository': { type: string, url: string }
  'author': INpmPerson
  'bugs': { email?: string, url?: string }
  'license': string
  'readme': string
  'readmeFilename': string
}

/** The parts of a GitHub release that are used here */
export interface GitHubRelease {
  tag_name: string
  body?: string | null
  draft?: boolean
}

/** The notes of the versions between the installed one and the one to update to */
export interface SkippedReleases {
  skippedReleases: Array<{ version: string, notes: string }>
  /** There are more versions between the two than the ones in the list */
  moreSkippedReleases: boolean
}

/**
 * A single result from the npm registry search endpoint
 * (`/-/v1/search`). Note this is a trimmed projection — it carries no
 * `engines` and no per-version data, only the `latest` version string.
 * To obtain `engines`, look the package up individually via the
 * per-package registry endpoint (`/<name>`, see `INpmRegistryModule`).
 */
export interface INpmSearchResultItem {
  downloads: {
    monthly: number
    weekly: number
  }
  dependents: number
  updated: string
  searchScore: number
  package: {
    name: string
    scope?: string
    version: string
    description?: string
    sanitized_name?: string
    keywords?: string[]
    date: string
    links: {
      npm: string
      homepage?: string
      repository?: string
      bugs?: string
    }
    author?: INpmPerson
    publisher: INpmPerson
    maintainers: INpmPerson[]
    license?: string
  }
  flags?: {
    insecure?: number
    unstable?: boolean
  }
  score: {
    final: number
    detail: {
      quality: number
      popularity: number
      maintenance: number
    }
  }
}

export interface INpmSearchResults {
  objects: INpmSearchResultItem[]
  total: number
  time: string
}

export interface IPackageJson {
  name: string
  displayName?: string
  version?: string
  description?: string
  keywords?: string[]
  homepage?: string
  bugs?: string | { email?: string, url?: string }
  license?: string
  author?: string | INpmPerson
  maintainers?: INpmPerson[]
  contributors?: string[] | INpmPerson[]
  funding?: NpmFunding
  files?: string[]
  main?: string
  bin?: string | { [key: string]: string }
  repository?: string | { type: string, url: string, directory?: string }
  scripts?: { [key: string]: string }
  dependencies?: { [key: string]: string }
  devDependencies?: { [key: string]: string }
  peerDependencies?: { [key: string]: string }
  optionalDependencies?: { [key: string]: string }
  bundledDependencies?: string[]
  engines?: { [key: string]: string }
  os?: string[]
  cpu?: string[]
  preferGlobal?: boolean
  private?: boolean
  publishConfig?: { registry?: string }
  deprecated?: string
  directories?: {
    schemas?: string
  }
}

/** A plugin (or Homebridge, the UI or npm) that was read from its folder on disk, so it has a folder and a version */
export type InstalledPlugin = HomebridgePlugin & { installPath: string, installedVersion: string }

export type NpmFunding = { type: string, url: string } | string | Array<{ type: string, url: string } | string>

export interface PluginAlias {
  pluginAlias: null | string
  pluginType: null | 'platform' | 'accessory'
}

export interface PluginListNewScopeItem {
  from: string
  to: string
  switch: string
}

export interface PluginListItem extends PluginChecks {
  c?: string // changelog path
  h?: 1 // hidden
  i?: string // icon
  a?: string // author
  n?: string // name
  s?: PluginListNewScopeItem // has new scope
  care?: 'team' | 'needs-maintainer' // who looks after it, when that is not only the author
  stars?: number
  /** All downloads, from npm and of its bundles */
  downloads?: number
  /** Downloads of its bundles in the last week. npm does not see these */
  bundleWeek?: number
}

export interface PluginListData {
  data: Record<string, PluginListItem>
}

/**
 * Outcome of a single package update performed WITHOUT restart side effects.
 * `restart` says what the update calls for; the caller decides when - and
 * whether - to apply it.
 */
export interface PackageUpdateResult {
  ok: boolean
  name: string
  version: string
  error?: string
  restart: {
    homebridge: boolean
    ui: boolean
    childBridgeUsernames: string[]
  }
}
