export interface UserInterface {
  username?: string
  name?: string
  admin?: boolean
  instanceId?: string
  otpLegacySecret?: boolean
  /** Set by the server for a user who stays signed in until they sign out or the session is revoked */
  sessionNeverExpires?: boolean
}

export interface TokenCacheEntry {
  token: string | null
  timestamp: number
}
