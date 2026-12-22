/**
 * The fields of a bridge status that are only used to pair the bridge
 */
const PAIRING_FIELDS = [
  'pin',
  'setupUri',
  'matterPin',
  'matterSetupUri',
]

function withoutPairingFields(data: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(data).filter(([key]) => !PAIRING_FIELDS.includes(key)))
}

/**
 * The bridge status to send to a user: complete for an admin, and without the pairing fields for anyone else.
 * Always returns a copy when it leaves fields out, as the status objects are shared between clients.
 */
export function bridgeStatusFor<T extends object>(user: { admin?: boolean } | undefined, data: T): Partial<T> {
  if (user?.admin === true || !data) {
    return data
  }
  const status = withoutPairingFields(data)
  if (status.matter && typeof status.matter === 'object') {
    status.matter = withoutPairingFields(status.matter)
  }
  return status as Partial<T>
}
