import type { AptPackageChannel, AptPackageDetails, AptPackageUpdateResult } from './apt-package.interfaces.js'

import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import process from 'node:process'
import { promisify } from 'node:util'

import { HttpService } from '@nestjs/axios'
import { BadRequestException, ConflictException, Inject, Injectable, InternalServerErrorException } from '@nestjs/common'
import { readJson } from 'fs-extra/esm'
import NodeCache from 'node-cache'
import { firstValueFrom } from 'rxjs'
import { gt, prerelease, valid } from 'semver'

import { ConfigService } from '../../../core/config/config.service.js'
import { Logger } from '../../../core/logger/logger.service.js'
import { APT_PACKAGE_CHANNELS } from './apt-package.interfaces.js'

const execFileAsync = promisify(execFile)

/**
 * The `homebridge` apt package: which version is installed, which is the newest, and updating it.
 *
 * The UI cannot run apt itself: the service user is not root, and the update stops Homebridge and the UI, which
 * would stop an apt started from here half-way. So the package brings a systemd job that does the update, which the
 * service user is allowed to start. The job writes its result to a file, to read when the UI is back.
 *
 * Older packages do not have these jobs. The UI does not show or update those (see `canUpdateAptPackage`).
 */
@Injectable()
export class AptPackageService {
  private readonly job = 'homebridge-package-update.service'
  private readonly resultPath = '/var/lib/homebridge-package-update/status.json'
  private readonly sourcePath = '/etc/apt/sources.list.d/homebridge.list'

  // Each package release is also published to npm (without the package itself), with a tag for each apt channel
  private readonly distTagsUrl = 'https://registry.npmjs.org/-/package/@homebridge%2fhomebridge-apt-pkg/dist-tags'
  private readonly releaseUrl = 'https://api.github.com/repos/homebridge/homebridge-apt-pkg/releases/tags'

  private readonly cache = new NodeCache({ stdTTL: 3600 })

  constructor(
    @Inject(HttpService) private readonly httpService: HttpService,
    @Inject(ConfigService) private readonly configService: ConfigService,
    @Inject(Logger) private readonly logger: Logger,
  ) {}

  /**
   * The installed version, the newest version of the channel that is in use, its release notes, and the channels
   */
  public async getDetails(): Promise<AptPackageDetails> {
    const [currentVersion, sourceChannel, channelVersions, canStartJobs] = await Promise.all([
      this.getInstalledVersion(),
      this.getSourceChannel(),
      this.getChannelVersions(),
      this.canStartJobs(),
    ])
    const channel = sourceChannel ?? this.getChannel(String(prerelease(currentVersion)?.[0] ?? 'stable'))
    const latestVersion = (channel && channelVersions[channel]) ?? null
    const updateAvailable = !!latestVersion && !!valid(currentVersion) && !!valid(latestVersion) && gt(latestVersion, currentVersion)

    return {
      currentVersion,
      latestVersion,
      latestReleaseBody: updateAvailable
        ? await this.getReleaseBody(latestVersion)
        : '',
      updateAvailable,
      channel,
      channelVersions,
      canSetChannel: canStartJobs && sourceChannel !== null,
      canStartJobs,
    }
  }

  /**
   * Start the update job. This returns when the job has started, not when the update is done.
   * @returns when the update before this one started, to tell its result from the new one. It is null when an update
   * was already running, as the next result is then the right one.
   */
  public async startUpdate(): Promise<{ ok: true, previousStartedAt: string | null }> {
    this.checkCanUpdate()

    if (await this.isJobActive()) {
      return { ok: true, previousStartedAt: null }
    }

    const previous = await this.readResult()
    this.logger.warn('Updating the homebridge apt package. Homebridge and the UI will restart.')
    try {
      await this.run('systemctl', [
        'start',
        '--no-block',
        '--no-ask-password',
        this.job,
      ])
    } catch (e) {
      this.logger.error(`Failed to start the homebridge apt package update as ${e.message}.`)
      throw new InternalServerErrorException('The homebridge apt package update could not be started.')
    }
    return { ok: true, previousStartedAt: previous?.startedAt ?? null }
  }

  /**
   * How the current update is going, or the result of the last one. It is null when there never was one.
   */
  public async getUpdateResult(): Promise<AptPackageUpdateResult | null> {
    this.checkCanUpdate()

    // Look at the job before the file: the job writes its result before it ends
    const active = await this.isJobActive()
    const result = await this.readResult()
    // Only when it is known that the job does not run: systemd may not answer for a moment during the update
    if (result?.state === 'running' && active === false) {
      // Such as a power cut
      return { ...result, state: 'failed', message: 'The update was stopped before it was finished.' }
    }
    return result
  }

