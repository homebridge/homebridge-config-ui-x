import type { HttpService } from '@nestjs/axios'

import type { Logger } from '../../src/core/logger/logger.service.js'

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import process from 'node:process'

import { copy } from 'fs-extra/esm'
import { of, throwError } from 'rxjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ConfigService } from '../../src/core/config/config.service.js'
import { AptPackageService } from '../../src/modules/platform-tools/linux/apt-package.service.js'

import '../../src/global-defaults.js'

// The files that only newer packages have
const installed = vi.hoisted(() => ({ channelScript: false, checkScript: false }))
vi.mock('fs-extra/esm', async (importOriginal) => {
  const original = await importOriginal<typeof import('fs-extra/esm')>()
  return {
    ...original,
    pathExistsSync: (path: string) => ({
      '/usr/lib/homebridge/package-channel': installed.channelScript,
      '/usr/lib/homebridge/system-update-check': installed.checkScript,
    })[path] ?? original.pathExistsSync(path),
  }
})

const DIST_TAGS = {
  latest: '2.0.31',
  beta: '2.0.32-beta.20261226',
  alpha: '2.0.32-alpha.20261223',
  legacy: '2.0.32-legacy.20261221',
}

describe('AptPackageService', () => {
  const originalGetuid = Object.getOwnPropertyDescriptor(process, 'getuid')
  let service: AptPackageService
  let configService: { canUpdateAptPackage: boolean }
  let httpGet: ReturnType<typeof vi.fn>
  let run: ReturnType<typeof vi.fn>
  let folder: string

  // What the fake system answers
  let userId: number
  let installedVersion: string
  let activeState: string
  let startError: Error | null
  let jobSetsChannel: boolean
  let polkitVersion: string | null
  let systemdAnswers: boolean

  const writeSource = (text: string) => writeFile(resolve(folder, 'homebridge.list'), text)
  const sourceLine = (channel: string) => `deb [signed-by=/usr/share/keyrings/homebridge.gpg] https://repo.homebridge.io ${channel} main\n`
  const writeResult = (result: Record<string, unknown>) => writeFile(resolve(folder, 'status.json'), JSON.stringify(result))
  const startCalls = () => run.mock.calls.filter(([command, args]) => command === 'systemctl' && args[0] === 'start')

  beforeEach(async () => {
    folder = await mkdtemp(resolve(tmpdir(), 'uix-apt-package-'))
    userId = 1000
    installedVersion = '2.0.30'
    activeState = 'inactive'
    startError = null
    jobSetsChannel = true
    polkitVersion = '122'
    systemdAnswers = true
    // Not vi.spyOn: windows has no process.getuid to spy on
    Object.defineProperty(process, 'getuid', {
      value: () => userId,
      configurable: true,
      writable: true,
    })
    configService = { canUpdateAptPackage: true }
    httpGet = vi.fn((url: string) => of({
      data: url.includes('registry.npmjs.org')
        ? DIST_TAGS
        : { body: `notes of ${url.split('/').at(-1)}` },
    }))

    service = new AptPackageService(
      { get: httpGet } as unknown as HttpService,
      configService as unknown as ConfigService,
      {
        debug: vi.fn(),
        error: vi.fn(),
        log: vi.fn(),
        warn: vi.fn(),
      } as unknown as Logger,
    )

    // Never run a real command: on a machine with the apt package this would start an update
    run = vi.fn(async (command: string, args: string[]) => {
      if (command === 'dpkg-query') {
        return installedVersion
      }
      if (command === 'pkaction') {
        if (!polkitVersion) {
          throw new Error('spawn pkaction ENOENT')
        }
        return `pkaction version ${polkitVersion}\n`
      }
      if (args[0] === 'show' && !systemdAnswers) {
        throw new Error('Failed to get properties: Connection reset by peer')
      }
      if (args[0] === 'start' && startError) {
        throw startError
      }
      const channel = args.at(-1)!.match(/^homebridge-package-channel@(.+)\.service$/)?.[1]
      if (channel && jobSetsChannel) {
        await writeSource(sourceLine(channel))
      }
      return `ActiveState=${activeState}\n`
    })
    ;(service as any).run = run
    ;(service as any).resultPath = resolve(folder, 'status.json')
    ;(service as any).sourcePath = resolve(folder, 'homebridge.list')
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    if (originalGetuid) {
      Object.defineProperty(process, 'getuid', originalGetuid)
    } else {
      delete (process as any).getuid
    }
    await rm(folder, { recursive: true, force: true })
  })

  describe('the installed and newest version', () => {
    it.each([
      ['2.0.30', '2.0.31', true],
      ['2.0.31', '2.0.31', false],
      ['2.0.32', '2.0.31', false],
      ['2.0.32~beta.20261224', '2.0.32-beta.20261226', true],
      ['2.0.32~beta.20261226', '2.0.32-beta.20261226', false],
      ['2.0.32~alpha.20261221', '2.0.32-alpha.20261223', true],
      ['2.0.32~legacy.20261221', '2.0.32-legacy.20261221', false],
    ])('compares %s with %s of its own channel', async (installed, latest, updateAvailable) => {
      installedVersion = installed

      expect(await service.getDetails()).toMatchObject({
        currentVersion: installed.replace('~', '-'),
        latestVersion: latest,
        updateAvailable,
      })
    })

    it('has the release notes of the newest version', async () => {
      expect((await service.getDetails()).latestReleaseBody).toBe('notes of v2.0.31')
    })

    it('offers nothing for a channel that is not known', async () => {
      installedVersion = '2.0.32~test1'

      expect(await service.getDetails()).toMatchObject({ latestVersion: null, updateAvailable: false })
    })

    it('still shows the installed version without a network', async () => {
      httpGet.mockReturnValue(throwError(() => new Error('offline')))

      expect(await service.getDetails()).toEqual({
        currentVersion: '2.0.30',
        latestVersion: null,
        latestReleaseBody: '',
        updateAvailable: false,
        channel: 'stable',
        channelVersions: {},
        canSetChannel: false,
        canStartJobs: true,
      })
    })

    it('does not ask the network again for each page load', async () => {
      await service.getDetails()
      await service.getDetails()

      expect(httpGet).toHaveBeenCalledTimes(2)
    })
  })

  describe('the channel', () => {
    const line = (channel: string) => `deb [signed-by=/usr/share/keyrings/homebridge.gpg] https://repo.homebridge.io ${channel} main\n`

    it('has the newest version of each', async () => {
      expect((await service.getDetails()).channelVersions).toEqual({
        stable: '2.0.31',
        beta: '2.0.32-beta.20261226',
        alpha: '2.0.32-alpha.20261223',
        legacy: '2.0.32-legacy.20261221',
      })
    })

    it('is the one apt is set to, also before the first update from it', async () => {
      installedVersion = '2.0.31'
      await writeSource(line('beta'))

      expect(await service.getDetails()).toMatchObject({
        channel: 'beta',
        latestVersion: '2.0.32-beta.20261226',
        updateAvailable: true,
        canSetChannel: true,
      })
    })

    it('offers no older version after a change back to stable', async () => {
      installedVersion = '2.0.32~beta.20261226'
      await writeSource(line('stable'))

      expect(await service.getDetails()).toMatchObject({
        channel: 'stable',
        latestVersion: '2.0.31',
        updateAvailable: false,
      })
    })

    it.each([
      [
        'no signed-by',
        'deb https://repo.homebridge.io/ alpha main\n',
        'alpha',
        true,
      ],
      [
        'a line that is turned off',
        `# ${line('alpha')}${line('beta')}`,
        'beta',
        true,
      ],
      [
        'two channels',
        line('alpha') + line('beta'),
        'stable',
        false,
      ],
      [
        'tabs',
        '\tdeb\thttps://repo.homebridge.io\tbeta\tmain\n',
        'beta',
        true,
      ],
      [
        'a second channel after a tab',
        `${line('beta')}deb\thttps://repo.homebridge.io\talpha\tmain\n`,
        'stable',
        false,
      ],
      [
        'a second channel in another form',
        `${line('beta')}deb "https://repo.homebridge.io" alpha main\n`,
        'stable',
        false,
      ],
      [
        'a channel that is not known',
        line('test'),
        'stable',
        false,
      ],
      [
        'another repository',
        'deb https://example.com beta main\n',
        'stable',
        false,
      ],
    ])('is read from a file with %s', async (_label, text, channel, canSetChannel) => {
      await writeSource(text)

      expect(await service.getDetails()).toMatchObject({ channel, canSetChannel })
    })
  })

  describe('changing the channel', () => {
    beforeEach(async () => {
      installedVersion = '2.0.31'
      await writeSource(sourceLine('stable'))
    })

    it('starts the job for that channel, waits for it, and has the new details', async () => {
      expect(await service.getDetails()).toMatchObject({ channel: 'stable', updateAvailable: false, canSetChannel: true })

      expect(await service.setChannel('beta')).toMatchObject({
        channel: 'beta',
        latestVersion: '2.0.32-beta.20261226',
        updateAvailable: true,
      })
      // With --no-block it would return before the file is changed
      expect(startCalls()).toEqual([
        [
          'systemctl',
          ['start', '--no-ask-password', 'homebridge-package-channel@beta.service'],
          60000,
        ],
      ])
    })

    // Before polkit 0.106 the rule that allows this is not read (Debian 11, Ubuntu 22.04)
    it.each([
      ['0.105', false],
      ['0.106', true],
      ['0.120', true],
      ['121', true],
      ['126', true],
      [null, false],
    ])('is only offered when the system allows it (polkit %s)', async (version, allowed) => {
      polkitVersion = version

      expect(await service.getDetails()).toMatchObject({ channel: 'stable', canSetChannel: allowed, canStartJobs: allowed })
    })

    it('needs no polkit when the service runs as root', async () => {
      polkitVersion = null
      userId = 0

      expect(await service.getDetails()).toMatchObject({ canSetChannel: true, canStartJobs: true })
    })

    it('reports a system that does not allow it', async () => {
      startError = new Error('Access denied')

      await expect(service.setChannel('beta')).rejects.toMatchObject({ status: 500 })
      expect((await service.getDetails()).channel).toBe('stable')
    })

    it('does not say that it worked when the setting is still the old one', async () => {
      jobSetsChannel = false

      await expect(service.setChannel('beta')).rejects.toMatchObject({ status: 500 })
    })

    it('waits for an update that is running', async () => {
      activeState = 'activating'

      await expect(service.setChannel('beta')).rejects.toMatchObject({ status: 409 })
      expect(startCalls()).toEqual([])
    })

    it('is not possible on an install that cannot update itself', async () => {
      configService.canUpdateAptPackage = false

      await expect(service.setChannel('beta')).rejects.toMatchObject({ status: 400 })
      expect(startCalls()).toEqual([])
    })

    it('is not offered when the channel is not set in the usual file', async () => {
      await rm(resolve(folder, 'homebridge.list'))

      expect((await service.getDetails()).canSetChannel).toBe(false)
    })

    it('reads a line with more than one space, like the job does', async () => {
      await writeSource('deb https://repo.homebridge.io  alpha  main\n')

      expect((await service.getDetails()).channel).toBe('alpha')
    })
  })

  describe('starting an update', () => {
    it('starts the job, and says when the update before it started', async () => {
      await writeResult({ state: 'success', startedAt: '2026-12-01T10:00:00Z' })

      expect(await service.startUpdate()).toEqual({ ok: true, previousStartedAt: '2026-12-01T10:00:00Z' })
      expect(startCalls()).toEqual([
        [
          'systemctl',
          [
            'start',
            '--no-block',
            '--no-ask-password',
            'homebridge-package-update.service',
          ],
        ],
      ])
    })

    it('has nothing before it on the first update', async () => {
      expect(await service.startUpdate()).toEqual({ ok: true, previousStartedAt: null })
    })

    it('follows an update that is already running', async () => {
      activeState = 'activating'
      await writeResult({ state: 'running', startedAt: '2026-12-01T10:00:00Z' })

      expect(await service.startUpdate()).toEqual({ ok: true, previousStartedAt: null })
      expect(startCalls()).toHaveLength(0)
    })

    it('reports a system that does not allow it', async () => {
      startError = new Error('Access denied')

      await expect(service.startUpdate()).rejects.toMatchObject({ status: 500 })
    })

    it('refuses on an install that cannot update itself', async () => {
      configService.canUpdateAptPackage = false

      await expect(service.startUpdate()).rejects.toMatchObject({ status: 400 })
      await expect(service.getUpdateResult()).rejects.toMatchObject({ status: 400 })
      expect(run).not.toHaveBeenCalled()
    })
  })

  describe('the result', () => {
    it('is null when there never was an update', async () => {
      expect(await service.getUpdateResult()).toBeNull()
    })

    it('is what the job wrote', async () => {
      const result = { state: 'held', message: 'on hold', startedAt: '2026-12-01T10:00:00Z' }
      await writeResult(result)

      expect(await service.getUpdateResult()).toEqual(result)
    })

    it('is running while the job runs', async () => {
      activeState = 'activating'
      await writeResult({ state: 'running' })

      expect(await service.getUpdateResult()).toMatchObject({ state: 'running' })
    })

    it('is still running when systemd does not answer for a moment', async () => {
      systemdAnswers = false
      await writeResult({ state: 'running', startedAt: '2026-12-01T10:00:00Z' })

      expect(await service.getUpdateResult()).toMatchObject({ state: 'running' })
    })

    it('is failed when the job was cut off', async () => {
      await writeResult({ state: 'running', startedAt: '2026-12-01T10:00:00Z' })

      expect(await service.getUpdateResult()).toMatchObject({ state: 'failed', startedAt: '2026-12-01T10:00:00Z' })
    })
  })
})

