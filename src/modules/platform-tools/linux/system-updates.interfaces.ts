import type { LinuxSystem } from '../../../core/config/linux-system.js'

export interface SystemUpdate {
  name: string
  currentVersion: string
  latestVersion: string
  isSecurity: boolean
}

/**
 * The updates that are waiting for the system itself, without the homebridge package
 */
export interface SystemUpdates {
  /** It is null during a check, and when they could not be counted. */
  updates: SystemUpdate[] | null
  securityMarks: LinuxSystem['securityMarks']

  /** When the lists that the updates are counted from are from. It is null when there are none. */
  listsDate: string | null

  /** The lists are so old that no updates in them does not mean that there are none. */
  isOutdated: boolean
  isChecking: boolean

  /** At least one list could not be loaded in the last check. */
  hasCheckFailed: boolean

  /** Whether this system lets the service user start the check. */
  canCheck: boolean
}

/**
 * The result of the last check, as the job writes it to check.json
 */
export interface SystemUpdateCheckResult {
  state: 'running' | 'success' | 'failed'
  message: string | null
  startedAt: string | null
  finishedAt: string | null
}
