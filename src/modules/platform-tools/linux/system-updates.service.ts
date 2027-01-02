import type { OnModuleInit } from '@nestjs/common'

import type { SystemUpdate, SystemUpdateCheckResult, SystemUpdates } from './system-updates.interfaces.js'

import { execFile } from 'node:child_process'
import { readdir, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'

import { BadRequestException, Inject, Injectable } from '@nestjs/common'
import { readJson } from 'fs-extra/esm'

import { ConfigService } from '../../../core/config/config.service.js'
import { Logger } from '../../../core/logger/logger.service.js'
import { SchedulerService } from '../../../core/scheduler/scheduler.service.js'
import { AptPackageService } from './apt-package.service.js'

const execFileAsync = promisify(execFile)

const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/**
 * The updates of the system that the UI runs on, such as Raspberry Pi OS. This only counts them: it installs nothing.
 *
 * To count them, apt needs new lists of packages, and only root can load those. So the homebridge apt package brings a
 * systemd job for it, which the service user is allowed to start. Counting needs no root rights.
 *
 * Older packages do not have this job. The UI does not show the updates for those (see `canCheckSystemUpdates`).
 */
@Injectable()
export class SystemUpdatesService implements OnModuleInit {
  private readonly job = 'homebridge-system-update-check.service'
  private readonly resultPath = '/var/lib/homebridge-system-update/check.json'
  private readonly listsPath = '/var/lib/apt/lists'
  private readonly installedPath = '/var/lib/dpkg/status'

  private check: Promise<void> | null = null
  private lastCheckAt = 0
  private lastErrorAt = 0
  private counted: { key: string, updates: Promise<SystemUpdate[] | null> } | null = null

  constructor(
    @Inject(ConfigService) private readonly configService: ConfigService,
    @Inject(Logger) private readonly logger: Logger,
    @Inject(SchedulerService) private readonly schedulerService: SchedulerService,
    @Inject(AptPackageService) private readonly aptPackageService: AptPackageService,
  ) {}

  /**
   * Check once a day, at a time that is not the same on every system
   */
  public onModuleInit(): void {
    if (!this.configService.canCheckSystemUpdates) {
      return
    }
    const scheduleRule = new this.schedulerService.RecurrenceRule()
    scheduleRule.hour = Math.floor(Math.random() * 7)
    scheduleRule.minute = Math.floor(Math.random() * 59)
    scheduleRule.second = Math.floor(Math.random() * 59)
    this.schedulerService.scheduleJob('system-updates-check', scheduleRule, () => this.runDailyCheck())
  }

  /**
   * The updates that are waiting. This starts a check when the last one is too long ago, such as on a system that is off at night.
   */
  public async getUpdates(): Promise<SystemUpdates> {
    this.checkAvailable()

    const canCheck = await this.aptPackageService.canStartJobs()
    // Look at the job before the file: the job writes its result before it ends
    const active = await this.isJobActive()
    const result = await this.readResult()
    const hasCheckFailed = this.hasCheckFailed(result, active)
    if (canCheck && !active && this.isCheckDue(result, hasCheckFailed)) {
      this.runCheck()
    }

    // apt replaces the lists during a check, so do not count then
    const isChecking = this.check !== null || active === true
    const updates = isChecking
      ? null
      : await this.countUpdates()
    const listsDate = await this.getListsDate(result)
    return {
      updates,
      securityMarks: this.configService.linuxSystem!.securityMarks,
      listsDate: listsDate
        ? new Date(listsDate).toISOString()
        : null,
      isOutdated: Date.now() - listsDate > 7 * DAY,
      isChecking,
      hasCheckFailed: hasCheckFailed && !isChecking,
      canCheck,
    }
  }

  /**
   * Load new lists now. This returns when the check has started, not when it is done.
   */
  public async startCheck(): Promise<SystemUpdates> {
    this.checkAvailable()
    if (!await this.aptPackageService.canStartJobs()) {
      throw new BadRequestException('This system does not let the UI look for system updates.')
    }
    this.runCheck()
    return this.getUpdates()
  }

  private checkAvailable(): void {
    if (!this.configService.canCheckSystemUpdates) {
      throw new BadRequestException('This action is only available for apt package installs that can look for system updates.')
    }
  }

  private async runDailyCheck(): Promise<void> {
    if (await this.aptPackageService.canStartJobs()) {
      this.runCheck()
    }
  }

  private runCheck(): void {
    this.check ??= this.startJob().finally(() => {
      this.check = null
    })
  }

  private async startJob(): Promise<void> {
    this.lastCheckAt = Date.now()
    this.logger.debug('Looking for system updates.')
    try {
      // Without --no-block, this waits until the job is done. The job goes on when this stops waiting
      await this.run('systemctl', ['start', '--no-ask-password', this.job], 15 * MINUTE)
    } catch (e) {
      this.lastErrorAt = Date.now()
      this.logger.warn(`Failed to look for system updates as ${e.message}.`)
    }
  }

  private hasCheckFailed(result: SystemUpdateCheckResult | null, active: boolean | null): boolean {
    // The job did not run at all, such as when the system did not allow it, or it was cut off, such as by a power cut
    return this.lastErrorAt > this.toTime(result?.finishedAt)
      || result?.state === 'failed'
      || (result?.state === 'running' && active === false)
  }

  private isCheckDue(result: SystemUpdateCheckResult | null, hasCheckFailed: boolean): boolean {
    const elapsed = Date.now() - Math.max(this.lastCheckAt, this.toTime(result?.startedAt))
    // Below zero: a Raspberry Pi has no clock of its own, so its time can go back
    return elapsed < 0 || elapsed > (hasCheckFailed ? HOUR : DAY)
  }

  /** The newest of the last good check, and the lists themselves: the user can also have loaded them with apt. */
  private async getListsDate(result: SystemUpdateCheckResult | null): Promise<number> {
    const checkedAt = result?.state === 'success'
      ? this.toTime(result.finishedAt)
      : 0
    try {
      const files = (await readdir(this.listsPath)).filter(name => /_(?:In)?Release$/.test(name))
      const times = await Promise.all(files.map(name => this.getChangeTime(resolve(this.listsPath, name))))
      return Math.max(checkedAt, ...times)
    } catch (e) {
      this.logger.debug(`Failed to read the age of the apt lists as ${e.message}.`)
      return checkedAt
    }
  }

  /** Counting can take seconds on a slow system. So it is only done again when something changed, or after an hour. */
  private async countUpdates(): Promise<SystemUpdate[] | null> {
    const key = [
      await this.getChangeTime(this.listsPath),
      await this.getChangeTime(this.installedPath),
      Math.floor(Date.now() / HOUR),
    ].join()
    if (this.counted?.key !== key) {
      this.counted = {
        key,
        updates: this.readUpdates(),
      }
    }
    const { updates } = this.counted
    if (await updates === null && this.counted?.updates === updates) {
      this.counted = null
    }
    return updates
  }

  private async readUpdates(): Promise<SystemUpdate[] | null> {
    try {
      // -s only pretends to install, and needs no root rights
      const output = await this.run('apt-get', ['-s', 'upgrade', '--with-new-pkgs'], 2 * MINUTE)
      // Such as: Inst openssl [3.5.1-1] (3.5.4-1~deb13u1 Debian-Security:13/stable-security [arm64])
      // A package without a version in the first brackets is a new one that an update needs, and not an update
      return Array.from(
        output.matchAll(/^Inst (\S+) \[([^\]]+)\] \((\S+)(.*)/gm),
        ([, name, currentVersion, latestVersion, sources]) => ({
          name,
          currentVersion,
          latestVersion,
          isSecurity: /security/i.test(sources),
        }),
      ).filter(({ name }) => name !== 'homebridge') // it has its own line, and its own update
    } catch (e) {
      this.logger.warn(`Failed to count the system updates as ${e.message}.`)
      return null
    }
  }

  /** Whether the job runs. It is null when systemd did not say. */
  private async isJobActive(): Promise<boolean | null> {
    try {
      const output = await this.run('systemctl', ['show', '--property=ActiveState', this.job])
      return /^ActiveState=(?:active|activating)$/m.test(output)
    } catch (e) {
      this.logger.debug(`Failed to look for the system updates job as ${e.message}.`)
      return null
    }
  }

  private async readResult(): Promise<SystemUpdateCheckResult | null> {
    try {
      return await readJson(this.resultPath)
    } catch {
      return null
    }
  }

  private async getChangeTime(path: string): Promise<number> {
    try {
      return (await stat(path)).mtimeMs
    } catch {
      return 0
    }
  }

  private toTime(date?: string | null): number {
    return Date.parse(date ?? '') || 0
  }

  private async run(command: string, args: string[], timeout = 10000): Promise<string> {
    return (await execFileAsync(command, args, {
      timeout,
      maxBuffer: 10 * 1024 * 1024,
      env: { ...process.env, LC_ALL: 'C.UTF-8' },
    })).stdout
  }
}
