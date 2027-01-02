import type { HomebridgeServiceHelper } from '../../src/bin/hb-service.js'

import { Buffer } from 'node:buffer'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import process from 'node:process'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { firewallPorts, LinuxInstaller } from '../../src/bin/platforms/linux.js'
import { getSignedByKeyring, parseDpkgOwner, setNodesourceMajorVersion } from '../../src/bin/platforms/nodesource.js'

// In-memory apt config, so these tests never touch the real system
const { files, owners, execSync, execFileSync, osInfo } = vi.hoisted(() => ({
  files: new Map<string, string>(),
  // Owner uid of a folder, so the apt runtime owner check needs no real folder. Keys are made
  // with join(), like the code under test, so they match on Windows too (\opt\homebridge\lib)
  owners: new Map<string, number>(),
  execSync: vi.fn(),
  execFileSync: vi.fn(),
  osInfo: vi.fn(),
}))

vi.mock('systeminformation', async importOriginal => ({
  ...await importOriginal<typeof import('systeminformation')>(),
  osInfo,
}))

const isAptPath = (path: unknown) => typeof path === 'string' && (path.startsWith('/etc/apt/') || path.startsWith('/usr/share/keyrings/') || path.startsWith('/etc/systemd/'))

vi.mock('node:child_process', async importOriginal => ({
  ...await importOriginal<typeof import('node:child_process')>(),
  execSync,
  execFileSync,
}))

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    statSync: vi.fn((path: string, ...rest: any[]) => owners.has(path)
      ? {
          uid: owners.get(path),
        }
      : (actual.statSync as any)(path, ...rest)),
  }
})

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    chmod: vi.fn(async (path: string, mode: number) => isAptPath(path)
      ? undefined
      : actual.chmod(path, mode)),
    readFile: vi.fn(async (path: string, options: 'utf8') => isAptPath(path)
      ? files.get(path)
      : actual.readFile(path, options)),
    writeFile: vi.fn(async (path: string, data: string) => isAptPath(path)
      ? void files.set(path, data)
      : actual.writeFile(path, data)),
  }
})

vi.mock('fs-extra/esm', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs-extra/esm')>()
  return {
    ...actual,
    copy: vi.fn(async (src: string, dest: string) => void files.set(dest, files.get(src) ?? '')),
    pathExists: vi.fn(async (path: string) => isAptPath(path)
      ? files.has(path)
      : actual.pathExists(path)),
    remove: vi.fn(async (path: string) => isAptPath(path)
      ? void files.delete(path)
      : actual.remove(path)),
  }
})

const LIST = '/etc/apt/sources.list.d/nodesource.list'
const SOURCES = '/etc/apt/sources.list.d/nodesource.sources'
const OLD_KEYRING = '/usr/share/keyrings/nodesource.gpg'
const CURRENT_KEYRING = '/etc/apt/keyrings/nodes'
const DEB822 = `Types: deb\nURIs: https://deb.nodesource.com/node_22.x\nSuites: nodistro\nComponents: main\nSigned-By: ${OLD_KEYRING}\n`

