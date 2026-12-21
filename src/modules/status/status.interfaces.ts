import type { HomebridgeStatusMatterUpdate } from '../../core/matter/matter.interfaces.js'

export enum HomebridgeStatus {
  OK = 'ok',
  PENDING = 'pending',
  DOWN = 'down',
}

export interface HomebridgeStatusUpdate {
  status: HomebridgeStatus
  paired?: null | boolean
  setupUri?: null | string
  name?: string
  username?: string
  pin?: string
  matter?: HomebridgeStatusMatterUpdate
}

export interface HomebridgeStatusHapUpdate {
  enabled: boolean
}

export interface HomebridgeStatsResponse {
  consolePort: number
  port: number
  pin: string
  // No setup code until Homebridge has made its pairing file
  setupUri: string | null
  // As Homebridge last reported it, so it can be missing
  paired?: boolean | null
  packageVersion: string
  status: HomebridgeStatus
  hap?: HomebridgeStatusHapUpdate
  matter?: HomebridgeStatusMatterUpdate
}

/**
 * Dashboards
 *
 * The "default" dashboard is the one in `.uix-dashboard.json` (a plain list of widgets, as before), so an older UI
 * still reads it after a downgrade. The other dashboards, and which user sees which, live in
 * `.uix-dashboard-profiles.json`. A user with no assignment, or one whose dashboard was deleted, sees the default.
 */
export const DEFAULT_DASHBOARD_ID = 'default'

export type DashboardLayout = Record<string, unknown>[]

export interface DashboardProfile {
  id: string
  name: string
  layout: DashboardLayout
}

export interface DashboardProfilesFile {
  dashboards: DashboardProfile[]
  /** username → dashboard id */
  assignments: Record<string, string>
}

export interface DashboardSummary {
  id: string
  name: string
  widgets: number
}

export interface DashboardsOverview {
  defaultId: string
  dashboards: DashboardSummary[]
  assignments: Record<string, string>
}
