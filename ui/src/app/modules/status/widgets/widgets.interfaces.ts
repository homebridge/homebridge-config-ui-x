import { Plugin } from '@/app/core/plugins/manage-plugins.interfaces'
import { ChildBridgeStatusResponse } from '@/app/core/server.interfaces'

export interface PluginNodeCheck {
  displayName: string
  name: string
  isSupported: string
  isSupportedStr: string
  icon: string
}

export interface NodeJsInfo {
  currentVersion: string
  installPath: string
  latestVersion: string
  npmVersion: string
  showNodeUnsupportedWarning: boolean
  updateAvailable: boolean
  architecture: string
  supportsNodeJs24: boolean
}

export interface ServerInfo {
  homebridgeCustomPluginPath?: string
  homebridgeConfigJsonPath: string
  homebridgeInsecureMode: boolean
  homebridgePluginPath: string
  homebridgeRunningInDocker: boolean
  homebridgeRunningInPackageMode: boolean
  homebridgeRunningInSynologyPackage: boolean
  homebridgeStoragePath: string
  network: {
    iface: string
    ifaceName: string
    default: boolean
    ip4: string
    ip4subnet: string
    ip6?: string
    ip6subnet?: string
  }
  nodeVersion: string
  os: {
    hostname: string
    arch: string
    platform: string
    distro: string
    release: string
    codename: string
    kernel: string
  }
  serviceUser: string
  time: {
    current: number
    uptime: number
    timezone: string
    timezoneName: string
  }
}

export type AptPackageChannel = 'stable' | 'beta' | 'alpha' | 'legacy'

export interface AptPackageDetails {
  currentVersion: string
  latestVersion: string | null
  latestReleaseBody: string
  updateAvailable: boolean
  channel: AptPackageChannel | null
  channelVersions: Partial<Record<AptPackageChannel, string>>
  /** Whether the channel can be changed from here: see `canStartJobs`, and it is set in the usual file. */
  canSetChannel: boolean
  /** Whether the system lets the UI start the jobs of the package. */
  canStartJobs: boolean
}

/**
 * One update of the system that Homebridge runs on
 */
export interface SystemUpdate {
  name: string
  currentVersion: string
  latestVersion: string
  isSecurity: boolean
}

export interface SystemUpdates {
  /** Null during a check, and when they could not be counted. */
  updates: SystemUpdate[] | null
  /** Whether the system says which updates fix security problems. */
  securityMarks: 'all' | 'some' | 'none'
  /** When the lists that the updates are counted from are from. */
  listsDate: string | null
  /** The lists are so old that no updates in them does not mean that there are none. */
  isOutdated: boolean
  isChecking: boolean
  hasCheckFailed: boolean
  /** Whether the system lets the UI look for updates. */
  canCheck: boolean
}

export interface DockerDetails {
  currentVersion?: string
  latestVersion: string | null
  latestReleaseBody: string
  updateAvailable: boolean
}

/**
 * Aggregated response for the dashboard "Update Info" widget.
 * Returned by the `get-version-overview` WS event. Per-field null when
 * the corresponding upstream call failed server-side.
 */
export interface VersionOverview {
  serverInfo: ServerInfo | null
  node: NodeJsInfo | null
  homebridge: Plugin | null
  homebridgeUi: Plugin | null
  outOfDatePlugins: Plugin[]
  docker: DockerDetails | null
  /** Missing or null when this is not an apt package install, or when the check failed. */
  aptPackage?: AptPackageDetails | null
  hbV2Ready: boolean
}

/**
 * CPU widget data from server
 */
export interface CpuWidgetData {
  cpuTemperature: {
    main?: number
    cores?: number[]
    max?: number
  }
  currentLoad: number
  cpuLoadHistory: number[]
}

/**
 * Memory widget data from server
 */
export interface MemoryWidgetData {
  mem: {
    total: number
    available: number
  }
  memoryUsageHistory: number[]
}

/**
 * Network widget data from server
 */
export interface NetworkWidgetData {
  net: {
    iface: string
    rx_sec: number
    tx_sec: number
  }
  point: number
}

/**
 * Weather widget data from OpenWeatherMap API
 */
export interface OpenWeatherMapResponse {
  name: string
  weather: Array<{
    description: string
    icon: string
  }>
  main: {
    temp: number
  }
  timestamp?: string
}

export interface Widget {
  $configureEvent: any
  $resizeEvent: any
  $saveWidgetsEvent: any
  cols: number
  component: string
  draggable: boolean
  hideOnDesktop: boolean
  hideOnMobile: boolean
  mobileOrder: number
  rows: number
  x: number
  y: number
  accessoryOrder?: string[] // accessory widget
  timeFormat?: string // clock widget
  dateFormat?: string // clock widget
  refreshInterval?: number // cpu widget, memory widget, disk widget, network widget
  historyItems?: number // cpu widget, memory widget, disk widget, network widget
  networkInterface?: string // network widget
  location?: {
    id: string // weather widget
  }
  showNpmVersion?: boolean // update info widget
  // The name is from when only docker had the row. It stays, as it is in the saved layouts of users
  dockerExpanded?: boolean // update info widget, for docker and apt
  showSystemUpdates?: boolean // update info widget, on unless it is false
  showToolbar?: boolean // homebridge logs widget
}

/**
 * Extends ChildBridgeStatusResponse with UI-only state
 */
export interface ChildBridgeWithUIState extends ChildBridgeStatusResponse {
  restarting?: boolean
}