describe('LinuxInstaller update-node', () => {
  let installer: LinuxInstaller
  let logger: Record<'error' | 'log' | 'success' | 'warn', ReturnType<typeof vi.fn>>

  beforeEach(() => {
    logger = {
      error: vi.fn(),
      log: vi.fn(),
      success: vi.fn(),
      warn: vi.fn(),
    }
    installer = new LinuxInstaller({ logger, serviceName: 'homebridge' } as unknown as HomebridgeServiceHelper)
    vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Error(`process.exit(${code})`)
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  describe('the apt ownership guard', () => {
    const originalExecPath = process.execPath
    const originalGetuid = Object.getOwnPropertyDescriptor(process, 'getuid')

    beforeEach(() => {
      files.clear()
      Object.defineProperty(process, 'execPath', { value: '/usr/bin/node', configurable: true })
      // Not vi.spyOn: in CI process.getuid is not an own, spy-able property
      Object.defineProperty(process, 'getuid', {
        value: () => 0,
        configurable: true,
        writable: true,
      })
      execSync.mockReset()
      execSync.mockReturnValue(Buffer.from('armv7l'))
      execFileSync.mockReset()
    })

    afterEach(() => {
      Object.defineProperty(process, 'execPath', { value: originalExecPath, configurable: true })
      if (originalGetuid) {
        Object.defineProperty(process, 'getuid', originalGetuid)
      } else {
        delete (process as any).getuid
      }
    })

    it('refuses to unpack a tarball over a node.js that a package owns', async () => {
      execFileSync.mockReturnValue(Buffer.from('nodejs:armhf: /usr/bin/node\n'))
      const tarball = vi.spyOn(installer as any, 'updateNodeFromTarball').mockResolvedValue(undefined)

      await expect(installer.updateNodejs({ target: '22.22.2', rebuild: false })).rejects.toThrow('process.exit(1)')

      expect(tarball).not.toHaveBeenCalled()
      expect(logger.error.mock.calls[0][0]).toContain('"nodejs"')
      expect(logger.error.mock.calls[1][0]).toContain('--only-upgrade nodejs')
      expect(logger.error.mock.calls[2][0]).toContain('22.22.2')
    })

    it('still uses the tarball when no package owns node.js', async () => {
      execFileSync.mockImplementation(() => {
        throw new Error('no path found')
      })
      const tarball = vi.spyOn(installer as any, 'updateNodeFromTarball').mockResolvedValue(undefined)

      await installer.updateNodejs({ target: '22.22.2', rebuild: false })

      expect(tarball).toHaveBeenCalledOnce()
    })
  })

  describe('the raspberry pi groups for a new service user', () => {
    const groupCommands = () => execSync.mock.calls.map(([command]) => String(command)).filter(command => command.startsWith('usermod'))

    beforeEach(() => {
      execSync.mockReset()
      osInfo.mockReset()
      ;(installer as any).hbService.asUser = 'homebridge'
    })

    it('adds the user to the hardware groups on 32-bit raspbian', async () => {
      osInfo.mockResolvedValue({ distro: 'Raspbian GNU/Linux' })

      await (installer as any).checkUser()

      expect(groupCommands()).toHaveLength(2)
      expect(groupCommands()[0]).toContain('gpio')
    })

    it('adds the user to the hardware groups on 64-bit raspberry pi os', async () => {
      // systeminformation 6 names it; version 5 reported plain "Debian GNU/Linux"
      osInfo.mockResolvedValue({ distro: 'Raspberry Pi OS' })

      await (installer as any).checkUser()

      expect(groupCommands()).toHaveLength(2)
      expect(groupCommands()[1]).toContain('i2c')
    })

    it('leaves the groups alone on other systems', async () => {
      osInfo.mockResolvedValue({ distro: 'Debian GNU/Linux' })

      await (installer as any).checkUser()

      expect(groupCommands()).toEqual([])
    })
  })

  describe('the apt runtime owner check', () => {
    const originalExecPath = process.execPath
    const originalGetuid = Object.getOwnPropertyDescriptor(process, 'getuid')
    const names: Record<string, string> = { 999: 'homebridge', 1001: 'admin' }
    const runAs = (uid: number) => Object.defineProperty(process, 'getuid', {
      value: () => uid,
      configurable: true,
      writable: true,
    })

    beforeEach(() => {
      files.clear()
      owners.clear()
      owners.set(join('/opt/homebridge', 'lib'), 999)
      vi.stubEnv('HOMEBRIDGE_APT_PACKAGE', '1')
      Object.defineProperty(process, 'execPath', { value: '/opt/homebridge/bin/node', configurable: true })
      execSync.mockReset()
      execFileSync.mockReset()
      execFileSync.mockImplementation((command: string, args: string[]) => {
        if (command === 'id' && names[args[1]]) {
          return Buffer.from(`${names[args[1]]}\n`)
        }
        throw new Error(`unexpected ${command}`)
      })
    })

    afterEach(() => {
      Object.defineProperty(process, 'execPath', { value: originalExecPath, configurable: true })
      if (originalGetuid) {
        Object.defineProperty(process, 'getuid', originalGetuid)
      } else {
        delete (process as any).getuid
      }
    })

    it('refuses to update node.js as a user that does not own the runtime', async () => {
      runAs(1001)
      const tarball = vi.spyOn(installer as any, 'updateNodeFromTarball').mockResolvedValue(undefined)

      await expect(installer.updateNodejs({ target: '22.22.2', rebuild: false })).rejects.toThrow('process.exit(1)')

      expect(tarball).not.toHaveBeenCalled()
      expect(logger.error.mock.calls[0][0]).toContain(`"homebridge" user, which owns ${join('/opt/homebridge', 'lib')}. You are "admin"`)
      expect(logger.error.mock.calls[2][0]).toContain('sudo hb-service')
    })

    it('updates node.js as the user that owns the runtime', async () => {
      runAs(999)
      const tarball = vi.spyOn(installer as any, 'updateNodeFromTarball').mockResolvedValue(undefined)

      await installer.updateNodejs({ target: '22.22.2', rebuild: false })

      expect(tarball).toHaveBeenCalledOnce()
      expect(logger.error).not.toHaveBeenCalled()
    })

    it('refuses to rebuild as a user that does not own the runtime', async () => {
      runAs(1001)
      vi.spyOn(console, 'error').mockImplementation(() => {})

      await installer.rebuild(true)

      expect(execSync).not.toHaveBeenCalled()
      expect(logger.error.mock.calls[0][0]).toContain('"homebridge" user')
    })

    it('leaves other installs alone', async () => {
      vi.stubEnv('HOMEBRIDGE_APT_PACKAGE', '')
      vi.stubEnv('HOMEBRIDGE_SYNOLOGY_PACKAGE', '')
      runAs(0)
      Object.defineProperty(process, 'execPath', { value: '/usr/local/bin/node', configurable: true })
      owners.set(join('/usr/local', 'lib'), 1001)
      const tarball = vi.spyOn(installer as any, 'updateNodeFromTarball').mockResolvedValue(undefined)

      await installer.updateNodejs({ target: '22.22.2', rebuild: false })

      expect(tarball).toHaveBeenCalledOnce()
    })
  })

  describe('rebuild --all', () => {
    const rebuiltIn = () => execSync.mock.calls
      .filter(([command]) => command === 'npm rebuild')
      .map(([, options]) => options.cwd)

    beforeEach(() => {
      vi.stubEnv('HOMEBRIDGE_APT_PACKAGE', '')
      vi.stubEnv('HOMEBRIDGE_SYNOLOGY_PACKAGE', '')
      vi.stubEnv('UIX_BASE_PATH', '/app/lib/node_modules/homebridge-config-ui-x')
      vi.stubEnv('UIX_CUSTOM_PLUGIN_PATH', undefined)
      vi.spyOn(installer as any, 'checkForRoot').mockReturnValue(undefined)
      vi.spyOn(installer as any, 'checkIsNotRoot').mockReturnValue(undefined)
      vi.spyOn(installer as any, 'checkOwnsAptRuntime').mockReturnValue(undefined)
      execSync.mockReset()
      execSync.mockImplementation((command: string) => Buffer.from(command === 'node -v'
        ? 'v26.13.1'
        : '/app/lib/node_modules'))
    })

    // Regression: only the global folder was rebuilt, and these keep their plugins in the storage folder
    it.each([
      ['the synology package', 'HOMEBRIDGE_SYNOLOGY_PACKAGE'],
      ['the apt package and the docker image', 'HOMEBRIDGE_APT_PACKAGE'],
    ])('rebuilds the plugins in the storage folder of %s', async (_label, packageEnv) => {
      vi.stubEnv(packageEnv, '1')
      vi.stubEnv('UIX_CUSTOM_PLUGIN_PATH', '/storage/node_modules')

      await installer.rebuild(true)

      expect(rebuiltIn()).toEqual([
        '/app/lib/node_modules/homebridge-config-ui-x',
        '/storage/node_modules',
        '/app/lib/node_modules',
      ])
      expect(logger.success.mock.calls[1][0]).toContain('Rebuilt plugins in /storage/node_modules')
    })

    it('rebuilds only the global folder when there is no other plugin folder', async () => {
      await installer.rebuild(true)

      expect(rebuiltIn()).toEqual([
        '/app/lib/node_modules/homebridge-config-ui-x',
        '/app/lib/node_modules',
      ])
    })

    it('leaves the plugins alone without --all', async () => {
      vi.stubEnv('UIX_CUSTOM_PLUGIN_PATH', '/storage/node_modules')

      await installer.rebuild()

      expect(rebuiltIn()).toEqual(['/app/lib/node_modules/homebridge-config-ui-x'])
    })
  })

  describe('from nodesource', () => {
    const target = `v${Number(process.versions.node.split('.')[0]) + 2}.0.0`
    const targetMajor = Number(process.versions.node.split('.')[0]) + 2
    const commands = () => execSync.mock.calls.map(([command]) => String(command))
    const update = (version = target) => (installer as any).updateNodeFromNodesource({ target: version, rebuild: false })

    beforeEach(() => {
      files.clear()
      execSync.mockReset()
      execSync.mockImplementation((command: string) => {
        if (command.includes('gpg --dearmor')) {
          files.set(CURRENT_KEYRING, 'new-key')
        }
        return Buffer.from('glibc 2.36')
      })
    })

    it('changes only the version in a deb822 file and refreshes its keyring', async () => {
      files.set(SOURCES, DEB822)
      files.set(OLD_KEYRING, 'old-key')

      await update()

      expect(files.get(SOURCES)).toBe(DEB822.replace('node_22.x', `node_${targetMajor}.x`))
      expect(files.get(OLD_KEYRING)).toBe('new-key')
      expect(files.has(LIST)).toBe(false)
    })

    it('rewrites an existing one-line file and removes the old keyring', async () => {
      files.set(LIST, 'deb https://deb.nodesource.com/node_22.x nodistro main\n')
      files.set(OLD_KEYRING, 'old-key')

      await update()

      expect(files.get(LIST)).toContain(`signed-by=${CURRENT_KEYRING}`)
      expect(files.get(LIST)).toContain(`node_${targetMajor}.x`)
      expect(files.has(SOURCES)).toBe(false)
      expect(files.has(OLD_KEYRING)).toBe(false)
    })

    it('drops the one-line file when a deb822 file also exists', async () => {
      files.set(SOURCES, DEB822)
      files.set(LIST, 'old list\n')

      await update()

      expect(files.has(LIST)).toBe(false)
    })

    it('restores the repo files when the new repo cannot be fetched', async () => {
      files.set(SOURCES, DEB822)
      files.set(LIST, 'old list\n')
      files.set(OLD_KEYRING, 'old-key')
      execSync.mockImplementation((command: string) => {
        if (command === 'apt-get update') {
          throw new Error('no Release file')
        }
        if (command.includes('gpg --dearmor')) {
          files.set(CURRENT_KEYRING, 'new-key')
        }
        return Buffer.from('glibc 2.36')
      })

      await expect(update()).rejects.toThrow('process.exit(1)')

      expect(files.get(SOURCES)).toBe(DEB822)
      expect(files.get(LIST)).toBe('old list\n')
      expect(files.has(OLD_KEYRING)).toBe(true)
      expect(commands().some(command => command.includes('install -y nodejs'))).toBe(false)
    })

    it('does not remove node.js on a downgrade until the repo has been fetched', async () => {
      files.set(SOURCES, DEB822)

      await update('v1.0.0')

      expect(commands().indexOf('apt-get update')).toBeLessThan(commands().indexOf('apt-get remove -y nodejs'))
      expect(commands().indexOf('apt-get remove -y nodejs')).toBeLessThan(commands().indexOf('apt-get install -y nodejs'))
    })

    it('fails without changing a deb822 file that has no version', async () => {
      files.set(SOURCES, 'Types: deb\n')

      await expect(update()).rejects.toThrow('process.exit(1)')

      expect(files.get(SOURCES)).toBe('Types: deb\n')
    })
  })

  describe('nodesource repo file helpers', () => {
    it('replaces every version', () => {
      expect(setNodesourceMajorVersion('node_20.x node_22.x', 24)).toBe('node_24.x node_24.x')
    })

    it('reports a file with no version', () => {
      expect(setNodesourceMajorVersion('Types: deb', 24)).toBeNull()
    })

    it.each([
      ['Signed-By: /usr/share/keyrings/a.gpg\n', '/usr/share/keyrings/a.gpg'],
      ['signed-by:\t/etc/apt/keyrings/b  \nSuites: x\n', '/etc/apt/keyrings/b'],
      ['Signed-By:\n -----BEGIN PGP PUBLIC KEY BLOCK-----\n', null],
      ['# Signed-By: /commented/out\n', null],
      ['Types: deb\n', null],
    ])('reads the keyring from %j', (input, expected) => {
      expect(getSignedByKeyring(input)).toBe(expected)
    })

    it.each([
      ['nodejs: /usr/bin/node\n', 'nodejs'],
      ['nodejs:armhf: /usr/bin/node\n', 'nodejs'],
      ['', null],
    ])('reads the owning package from %j', (input, expected) => {
      expect(parseDpkgOwner(input)).toBe(expected)
    })
  })
})

describe('LinuxInstaller firewall rules', () => {
  let configPath: string
  let logger: Record<'error' | 'log' | 'success' | 'warn', ReturnType<typeof vi.fn>>

  /** Run the firewall step with a ui port from the command line and a bridge port from config.json */
  async function createRules(uiPort: unknown, bridgePort: unknown, run: 'createUfwRules' | 'createFirewallCmdRules') {
    const { writeFile } = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    await writeFile(configPath, JSON.stringify({
      bridge: { port: bridgePort },
    }))
    const installer = new LinuxInstaller({ logger, serviceName: 'homebridge', uiPort } as unknown as HomebridgeServiceHelper)
    await (installer as any)[run]()
  }

  beforeEach(() => {
    configPath = join(tmpdir(), `hb-firewall-${process.pid}.json`)
    vi.stubEnv('UIX_CONFIG_PATH', configPath)
    logger = {
      error: vi.fn(),
      log: vi.fn(),
      success: vi.fn(),
      warn: vi.fn(),
    }
    execFileSync.mockReset()
    execSync.mockReset()
  })

  afterEach(async () => {
    const { rm } = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')
    await rm(configPath, { force: true })
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('opens the ui port and the bridge port in ufw, each as one argument', async () => {
    execSync.mockReturnValue(Buffer.from('Status: active'))

    await createRules(8581, 51826, 'createUfwRules')

    expect(execFileSync.mock.calls.map(([command, args]) => [command, args])).toEqual([
      [
        'ufw',
        ['allow', '8581/tcp'],
      ],
      [
        'ufw',
        ['allow', '51826/tcp'],
      ],
    ])
  })

  it('never passes a bridge port that is not a number on to the command', async () => {
    // config.json can hold any text, and this step runs as root when the service is installed
    execSync.mockReturnValue(Buffer.from('Status: active'))

    await createRules(8581, '51826; touch /tmp/owned', 'createUfwRules')

    expect(execFileSync.mock.calls.map(([, args]) => args)).toEqual([
      ['allow', '8581/tcp'],
    ])
    // Only the status check goes through a shell, and it holds no value from the config
    expect(execSync.mock.calls.map(([command]) => command)).toEqual(['/bin/echo -n "$(ufw status)" 2> /dev/null'])
  })

  it('does the same for firewall-cmd', async () => {
    execSync.mockReturnValue(Buffer.from('running'))

    await createRules(8581, '$(reboot)', 'createFirewallCmdRules')

    expect(execFileSync.mock.calls.map(([command, args]) => [command, args])).toEqual([
      [
        'firewall-cmd',
        ['--permanent', '--add-port=8581/tcp'],
      ],
    ])
  })

  it.each([
    [
      [8581, 51826],
      [8581, 51826],
    ],
    [
      [8581, '51826'],
      [8581, 51826],
    ],
    [
      [8581, 8581],
      [8581],
    ],
    [
      [8581, undefined],
      [8581],
    ],
    [
      [
        Number.NaN,
        0,
        65536,
        1.5,
        '80/tcp',
        '-1',
        null,
        {},
      ],
      [],
    ],
  ])('takes the port numbers out of %j', (values, expected) => {
    expect(firewallPorts(...values)).toEqual(expected)
  })
})
