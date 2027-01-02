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

/**
 * The server info to send to a user: complete for an admin, and for anyone else only what the dashboard needs to
 * show the versions and the platform
 */
export function serverInfoFor<T extends Record<string, any>>(user: { admin?: boolean } | undefined, info: T): Partial<T>
export function serverInfoFor<T extends Record<string, any>>(user: { admin?: boolean } | undefined, info: T | null): Partial<T> | null
export function serverInfoFor<T extends Record<string, any>>(user: { admin?: boolean } | undefined, info: T | null): Partial<T> | null {
  if (user?.admin === true || !info) {
    return info
  }
  const { arch, codename, distro, platform, release } = info.os ?? {}
  return {
    homebridgeInsecureMode: info.homebridgeInsecureMode,
    homebridgeRunningInDocker: info.homebridgeRunningInDocker,
    homebridgeRunningInSynologyPackage: info.homebridgeRunningInSynologyPackage,
    homebridgeRunningInPackageMode: info.homebridgeRunningInPackageMode,
    nodeVersion: info.nodeVersion,
    os: {
      arch,
      codename,
      distro,
      platform,
      release,
    },
    time: info.time,
    // the dashboard reads fields of this without checking it is there
    network: {},
  } as unknown as Partial<T>
}
