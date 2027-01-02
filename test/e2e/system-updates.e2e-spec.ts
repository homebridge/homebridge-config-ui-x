import type { ConfigService } from '../../src/core/config/config.service.js'
import type { Logger } from '../../src/core/logger/logger.service.js'
import type { SchedulerService } from '../../src/core/scheduler/scheduler.service.js'
import type { AptPackageService } from '../../src/modules/platform-tools/linux/apt-package.service.js'

import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { readLinuxSystem } from '../../src/core/config/linux-system.js'
import { SystemUpdatesService } from '../../src/modules/platform-tools/linux/system-updates.service.js'

import '../../src/global-defaults.js'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

const APT_OUTPUT = `NOTE: This is only a simulation!
Reading package lists...
The following packages will be upgraded:
  homebridge libc6 openssl tool
Inst libc6 [2.41-12] (2.41-12+rpt1 Raspberry Pi Foundation:stable [arm64]) []
Conf libc6 (2.41-12+rpt1 Raspberry Pi Foundation:stable [arm64])
Inst openssl [3.5.1-1] (3.5.4-1~deb13u1 Debian:13.2/stable, Debian-Security:13/stable-security [arm64])
Inst linux-image-6.18 (1:6.18.51-1 Raspberry Pi Foundation:stable [arm64])
Inst tool [1.0] (1.1 [all])
Inst homebridge [2.0.30] (2.0.31 [arm64])
Conf openssl (3.5.4-1~deb13u1 Debian-Security:13/stable-security [arm64])
`

