import { existsSync, readFileSync } from 'node:fs'

/**
 * The Linux system that the UI runs on, for the line with its updates
 */
export interface LinuxSystem {
  /** Such as `Raspberry Pi OS`, `Debian` or `Ubuntu`. */
  name: string

  /**
   * Whether the updates of this system say which ones fix security problems. Raspberry Pi OS has the mark only on packages that
   * come from Debian, and not on its own, such as Linux. Its 32-bit version, and systems that are not known, have none.
   */
  securityMarks: 'all' | 'some' | 'none'
}

export function readLinuxSystem(osReleasePath = '/etc/os-release', raspberryPiPath = '/etc/rpi-issue'): LinuxSystem {
  let osRelease = ''
  try {
    osRelease = readFileSync(osReleasePath, 'utf8')
  } catch { /* the name is then a general one */ }

  const field = (name: string) => osRelease.match(new RegExp(`^${name}=["']?([^"'\\n]*)`, 'm'))?.[1]
  const id = field('ID')

  // The 64-bit version calls itself Debian, so the name alone does not tell
  if (existsSync(raspberryPiPath) || id === 'raspbian') {
    return {
      name: 'Raspberry Pi OS',
      securityMarks: id === 'raspbian'
        ? 'none'
        : 'some',
    }
  }
  return {
    name: field('NAME')?.replace(' GNU/Linux', '') || 'Linux',
    securityMarks: id === 'debian' || id === 'ubuntu'
      ? 'all'
      : 'none',
  }
}