describe('whether the apt package can update itself', () => {
  const environment = { ...process.env }
  let folder: string

  beforeEach(async () => {
    folder = await mkdtemp(resolve(tmpdir(), 'uix-apt-config-'))
    await copy(resolve(__dirname, '../mocks/config.json'), resolve(folder, 'config.json'))
    process.env.UIX_BASE_PATH = resolve(__dirname, '../../')
    process.env.UIX_STORAGE_PATH = folder
    process.env.UIX_CONFIG_PATH = resolve(folder, 'config.json')
  })

  afterEach(async () => {
    process.env = { ...environment }
    installed.channelScript = false
    installed.checkScript = false
    await rm(folder, { recursive: true, force: true })
  })

  it.each([
    [
      'a package with both jobs',
      { HOMEBRIDGE_APT_PACKAGE: '1' },
      true,
      true,
    ],
    [
      'an older package',
      { HOMEBRIDGE_APT_PACKAGE: '1' },
      false,
      false,
    ],
    [
      'the docker image, which is made from the package',
      { HOMEBRIDGE_APT_PACKAGE: '1', HOMEBRIDGE_CONFIG_UI: '1' },
      true,
      false,
    ],
    [
      'the synology package',
      { HOMEBRIDGE_APT_PACKAGE: '1', HOMEBRIDGE_SYNOLOGY_PACKAGE: '1' },
      true,
      false,
    ],
    [
      'another install next to a package that is not used',
      {},
      true,
      false,
    ],
  ])('knows %s', (_label, env, channelScript, expected) => {
    Object.assign(process.env, env)
    installed.channelScript = channelScript

    const config = new ConfigService()

    expect(config.canUpdateAptPackage).toBe(expected)
    expect((config.uiSettings(true) as any).env.canUpdateAptPackage).toBe(expected)
  })

  it.each([
    [
      true,
      { HOMEBRIDGE_APT_PACKAGE: '1' },
      true,
      expect.any(String),
    ],
    [
      false,
      { HOMEBRIDGE_APT_PACKAGE: '1' },
      false,
      undefined,
    ],
    [true, {}, false, undefined],
  ])('looks for system updates only with the job for it (%s, %o)', (checkScript, env, expected, systemName) => {
    Object.assign(process.env, env)
    installed.channelScript = true
    installed.checkScript = checkScript

    const config = new ConfigService()

    expect(config.canCheckSystemUpdates).toBe(expected)
    expect((config.uiSettings(true) as any).env).toMatchObject({
      canCheckSystemUpdates: expected,
      systemName,
    })
  })
})