  /**
   * Set the channel that updates come from. This installs nothing: the update is a step of its own.
   *
   * The apt setting belongs to root, so the package has a job for this too, with the channel in its name. The service
   * user may only start it for some channels.
   */
  public async setChannel(channel: AptPackageChannel): Promise<AptPackageDetails> {
    this.checkCanUpdate()

    if (await this.isJobActive()) {
      throw new ConflictException('The homebridge apt package is being updated. Try again when that is done.')
    }

    let reason = 'the apt setting did not change'
    try {
      // Without --no-block, this waits until the job is done. It writes to the disk, which can be slow on an SD card, and
      // it goes on when this stops waiting. So wait long enough to know how it ended
      await this.run('systemctl', [
        'start',
        '--no-ask-password',
        `homebridge-package-channel@${channel}.service`,
      ], 60000)
    } catch (e) {
      reason = e.message
    }
    if (await this.getSourceChannel() !== channel) {
      this.logger.error(`Failed to set the homebridge apt package channel to ${channel} as ${reason}.`)
      throw new InternalServerErrorException('The channel of the homebridge apt package could not be changed.')
    }

    this.logger.log(`Updates of the homebridge apt package now come from the ${channel} channel.`)
    return this.getDetails()
  }

  private checkCanUpdate(): void {
    if (!this.configService.canUpdateAptPackage) {
      throw new BadRequestException('This action is only available for apt package installs that can update themselves.')
    }
  }

  /**
   * The package allows the service user to start its jobs with a polkit rule. Polkit before 0.106, such as on Debian 11 and
   * Ubuntu 22.04, does not read those rules, and refuses it. (The versions are 0.105, 0.106 to 0.120, and then 121.)
   */
  private async canStartJobs(): Promise<boolean> {
    if (process.getuid?.() === 0) {
      return true
    }
    try {
      const version = (await this.run('pkaction', ['--version'])).match(/(\d+)(?:\.(\d+))?/)
      if (!version) {
        throw new Error('pkaction gave no version')
      }
      const [, major, minor] = version
      return Number(major) > 0 || Number(minor) >= 106
    } catch (e) {
      this.logger.debug(`Failed to check the version of polkit as ${e.message}.`)
      return false
    }
  }

  private async getInstalledVersion(): Promise<string> {
    // apt has `2.0.32~beta.20261226` for the release that is `2.0.32-beta.20261226` everywhere else
    // eslint-disable-next-line no-template-curly-in-string
    return (await this.run('dpkg-query', ['-W', '-f', '${Version}', 'homebridge'])).trim().replace('~', '-')
  }

  /**
   * The channel that apt is set to. This can be another one than the installed version is from, when the user has
   * changed it and not updated yet. It is null when it is not set in the usual file, or when that file has more than one.
   */
  private async getSourceChannel(): Promise<AptPackageChannel | null> {
    let source: string
    try {
      source = await readFile(this.sourcePath, 'utf8')
    } catch {
      return null
    }
    // The same rules as the package's own script: one line, in any form apt accepts, with the channel in the usual place
    const lines = source.split('\n').filter(line => /^\s*deb\s[^#]*repo\.homebridge\.io/i.test(line))
    const channel = lines[0]?.match(/https?:\/\/repo\.homebridge\.io\/?\s+([a-z]+)\s+main\b/)?.[1]
    return lines.length === 1 && channel
      ? this.getChannel(channel)
      : null
  }

  private getChannel(name: string): AptPackageChannel | null {
    return APT_PACKAGE_CHANNELS.find(channel => channel === name) ?? null
  }

  private async getChannelVersions(): Promise<AptPackageDetails['channelVersions']> {
    try {
      const { latest: stable, beta, alpha, legacy } = await this.fetchCached<Record<string, string>>(this.distTagsUrl)
      return { stable, beta, alpha, legacy }
    } catch (e) {
      this.logger.warn(`Failed to check for a newer homebridge apt package as ${e.message}.`)
      return {}
    }
  }

  private async getReleaseBody(version: string): Promise<string> {
    try {
      return (await this.fetchCached<{ body?: string }>(`${this.releaseUrl}/v${version}`)).body ?? ''
    } catch (e) {
      this.logger.debug(`Failed to load the homebridge apt package release notes as ${e.message}.`)
      return ''
    }
  }

  private async fetchCached<T>(url: string): Promise<T> {
    const cached = this.cache.get<T>(url)
    if (cached) {
      return cached
    }
    const { data } = await firstValueFrom(this.httpService.get<T>(url, { timeout: 5000 }))
    this.cache.set(url, data)
    return data
  }

  /** Whether the update job runs. It is null when systemd did not say. */
  private async isJobActive(): Promise<boolean | null> {
    try {
      const output = await this.run('systemctl', ['show', '--property=ActiveState', this.job])
      return /^ActiveState=(?:active|activating)$/m.test(output)
    } catch (e) {
      this.logger.debug(`Failed to look for the homebridge apt package update job as ${e.message}.`)
      return null
    }
  }

  private async readResult(): Promise<AptPackageUpdateResult | null> {
    try {
      return await readJson(this.resultPath)
    } catch {
      return null
    }
  }

  private async run(command: string, args: string[], timeout = 10000): Promise<string> {
    return (await execFileAsync(command, args, { timeout })).stdout
  }
}