describe('SystemUpdatesService', () => {
  let folder: string
  let service: SystemUpdatesService
  let run: ReturnType<typeof vi.fn>
  let configService: { canCheckSystemUpdates: boolean, linuxSystem: { name: string, securityMarks: string } }
  let scheduleJob: ReturnType<typeof vi.fn>

  // What the fake system answers
  let activeState: string
  let canStartJobs: boolean
  let aptOutput: string | Error
  let finishJob: (error?: Error) => void

  const ago = (time: number) => new Date(Date.now() - time).toISOString()
  const writeResult = (result: Record<string, unknown>) => writeFile(resolve(folder, 'check.json'), JSON.stringify(result))
  const writeGoodResult = (age = HOUR) => writeResult({
    state: 'success',
    startedAt: ago(age),
    finishedAt: ago(age),
  })
  const writeList = async (age: number) => {
    const path = resolve(folder, 'lists', 'deb.debian.org_debian_dists_trixie_InRelease')
    await writeFile(path, '')
    await utimes(path, new Date(Date.now() - age), new Date(Date.now() - age))
  }
  const startCalls = () => run.mock.calls.filter(([, args]) => args[0] === 'start')
  const countCalls = () => run.mock.calls.filter(([command]) => command === 'apt-get')

  beforeEach(async () => {
    folder = await mkdtemp(resolve(tmpdir(), 'uix-system-updates-'))
    await mkdir(resolve(folder, 'lists'))
    await writeFile(resolve(folder, 'status'), '')
    activeState = 'inactive'
    canStartJobs = true
    aptOutput = APT_OUTPUT
    configService = {
      canCheckSystemUpdates: true,
      linuxSystem: { name: 'Raspberry Pi OS', securityMarks: 'some' },
    }
    scheduleJob = vi.fn()
    service = new SystemUpdatesService(
      configService as unknown as ConfigService,
      {
        debug: vi.fn(),
        error: vi.fn(),
        log: vi.fn(),
        warn: vi.fn(),
      } as unknown as Logger,
      { scheduleJob, RecurrenceRule: class {} } as unknown as SchedulerService,
      {
        canStartJobs: async () => canStartJobs,
      } as unknown as AptPackageService,
    )

    // Never run a real command: on a machine with the apt package this would start the job
    run = vi.fn((command: string, args: string[]) => {
      if (command === 'apt-get') {
        return aptOutput instanceof Error
          ? Promise.reject(aptOutput)
          : Promise.resolve(aptOutput)
      }
      if (args[0] === 'start') {
        return new Promise((done, fail) => {
          finishJob = error => error
            ? fail(error)
            : done('')
        })
      }
      return Promise.resolve(`ActiveState=${activeState}\n`)
    })
    Object.assign(service as any, {
      run,
      resultPath: resolve(folder, 'check.json'),
      listsPath: resolve(folder, 'lists'),
      installedPath: resolve(folder, 'status'),
    })
  })

  afterEach(async () => {
    await rm(folder, { recursive: true, force: true })
  })

  describe('counting', () => {
    it('has each update, without new packages and without homebridge', async () => {
      await writeGoodResult()

      expect((await service.getUpdates()).updates).toEqual([
        {
          name: 'libc6',
          currentVersion: '2.41-12',
          latestVersion: '2.41-12+rpt1',
          isSecurity: false,
        },
        {
          name: 'openssl',
          currentVersion: '3.5.1-1',
          latestVersion: '3.5.4-1~deb13u1',
          isSecurity: true,
        },
        {
          name: 'tool',
          currentVersion: '1.0',
          latestVersion: '1.1',
          isSecurity: false,
        },
      ])
      expect(countCalls()).toEqual([
        [
          'apt-get',
          ['-s', 'upgrade', '--with-new-pkgs'],
          expect.any(Number),
        ],
      ])
    })

    it('has an empty list when nothing is waiting', async () => {
      await writeGoodResult()
      aptOutput = '0 upgraded, 0 newly installed, 0 to remove and 0 not upgraded.\n'

      expect(await service.getUpdates()).toMatchObject({ updates: [], isOutdated: false, securityMarks: 'some' })
    })

    it('does not count again until something changed', async () => {
      await writeGoodResult()
      await service.getUpdates()
      await service.getUpdates()
      expect(countCalls()).toHaveLength(1)

      await utimes(resolve(folder, 'status'), new Date(1000), new Date(1000))
      await service.getUpdates()
      expect(countCalls()).toHaveLength(2)
    })

    it('says that it does not know when apt fails, and tries again the next time', async () => {
      await writeGoodResult()
      aptOutput = new Error('unmet dependencies')
      expect((await service.getUpdates()).updates).toBeNull()

      aptOutput = APT_OUTPUT
      expect((await service.getUpdates()).updates).toHaveLength(3)
    })
  })

  describe('the age of the lists', () => {
    it.each([
      ['no lists', null, null, true],
      [
        'lists from before, without a check',
        10 * DAY,
        null,
        true,
      ],
      [
        'lists that the user loaded',
        HOUR,
        null,
        false,
      ],
      [
        'a check that found nothing new',
        10 * DAY,
        HOUR,
        false,
      ],
    ])('knows %s', async (_label, listAge, checkAge, isOutdated) => {
      canStartJobs = false
      if (listAge) {
        await writeList(listAge)
      }
      if (checkAge) {
        await writeGoodResult(checkAge)
      }

      const result = await service.getUpdates()

      expect(result.isOutdated).toBe(isOutdated)
      expect(result.listsDate === null).toBe(!listAge && !checkAge)
    })
  })

  describe('the check', () => {
    it('starts by itself when there never was one, and does not count during it', async () => {
      expect(await service.getUpdates()).toMatchObject({ updates: null, isChecking: true })
      expect(await service.getUpdates()).toMatchObject({ isChecking: true })
      expect(startCalls()).toEqual([
        [
          'systemctl',
          ['start', '--no-ask-password', 'homebridge-system-update-check.service'],
          expect.any(Number),
        ],
      ])
      expect(countCalls()).toEqual([])

      await writeGoodResult(0)
      finishJob()
      await vi.waitFor(async () => expect(await service.getUpdates()).toMatchObject({ isChecking: false, hasCheckFailed: false }))
      expect(startCalls()).toHaveLength(1)
    })

    it.each([
      [
        'a good one of an hour ago',
        'success',
        HOUR,
        0,
      ],
      [
        'a good one of two days ago',
        'success',
        2 * DAY,
        1,
      ],
      [
        'a failed one of some minutes ago',
        'failed',
        HOUR / 2,
        0,
      ],
      [
        'a failed one of some hours ago',
        'failed',
        2 * HOUR,
        1,
      ],
      [
        'one in the future, as the clock went back',
        'success',
        -DAY,
        1,
      ],
    ])('looks at the last one: %s', async (_label, state, age, starts) => {
      await writeResult({
        state,
        startedAt: ago(age),
        finishedAt: ago(age),
      })

      await service.getUpdates()

      expect(startCalls()).toHaveLength(starts)
    })

    it('waits for one that was started by someone else', async () => {
      activeState = 'activating'
      await writeResult({
        state: 'running',
        startedAt: ago(0),
      })

      expect(await service.getUpdates()).toMatchObject({ isChecking: true, hasCheckFailed: false })
      expect(startCalls()).toEqual([])
    })

    it('has failed when a list could not be loaded, and still counts', async () => {
      await writeResult({
        state: 'failed',
        startedAt: ago(0),
        finishedAt: ago(0),
      })

      expect(await service.getUpdates()).toMatchObject({
        hasCheckFailed: true,
        updates: expect.any(Array),
      })
    })

    it('has failed when it was cut off', async () => {
      await writeResult({
        state: 'running',
        startedAt: ago(60000),
      })

      expect(await service.getUpdates()).toMatchObject({ isChecking: false, hasCheckFailed: true })
    })

    it('has failed when the system did not allow it, and does not keep trying', async () => {
      await service.getUpdates()
      finishJob(new Error('Access denied'))

      await vi.waitFor(async () => expect(await service.getUpdates()).toMatchObject({ isChecking: false, hasCheckFailed: true }))
      expect(startCalls()).toHaveLength(1)
    })

    it('starts when the user asks, only once at a time', async () => {
      await writeGoodResult()

      expect(await service.startCheck()).toMatchObject({ isChecking: true })
      await service.startCheck()

      expect(startCalls()).toHaveLength(1)
    })

    it('is not started on a system that does not allow it, which still counts', async () => {
      canStartJobs = false

      expect(await service.getUpdates()).toMatchObject({
        canCheck: false,
        updates: expect.any(Array),
      })
      await expect(service.startCheck()).rejects.toMatchObject({ status: 400 })
      expect(startCalls()).toEqual([])
    })

    it('runs once a day', async () => {
      service.onModuleInit()
      expect(scheduleJob).toHaveBeenCalledWith('system-updates-check', expect.anything(), expect.any(Function))

      await scheduleJob.mock.calls[0][2]()
      expect(startCalls()).toHaveLength(1)
    })
  })

  it('does nothing on an install without the job', async () => {
    configService.canCheckSystemUpdates = false

    service.onModuleInit()

    expect(scheduleJob).not.toHaveBeenCalled()
    await expect(service.getUpdates()).rejects.toMatchObject({ status: 400 })
    await expect(service.startCheck()).rejects.toMatchObject({ status: 400 })
    expect(run).not.toHaveBeenCalled()
  })

  describe('the name of the system', () => {
    it.each([
      [
        '64-bit raspberry pi os',
        'NAME="Debian GNU/Linux"\nID=debian\n',
        true,
        'Raspberry Pi OS',
        'some',
      ],
      [
        '32-bit raspberry pi os',
        'NAME="Raspbian GNU/Linux"\nID=raspbian\nID_LIKE=debian\n',
        true,
        'Raspberry Pi OS',
        'none',
      ],
      [
        'debian',
        'PRETTY_NAME="Debian GNU/Linux 13 (trixie)"\nNAME="Debian GNU/Linux"\nID=debian\n',
        false,
        'Debian',
        'all',
      ],
      [
        'ubuntu',
        'NAME="Ubuntu"\nVERSION_ID="24.04"\nID=ubuntu\nID_LIKE=debian\n',
        false,
        'Ubuntu',
        'all',
      ],
      [
        'another system',
        'NAME=\'Linux Mint\'\nID=linuxmint\n',
        false,
        'Linux Mint',
        'none',
      ],
      [
        'a system without a name',
        '',
        false,
        'Linux',
        'none',
      ],
    ])('knows %s', async (_label, osRelease, isRaspberryPi, name, securityMarks) => {
      const osReleasePath = resolve(folder, 'os-release')
      const raspberryPiPath = resolve(folder, 'rpi-issue')
      await writeFile(osReleasePath, osRelease)
      if (isRaspberryPi) {
        await writeFile(raspberryPiPath, '')
      }

      expect(readLinuxSystem(osReleasePath, raspberryPiPath)).toEqual({ name, securityMarks })
    })
  })
})
