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
