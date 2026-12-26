export const APT_PACKAGE_CHANNELS = ['stable', 'beta', 'alpha', 'legacy'] as const

export type AptPackageChannel = typeof APT_PACKAGE_CHANNELS[number]

// Not legacy: it has Homebridge 1.x, but apt sees it as newer than the others and would install it over them
export const APT_PACKAGE_CHANNELS_TO_CHOOSE = ['stable', 'beta', 'alpha'] as const satisfies AptPackageChannel[]

/**
 * The installed homebridge apt package, and the newest one that can replace it
 */
export interface AptPackageDetails {
  currentVersion: string
  latestVersion: string | null
  latestReleaseBody: string
  updateAvailable: boolean

  /** The channel that updates come from. It is null for a package that is from no known channel. */
  channel: AptPackageChannel | null

  /** The newest version of each channel. It is empty when they could not be loaded. */
  channelVersions: Partial<Record<AptPackageChannel, string>>

  /** Whether the channel can be changed from the UI: see `canStartJobs`, and it is set in the file from the install instructions. */
  canSetChannel: boolean

  /** Whether this system lets the service user start the jobs of the package. */
  canStartJobs: boolean
}

/**
 * The result of the last package update, as the job writes it to status.json
 */
export interface AptPackageUpdateResult {
  state: 'running' | 'success' | 'up-to-date' | 'held' | 'failed'
  message: string | null
  fromVersion: string | null
  toVersion: string | null
  startedAt: string | null
  finishedAt: string | null
}
