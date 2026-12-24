/* global NodeJS */

import type { } from '@nestjs/axios'
import type { BeforeApplicationShutdown, OnModuleDestroy } from '@nestjs/common'

import type { HomebridgeConfig } from '../../core/config/config.interfaces.js'
import type {
  GitHubRelease,
  HomebridgePlugin,
  HomebridgePluginUiMetadata,
  HomebridgePluginVersions,
  INpmRegistryModule,
  INpmSearchResults,
  InstalledPlugin,
  IPackageJson,
  PackageUpdateResult,
  PluginAlias,
  PluginChecks,
  PluginListData,
  PluginListItem,
  PluginListNewScopeItem,
  SkippedReleases,
} from './plugins.interfaces.js'

import { Buffer } from 'node:buffer'
import { execSync, fork, spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { constants, existsSync } from 'node:fs'
import { access, readdir, readFile, realpath, stat } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { arch, cpus, platform, userInfo } from 'node:os'
import {
  basename,
  delimiter,
  dirname,
  join,
  resolve,
  sep,
} from 'node:path'
import process from 'node:process'

import { HttpService } from '@nestjs/axios'
import { BadRequestException, Inject, Injectable, InternalServerErrorException, NotFoundException } from '@nestjs/common'
import axios from 'axios'
import { cyan, green, red, yellow } from 'bash-color'
import { ensureDir, pathExists, pathExistsSync, readJson, remove } from 'fs-extra/esm'
import NodeCache from 'node-cache'
import pLimit from 'p-limit'
import { firstValueFrom } from 'rxjs'
import { coerce, compare, gt, lt, major, parse, prerelease, rcompare, satisfies, valid } from 'semver'

import { uiBasePath } from '../../core/base-path.js'
import { ConfigService } from '../../core/config/config.service.js'
import { HomebridgeIpcService } from '../../core/homebridge-ipc/homebridge-ipc.service.js'
import { Logger } from '../../core/logger/logger.service.js'
import { NodePtyService } from '../../core/node-pty/node-pty.service.js'
import {
  RE_CMD_METACHARACTERS,
  RE_ENCODED_AT,
  RE_GITHUB_REPO,
  RE_HYPHEN,
  RE_HYPHEN_GLOBAL,
  RE_NON_WORD,
  RE_NPM_VERSION,
  RE_PLUGIN_NAME,
  RE_PRERELEASE_TYPE,
  RE_URL,
  RE_URL_WITH_OPTIONAL_PAREN,
  RE_WHITESPACE,
  RE_WORD_SEQUENCE,
} from '../../core/regex.constants.js'
import { ChildBridgesService } from '../child-bridges/child-bridges.service.js'
import { HomebridgeUpdateActionDto, PluginActionDto } from './plugins.dto.js'

// Create a require function for ESM compatibility
const require = createRequire(import.meta.url)
const module = require('node:module')

/**
 * The first argument cmd.exe would act on (see RE_CMD_METACHARACTERS), if any
 */
export function findCmdUnsafeArgument(args: string[]): string | undefined {
  return args.find(arg => RE_CMD_METACHARACTERS.test(arg))
}

/**
 * The newest stable version with the same major version as the installed one, if it is newer than the installed one.
 * Pre-releases are left out: the "major" update policy means stable updates only (a beta is the "beta" policy).
 */
export function latestStableInSameMajor(available: string[], installed: string): string | undefined {
  const installedMajor = major(installed)
  return available
    .filter(version => valid(version) && !prerelease(version) && major(version) === installedMajor && gt(version, installed))
    .sort(rcompare)[0]
}

/** GitHub gives at most this many releases in one request */
const GITHUB_RELEASES_PER_PAGE = 100

/** The update window shows the notes of at most this many skipped versions, and starts no new one after this length */
const MAX_SKIPPED_RELEASES = 20
const MAX_SKIPPED_NOTES_LENGTH = 50_000

/**
 * The releases with notes that are newer than the installed version and older than the target version, newest first.
 * Pre-releases are only included on the way to a pre-release, and only until their stable version is out:
 * from 1.0.0 to 2.1.0-beta.3 that is 2.1.0-beta.2, 2.1.0-beta.1 and 2.0.0, but not 2.0.0-beta.1.
 * @param releases - one page of releases of the repository, as GitHub gives them (the last one made comes first)
 * @param options
 * @param options.findRelease - the release of one version of this plugin in that page
 * @param options.npmVersions - all versions of the plugin on npm
 * @param options.pluginName
 * @param options.installed
 * @param options.target
 * @param options.withPrereleases - false when the notes of each pre-release already repeat those of the ones before it
 */
export function findSkippedReleases(releases: GitHubRelease[], options: {
  findRelease: (version: string) => GitHubRelease | undefined
  npmVersions: string[]
  pluginName: string
  installed: string
  target: string
  withPrereleases: boolean
}): SkippedReleases {
  const { findRelease, npmVersions, pluginName, installed, target } = options
  const withPrereleases = options.withPrereleases && !!prerelease(target)
  const isSkipped = (version: string) => gt(version, installed)
    && lt(version, target)
    && (withPrereleases || !prerelease(version))

  // In a repository with more than one package, a plain `v1.2.3` tag can belong to another package
  const isMonorepo = releases.some(({ tag_name: tag }) => tag.lastIndexOf('@') > 0)
  const ownPrefix = `${pluginName}@`
  const ownVersions = releases
    .map(({ tag_name: tag }) => {
      if (tag.startsWith(ownPrefix)) {
        return valid(tag.slice(ownPrefix.length))
      }
      const version = valid(tag)
      return !isMonorepo || (version !== null && npmVersions.includes(version))
        ? version
        : null
    })
    .filter(version => version !== null)

  const withNotes = [
    ...new Set(ownVersions),
  ]
    .filter(isSkipped)
    .map(version => ({ version, notes: findRelease(version)?.body }))
    .filter((release): release is { version: string, notes: string } => !!release.notes?.trim())
    .sort((a, b) => rcompare(a.version, b.version))
  const stableVersions = new Set(withNotes.map(({ version }) => version).filter(version => !prerelease(version)))
  // Every version here passed valid(), so coerce() can read it
  const skipped = withNotes.filter(({ version }) => !prerelease(version) || !stableVersions.has(coerce(version)!.version))

  const skippedReleases: SkippedReleases['skippedReleases'] = []
  let length = 0
  for (const release of skipped) {
    if (skippedReleases.length === MAX_SKIPPED_RELEASES || length >= MAX_SKIPPED_NOTES_LENGTH) {
      break
    }
    skippedReleases.push(release)
    length += release.notes.length
  }

  // A full page may not go back to the installed version. Then npm knows if there are versions before its last release
  const oldest = ownVersions.at(-1)
  const pageEndsTooEarly = releases.length >= GITHUB_RELEASES_PER_PAGE
    && !!oldest
    && npmVersions.some(version => valid(version) && isSkipped(version) && lt(version, oldest))

  return {
    skippedReleases,
    moreSkippedReleases: skippedReleases.length < skipped.length || pageEndsTooEarly,
  }
}

/** With these, a plugin comes after all others in the search. The other warnings are about small things */
const SERIOUS_POINTS: ReadonlySet<string> = new Set([
  'on-hold',
  'not-deprecated',
  'not-archived',
  'recent-version',
  'no-critical-vulnerabilities',
  'no-high-vulnerabilities',
])

@Injectable()
export class PluginsService implements BeforeApplicationShutdown, OnModuleDestroy {
  private _npm: Array<string> | undefined
  private npmMajorVersion: number | null = null
  private _paths: Array<string> | undefined
  private warnedDuplicateUiInstall = false

  /**
   * Lazy getter for npm path - computed only when first accessed
   */
  private get npm(): Array<string> {
    if (!this._npm) {
      this._npm = this.getNpmPath()
    }
    return this._npm
  }

  /**
   * Lazy getter for base paths - computed only when first accessed
   */
  private get paths(): Array<string> {
    if (!this._paths) {
      this._paths = this.getBasePaths()
    }
    return this._paths
  }

  // Constants
  private static readonly UI_RESTART_DELAY_MS = 5000

  // Handle for the pending self-restart, so it can be cancelled if this module
  // is torn down before it fires. See scheduleUiRestart / onModuleDestroy.
  private uiRestartTimer?: NodeJS.Timeout

  /**
   * Arm the delayed self-restart after the UI has updated itself.
   *
   * ⚠️ This ends the process, so it must not outlive the module that armed
   * it. It previously ran as a bare `setTimeout`, which meant an e2e test that
   * exercised `POST /plugins/update/homebridge-config-ui-x` left a five second
   * fuse burning: the test passed, then the timer killed the test runner
   * mid-suite with "process.exit unexpectedly called with 0". Whether it went
   * off at all came down to whether the worker happened to still be alive five
   * seconds later, so adding an unrelated test file was enough to turn it from
   * dormant to reproducible on every platform.
   *
   * `unref` so it can never be the only thing holding the process open, and the
   * handle is kept so `onModuleDestroy` can clear it.
   *
   * Public because the Update All finale arms it too - always after its
   * journal is safely on disk, since this timer ends the process.
   */
  public scheduleUiRestart(): void {
    // Re-arming must reset the fuse, not orphan the old one - an uncleared
    // earlier timer keeps its original deadline and can end the process
    // inside the fresh window the new caller was promised
    if (this.uiRestartTimer) {
      clearTimeout(this.uiRestartTimer)
    }
    this.uiRestartTimer = setTimeout(() => {
      void this.exitOnceUpdatesFinish()
    }, PluginsService.UI_RESTART_DELAY_MS)
    this.uiRestartTimer.unref()
  }

  /**
   * True while a self-restart fuse is burning. Long work started now (an
   * Update All run) would be cut short by the exit, so callers refuse to
   * start until the restart has happened.
   */
  public get uiRestartPending(): boolean {
    return this.uiRestartTimer !== undefined
  }

  /**
   * End the process for the self-restart only once no package operation is
   * running or queued. Exiting kills this process's npm children, and an npm install
   * killed mid-extraction leaves the package half-unpacked on disk - a
   * homebridge caught like that cannot start again (updater#278: an
   * auto-updater posted homebridge + ui + plugin updates in one pass, the
   * ui's own update finished first, and this exit destroyed the rest).
   */
  private async exitOnceUpdatesFinish(): Promise<void> {
    while (this.packageOperationsPending > 0) {
      this.logger.warn('Waiting for a package update to finish before restarting the UI...')
      await this.packageOperationQueue
    }
    // Torn down while waiting (tests) - never exit someone else's process
    if (!this.uiRestartTimer) {
      return
    }
    // SIGTERM, the same as the Restart button (server.service), never a plain
    // process.exit. Under hb-service the UI runs inside the hb-service process,
    // and its SIGTERM handler stops Homebridge (which stops its child bridges)
    // before it exits 0. process.exit skipped that handler and left them all
    // running: on the apt package (KillMode=process) systemd then started a new
    // Homebridge next to the old one, its child bridges failed with EADDRINUSE,
    // and the old one kept running the old plugin versions. Standalone, main.ts
    // has its own SIGTERM handler that closes the app and exits 0.
    process.kill(process.pid, 'SIGTERM')
  }

  /**
   * Nest calls this when the app closes: on SIGTERM / SIGINT, on a full restart from the UI (which sends this
   * process SIGTERM) and when hb-service stops. Closing must wait for npm too, or the exit kills an install
   * part-way and leaves the package half-unpacked on disk (see exitOnceUpdatesFinish).
   */
  public async beforeApplicationShutdown(): Promise<void> {
    // Only the run in progress is waited for (decided by BP). Under hb-service Homebridge is already stopped here,
    // so waiting for every queued run (each up to 30 minutes) kept all accessories offline. The queued runs are
    // dropped (each says so in the log) and new ones are refused.
    this.closing = true
    if (this.runningPackageOperation) {
      this.logger.warn('Waiting for a package update to finish before closing...')
      await this.runningPackageOperation.catch(() => {})
    }
  }

  public onModuleDestroy(): void {
    if (this.uiRestartTimer) {
      clearTimeout(this.uiRestartTimer)
      this.uiRestartTimer = undefined
    }
  }

  /** How long one npm run may take before it is stopped */
  public static NPM_RUN_TIMEOUT_MS = 30 * 60 * 1000

  /**
   * All npm package operations run through here, one at a time. npm has no
   * lock of its own: two npm processes rewriting the same node_modules tree
   * corrupt it, and `POST /plugins/update/:name` returns as soon as its npm
   * run is SCHEDULED - so back-to-back calls (the homebridge-updater plugin
   * applying several updates, updater#278) otherwise run npm concurrently.
   */
  private packageOperationQueue: Promise<unknown> = Promise.resolve()
  private packageOperationsPending = 0
  private runningPackageOperation?: Promise<unknown>
  // Set when the app starts closing: no package operation starts after that
  private closing = false

  private queuePackageOperation<T>(operation: () => Promise<T>): Promise<T> {
    if (this.closing) {
      return Promise.reject(new Error('The UI is closing: try again once it has restarted.'))
    }
    // With nothing ahead of it, a run counts as running from now: it starts a moment later, and closing must wait
    // for it, not drop it
    const startsNow = this.packageOperationsPending === 0
    this.packageOperationsPending++
    const run: Promise<T> = this.packageOperationQueue.then(() => {
      if (this.closing && !startsNow) {
        this.logger.warn('A queued package update was dropped, as the UI is closing.')
        throw new Error('The UI closed before this package update started: try again once it has restarted.')
      }
      this.runningPackageOperation = run
      return operation()
    }).finally(() => {
      if (this.runningPackageOperation === run) {
        this.runningPackageOperation = undefined
      }
      this.packageOperationsPending--
    })
    if (startsNow) {
      this.runningPackageOperation = run
    }
    // The queue lives on after a failed operation - only the caller sees the error
    this.packageOperationQueue = run.catch(() => {})
    return run
  }

  // Installed plugin cache
  private installedPlugins: InstalledPlugin[]

  // NPM package cache
  private npmPackage: InstalledPlugin & { showUpdateWarning?: boolean }

  // Plugin list cache
  private pluginListUrl = 'https://raw.githubusercontent.com/homebridge/plugins/latest/'
  private pluginListFile = `${this.pluginListUrl}assets/plugins-v3.min.json`
  private pluginListRetryTimeout: NodeJS.Timeout

  private hiddenPlugins: string[] = []
  private hiddenScopes: string[] = []
  private unmaintainedPlugins: string[] = []
  private pluginIcons: { [key: string]: string } = {}
  private pluginAuthors: { [key: string]: string } = {}
  private pluginNames: { [key: string]: string } = {}
  private pluginChangelogs: { [key: string]: string } = {}
  private newScopePlugins: { [key: string]: PluginListNewScopeItem } = {}
  // Co-maintained plugins on the plugin list. A package can be published in the scope before it is on the list, so
  // the name alone does not make it a co-maintained plugin.
  private scopedPluginNames: string[] = []
  private teamPlugins: string[] = []
  private pluginChecks: Record<string, PluginChecks> = {}
  private pluginNumbers: Record<string, Pick<PluginListItem, 'stars' | 'downloads' | 'bundleWeek'>> = {}

  // Create a cache for storing plugin package.json from npm
  private npmPluginCache = new NodeCache({ stdTTL: 300 })

  // Create a cache for storing plugin alias
  private pluginAliasCache = new NodeCache({ stdTTL: 86400 })

  // Cache for installed plugins to avoid redundant file system operations
  private installedPluginsCache = new NodeCache({ stdTTL: 60 })

  // Each plugin that a save or an install has changed, with the process count it was noted under. While that count holds,
  // Homebridge still runs what it loaded as it started, and nothing saved for the plugin can count as taken up.
  private readonly changedPlugins = new Map<string, number>()

  // Set while runNpmCommand is mid-flight so concurrent reads (notably
  // /auth/settings) can skip the synchronous filesystem walk that would
  // otherwise re-cache a mid-install snapshot.
  private pluginManagementInProgress = 0
  public get isPluginManagementInProgress(): boolean {
    return this.pluginManagementInProgress > 0
  }

  /**
   * Define the alias / type some plugins without a schema where the extract method does not work
   */
  private pluginAliasHints = {
    'homebridge-broadlink-rm-pro': {
      pluginAlias: 'BroadlinkRM',
      pluginType: 'platform',
    },
  }

  constructor(
    @Inject(HttpService) private readonly httpService: HttpService,
    @Inject(NodePtyService) private readonly nodePtyService: NodePtyService,
    @Inject(Logger) private readonly logger: Logger,
    @Inject(ConfigService) private readonly configService: ConfigService,
    @Inject(HomebridgeIpcService) private readonly homebridgeIpcService: HomebridgeIpcService,
    @Inject(ChildBridgesService) private readonly childBridgesService: ChildBridgesService,
  ) {
    /**
     * The "timeout" option on axios is the response timeout
     * If the user has no internet, the dns lookup may take a long time to timeout
     * As the dns lookup timeout is not configurable in Node.js, this interceptor
     * will cancel the request after 35 seconds.
     */
    this.httpService.axiosRef.interceptors.request.use((config) => {
      const source = axios.CancelToken.source()
      config.cancelToken = source.token

      setTimeout(() => {
        source.cancel('Timeout: request took more than 35 seconds')
      }, 35000)

      return config
    })

    // Load the plugin list on init, then update every 12 hours
    this.loadPluginList().catch((err) => {
      this.logger.error('Failed to load plugin list during initialization:', err)
    })
    setInterval(this.loadPluginList.bind(this), 60000 * 60 * 12)
  }

  /**
   * Assign a display name to a plugin
   * @param plugin
   * @private
   */
  private fixDisplayName<T extends HomebridgePlugin>(plugin: T): T {
    plugin.displayName = plugin.displayName || (plugin.name.charAt(0) === '@'
      ? plugin.name.split('/')[1]
      : plugin.name)
      .replace(RE_HYPHEN_GLOBAL, ' ')
      .replace(RE_WORD_SEQUENCE, (txt: string) => txt.charAt(0).toUpperCase() + txt.substring(1).toLowerCase())
    return plugin
  }

  /**
   * Return the installed-plugins list only if it is already cached, without
   * triggering the filesystem walk on a miss. Hot-path callers on the
   * bootstrap/login critical path (e.g. `GET /auth/settings`) use this so a
   * cold cache never blocks the response on a full scan.
   */
  public getCachedInstalledPlugins(): InstalledPlugin[] | undefined {
    return this.installedPluginsCache.get<InstalledPlugin[]>('installed-plugins')
  }

  /**
   * Return an array of plugins currently installed
   */
  public async getInstalledPlugins(): Promise<InstalledPlugin[]> {
    // Check cache first
    const cached = this.installedPluginsCache.get<InstalledPlugin[]>('installed-plugins')
    if (cached) {
      this.installedPlugins = cached
      return cached
    }

    const plugins: InstalledPlugin[] = []
    const modules = await this.getInstalledModules()
    const disabledPlugins = await this.getDisabledPlugins()

    // Filter out non-homebridge plugins by name
    const homebridgePlugins = modules.filter(module =>
      ((module.name.indexOf('homebridge-') === 0) || this.isScopedPlugin(module.name))
      && pathExistsSync(join(module.installPath, 'package.json')))

    // Limit lookup concurrency to the number of cpu cores
    const limit = pLimit(cpus().length)

    await Promise.all(homebridgePlugins.map(async (pkg) => {
      return limit(async () => {
        try {
          const pkgJson: IPackageJson = await readJson(join(pkg.installPath, 'package.json'))
          // Check each plugin has the 'homebridge-plugin' keyword
          if (pkgJson.keywords && pkgJson.keywords.includes('homebridge-plugin')) {
            // Parse the package.json for each plugin
            const plugin = await this.parsePackageJson(pkgJson, pkg.path)

            // Check if the plugin has been disabled
            plugin.disabled = disabledPlugins.includes(plugin.name)

            // Filter out duplicate plugins and give preference to non-global plugins.
            // The UI is deduplicated here too because it carries the 'homebridge-plugin'
            // keyword, but 'prefer non-global' is wrong for it: it runs from
            // UIX_BASE_PATH, which is normally the global install. Letting a shadow copy
            // under customPluginPath win made manageUi() update that copy instead of the
            // one running, so the same update was offered again after every restart.
            const existingPlugin = plugins.find(x => plugin.name === x.name)
            const isUi = plugin.name === this.configService.name
            const isRunningUi = isUi && resolve(plugin.installPath) === dirname(resolve(uiBasePath()))
            if (!existingPlugin) {
              plugins.push(plugin)
            } else if (isUi
              ? isRunningUi
              : (!plugin.globalInstall && existingPlugin.globalInstall === true)) {
              const index = plugins.indexOf(existingPlugin)
              plugins[index] = plugin
            }
          }
        } catch (e) {
          this.logger.error(`Failed to parse plugin ${pkg.name} as ${e.message}.`)
        }
      })
    }))

    this.installedPlugins = plugins.map(plugin => this.fixDisplayName(plugin))

    // Cache the result
    this.installedPluginsCache.set('installed-plugins', this.installedPlugins)

    return this.installedPlugins
  }

  /**
   * Returns an array of out-of-date plugins
   */
  public async getOutOfDatePlugins(): Promise<InstalledPlugin[]> {
    const plugins = await this.getInstalledPlugins()
    return plugins.filter(x => x.updateAvailable)
  }

  /**
   * Look up a single plugin in the npm registry
   * @param pluginName
   */
  public async lookupPlugin(pluginName: string): Promise<HomebridgePlugin> {
    if (!RE_PLUGIN_NAME.test(pluginName)) {
      throw new BadRequestException('Invalid plugin name.')
    }

    const lookup = await this.searchNpmRegistrySingle(pluginName)

    if (!lookup.length) {
      throw new NotFoundException()
    }

    return lookup[0]
  }

  public async getAvailablePluginVersions(pluginName: string): Promise<HomebridgePluginVersions> {
    if (!RE_PLUGIN_NAME.test(pluginName) && pluginName !== 'homebridge') {
      throw new BadRequestException('Invalid plugin name.')
    }

    try {
      // Its own cache key: this asks for npm's short document (no keywords), which the full lookup can't use
      const fromCache = this.npmPluginCache.get(`versions-${pluginName}`)

      const pkg: INpmRegistryModule = fromCache || (await firstValueFrom(
        (
          this.httpService.get(`https://registry.npmjs.org/${encodeURIComponent(pluginName).replace(RE_ENCODED_AT, '@')}`, {
            headers: {
              accept: 'application/vnd.npm.install-v1+json', // only return minimal information
            },
          })),
      )).data

      if (!fromCache) {
        this.npmPluginCache.set(`versions-${pluginName}`, pkg, 60)
      }

      return {
        tags: pkg['dist-tags'],
        versions: Object.keys(pkg.versions).reduce((acc, key) => {
          if (!pkg.versions[key].deprecated) {
            acc[key] = {
              version: pkg.versions[key].version,
              engines: pkg.versions[key].engines || null,
            }
          }
          return acc
        }, {}),
      }
    } catch (e) {
      throw new NotFoundException()
    }
  }

  private extractTerms(query: string, separator: RegExp): string[] {
    return query
      .toLowerCase()
      .split(separator)
      .map(term => term.trim())
      .filter(term => term && term !== 'homebridge' && term !== 'plugin')
  }

  private getPluginKeywords(plugin: any): string[] {
    return Array.isArray(plugin.keywords)
      ? plugin.keywords.map((k: string) => k.toLowerCase())
      : []
  }

  /**
   * Whether a plugin advertises that it can expose accessories to Matter.
   *
   * Plugin authors opt in by adding the `supports-matter` keyword to their
   * package.json, the same way they already add `homebridge-plugin`. Reading it
   * from the package itself means the flag travels with the plugin, so it works
   * for private and locally installed plugins too.
   */
  private supportsMatter(keywords?: string[]): boolean {
    return Array.isArray(keywords) && keywords.some(k => k?.toLowerCase() === 'supports-matter')
  }

  /**
   * Whether a plugin advertises that it exposes accessories over HAP.
   *
   * Companion to `supports-matter`: declaring either transport keyword makes
   * the declaration complete, so `supports-matter` without `supports-hap`
   * marks a Matter-only plugin whose new child bridges should not publish a
   * HAP bridge (#3975). Plugins declaring neither keyword keep today's
   * behaviour and are treated as HAP plugins.
   */
  private supportsHap(keywords?: string[]): boolean {
    return Array.isArray(keywords) && keywords.some(k => k?.toLowerCase() === 'supports-hap')
  }

  private matchesPlugin(plugin: HomebridgePlugin, searchTerms: string[]): 'exactName' | 'exactKeyword' | 'partial' | null {
    const pluginName = plugin.name.toLowerCase()
    const pluginKeywords = this.getPluginKeywords(plugin)
    const pluginDescription = (plugin.description || '').toLowerCase()

    // Separator: '-' character, only get the terms from the plugin name, ignoring any scope
    const nameTerms = this.extractTerms(pluginName.substring(pluginName.lastIndexOf('/') + 1), RE_HYPHEN)

    // Convert arrays to Sets for faster lookup
    const searchTermsSet = new Set(searchTerms)
    const keywordsSet = new Set(pluginKeywords)
    const nameTermsSet = new Set(nameTerms)

    // The search terms contain all the parts of the name
    if (nameTerms.length > 0 && nameTerms.every(term => searchTermsSet.has(term))) {
      return 'exactName'
    }
    // The keywords or name contain all the search terms
    if (searchTerms.every(term => keywordsSet.has(term)) || searchTerms.every(term => nameTermsSet.has(term))) {
      return 'exactKeyword'
    }

    // Every search term starts a word of the name, a keyword or the description: "cam" finds "camera" and
    // "light" finds "lights", but "ring" does not match "monitoring" because that word does not start with it
    const words = [
      ...nameTerms,
      ...pluginKeywords,
      ...pluginKeywords.flatMap(k => k.split(RE_NON_WORD)),
      ...pluginDescription.split(RE_NON_WORD),
    ]
    if (searchTerms.every((term) => {
      const termWords = term.split(RE_NON_WORD).filter(Boolean)
      return termWords.length > 0 && termWords.every(termWord => words.some(word => word.startsWith(termWord)))
    })) {
      return 'partial'
    }
    return null
  }

  /**
   * Search the npm registry for homebridge plugins
   * @param query
   */
  public async searchNpmRegistry(query: string): Promise<HomebridgePlugin[]> {
    if (!this.installedPlugins) {
      await this.getInstalledPlugins()
    }

    const searchTerms = this.extractTerms(query, RE_WHITESPACE) // Separator: whitespace (spaces, tabs and new lines) characters
    const normalizedQuery = searchTerms.length > 0
      ? searchTerms.join(' ')
      : 'homebridge'

    if (
      (normalizedQuery.startsWith('homebridge-') || this.isScopedPlugin(normalizedQuery))
      && !this.isHiddenPlugin(normalizedQuery)
    ) {
      if (
        !this.installedPlugins.some(x => x.name === normalizedQuery)
        && Object.keys(this.newScopePlugins).includes(normalizedQuery)
      ) {
        // The scoped plugin can have a different name, e.g. homebridge-deebot -> @homebridge-plugins/homebridge-ecovacs
        return await this.searchNpmRegistrySingle(this.newScopePlugins[normalizedQuery].to)
      }
      return await this.searchNpmRegistrySingle(normalizedQuery)
    }

    // There seems to be a new 64-character limit on the text query (which allows for 15 characters of a query)
    // Get the top 99 plugins now. The page sorts them and shows the top 30
    const searchUrl = 'https://registry.npmjs.org/-/v1/search'
    const q = `${normalizedQuery.substring(0, 15)}+keywords:homebridge-plugin+not:deprecated&size=99`
    let searchResults: INpmSearchResults
    let keywordHits: INpmSearchResults['objects']
    try {
      // An exact keyword filter can find a model or brand omitted from the broad result page.
      const keywordQuery = new URLSearchParams({ text: `keywords:homebridge-plugin,${normalizedQuery} not:deprecated`, size: '99' })
      const keywordSearch = searchTerms.length === 1 && /^[a-z0-9][a-z0-9-]{0,14}$/.test(normalizedQuery)
        ? firstValueFrom(this.httpService.get<INpmSearchResults>(`${searchUrl}?${keywordQuery}`, { timeout: 5000 }))
            .then(response => response.data.objects, (e) => {
              this.logger.debug(`Failed to search the npm registry for the exact keyword ${normalizedQuery} as ${e.message}.`)
              return []
            })
        : []
      ;[searchResults, keywordHits] = await Promise.all([
        firstValueFrom(this.httpService.get<INpmSearchResults>(`${searchUrl}?text=${q}`)).then(response => response.data),
        keywordSearch,
      ])
    } catch (e) {
      this.logger.error(`Failed to search the npm registry (see https://homebridge.io/w/JJSz6 for help) as ${e.message}.`)
      throw new InternalServerErrorException(`Failed to search the npm registry as ${e.message}, see logs.`)
    }

    const candidates = new Map(searchResults.objects.map(hit => [hit.package.name, hit]))
    for (const hit of keywordHits) {
      if (!candidates.has(hit.package.name)) {
        candidates.set(hit.package.name, hit)
      }
    }

    const plugins: HomebridgePlugin[] = [
      ...candidates.values(),
    ]
      .filter(x =>
        (x.package.name.startsWith('homebridge-') || this.isScopedPlugin(x.package.name))
        && !this.isHiddenPlugin(x.package.name))
      .map((pkg) => {
        const isInstalled = this.installedPlugins.find(x => x.name === pkg.package.name)

        // See if the plugin is already installed
        if (isInstalled) {
          return {
            ...isInstalled,
            lastUpdated: pkg.package.date,
            weeklyDownloads: this.addBundleDownloads(pkg.package.name, pkg.downloads?.weekly),
            keywords: pkg.package.keywords || [],
          }
        }

        // The first maintainer, as for an installed plugin. With npm trusted publishing the publisher is
        // 'GitHub Actions', not a person (#3146)
        const npmUsername = pkg.package.maintainers?.[0]?.username
          || pkg.package.publisher?.username
          || null
        const { links } = pkg.package

        // It's not installed; finish building the response
        return {
          name: pkg.package.name,
          displayName: this.pluginNames[pkg.package.name],
          private: false,
          publicPackage: true,
          installedVersion: null,
          latestVersion: pkg.package.version,
          lastUpdated: pkg.package.date,
          weeklyDownloads: this.addBundleDownloads(pkg.package.name, pkg.downloads?.weekly),
          description: (pkg.package.description || pkg.package.name).replace(RE_URL_WITH_OPTIONAL_PAREN, '').trim(),
          keywords: pkg.package.keywords || [],
          links: {
            ...links,
            author: this.getAuthorLink({
              bugs: links.bugs,
              homepage: links.homepage,
              name: pkg.package.name,
              npmUsername,
              repository: links.repository,
            }),
          },
          author: this.pluginAuthors[pkg.package.name] || npmUsername,
          ...this.getListDetails(pkg.package.name),
          supportsMatter: this.supportsMatter(pkg.package.keywords),
          supportsHap: this.supportsHap(pkg.package.keywords),
        }
      })

    // Find plugins that match the search terms but weren't returned by npm
    const resultNames = new Set(plugins.map(p => p.name))
    const scopedLookups: Promise<HomebridgePlugin[]>[] = []

    for (const name of this.scopedPluginNames) {
      if (!resultNames.has(name) && !this.isHiddenPlugin(name)) {
        // Extract the unscoped part after the scope prefix for matching
        const unscopedName = name.substring(name.lastIndexOf('/') + 1).toLowerCase()
        const unscopedNameTerms = this.extractTerms(unscopedName, RE_HYPHEN)
        if (searchTerms.some(term => unscopedNameTerms.some(nameTerm => nameTerm.startsWith(term)))) {
          scopedLookups.push(this.searchNpmRegistrySingle(name).catch(() => []))
        }
      }
    }

    // npm search does not always list a recently published package, so also look up the package
    // that the search words would spell out (e.g. "philips hue" -> homebridge-philips-hue)
    const guessedName = `homebridge-${searchTerms.join('-')}`
    if (searchTerms.length > 0 && RE_PLUGIN_NAME.test(guessedName) && !resultNames.has(guessedName) && !this.isHiddenPlugin(guessedName)) {
      scopedLookups.push(this.searchNpmRegistrySingle(guessedName).catch(() => []))
    }

    if (scopedLookups.length > 0) {
      const scopedResults = await Promise.all(scopedLookups)
      const missing = new Map(scopedResults.flat()
        .filter(plugin => !resultNames.has(plugin.name))
        .map(plugin => [plugin.name, plugin]))
      plugins.push(...await Promise.all([
        ...missing.values(),
      ].map(async plugin => ({
        ...plugin,
        // Only the search of npm gives this for all plugins at once
        weeklyDownloads: (await this.getWeeklyDownloads(plugin.name)).downloads ?? undefined,
      }))))
    }

    const matchGroups = {
      exactName: [] as HomebridgePlugin[],
      exactKeyword: [] as HomebridgePlugin[],
      partial: [] as HomebridgePlugin[],
    }

    for (const plugin of plugins) {
      const matchType = this.matchesPlugin(plugin, searchTerms)
      if (matchType) {
        matchGroups[matchType].push(plugin)
      }
    }

    return [
      // Together, so that a plugin does not come first only because it has the same name as another one, in its own scope
      ...this.orderSearchResults([
        ...matchGroups.exactName,
        ...matchGroups.exactKeyword,
      ]),
      ...this.orderSearchResults(matchGroups.partial),
    ]
      .map(plugin => this.fixDisplayName(plugin))
  }

  /**
   * The best plugins first, for results that match the search equally well: without a serious problem, then the certified
   * ones, then the others of the program, then a release in the last two years, and then the order of npm.
   */
  private orderSearchResults(plugins: HomebridgePlugin[]): HomebridgePlugin[] {
    const twoYearsAgo = new Date()
    twoYearsAgo.setFullYear(twoYearsAgo.getFullYear() - 2)
    const rank = ({ checks, lastUpdated }: HomebridgePlugin) => [
      checks?.open?.some(x => SERIOUS_POINTS.has(x))
        ? 1
        : 0,
      checks?.open
        ? (checks.open.length ? 1 : 0)
        : 2,
      lastUpdated && new Date(lastUpdated) >= twoYearsAgo
        ? 0
        : 1,
    ].join('')

    const ranked = plugins.map((plugin, index) => ({
      plugin,
      index,
      rank: rank(plugin),
    }))
    return ranked
      .map((item) => {
        // With an equal rank, a fork comes right after the plugin it was made from
        const original = ranked.find(x => x.plugin.name === item.plugin.checks?.forkOf && x.rank === item.rank)
        return {
          ...item,
          index: Math.max(item.index, (original?.index ?? -1) + 0.5),
        }
      })
      .sort((a, b) => a.rank.localeCompare(b.rank) || a.index - b.index)
      .map(x => x.plugin)
  }

  /**
   * Everything that the plugin list says about a plugin
   */
  private getListDetails(name: string) {
    return {
      verifiedPlugin: !!this.pluginChecks[name]?.reviewed,
      checks: this.pluginChecks[name],
      stars: this.pluginNumbers[name]?.stars,
      totalDownloads: this.pluginNumbers[name]?.downloads,
      icon: this.getIcon(name),
      isHbScoped: this.teamPlugins.includes(name),
      newHbScope: this.newScopePlugins[name],
      isUnmaintained: this.unmaintainedPlugins.includes(name),
    }
  }

  private getIcon(name: string): string | null {
    return this.pluginIcons[name]
      ? `${this.pluginListUrl}${this.pluginIcons[name]}`
      : null
  }

  /**
   * Donation links are only for plugins that are certified, or were certified or reviewed before
   */
  private canShowFunding(name: string): boolean {
    const checks = this.pluginChecks[name]
    return !!checks?.reviewed || checks?.open?.length === 0
  }

  /**
   * npm does not see the downloads of the bundles, which most installs from the UI use
   */
  private addBundleDownloads(name: string, npmDownloads: number): number
  private addBundleDownloads(name: string, npmDownloads: number | undefined): number | undefined
  private addBundleDownloads(name: string, npmDownloads: number | undefined): number | undefined {
    return npmDownloads === undefined
      ? undefined
      : npmDownloads + (this.pluginNumbers[name]?.bundleWeek ?? 0)
  }

  /**
   * How often a plugin was downloaded in the last week. This is not the number of users
   */
  async getWeeklyDownloads(pluginName: string): Promise<{ downloads: number | null }> {
    const cacheKey = `downloads-${pluginName}`
    const fromCache = this.npmPluginCache.get<number>(cacheKey)
    if (fromCache !== undefined) {
      return {
        downloads: this.addBundleDownloads(pluginName, fromCache),
      }
    }

    try {
      const { data } = await firstValueFrom(this.httpService.get<{ downloads: number }>(
        `https://api.npmjs.org/downloads/point/last-week/${encodeURIComponent(pluginName).replace(RE_ENCODED_AT, '@')}`,
        { timeout: 5000 },
      ))
      this.npmPluginCache.set(cacheKey, data.downloads, 3600)
      return {
        downloads: this.addBundleDownloads(pluginName, data.downloads),
      }
    } catch (e) {
      this.logger.debug(`Could not get the weekly downloads of ${pluginName} as ${e.message}.`)
      return { downloads: null }
    }
  }

  /**
   * Get a single plugin from the registry using its exact name
   * Used as a fallback if the search queries are not finding the desired plugin
   * @param query
   */
  async searchNpmRegistrySingle(query: string): Promise<HomebridgePlugin[]> {
    try {
      const fromCache = this.npmPluginCache.get(`lookup-${query}`)

      const pkg: INpmRegistryModule = fromCache || (await firstValueFrom(
        (
          this.httpService.get(`https://registry.npmjs.org/${encodeURIComponent(query).replace(RE_ENCODED_AT, '@')}`)),
      )).data

      if (!fromCache) {
        this.npmPluginCache.set(`lookup-${query}`, pkg, 60)
      }

      if (!pkg.keywords || !pkg.keywords.includes('homebridge-plugin')) {
        return []
      }

      let plugin: HomebridgePlugin

      // See if the plugin is already installed
      if (!this.installedPlugins) {
        await this.getInstalledPlugins()
      }
      const isInstalled = this.installedPlugins.find(x => x.name === pkg.name)
      if (isInstalled) {
        plugin = isInstalled
        plugin.lastUpdated = pkg.time.modified
        return [plugin]
      }

      plugin = {
        name: pkg.name,
        private: false,
        description: (pkg.description)
          ? pkg.description.replace(RE_URL, '').trim()
          : pkg.name,
        ...this.getListDetails(pkg.name),
        supportsMatter: this.supportsMatter(pkg.keywords),
        supportsHap: this.supportsHap(pkg.keywords),
      } as HomebridgePlugin

      // It's not installed; finish building the response
      plugin.displayName = this.pluginNames[pkg.name]
      plugin.publicPackage = true
      plugin.latestVersion = pkg['dist-tags'] ? pkg['dist-tags'].latest : undefined
      plugin.lastUpdated = pkg.time.modified
      plugin.updateAvailable = false
      plugin.updateTag = null
      plugin.links = {
        npm: `https://www.npmjs.com/package/${plugin.name}`,
        homepage: pkg.homepage,
        bugs: typeof pkg.bugs === 'object' && pkg.bugs?.url
          ? pkg.bugs.url
          : null,
      }
      const npmUsername = (pkg.maintainers && pkg.maintainers.length)
        ? pkg.maintainers[0].name
        : null
      plugin.links.author = this.getAuthorLink({
        bugs: plugin.links.bugs,
        homepage: plugin.links.homepage,
        name: pkg.name,
        npmUsername,
        repository: pkg.repository,
      })
      plugin.author = this.pluginAuthors[pkg.name] || npmUsername

      return [
        this.fixDisplayName(plugin),
      ]
    } catch (e) {
      if (e.response?.status !== 404) {
        this.logger.error(`Failed to search the npm registry (see https://homebridge.io/w/JJSz6 for help) as ${e.message}.`)
      }
      return []
    }
  }

  /**
   * Update the UI
   * @param action
   * @param pluginAction
   * @param client
   */
  private async manageUi(action: 'install' | 'uninstall', pluginAction: PluginActionDto, client: EventEmitter) {
    // Prevent uninstalling self
    if (action === 'uninstall') {
      throw new Error('Cannot uninstall the Homebridge UI.')
    }

    // Convert 'latest' into a real version
    if (action === 'install' && pluginAction.version === 'latest') {
      pluginAction.version = await this.getNpmModuleLatestVersion(pluginAction.name)
    }

    const userPlatform = platform()

    // Load the installed plugins first: the default install path below is read from them, and on the first update
    // after a start (for example one the updater plugin asks for) they are not loaded yet
    await this.getInstalledPlugins()

    // Set the default install path
    let installPath = this.configService.customPluginPath
      ? this.configService.customPluginPath
      : this.installedPlugins.find(x => x.name === this.configService.name)?.installPath ?? dirname(resolve(uiBasePath()))

    // Update the installation we are actually running from. The UI carries the
    // 'homebridge-plugin' keyword, so it is deduplicated like a plugin - and that
    // deduplication prefers a non-global copy. A second copy of the UI under
    // customPluginPath would otherwise be the one updated, leaving the running
    // install untouched and the very same update offered again after the restart.
    // Note installPath here is the containing node_modules directory, not the
    // package directory, so it is the parent of UIX_BASE_PATH that must match.
    const uiPlugins = this.installedPlugins.filter(x => x.name === pluginAction.name)
    const runningParent = dirname(resolve(uiBasePath()))
    const existingPlugin = uiPlugins.find(x => resolve(x.installPath) === runningParent) ?? uiPlugins[0]

    // If the plugin is already installed, match the installation path
    if (existingPlugin) {
      installPath = existingPlugin.installPath
    }

    const githubReleaseName = await this.isUiUpdateBundleAvailable(pluginAction)
    if (githubReleaseName) {
      try {
        await this.doUiBundleUpdate(pluginAction, client, githubReleaseName)
        return true
      } catch (e) {
        client.emit('stdout', yellow('\r\nBundled update failed. Trying regular update using npm.\r\n\r\n'))
      }
    }

    // Show a warning if updating homebridge-config-ui-x on Raspberry Pi 1 / Zero
    if (cpus().length === 1 && arch() === 'arm') {
      client.emit('stdout', yellow('***************************************************************\r\n'))
      client.emit('stdout', yellow(`Please be patient while ${this.configService.name} updates.\r\n`))
      client.emit('stdout', yellow('This process may take 5-15 minutes to complete on your device.\r\n'))
      client.emit('stdout', yellow('***************************************************************\r\n\r\n'))
    }

    // Prepare flags for npm command
    const installOptions: Array<string> = []

    // Check to see if the custom plugin path is using a package.json file
    if (installPath === this.configService.customPluginPath && await pathExists(resolve(installPath, '../package.json'))) {
      installOptions.push('--save')
    }

    // Install path is one level up
    installPath = resolve(installPath, '../')

    // Set global flag
    if (!this.configService.customPluginPath || userPlatform === 'win32' || existingPlugin?.globalInstall === true) {
      installOptions.push('-g')
    }

    // If installing, set --omit=dev to prevent installing devDependencies
    installOptions.push('--omit=dev')
    const npmPluginLabel = `${pluginAction.name}@${pluginAction.version}`

    await this.applyAllowScripts(installOptions, client, pluginAction)

    // Clean up the npm cache before any installation
    await this.cleanNpmCache()

    // Run the npm command
    await this.runNpmCommand(
      [
        ...this.npm,
        action,
        ...installOptions,
        npmPluginLabel,
      ],
      installPath,
      client,
      pluginAction.termCols,
      pluginAction.termRows,
    )

    // Ensure the custom plugin dir was not deleted
    await this.ensureCustomPluginDirExists()

    return true
  }

  /**
   * Manage a plugin, install, update or uninstall it
   * @param action
   * @param pluginAction
   * @param client
   */
  async managePlugin(action: 'install' | 'uninstall', pluginAction: PluginActionDto, client: EventEmitter) {
    return this.queuePackageOperation(() => this.doManagePlugin(action, pluginAction, client))
  }

  private async doManagePlugin(action: 'install' | 'uninstall', pluginAction: PluginActionDto, client: EventEmitter) {
    pluginAction.version = pluginAction.version || 'latest'

    // Use a different route for the ui
    if (pluginAction.name === this.configService.name) {
      return await this.manageUi(action, pluginAction, client)
    }

    // Convert 'latest' into a real version
    if (action === 'install' && pluginAction.version === 'latest') {
      pluginAction.version = await this.getNpmModuleLatestVersion(pluginAction.name)
    }

    // Grab a list of any installed plugins
    await this.getInstalledPlugins()

    // Set the default install path
    let installPath = this.configService.customPluginPath
      ? this.configService.customPluginPath
      : this.installedPlugins.find(x => x.name === this.configService.name)?.installPath ?? dirname(resolve(uiBasePath()))

    // Check if the plugin is currently installed
    const existingPlugin = this.installedPlugins.find(x => x.name === pluginAction.name)

    // The running Homebridge never loaded a plugin that was not here before. An update is left out, because the person is
    // asked for a restart by the update itself.
    const isNewPlugin = action === 'install' && !existingPlugin

    // If the plugin is already installed, match the installation path
    if (existingPlugin) {
      installPath = existingPlugin.installPath
    }

    // Plugins on the plugin list have a bundle, so check to see if we can do a bundled update
    if (action === 'install' && await this.isPluginBundleAvailable(pluginAction)) {
      try {
        await this.doPluginBundleUpdate(pluginAction, client)
        if (isNewPlugin) {
          this.notePluginChange(pluginAction.name)
        }
        return true
      } catch (e) {
        client.emit('stdout', yellow('\r\nBundled install / update could not complete. Trying regular install / update using npm.\r\n\r\n'))
      }
    }

    // Prepare flags for npm command
    const installOptions: Array<string> = []
    let npmPluginLabel = pluginAction.name

    // Check to see if the custom plugin path is using a package.json file
    if (installPath === this.configService.customPluginPath && await pathExists(resolve(installPath, '../package.json'))) {
      installOptions.push('--save')
    }

    // Install path is one level up
    installPath = resolve(installPath, '../')

    // Set global flag
    if (!this.configService.customPluginPath || platform() === 'win32' || existingPlugin?.globalInstall === true) {
      installOptions.push('-g')
    }

    if (action === 'install') {
      // If installing, set --omit=dev to prevent installing devDependencies
      installOptions.push('--omit=dev')
      npmPluginLabel = `${pluginAction.name}@${pluginAction.version}`

      await this.applyAllowScripts(installOptions, client, pluginAction)
    }

    // Clean up the npm cache before any installation or uninstallation
    await this.cleanNpmCache()

    // Run the npm command
    await this.runNpmCommand(
      [
        ...this.npm,
        action,
        ...installOptions,
        npmPluginLabel,
      ],
      installPath,
      client,
      pluginAction.termCols,
      pluginAction.termRows,
    )

    // Ensure the custom plugin dir was not deleted
    await this.ensureCustomPluginDirExists()

    if (isNewPlugin) {
      this.notePluginChange(pluginAction.name)
    }

    return true
  }

  /**
   * Gets the Homebridge package details
   */
  public async getHomebridgePackage() {
    // Try a load from the "homebridgePackagePath" option first
    if (this.configService.ui.homebridgePackagePath) {
      const pkgJsonPath = join(this.configService.ui.homebridgePackagePath, 'package.json')
      if (await pathExists(pkgJsonPath)) {
        return await this.parsePackageJson(await readJson(pkgJsonPath), this.configService.ui.homebridgePackagePath)
      } else {
        this.logger.error(`The Homebridge path ${this.configService.ui.homebridgePackagePath} does not exist.`)
      }
    }

    const modules = await this.getInstalledModules()

    const homebridgeInstalls = modules.filter(x => x.name === 'homebridge')

    if (homebridgeInstalls.length > 1) {
      this.logger.warn('Multiple instances of Homebridge were found, see https://homebridge.io/w/JJSgm for help.')
      homebridgeInstalls.forEach((instance) => {
        this.logger.warn(instance.installPath)
      })
    }

    if (!homebridgeInstalls.length) {
      this.configService.hbServiceUiRestartRequired = true
      this.logger.error('Unable to find Homebridge installation, see https://homebridge.io/w/JJSgZ for help.')
      throw new Error('Unable To Find Homebridge Installation.')
    }

    let homebridgeModule = homebridgeInstalls[0]

    // Prefer the install hb-service reported it actually launched — otherwise the
    // UI reports (and updates) a copy that is not running, while the stale copy
    // keeps starting (#2897). Checked even when only one install was discovered,
    // because the running one can live outside the paths we scan.
    const runningModule = await this.findRunningHomebridgeInstall(homebridgeInstalls)
    if (runningModule) {
      homebridgeModule = runningModule
    }

    const pkgJson: IPackageJson = await readJson(join(homebridgeModule.installPath, 'package.json'))
    const homebridge = await this.parsePackageJson(pkgJson, homebridgeModule.path)
    homebridge.multipleInstances = homebridgeInstalls.length > 1

    // Only let this on-disk version become the authoritative one when it really is
    // the running install. hb-service reports the running version over IPC, and
    // that value also drives the feature flags — so letting a discovered-but-not-
    // running copy overwrite it makes the UI show the wrong version and offer
    // features the running Homebridge does not have (#2897).
    if (!this.configService.runningHomebridgeModulePath || runningModule) {
      this.configService.homebridgeVersion = homebridge.installedVersion
    }

    // npm could not be reached (no internet, say), so there is no update to offer. The version above is read from
    // disk and must be set before this: it used to come after, so with no internet the version was only known
    // when hb-service had sent it
    if (!homebridge.latestVersion) {
      return homebridge
    }

    // Apply update policy for Homebridge
    const updatePolicy = this.configService.ui.homebridgeUpdatePolicy || 'all'

    if (updatePolicy === 'none') {
      homebridge.updateAvailable = false
      homebridge.latestVersion = null
    } else if (updatePolicy === 'major') {
      // The latest stable version within the same major version (versions lists the ones not deprecated)
      const versions = await this.getAvailablePluginVersions('homebridge')
      const latestInMajor = latestStableInSameMajor(Object.keys(versions.versions), homebridge.installedVersion)

      if (latestInMajor) {
        homebridge.latestVersion = latestInMajor
        homebridge.updateAvailable = true
        homebridge.updateEngines = versions.versions[latestInMajor]?.engines || null
      } else {
        // No newer version in same major
        homebridge.updateAvailable = false
      }
    } else if (updatePolicy === 'beta') {
      await this.checkForBetaUpdates(homebridge, 'homebridge', true)
    }

    return homebridge
  }

  /**
   * Out of several Homebridge installs, find the one whose module path matches
   * what hb-service reported it launched (sent over IPC at startup). Compared
   * via realpath since these installs are commonly reached through symlinks.
   * Returns null when not running under hb-service or when nothing matches.
   */
  private async findRunningHomebridgeInstall(installs: Array<{ name: string, path: string, installPath: string }>) {
    if (!this.configService.runningHomebridgeModulePath) {
      return null
    }

    try {
      const runningPath = await realpath(this.configService.runningHomebridgeModulePath)
      for (const install of installs) {
        try {
          if (await realpath(install.installPath) === runningPath) {
            return install
          }
        } catch (e) {
          this.logger.debug(`Failed to resolve Homebridge install path ${install.installPath} as ${e.message}.`)
        }
      }
    } catch (e) {
      this.logger.debug(`Failed to resolve running Homebridge module path as ${e.message}.`)
    }

    return null
  }

  /**
   * Whether the given install path is already among the modules of that name,
   * compared via realpath so a symlinked duplicate is not added twice
   */
  private async containsInstallPath(modules: Array<{ name: string, installPath: string }>, name: string, resolvedPath: string) {
    for (const module of modules.filter(x => x.name === name)) {
      try {
        if (await realpath(module.installPath) === resolvedPath) {
          return true
        }
      } catch (e) {
        this.logger.debug(`Failed to resolve ${name} install path ${module.installPath} as ${e.message}.`)
      }
    }

    return false
  }

  /**
   * Updates the Homebridge package
   */
  public async updateHomebridgePackage(homebridgeUpdateAction: HomebridgeUpdateActionDto, client: EventEmitter) {
    return this.queuePackageOperation(() => this.doUpdateHomebridgePackage(homebridgeUpdateAction, client))
  }

  private async doUpdateHomebridgePackage(homebridgeUpdateAction: HomebridgeUpdateActionDto, client: EventEmitter) {
    const homebridge = await this.getHomebridgePackage()

    homebridgeUpdateAction.version = homebridgeUpdateAction.version || 'latest'
    if (homebridgeUpdateAction.version === 'latest' && homebridge.latestVersion) {
      homebridgeUpdateAction.version = homebridge.latestVersion
    }

    // Get the currently installed
    let installPath = homebridge.installPath

    // Prepare flags for npm command
    const installOptions: Array<string> = []
    installOptions.push('--omit=dev')

    // Check to see if the custom plugin path is using a package.json file
    if (installPath === this.configService.customPluginPath && await pathExists(resolve(installPath, '../package.json'))) {
      installOptions.push('--save')
    }

    installPath = resolve(installPath, '../')

    // Set global flag
    if (homebridge.globalInstall || platform() === 'win32') {
      installOptions.push('-g')
    }

    await this.runNpmCommand(
      [
        ...this.npm,
        'install',
        ...installOptions,
        `${homebridge.name}@${homebridgeUpdateAction.version}`,
      ],
      installPath,
      client,
      homebridgeUpdateAction.termCols,
      homebridgeUpdateAction.termRows,
    )

    return true
  }

  /**
   * Trigger an update for Homebridge, homebridge-config-ui-x, or any plugin
   * This method queues the update to be performed asynchronously
   * @param name - The package name (homebridge, homebridge-config-ui-x, or a plugin name)
   * @param version - Optional version to install (defaults to latest)
   * @returns Object containing operation status, package name, and version
   */
  public async triggerUpdate(name: string, version?: string): Promise<{ ok: boolean, name: string, version: string }> {
    // `?version=` with nothing after it has always meant "latest"
    if (version === '') {
      version = undefined
    }
    if (version !== undefined && (typeof version !== 'string' || !RE_NPM_VERSION.test(version))) {
      throw new BadRequestException('Invalid version parameter.')
    }

    // Get package information to validate it exists
    let targetVersion = version || 'latest'

    try {
      switch (name) {
        case 'homebridge': {
          const homebridge = await this.getHomebridgePackage()
          if (targetVersion === 'latest' && homebridge.latestVersion) {
            targetVersion = homebridge.latestVersion
          }
          break
        }
        case 'homebridge-config-ui-x': {
          const uiPackage = await this.getHomebridgeUiPackage()
          if (!uiPackage) {
            throw new NotFoundException(`Package ${name} is not installed.`)
          }
          if (targetVersion === 'latest' && uiPackage.latestVersion) {
            targetVersion = uiPackage.latestVersion
          }
          break
        }
        default: {
          if (!RE_PLUGIN_NAME.test(name)) {
            throw new BadRequestException('Invalid package name. Must be "homebridge", "homebridge-config-ui-x", or a valid Homebridge plugin name.')
          }

          // It's a plugin
          const plugins = await this.getInstalledPlugins()
          const plugin = plugins.find(p => p.name === name)
          if (!plugin) {
            throw new NotFoundException(`Plugin ${name} is not installed.`)
          }
          if (targetVersion === 'latest' && plugin.latestVersion) {
            targetVersion = plugin.latestVersion
          }
        }
      }
    } catch (e) {
      if (e instanceof NotFoundException) {
        throw e
      }
      this.logger.error(`Failed to validate package ${name} for update: ${e.message}`)
      throw new BadRequestException(`Failed to validate package ${name} for update.`)
    }

    // Schedule the update to run asynchronously
    setImmediate(async () => {
      this.logger.log(`Starting scheduled update for ${name} to version ${targetVersion}`)

      // Create a mock client for capturing output
      const mockClient = new EventEmitter()
      mockClient.on('stdout', (data) => {
        this.logger.log(`[${name} update] ${data.toString().trim()}`)
      })

      const result = await this.performPackageUpdate(name, targetVersion, mockClient)

      if (!result.ok) {
        this.logger.error(`Failed to update ${name}: ${result.error}`)
        // Fallback to restarting Homebridge if anything goes wrong
        try {
          this.logger.warn('Attempting fallback restart of Homebridge process...')
          this.homebridgeIpcService.restartHomebridge()
        } catch (restartError) {
          this.logger.error(`Failed to restart Homebridge: ${restartError.message}`)
        }
        return
      }

      // Apply the restart the update calls for. The narration matches the
      // pre-extraction behaviour exactly.
      try {
        if (result.restart.homebridge && name === 'homebridge') {
          this.logger.log(`Successfully updated Homebridge to version ${targetVersion}. Performing quick restart of Homebridge process...`)
          this.homebridgeIpcService.restartHomebridge()
        } else if (result.restart.ui) {
          this.logger.warn(`homebridge-config-ui-x has been updated, server will restart in ${PluginsService.UI_RESTART_DELAY_MS / 1000} seconds...`)
          this.scheduleUiRestart()
        } else if (result.restart.childBridgeUsernames.length > 0) {
          this.logger.log(`Successfully updated ${name} to version ${targetVersion}.`)
          this.logger.log(`${name} is running in ${result.restart.childBridgeUsernames.length} child bridge(s). Restarting child bridges: ${result.restart.childBridgeUsernames.join(', ')}`)
          for (const username of result.restart.childBridgeUsernames) {
            this.logger.log(`Restarting child bridge ${username}...`)
            this.childBridgesService.restartChildBridge(username)
          }
        } else if (result.restart.homebridge) {
          this.logger.log(`Successfully updated ${name} to version ${targetVersion}.`)
          this.logger.log(`${name} is not running in a child bridge. Performing quick restart of Homebridge process...`)
          this.homebridgeIpcService.restartHomebridge()
        }
      } catch (error) {
        this.logger.error(`Failed to update ${name}: ${error.message}`)
        try {
          this.logger.warn('Attempting fallback restart of Homebridge process...')
          this.homebridgeIpcService.restartHomebridge()
        } catch (restartError) {
          this.logger.error(`Failed to restart Homebridge: ${restartError.message}`)
        }
      }
    })

    return {
      ok: true,
      name,
      version: targetVersion,
    }
  }

  /**
   * Perform a single package update (plugin, Homebridge, or the UI itself)
   * WITHOUT any restart side effect. The result says what restart the update
   * calls for; the caller decides when - and whether - to apply it. This is
   * the shared path between the single-package endpoint above and the
   * Update All orchestrator, which must control restart ordering itself
   * (one Homebridge restart at the end, the UI's own restart last of all).
   */
  public async performPackageUpdate(name: string, version: string, client: EventEmitter): Promise<PackageUpdateResult> {
    const restart = { homebridge: false, ui: false, childBridgeUsernames: [] as string[] }
    try {
      if (name === 'homebridge') {
        await this.updateHomebridgePackage({ version }, client)
        restart.homebridge = true
      } else if (name === this.configService.name) {
        await this.managePlugin('install', { name, version }, client)
        restart.ui = true
      } else {
        // A regular plugin - install it, then work out what runs it
        await this.managePlugin('install', { name, version }, client)
        restart.childBridgeUsernames = await this.getPluginChildBridgeUsernames(name)
        if (restart.childBridgeUsernames.length === 0) {
          restart.homebridge = true
        }
      }
      return { ok: true, name, version, restart }
    } catch (error) {
      return {
        ok: false,
        name,
        version,
        error: error.message,
        restart,
      }
    }
  }

  /**
   * Clear the installed plugins cache
   * Used when beta preferences change to force refresh
   */
  public clearInstalledPluginsCache() {
    this.installedPluginsCache.del('installed-plugins')
  }

  /**
   * Gets the Homebridge UI package details
   * Special-cased like getHomebridgePackage() to avoid double beta checking
   */
  public async getHomebridgeUiPackage(): Promise<InstalledPlugin> {
    const modules = await this.getInstalledModules()
    const uiModules = modules.filter(x => x.name === this.configService.name)

    // Identify ourselves by where we are actually running from, rather than taking the
    // first name match. getBasePaths() searches customPluginPath first, so a second copy
    // of the UI sitting in the plugin directory shadowed the real installation and the UI
    // reported that copy's version as its own - which is how a beta user was told an
    // update was available to the very version they were already running.
    const runningPath = resolve(uiBasePath())
    const uiModule = uiModules.find(x => resolve(x.installPath) === runningPath) ?? uiModules[0]

    if (!uiModule) {
      throw new Error('Unable to find Homebridge UI installation.')
    }

    // A second copy is not harmless: npm reinstates it from the parent package.json on
    // every plugin update, so say so rather than quietly using the right one.
    if (uiModules.length > 1 && !this.warnedDuplicateUiInstall) {
      this.warnedDuplicateUiInstall = true
      this.logger.warn(`Found more than one installation of ${this.configService.name}: ${uiModules.map(x => x.installPath).join(', ')}. Using ${uiModule.installPath}, the one currently running. You should remove the others.`)
    }

    const pkgJson: IPackageJson = await readJson(join(uiModule.installPath, 'package.json'))

    // Build the plugin object manually (like parsePackageJson but inline to control the flow)
    const uiPackage: InstalledPlugin = {
      name: pkgJson.name,
      displayName: pkgJson.displayName || this.pluginNames[pkgJson.name],
      private: pkgJson.private || false,
      description: (pkgJson.description)
        ? pkgJson.description.replace(RE_URL, '').trim()
        : pkgJson.name,
      ...this.getListDetails(pkgJson.name),
      supportsMatter: this.supportsMatter(pkgJson.keywords),
      supportsHap: this.supportsHap(pkgJson.keywords),
      installedVersion: pkgJson.version || '0.0.1',
      globalInstall: (uiModule.path !== this.configService.customPluginPath),
      settingsSchema: await pathExists(resolve(uiModule.path, pkgJson.name, 'config.schema.json')),
      engines: pkgJson.engines,
      installPath: uiModule.path,
      funding: this.canShowFunding(pkgJson.name)
        ? pkgJson.funding
        : undefined,
      directories: pkgJson.directories,
      publicPackage: false,
      latestVersion: null,
      updateAvailable: false,
      links: {},
    }

    // Get npm data but skip the beta check (we'll do it separately with the correct preference)
    await this.getPluginFromNpm(uiPackage, true)

    if (!uiPackage.latestVersion) {
      return uiPackage
    }

    // Apply update policy for Homebridge UI
    const updatePolicy = this.configService.ui.homebridgeUiUpdatePolicy || 'all'

    if (updatePolicy === 'none') {
      uiPackage.updateAvailable = false
      uiPackage.latestVersion = null
    } else if (updatePolicy === 'major') {
      // The latest stable version within the same major version (versions lists the ones not deprecated)
      const versions = await this.getAvailablePluginVersions(this.configService.name)
      const latestInMajor = latestStableInSameMajor(Object.keys(versions.versions), uiPackage.installedVersion)

      if (latestInMajor) {
        uiPackage.latestVersion = latestInMajor
        uiPackage.updateAvailable = true
        uiPackage.updateEngines = versions.versions[latestInMajor]?.engines || null
      } else {
        // No newer version in same major
        uiPackage.updateAvailable = false
      }
    } else if (updatePolicy === 'beta') {
      await this.checkForBetaUpdates(uiPackage, this.configService.name, true)
    }

    return uiPackage
  }

  /**
   * Gets the npm module details
   */
  public async getNpmPackage() {
    if (this.npmPackage) {
      return this.npmPackage
    } else {
      const modules = await this.getInstalledModules()

      const npmPkg = modules.find(x => x.name === 'npm')

      if (!npmPkg) {
        throw new Error('Could not find npm package')
      }

      const pkgJson: IPackageJson = await readJson(join(npmPkg.installPath, 'package.json'))
      const npm: InstalledPlugin & { showUpdateWarning?: boolean } = await this.parsePackageJson(pkgJson, npmPkg.path)

      // Show the update warning if the installed version is below the minimum recommended
      // I set this to 9.5.0 to match a minimum node version of 18.15.0 (bwp91)
      npm.showUpdateWarning = lt(npm.installedVersion, '9.5.0')

      this.npmPackage = npm
      return npm
    }
  }

  /**
   * Check to see if a plugin update bundle is available
   * @param pluginAction
   */
  public async isPluginBundleAvailable(pluginAction: PluginActionDto) {
    if (
      this.configService.usePluginBundles === true
      && this.configService.customPluginPath
      && this.configService.strictPluginResolution
      && pluginAction.name !== this.configService.name
      && pluginAction.version !== 'latest'
    ) {
      try {
        const repoVersion = this.getPluginReleaseTag(pluginAction.name)
        await firstValueFrom(this.httpService.head(`https://github.com/homebridge/plugins/releases/download/${repoVersion}/${pluginAction.name.replace('/', '@')}-${pluginAction.version}.sha256`))
        return true
      } catch (e) {
        return false
      }
    } else {
      return false
    }
  }

  /**
   * Update a plugin using the bundle
   * @param pluginAction
   * @param client
   */
  public async doPluginBundleUpdate(pluginAction: PluginActionDto, client: EventEmitter) {
    // isPluginBundleAvailable() only finds a bundle for a version, and only with a custom plugin path
    const { version } = pluginAction
    const { customPluginPath } = this.configService
    if (!version || !customPluginPath) {
      throw new Error('A bundle needs a version and a custom plugin path.')
    }
    const pluginUpgradeInstallScriptPath = join(uiBasePath(), 'scripts/upgrade-install-plugin.sh')
    const repoVersion = this.getPluginReleaseTag(pluginAction.name)
    await this.runNpmCommand(
      [
        pluginUpgradeInstallScriptPath,
        pluginAction.name,
        version,
        customPluginPath,
        repoVersion,
      ],
      this.configService.storagePath,
      client,
      pluginAction.termCols,
      pluginAction.termRows,
    )
    return true
  }

  /**
   * Get the release in the homebridge/plugins repo which holds the bundles for a plugin.
   * There is one release per letter: the first letter of the plugin name, without the
   * scope and the `homebridge-` prefix. The job which fills these releases uses the same
   * rule (`getLetterRelease` in homebridge/plugins), so a change here needs the same change there.
   */
  private getPluginReleaseTag(pluginName: string): string {
    const letter = pluginName
      .replace(/^@[^/]+\//, '')
      .replace(/^homebridge-/, '')
      .charAt(0)
      .toLowerCase()
    return /^[a-z]$/.test(letter)
      ? `bundles-${letter}`
      : 'bundles-other'
  }

  /**
   * Check if a UI Update bundle is available for the given version
   */
  public async isUiUpdateBundleAvailable(pluginAction: PluginActionDto): Promise<string> {
    const { version } = pluginAction
    if (
      [
        '/usr/local/lib/node_modules',
        '/usr/lib/node_modules',
        '/opt/homebridge/lib/node_modules',
        '/var/packages/homebridge/target/app/lib/node_modules',
      ].includes(dirname(uiBasePath()))
      && pluginAction.name === this.configService.name
      // There is no bundle to look for without a version
      && version
      && !['latest', 'alpha', 'beta'].includes(version)
    ) {
      try {
        try {
          const withV = `v${version}`
          await firstValueFrom(this.httpService.head(`https://github.com/homebridge/homebridge-config-ui-x/releases/download/${withV}/homebridge-config-ui-x-${version}.tar.gz`))
          return withV
        } catch (e2) {
          const withoutV = version
          await firstValueFrom(this.httpService.head(`https://github.com/homebridge/homebridge-config-ui-x/releases/download/${withoutV}/homebridge-config-ui-x-${version}.tar.gz`))
          return withoutV
        }
      } catch (e) {
        this.logger.error(`Failed to check for bundled update: ${e.message}.`)
        return ''
      }
    } else {
      return ''
    }
  }

  /**
   * Do a UI update from the bundle
   * @param pluginAction
   * @param client
   * @param githubReleaseName
   */
  public async doUiBundleUpdate(pluginAction: PluginActionDto, client: EventEmitter, githubReleaseName: string) {
    // isUiUpdateBundleAvailable() only finds a bundle for a version
    const { version } = pluginAction
    if (!version) {
      throw new Error('A bundle needs a version.')
    }
    const prefix = dirname(dirname(dirname(uiBasePath())))
    const upgradeInstallScriptPath = join(uiBasePath(), 'scripts/upgrade-install.sh')
    await this.runNpmCommand(
      this.configService.ui.sudo
        ? [
            'npm',
            'run',
            'upgrade-install',
            '--',
            version,
            prefix,
            githubReleaseName,
          ]
        : [
            upgradeInstallScriptPath,
            version,
            prefix,
            githubReleaseName,
          ],
      uiBasePath(),
      client,
      pluginAction.termCols,
      pluginAction.termRows,
    )
  }

  /**
   * Returns the config.schema.json for the plugin
   * @param pluginName
   */
  public async getPluginConfigSchema(pluginName: string) {
    if (!this.installedPlugins) {
      await this.getInstalledPlugins()
    }
    const plugin = this.installedPlugins.find(x => x.name === pluginName)
    if (!plugin) {
      throw new NotFoundException()
    }

    if (!plugin.settingsSchema) {
      throw new NotFoundException()
    }

    let schemaPath: string

    const i18nPath = plugin.directories?.schemas
    if (i18nPath) {
      const lang = this.configService.ui.lang === 'auto'
        ? 'en'
        : this.configService.ui.lang

      if (lang && lang !== 'en' && lang !== 'auto') {
        const i18nSchemaPath = resolve(plugin.installPath, pluginName, i18nPath, `config.schema.${lang}.json`)
        if (existsSync(i18nSchemaPath)) {
          schemaPath = i18nSchemaPath
        }
      }
    }

    schemaPath ??= resolve(plugin.installPath, pluginName, 'config.schema.json')

    let configSchema = await readJson(schemaPath)

    // check to see if this plugin implements dynamic schemas
    if (configSchema.dynamicSchemaVersion) {
      const dynamicSchemaPath = resolve(this.configService.storagePath, `.${pluginName}-v${configSchema.dynamicSchemaVersion}.schema.json`)
      // `dynamicSchemaVersion` is plugin-controlled; resolve() folds any
      // `../` segments before we hit `readJson`. Without this guard a
      // crafted version string could escape `storagePath` and surface
      // any JSON-parseable file on the host through the schema endpoint.
      const storageBoundary = this.configService.storagePath + sep
      if (!dynamicSchemaPath.startsWith(storageBoundary)) {
        this.logger.warn(`[${pluginName}] ignoring dynamic schema path ${dynamicSchemaPath} — outside storage directory.`)
      } else {
        this.logger.log(`[${pluginName}] dynamic schema path: ${dynamicSchemaPath}.`)
        if (existsSync(dynamicSchemaPath)) {
          try {
            configSchema = await readJson(dynamicSchemaPath)
            this.logger.log(`[${pluginName}] dynamic schema loaded from ${dynamicSchemaPath}.`)
          } catch (e) {
            this.logger.error(`[${pluginName}] failed to load dynamic schema from ${dynamicSchemaPath} as ${e.message}.`)
          }
        }
      }
    }

    // Modify this plugins schema to set the default port number
    if (pluginName === this.configService.name) {
      configSchema.schema.properties.port.default = this.configService.ui.port
    }

    // Modify homebridge-alexa to set the default pin
    if (pluginName === 'homebridge-alexa') {
      configSchema.schema.properties.pin.default = this.configService.homebridgeConfig.bridge.pin
    }

    // Add the display name from the config.json
    if (plugin.displayName) {
      configSchema.displayName = plugin.displayName
    }

    // Inject schema for _bridge child bridge setting (this is hidden, but prevents it getting removed)
    const childBridgeSchema = {
      type: 'object',
      notitle: true,
      condition: {
        functionBody: 'return false',
      },
      properties: {
        name: {
          type: 'string',
        },
        username: {
          type: 'string',
        },
        pin: {
          type: 'string',
        },
        port: {
          type: 'integer',
          maximum: 65535,
        },
        setupID: {
          type: 'string',
        },
        manufacturer: {
          type: 'string',
        },
        firmwareRevision: {
          type: 'string',
        },
        model: {
          type: 'string',
        },
        debugModeEnabled: {
          type: 'boolean',
        },
        env: {
          type: 'object',
          properties: {
            DEBUG: {
              type: 'string',
            },
            NODE_OPTIONS: {
              type: 'string',
            },
          },
        },
        matter: {
          type: 'object',
          properties: {
            port: {
              type: 'integer',
              maximum: 65535,
            },
          },
        },
      },
    }

    if (configSchema.schema && typeof configSchema.schema.properties === 'object') {
      configSchema.schema.properties._bridge = childBridgeSchema
    } else if (typeof configSchema.schema === 'object') {
      configSchema.schema._bridge = childBridgeSchema
    }

    return configSchema
  }

  /**
   * Whether a plugin takes up a saved change to its config while it runs, which it states with `"liveConfig": true` in
   * the `config.schema.json` it ships. That file alone is read...a dynamic schema is one the plugin writes on this
   * machine, and a translated one is there for its wording. Nothing is kept between calls, because an update of the
   * plugin can change the answer, and anything short of a strict `true` leaves the restart prompt in place.
   */
  public async statesLiveConfig(pluginName: string): Promise<boolean> {
    try {
      if (!this.installedPlugins) {
        await this.getInstalledPlugins()
      }
      const plugin = this.installedPlugins.find(x => x.name === pluginName)
      if (!plugin) {
        return false
      }
      const schema = await readJson(resolve(plugin.installPath, pluginName, 'config.schema.json'))
      return schema.liveConfig === true
    } catch (e) {
      // No such plugin, no schema, or one that cannot be read
      return false
    }
  }

  /**
   * The names of the installed plugins that state `liveConfig`. This runs as config.json is saved, and a fresh listing
   * can wait on npm for every plugin...the list already in memory is used, and it is only read where it never was.
   */
  public async getLiveConfigPluginNames(): Promise<string[]> {
    if (!this.installedPlugins) {
      await this.getInstalledPlugins()
    }
    const names = this.installedPlugins.map(plugin => plugin.name)
    const states = await Promise.all(names.map(name => this.statesLiveConfig(name)))
    return names.filter((_, index) => states[index])
  }

  /**
   * Note that a plugin has changed in a way the running Homebridge only takes up as it starts again: how its blocks stand
   * in config.json, or the plugin itself, where it was not installed before. Call this once the change is on disk, because
   * the process count is read here...a Homebridge that started during the write may have missed the change, and a count
   * read earlier would name the process ahead of that one.
   */
  public notePluginChange(pluginName: string): void {
    this.changedPlugins.set(pluginName, this.homebridgeIpcService.processCount)
  }

  /**
   * Whether a change of a plugin is noted under the Homebridge process that stands
   */
  public hasNotedChange(pluginName: string): boolean {
    return this.changedPlugins.get(pluginName) === this.homebridgeIpcService.processCount
  }

  /**
   * Returns the changelog from the npm package for a plugin
   * @param pluginName
   */
  public async getPluginChangeLog(pluginName: string) {
    await this.getInstalledPlugins()
    const plugin = this.installedPlugins.find(x => x.name === pluginName)
    if (!plugin) {
      throw new NotFoundException()
    }

    const changeLog = resolve(plugin.installPath, plugin.name, 'CHANGELOG.md')

    if (await pathExists(changeLog)) {
      return {
        changelog: await readFile(changeLog, 'utf8'),
      }
    } else {
      throw new NotFoundException()
    }
  }

  /**
   * Get the GitHub release notes and changelog for a specific version of a plugin
   * @param pluginName
   * @param version - A specific semver (e.g. "1.2.3", "1.2.3-beta.8") or dist-tag (e.g. "latest", "beta")
   * @param installedVersion - When older than the version, the notes of the versions between the two are added
   */
  public async getPluginRelease(pluginName: string, version?: string, installedVersion?: string) {
    let latestVersion: string | null = null
    let resolvedVersion: string | null = null
    let repositoryDirectory: string | null = null
    let npmVersions: string[] = []

    try {
      const pkg: INpmRegistryModule = (await firstValueFrom(
        (
          this.httpService.get(`https://registry.npmjs.org/${encodeURIComponent(pluginName).replace(RE_ENCODED_AT, '@')}`)),
      )).data

      latestVersion = pkg['dist-tags'] ? pkg['dist-tags'].latest : null

      // Resolve the requested version
      if (!version || version === 'latest') {
        resolvedVersion = latestVersion
      } else if (pkg['dist-tags']?.[version]) {
        // version is a dist-tag name (e.g. "beta", "next") — resolve to its semver
        resolvedVersion = pkg['dist-tags'][version]
      } else {
        // version is already a specific semver
        resolvedVersion = version
      }

      npmVersions = Object.keys(pkg.versions ?? {})

      // monorepo plugins declare their package folder in repository.directory
      const repository = resolvedVersion
        ? pkg.versions?.[resolvedVersion]?.repository
        : undefined
      if (typeof repository === 'object' && repository?.directory) {
        repositoryDirectory = `${repository.directory.replace(/\/+$/, '')}/`
      }
    } catch (e) {
      throw new NotFoundException()
    }

    const isCorePackage = ['homebridge', 'homebridge-config-ui-x'].includes(pluginName)

    // The tags a version can have: v-prefixed first, then bare version, then <plugin-name>@<version>
    const tagsOf = (ver: string) => isCorePackage
      ? [`v${ver}`]
      : [`v${ver}`, ver, `${pluginName}@${ver}`]

    // Helper to fetch a GitHub release by its tag
    const fetchReleaseByVersion = async (owner: string, repo: string, ver: string): Promise<GitHubRelease | null> => {
      for (const tag of tagsOf(ver)) {
        try {
          const release = await firstValueFrom(this.httpService.get(`https://api.github.com/repos/${owner}/${repo}/releases/tags/${tag}`))
          return release.data
        } catch { }
      }
      return null
    }

    // Helper to get the release of the requested version, and for an update also those of the skipped versions.
    // GitHub allows 60 requests an hour, so an update reads all of them from one list, and only asks for a tag when
    // there is no list or the release may be on a later page of it.
    const fetchReleases = async (owner: string, repo: string): Promise<{ release: GitHubRelease | null, skipped?: SkippedReleases & { resolvedVersion: string } }> => {
      if (!installedVersion || !resolvedVersion || !valid(installedVersion) || !valid(resolvedVersion) || !gt(resolvedVersion, installedVersion)) {
        return {
          release: resolvedVersion
            ? await fetchReleaseByVersion(owner, repo, resolvedVersion)
            : null,
        }
      }

      let releases: GitHubRelease[] | null = null
      try {
        const { data } = await firstValueFrom(this.httpService.get(`https://api.github.com/repos/${owner}/${repo}/releases`, {
          params: { per_page: GITHUB_RELEASES_PER_PAGE },
        }))
        releases = Array.isArray(data)
          ? data
          : null
      } catch { }

      const published = releases?.filter(release => !release.draft) ?? []
      const findRelease = (ver: string) => tagsOf(ver)
        .map(tag => published.find(release => release.tag_name === tag))
        .find(Boolean)
      const isWholeList = releases && releases.length < GITHUB_RELEASES_PER_PAGE

      return {
        release: findRelease(resolvedVersion)
          ?? (isWholeList
            ? null
            : await fetchReleaseByVersion(owner, repo, resolvedVersion)),
        skipped: {
          resolvedVersion,
          ...findSkippedReleases(published, {
            findRelease,
            npmVersions,
            pluginName,
            installed: installedVersion,
            target: resolvedVersion,
            // Each beta of these two repeats everything since the last stable version in its notes
            withPrereleases: !isCorePackage,
          }),
        },
      }
    }

    // Determine if this is a prerelease version (e.g. "1.2.3-beta.1") and extract the prerelease type
    const prereleaseType = resolvedVersion?.match(RE_PRERELEASE_TYPE)?.[1] ?? null

    // Helper to find the most recently updated branch containing a keyword (e.g. "beta")
    const findPrereleaseBranch = async (owner: string, repo: string, keyword: string): Promise<string | null> => {
      try {
        const response = await firstValueFrom(this.httpService.get(`https://api.github.com/repos/${owner}/${repo}/branches`, {
          params: { per_page: 100 },
        }))
        // GitHub lists branches by name, so `beta-2.5.1` comes after `beta-2.10.0`: take the highest version
        const matched: string[] = response.data.map((b: any) => b.name).filter((name: string) => name.includes(keyword))
        const versionOf = (name: string) => coerce(name)?.version ?? '0.0.0'
        return matched.sort((a, b) => compare(versionOf(a), versionOf(b))).at(-1) ?? null
      } catch { }
      return null
    }

    switch (pluginName) {
      case 'homebridge':
      case 'homebridge-config-ui-x': {
        try {
          const tag = resolvedVersion
            ? `v${resolvedVersion}`
            : null
          const { release, skipped } = await fetchReleases('homebridge', pluginName)

          // Fetch changelog: try prerelease branch first for beta/alpha/test, then tag, then HEAD
          let changelogData: string | null = null
          if (prereleaseType) {
            const branch = await findPrereleaseBranch('homebridge', pluginName, prereleaseType)
            if (branch) {
              try {
                const changelog = await firstValueFrom(this.httpService.get(`https://raw.githubusercontent.com/homebridge/${pluginName}/refs/heads/${branch}/CHANGELOG.md`))
                changelogData = changelog.data
              } catch { }
            }
          }
          if (!changelogData && tag) {
            try {
              const changelog = await firstValueFrom(this.httpService.get(`https://raw.githubusercontent.com/homebridge/${pluginName}/refs/tags/${tag}/CHANGELOG.md`))
              changelogData = changelog.data
            } catch { }
          }
          if (!changelogData) {
            try {
              const changelog = await firstValueFrom(this.httpService.get(`https://raw.githubusercontent.com/homebridge/${pluginName}/HEAD/CHANGELOG.md`))
              changelogData = changelog.data
            } catch { }
          }

          return {
            name: release?.tag_name ?? null,
            notes: release?.body ?? null,
            changelog: changelogData,
            latestVersion,
            ...skipped,
          }
        } catch {
          return {
            name: null,
            notes: null,
            changelog: null,
            latestVersion,
          }
        }
      }
      default: {
        await this.getInstalledPlugins()
        const plugin = this.installedPlugins.find(x => x.name === pluginName)
        if (!plugin) {
          throw new NotFoundException()
        }

        // The release and changelog are read from the plugin's GitHub repository, worked out from its homepage,
        // or from its bugs link for a plugin with a custom homepage.
        const github = this.findGitHubRepo([plugin.links?.homepage, plugin.links?.bugs])
        if (!github) {
          throw new NotFoundException()
        }

        // The plugin may have a custom changelog path from this.pluginChangelogs[pkg.package.name]
        const changelogPaths = this.pluginChangelogs[pluginName]
          ? [this.pluginChangelogs[pluginName]]
          // otherwise try the repo root, then the package folder from repository.directory
          : [
              '',
              ...(repositoryDirectory
                ? [repositoryDirectory]
                : []),
            ]

        // Helper to fetch a CHANGELOG.md from the repo, trying both cases
        const fetchChangelog = async (ref: string): Promise<string | null> => {
          for (const changelogPath of changelogPaths) {
            for (const filename of ['CHANGELOG.md', 'changelog.md']) {
              try {
                const changelog = await firstValueFrom(this.httpService.get(`https://raw.githubusercontent.com/${github.owner}/${github.repo}/${ref}/${changelogPath}${filename}`))
                return changelog.data
              } catch { }
            }
          }
          return null
        }

        try {
          const { release, skipped } = await fetchReleases(github.owner, github.repo)

          const releaseTag = release?.tag_name

          // For prerelease versions, try the matching branch first for the changelog
          let changelogData: string | null = null
          if (prereleaseType) {
            const branch = await findPrereleaseBranch(github.owner, github.repo, prereleaseType)
            if (branch) {
              changelogData = await fetchChangelog(`refs/heads/${branch}`)
            }
          }
          if (!changelogData) {
            const changelogRef = releaseTag
              ? `refs/tags/${releaseTag}`
              : 'HEAD'
            changelogData = await fetchChangelog(changelogRef)
          }

          return {
            name: releaseTag ?? null,
            notes: release?.body ?? null,
            changelog: changelogData,
            latestVersion,
            ...skipped,
          }
        } catch (e) {
          // No releases found — try prerelease branch, then fall back to default branch
          let changelogData: string | null = null
          if (prereleaseType) {
            const branch = await findPrereleaseBranch(github.owner, github.repo, prereleaseType)
            if (branch) {
              changelogData = await fetchChangelog(`refs/heads/${branch}`)
            }
          }
          if (!changelogData) {
            changelogData = await fetchChangelog('HEAD')
          }
          if (changelogData) {
            return {
              name: null,
              notes: null,
              changelog: changelogData,
              latestVersion,
            }
          }

          throw new NotFoundException()
        }
      }
    }
  }

  /**
   * Attempt to extract the alias from a plugin
   */
  public async getPluginAlias(pluginName: string): Promise<PluginAlias> {
    if (!this.installedPlugins) {
      await this.getInstalledPlugins()
    }
    const plugin = this.installedPlugins.find(x => x.name === pluginName)

    if (!plugin) {
      throw new NotFoundException()
    }

    const fromCache: PluginAlias | undefined = this.pluginAliasCache.get(pluginName)
    if (fromCache) {
      return fromCache
    }

    const output = {
      pluginAlias: null,
      pluginType: null,
    }

    if (plugin.settingsSchema) {
      const schema = await this.getPluginConfigSchema(pluginName)
      output.pluginAlias = schema.pluginAlias
      output.pluginType = schema.pluginType
    } else {
      try {
        await new Promise((res, rej) => {
          const child = fork(resolve(uiBasePath(), 'scripts/extract-plugin-alias.js'), {
            env: {
              UIX_EXTRACT_PLUGIN_PATH: resolve(plugin.installPath, plugin.name),
            },
            stdio: 'ignore',
          })

          child.once('message', (data: any) => {
            if (data.pluginAlias && data.pluginType) {
              output.pluginAlias = data.pluginAlias
              output.pluginType = data.pluginType
              res(null)
            } else {
              rej(new Error('Invalid Response'))
            }
          })

          child.once('close', (code) => {
            if (code !== 0) {
              // eslint-disable-next-line unicorn/error-message
              rej(new Error())
            }
          })
        })
      } catch (e) {
        this.logger.debug(`Failed to extract ${pluginName} plugin alias as ${e.message}.`)
        // Fallback to the manual list, if defined for this plugin
        if (this.pluginAliasHints[pluginName]) {
          output.pluginAlias = this.pluginAliasHints[pluginName].pluginAlias
          output.pluginType = this.pluginAliasHints[pluginName].pluginType
        }
      }
    }

    this.pluginAliasCache.set(pluginName, output)
    return output
  }

  /**
   * Aggregated payload used by plugin editor modals — collapses the
   * historical four-call fan-out (alias + schema + config blocks + child
   * bridges) into a single response.
   */
  public async getEditorContext(pluginName: string) {
    const [alias, configSchema, config, allChildBridges] = await Promise.all([
      this.getPluginAlias(pluginName),
      this.getPluginConfigSchemaSafe(pluginName),
      this.getConfigBlocksForPlugin(pluginName),
      this.childBridgesService.getChildBridges(),
    ])

    return {
      pluginName,
      alias,
      configSchema,
      config,
      childBridges: allChildBridges.filter(b => b.plugin === pluginName),
    }
  }

  private async getPluginConfigSchemaSafe(pluginName: string) {
    try {
      return await this.getPluginConfigSchema(pluginName)
    } catch (e) {
      if (e instanceof NotFoundException) {
        return null
      }
      throw e
    }
  }

  private async getConfigBlocksForPlugin(pluginName: string): Promise<any[]> {
    const alias = await this.getPluginAlias(pluginName)
    if (!alias.pluginAlias) {
      return []
    }

    const config: HomebridgeConfig = await readJson(this.configService.configPath)
    return this.filterConfigBlocksForPlugin(config, pluginName, alias)
  }

  /**
   * Whether a config block is a plugin's. Homebridge takes a block under the plugin's alias, or under the longer form
   * that names the plugin ahead of it, `name.alias`.
   */
  public isPluginBlock(block: Record<string, any>, pluginName: string, alias: PluginAlias): boolean {
    // A schema with an alias but no type has a null type here. It is kept as the key "null", as an index always was
    const type = String(alias.pluginType)
    return block[type] === alias.pluginAlias
      || block[type] === `${pluginName}.${alias.pluginAlias}`
  }

  /**
   * The blocks of a config that are a plugin's, in the order they stand in
   */
  public filterConfigBlocksForPlugin(config: HomebridgeConfig, pluginName: string, alias: PluginAlias): any[] {
    if (!alias.pluginAlias) {
      return []
    }
    const arrayKey = alias.pluginType === 'accessory'
      ? 'accessories'
      : 'platforms'
    const blocks = (config[arrayKey] ?? []) as any[]
    return blocks.filter(block => this.isPluginBlock(block, pluginName, alias))
  }

  /**
   * Like `getInstalledPlugins`, but attaches a `config` field to each
   * plugin holding its saved config blocks from `config.json`. Reads the
   * config file once and reuses cached alias lookups so this scales O(N)
   * over installed plugins without N disk reads.
   */
  public async getInstalledPluginsWithConfig(): Promise<HomebridgePlugin[]> {
    const plugins = await this.getInstalledPlugins()
    let config: HomebridgeConfig
    try {
      config = await readJson(this.configService.configPath)
    } catch (e) {
      this.logger.error(`Failed to read config.json while attaching plugin config blocks: ${e.message}.`)
      return plugins.map(plugin => ({ ...plugin, config: [] }))
    }

    return Promise.all(plugins.map(async (plugin) => {
      try {
        const alias = await this.getPluginAlias(plugin.name)
        return {
          ...plugin,
          config: this.filterConfigBlocksForPlugin(config, plugin.name, alias),
        }
      } catch (e) {
        this.logger.error(`Failed to attach config blocks for plugin ${plugin.name}: ${e.message}.`)
        return { ...plugin, config: [] }
      }
    }))
  }

  /**
   * Get the child bridge username(s) for a plugin if it's running in a child bridge
   * Returns an empty array if the plugin is not running in a child bridge
   * @param pluginName - The name of the plugin to check
   * @returns Array of unique child bridge usernames
   */
  public async getPluginChildBridgeUsernames(pluginName: string): Promise<string[]> {
    try {
      // Get plugin alias information
      const plugin = await this.getPluginAlias(pluginName)
      if (!plugin.pluginAlias) {
        return []
      }

      // Read the config file
      const config: HomebridgeConfig = await readJson(this.configService.configPath)

      const usernamesSet = new Set<string>()

      // Extract unique usernames
      for (const block of this.filterConfigBlocksForPlugin(config, pluginName, plugin)) {
        if (block._bridge?.username) {
          usernamesSet.add(block._bridge.username)
        }
      }

      return [...usernamesSet]
    } catch (e) {
      this.logger.error(`Failed to get child bridge usernames for ${pluginName}: ${e.message}`)
      return []
    }
  }

  /**
   * Returns the custom ui path for a plugin
   */
  public async getPluginUiMetadata(pluginName: string): Promise<HomebridgePluginUiMetadata> {
    if (!this.installedPlugins) {
      await this.getInstalledPlugins()
    }
    const plugin = this.installedPlugins.find(x => x.name === pluginName)
    if (!plugin) {
      throw new Error('Plugin is not installed')
    }
    const fullPath = resolve(plugin.installPath, plugin.name)

    const schema = await readJson(resolve(fullPath, 'config.schema.json'))
    const customUiPath = resolve(fullPath, schema.customUiPath || 'homebridge-ui')
    const customUiCspDomains = this.sanitizeCspDomains(schema.customUiCspDomains)

    const publicPath = resolve(customUiPath, 'public')
    const serverPath = resolve(customUiPath, 'server.js')
    const devServer = plugin.private ? schema.customUiDevServer : null

    if (!devServer && !await pathExists(customUiPath)) {
      throw new Error(`Plugin does not provide a custom UI at expected location: ${customUiPath}`)
    }

    if (!devServer) {
      // With the separator: `homebridge-x` must not reach into a folder such as `homebridge-x-two` beside it
      const realUiPath = await realpath(customUiPath)
      const realRoot = await realpath(fullPath)
      if (realUiPath !== realRoot && !realUiPath.startsWith(realRoot + sep)) {
        throw new Error(`Custom UI path is outside the plugin root: ${realUiPath}`)
      }
    }

    if (await pathExists(resolve(publicPath, 'index.html')) || devServer) {
      return {
        devServer,
        serverPath,
        publicPath,
        plugin,
        customUiCspDomains,
      }
    }

    throw new Error('Plugin does not provide a custom UI')
  }

  /**
   * Return an array of disabled plugins
   */
  private async getDisabledPlugins(): Promise<string[]> {
    try {
      const config: HomebridgeConfig = await readJson(this.configService.configPath)
      if (Array.isArray(config.disabledPlugins)) {
        return config.disabledPlugins
      } else {
        return []
      }
    } catch (e) {
      return []
    }
  }

  /**
   * Load any @scoped homebridge modules
   */
  private async getInstalledScopedModules(requiredPath: string, scope: string): Promise<Array<{ name: string, path: string, installPath: string }>> {
    try {
      if ((await stat(join(requiredPath, scope))).isDirectory()) {
        const scopedModules = await readdir(join(requiredPath, scope))
        return scopedModules
          .filter(x => x.startsWith('homebridge-') && existsSync(join(requiredPath, scope, x, 'package.json')))
          .map((x) => {
            return {
              name: join(scope, x).split(sep).join('/'),
              installPath: join(requiredPath, scope, x),
              path: requiredPath,
            }
          })
      } else {
        return []
      }
    } catch (e) {
      this.logger.log(e)
      return []
    }
  }

  /**
   * The names of the packages in the plugin folders.
   *
   * This reads the folders only. getInstalledPlugins() also parses each package.json and asks npm for the
   * latest version, which is too much for a caller that only needs to know whether a plugin is still there.
   */
  public async getInstalledModuleNames(): Promise<Set<string>> {
    return new Set((await this.getInstalledModules()).map(module => module.name))
  }

  /**
   * Returns a list of modules installed
   */
  private async getInstalledModules(): Promise<Array<{ name: string, path: string, installPath: string }>> {
    const allModules: Array<{ name: string, path: string, installPath: string }> = []
    // Loop over each possible path to find installed plugins
    for (const requiredPath of this.paths) {
      const modules: string[] = await readdir(requiredPath)
      for (const module of modules) {
        try {
          if (module.charAt(0) === '@') {
            allModules.push(...await this.getInstalledScopedModules(requiredPath, module))
          } else {
            const modulePath = join(requiredPath, module)
            if (existsSync(join(modulePath, 'package.json'))) {
              allModules.push({
                name: module,
                installPath: modulePath,
                path: requiredPath,
              })
            }
          }
        } catch (e) {
          this.logger.log(`Failed to parse ${module} in ${requiredPath} as ${e.message}.`)
        }
      }
    }

    // Always include the installation we are actually running from, even when another
    // copy of the UI was found. This used to only run when no copy was found at all, so
    // a shadow copy under customPluginPath hid the real one completely: the running
    // install is not necessarily inside any scanned base path, and every 'which install
    // is us?' check downstream then had nothing to match and quietly took the shadow.
    const runningUiPath = resolve(uiBasePath())
    if (!allModules.some(x => x.name === 'homebridge-config-ui-x' && resolve(x.installPath) === runningUiPath)) {
      allModules.push({
        name: 'homebridge-config-ui-x',
        installPath: uiBasePath(),
        path: dirname(uiBasePath()),
      })
    }

    // Same for the Homebridge hb-service told us it launched: the apt and Pi image
    // flavours install to /opt/homebridge, which is not one of the base paths we
    // scan, so a second copy that is scanned would be the only candidate and every
    // 'which install is running?' check downstream had nothing to match (#2897).
    const runningHomebridgePath = this.configService.runningHomebridgeModulePath
    if (runningHomebridgePath) {
      let resolvedRunningPath: string | undefined
      try {
        resolvedRunningPath = await realpath(runningHomebridgePath)
      } catch (e) {
        this.logger.debug(`Failed to resolve running Homebridge module path as ${e.message}.`)
      }

      if (resolvedRunningPath && existsSync(join(resolvedRunningPath, 'package.json'))) {
        const alreadyFound = await this.containsInstallPath(allModules, 'homebridge', resolvedRunningPath)
        if (!alreadyFound) {
          allModules.push({
            name: 'homebridge',
            installPath: resolvedRunningPath,
            path: dirname(resolvedRunningPath),
          })
        }
      }
    }

    // If homebridge not found in default locations, check the folder above
    if (allModules.findIndex(x => x.name === 'homebridge') === -1) {
      if (existsSync(join(uiBasePath(), '..', 'homebridge'))) {
        allModules.push({
          name: 'homebridge',
          installPath: join(uiBasePath(), '..', 'homebridge'),
          path: dirname(join(uiBasePath(), '..', 'homebridge')),
        })
      }
    }

    return allModules
  }

  /**
   * Return a boolean if the plugin is a @scoped/homebridge plugin
   */
  private isScopedPlugin(name: string): boolean {
    // A name with no package part (a search for `@homebridge-plugins` alone) is not a plugin name
    const [scope, packageName] = name.split('/')
    return scope.startsWith('@') && !!packageName?.startsWith('homebridge-')
  }

  /**
   * Check if a plugin is hidden, either by exact name or by scope prefix
   */
  private isHiddenPlugin(name: string): boolean {
    return this.hiddenPlugins.includes(name) || this.hiddenScopes.some(scope => name.startsWith(scope))
  }

  /**
   * Helper function to work out where npm is
   */
  private getNpmPath() {
    if (platform() === 'win32') {
      // If running on windows find the full path to npm
      // Windows sets APPDATA and ProgramFiles for every process
      const windowsNpmPath = [
        join(process.env.APPDATA!, 'npm/npm.cmd'),
        join(process.env.ProgramFiles!, 'nodejs/npm.cmd'),
        join(process.env.NVM_SYMLINK || `${process.env.ProgramFiles}/nodejs`, 'npm.cmd'),
      ].filter(existsSync)

      if (windowsNpmPath.length) {
        return [windowsNpmPath[0]]
      } else {
        this.logger.error('Cannot find npm binary, you will not be able to manage plugins or update Homebridge. You might be able to fix this problem by running:')
        this.logger.error('npm install -g npm')
      }
    }
    // Linux and macOS don't require the full path to npm
    return ['npm']
  }

  /**
   * Get the paths used by Homebridge to load plugins
   * this is the same code used by homebridge to find plugins
   * https://github.com/nfarina/homebridge/blob/c73a2885d62531925ea439b9ad6d149a285f6daa/lib/plugin.js#L105-L134
   */
  private getBasePaths(): string[] {
    let paths: string[] = []

    if (this.configService.customPluginPath) {
      paths.unshift(this.configService.customPluginPath)
    }

    if (this.configService.strictPluginResolution) {
      if (!paths.length) {
        paths.push(...this.getNpmPrefixToSearchPaths())
      }
    } else {
      // In ESM, require.main is not available, so we use Module._nodeModulePaths instead
      paths = [
        ...paths,
        ...module._nodeModulePaths(dirname(require.resolve.paths('.')?.[0] || process.cwd())),
      ]

      if (process.env.NODE_PATH) {
        paths = [
          ...process.env.NODE_PATH.split(delimiter).filter(p => !!p),
          ...paths,
        ]
      } else {
        // Default paths for non-windows systems
        if ((platform() !== 'win32')) {
          paths.push('/usr/local/lib/node_modules')
          paths.push('/usr/lib/node_modules')
        }
        paths.push(...this.getNpmPrefixToSearchPaths())
      }

      // Don't look at homebridge-config-ui-x's own modules
      paths = paths.filter(x => x !== join(uiBasePath(), 'node_modules'))
    }
    // Filter out duplicates and non-existent paths
    return [
      ...new Set(paths),
    ].filter((requiredPath) => {
      return existsSync(requiredPath)
    })
  }

  /**
   * Get path from the npm prefix, e.g. /usr/local/lib/node_modules
   */
  private getNpmPrefixToSearchPaths(): string[] {
    const paths: string[] = []
    if ((platform() === 'win32')) {
      // Windows sets APPDATA for every process
      paths.push(join(process.env.APPDATA!, 'npm/node_modules'))
    } else {
      paths.push(execSync('/bin/echo -n "$(npm -g prefix)/lib/node_modules"', {
        env: {
          npm_config_loglevel: 'silent',
          npm_update_notifier: 'false',
          ...process.env,
        },
      }).toString('utf8'))
    }
    return paths
  }

  /**
   * Shared method to check for beta version updates
   * Modifies the plugin object in place if a beta update is found
   * @param plugin - The plugin object to check and update
   * @param packageName - The package name to query for versions
   * @param preferBetas - Whether to prefer beta versions for this package
   */
  private async checkForBetaUpdates(
    plugin: InstalledPlugin,
    packageName: string,
    preferBetas: boolean,
  ): Promise<void> {
    // All three callers come here with the latest version from npm already set
    const latestStable = plugin.latestVersion!
    const installedTag = parse(plugin.installedVersion)?.prerelease[0]?.toString()

    // Check for beta updates if:
    // - Currently on a beta/alpha/test version AND current > latest stable
    // - OR preferBetas setting is enabled for this package
    const shouldCheckBetas = (
      installedTag
      && ['alpha', 'beta', 'test'].includes(installedTag)
      && gt(plugin.installedVersion, latestStable)
    ) || preferBetas

    if (!shouldCheckBetas) {
      return
    }

    const versions = await this.getAvailablePluginVersions(packageName)
    // With no tag on the installed version, this point is only reached when betas are preferred
    const targetTag = installedTag || 'beta'
    const candidate = versions.tags[targetTag]

    // Most packages publish no prerelease tag, so there is nothing to compare
    // against. Returning here keeps the caller's stable result and stops the
    // comparisons below from being handed an undefined version.
    if (!candidate) {
      return
    }

    // Offer the prerelease only when it is the newest thing available. A
    // prerelease sorts below its own release (1.2.4-beta.5 < 1.2.4), so once the
    // stable overtakes the beta line we keep the stable rather than sending a
    // beta user backwards. Without the second check the caller's stable result
    // would also be left in place while the beta preference was ignored, which
    // is how a beta user ended up being offered, and shown release notes for,
    // the stable version.
    const beatsInstalled = gt(candidate, plugin.installedVersion)
    const beatsStable = !plugin.updateAvailable || gt(candidate, latestStable)

    if (beatsInstalled && beatsStable) {
      plugin.latestVersion = candidate
      plugin.updateAvailable = true
      plugin.updateEngines = versions.versions?.[candidate]?.engines || null
      plugin.updateTag = targetTag
    }
  }

  /**
   * Convert the package.json into a HomebridgePlugin
   * @param pkgJson
   * @param installPath
   */
  private async parsePackageJson(pkgJson: IPackageJson, installPath: string): Promise<InstalledPlugin> {
    const plugin: InstalledPlugin = {
      name: pkgJson.name,
      displayName: pkgJson.displayName || this.pluginNames[pkgJson.name],
      private: pkgJson.private || false,
      description: (pkgJson.description)
        ? pkgJson.description.replace(RE_URL, '').trim()
        : pkgJson.name,
      author: this.getPackageAuthor(pkgJson),
      ...(pkgJson.private
        ? {
            verifiedPlugin: false,
            icon: this.getIcon(pkgJson.name),
          }
        : this.getListDetails(pkgJson.name)),
      supportsMatter: this.supportsMatter(pkgJson.keywords),
      supportsHap: this.supportsHap(pkgJson.keywords),
      installedVersion: pkgJson.version || '0.0.1',
      globalInstall: (installPath !== this.configService.customPluginPath),
      settingsSchema: await pathExists(resolve(installPath, pkgJson.name, 'config.schema.json')),
      engines: pkgJson.engines,
      installPath,
    }

    plugin.funding = !pkgJson.private && this.canShowFunding(pkgJson.name)
      ? pkgJson.funding
      : undefined

    // Add directories for i18n schema support
    plugin.directories = pkgJson.directories

    // If the plugin is private, do not attempt to query npm
    if (pkgJson.private) {
      plugin.publicPackage = false
      plugin.latestVersion = null
      plugin.updateAvailable = false
      plugin.links = {}
      return plugin
    }

    return this.getPluginFromNpm(plugin)
  }

  /**
   * The author for when npm does not give one. A private package can have the name of a published plugin,
   * so the plugin list says nothing about it.
   */
  private getPackageAuthor({ author, name, private: isPrivate }: IPackageJson): string | undefined {
    const person = typeof author === 'string'
      ? author
      : author?.name
    return (!isPrivate && this.pluginAuthors[name])
      // Without the email address and link of 'Name <email> (link)'
      || person?.split(/[<(]/)[0].trim()
      || undefined
  }

  /**
   * Accepts a HomebridgePlugin and adds data from npm
   * @param plugin
   * @param skipBetaCheck - Skip beta checking (used when beta check is done separately)
   */
  private async getPluginFromNpm<T extends InstalledPlugin>(plugin: T, skipBetaCheck = false): Promise<T> {
    try {
      // Attempt to load from cache
      const fromCache = this.npmPluginCache.get(plugin.name)
      plugin.updateAvailable = false
      plugin.updateTag = null

      // Restore from cache, or load from npm
      const pkg: IPackageJson = fromCache || (
        await firstValueFrom(this.httpService.get(`https://registry.npmjs.org/${encodeURIComponent(plugin.name).replace(RE_ENCODED_AT, '@')}/latest`))
      ).data

      if (!pkg.version) {
        throw new Error('npm gave no version')
      }
      plugin.latestVersion = pkg.version
      plugin.updateAvailable = gt(pkg.version, plugin.installedVersion)
      plugin.updateEngines = plugin.updateAvailable ? pkg.engines : null

      // Check for beta updates using plugin-specific preference (unless skipped)
      if (!skipBetaCheck) {
        const preferBetas = this.configService.ui.plugins?.showBetasFor?.includes(plugin.name) || false

        await this.checkForBetaUpdates(
          plugin,
          plugin.name,
          preferBetas,
        )
      }

      // Store in cache if it was not there already
      if (!fromCache) {
        this.npmPluginCache.set(plugin.name, pkg)
      }

      plugin.publicPackage = true
      plugin.links = {
        npm: `https://www.npmjs.com/package/${plugin.name}`,
        homepage: pkg.homepage,
        bugs: typeof pkg.bugs === 'object' && pkg.bugs?.url
          ? pkg.bugs.url
          : null,
      }
      const npmUsername = (pkg.maintainers && pkg.maintainers.length)
        ? pkg.maintainers[0].name
        : null
      plugin.links.author = this.getAuthorLink({
        bugs: plugin.links.bugs,
        homepage: plugin.links.homepage,
        name: pkg.name,
        npmUsername,
        repository: pkg.repository,
      })
      plugin.author = this.pluginAuthors[pkg.name] || npmUsername
    } catch (e) {
      if (e.response?.status !== 404) {
        this.logger.log(`[${plugin.name}] failed to check registry.npmjs.org for updates (see https://homebridge.io/w/JJSz6 for help) as ${e.message}.`)
      }
      plugin.publicPackage = false
      plugin.latestVersion = null
      plugin.updateAvailable = false
      plugin.updateTag = null
      plugin.links = {}
    }
    return plugin
  }

  /**
   * The page a plugin's author links to on its tile. The plugin list's curated
   * author is a GitHub handle, so it links to that GitHub profile; otherwise the
   * owner of the first GitHub repository among the repository, homepage and bugs
   * links stands in for the author, and failing that, the npm user the tile names
   * links to their npm profile. An npm username is not reliably a GitHub handle,
   * so it never becomes a GitHub link.
   */
  private getAuthorLink({ bugs, homepage, name, npmUsername, repository }: {
    bugs?: string | null
    homepage?: string | null
    name: string
    npmUsername?: string | null
    repository?: string | { url?: string }
  }): string | undefined {
    const repositoryUrl = typeof repository === 'object'
      ? repository?.url
      : repository
    const githubUser = this.pluginAuthors[name] || this.findGitHubRepo([repositoryUrl, homepage, bugs])?.owner
    if (githubUser) {
      return `https://github.com/${encodeURIComponent(githubUser)}`
    }
    return npmUsername
      ? `https://www.npmjs.com/~${encodeURIComponent(npmUsername)}`
      : undefined
  }

  /**
   * The GitHub repository of the first GitHub URL among the candidates, read in
   * the order given, or null when none of them points to GitHub.
   */
  private findGitHubRepo(urls: Array<string | null | undefined>): { owner: string, repo: string } | null {
    for (const url of urls) {
      const match = url?.match(RE_GITHUB_REPO)
      if (match) {
        return { owner: match[1], repo: match[2] }
      }
    }
    return null
  }

  /**
   * Returns the "latest" version for the provided module
   * @param npmModuleName
   */
  public async getNpmModuleLatestVersion(npmModuleName: string): Promise<string | undefined> {
    try {
      const response = await firstValueFrom(this.httpService.get<IPackageJson>(`https://registry.npmjs.org/${npmModuleName}/latest`))
      return response.data.version
    } catch (e) {
      return 'latest'
    }
  }

  /**
   * Returns the major version of the npm binary, cached after the first call.
   * Returns 0 when npm cannot be queried (the caller then skips version-gated
   * flags rather than risking an unknown-flag hard error).
   */
  private getNpmMajorVersion(): number {
    if (this.npmMajorVersion === null) {
      try {
        this.npmMajorVersion = Number.parseInt(execSync('npm --version', { timeout: 10000 }).toString().trim().split('.')[0], 10) || 0
      } catch (error) {
        this.logger.debug(`Could not determine npm version: ${error.message}`)
        this.npmMajorVersion = 0
      }
    }
    return this.npmMajorVersion
  }

  /**
   * npm >= 12 refuses to run dependency lifecycle scripts unless they are
   * explicitly allowlisted (#2909). Build the --allow-scripts list for a
   * plugin install: the plugin itself plus any dependencies the plugin
   * declares in its package.json `allowScripts` field (either an array of
   * package names or an object map of name -> boolean).
   *
   * `withScripts` is the subset expected to actually run an install script -
   * the declared dependencies (they are only declared because they have one)
   * plus the plugin itself only when its manifest shows one - so a
   * project-scoped install can warn about skipped scripts without naming
   * script-less packages.
   *
   * Returns empty lists when the running npm is older than 12 - passing the
   * flag there would hard-error as an unknown option. When the registry
   * lookup fails entirely the plugin's own name is still allowed (installing
   * the plugin is taken as consent for its own script), but `withScripts`
   * stays empty as nothing is known to have a script.
   */
  private async getAllowedInstallScripts(pluginName: string, pluginVersion: string): Promise<{ allowed: string[], withScripts: string[] }> {
    if (this.getNpmMajorVersion() < 12) {
      return { allowed: [], withScripts: [] }
    }

    const allowed = new Set<string>([pluginName])
    const withScripts = new Set<string>()

    try {
      // This fetch must NOT use the minimal-projection accept header
      // (application/vnd.npm.install-v1+json) used elsewhere in this service:
      // that projection strips the `allowScripts` field this lookup exists to read.
      const pkg: INpmRegistryModule = (await firstValueFrom(
        this.httpService.get(`https://registry.npmjs.org/${encodeURIComponent(pluginName).replace(RE_ENCODED_AT, '@')}`),
      )).data
      const manifest = pkg.versions?.[pluginVersion] as (IPackageJson & { allowScripts?: unknown, hasInstallScript?: boolean }) | undefined

      if (manifest?.hasInstallScript === true || ['preinstall', 'install', 'postinstall'].some(script => manifest?.scripts?.[script])) {
        withScripts.add(`${pluginName}@${pluginVersion}`)
      }

      const declared = manifest?.allowScripts
      if (Array.isArray(declared)) {
        for (const name of declared) {
          if (typeof name === 'string' && name.length) {
            allowed.add(name)
            withScripts.add(name)
          }
        }
      } else if (declared && typeof declared === 'object') {
        for (const [name, enabled] of Object.entries(declared)) {
          if (enabled === true) {
            allowed.add(name)
            withScripts.add(name)
          }
        }
      }
    } catch (error) {
      this.logger.debug(`Could not read allowScripts for ${pluginName}@${pluginVersion}: ${error.message}`)
    }

    return {
      allowed: [...allowed],
      withScripts: [...withScripts],
    }
  }

  /**
   * Read the `allowScripts` field of the package.json alongside the custom
   * plugin path, or undefined when the file or field does not exist (yet).
   */
  private async getLocalAllowScripts(): Promise<unknown> {
    if (!this.configService.customPluginPath) {
      return undefined
    }
    try {
      return (await readJson(resolve(this.configService.customPluginPath, '../package.json')))?.allowScripts
    } catch {
      return undefined
    }
  }

  /**
   * For a project-scoped install npm reads script permissions from the
   * `allowScripts` field of the package.json alongside the plugins, so a
   * skipped-script warning is only warranted for packages with no verdict
   * there. An entry matches a package by name; a `false` entry is a
   * deliberate denial whatever version it names, while a `true` entry only
   * counts when it carries no version pin or the exact version being
   * installed - a stale `name@oldversion: true` pin still leaves the
   * script blocked after an update.
   */
  private filterLocallyHandledScripts(scriptPackages: string[], localAllowScripts: unknown): string[] {
    const splitKey = (key: string): { name: string, version?: string } => {
      const at = key.indexOf('@', 1)
      return at === -1
        ? { name: key }
        : {
            name: key.slice(0, at),
            version: key.slice(at + 1),
          }
    }

    const entries: Array<{ name: string, version?: string, enabled: boolean }> = []
    if (Array.isArray(localAllowScripts)) {
      for (const key of localAllowScripts) {
        if (typeof key === 'string' && key.length) {
          entries.push({
            ...splitKey(key),
            enabled: true,
          })
        }
      }
    } else if (localAllowScripts && typeof localAllowScripts === 'object') {
      for (const [key, enabled] of Object.entries(localAllowScripts)) {
        if (typeof enabled === 'boolean') {
          entries.push({
            ...splitKey(key),
            enabled,
          })
        }
      }
    }

    return scriptPackages.filter((packageKey) => {
      const candidate = splitKey(packageKey)
      const matches = entries.filter(x => x.name === candidate.name)
      if (matches.some(x => !x.enabled)) {
        return false
      }
      return !matches.some(x => !x.version || !candidate.version || x.version === candidate.version)
    })
  }

  /**
   * Add `--allow-scripts` to an npm install when the running npm needs it (#2909).
   *
   * npm only accepts the flag for global installs. Passing it to a project-scoped
   * install (a custom plugin path with its own package.json) fails outright with
   * EALLOWSCRIPTS, so there we instead explain what to do - but only when a
   * script would actually be skipped: nothing is printed when neither the plugin
   * nor its declared dependencies run install scripts, or when the package.json
   * alongside the plugins already settles every script either way.
   */
  private async applyAllowScripts(installOptions: string[], client: EventEmitter, pluginAction: PluginActionDto): Promise<void> {
    // As in the label for npm: an install with no version asks for `name@undefined`
    const { allowed, withScripts } = await this.getAllowedInstallScripts(pluginAction.name, String(pluginAction.version))
    if (!allowed.length) {
      return
    }

    if (!installOptions.includes('-g')) {
      const skipped = this.filterLocallyHandledScripts(withScripts, await this.getLocalAllowScripts())
      if (skipped.length) {
        client.emit('stdout', yellow(`Install scripts for ${skipped.join(', ')} will not run: npm only accepts --allow-scripts for global installs. Add an "allowScripts" entry to the package.json alongside your plugins to permit them.\r\n\r\n`))
      }
      return
    }

    installOptions.push(`--allow-scripts=${allowed.join(',')}`)
    client.emit('stdout', yellow(`Allowing install scripts for: ${allowed.join(', ')}.\r\n\r\n`))
  }

  /**
   * Executes an NPM command
   * @param command
   * @param cwd
   * @param client
   * @param cols
   * @param rows
   */
  private async runNpmCommand(command: Array<string>, cwd: string, client: EventEmitter, cols?: number, rows?: number) {
    // Remove synology @eaDir folders from the node_modules
    await this.removeSynologyMetadata()

    let timeoutTimer: NodeJS.Timeout
    command = command.map(x => String(x)).filter(x => x.length)

    if (platform() === 'win32') {
      // Only the arguments: the program path is the install's npm (a user folder such as C:\Users\Bob!\...),
      // not something a request sent, and cmd.exe takes a lone ! or % in it literally
      const unsafe = findCmdUnsafeArgument(command.slice(1))
      if (unsafe !== undefined) {
        throw new Error(`Refused to run npm with the argument "${unsafe}": on Windows it would be read as a command.`)
      }
    }

    // Sudo mode is requested in plugin config
    if (this.configService.ui.sudo) {
      command.unshift('sudo', '-E', '-n')
    } else {
      // Do a pre-check to test for write access when not using sudo mode
      let npmInstallPath: string
      try {
        npmInstallPath = execSync('npm root -g').toString().trim()
      } catch (e) {
        npmInstallPath = resolve(cwd, 'node_modules')
      }
      try {
        await access(npmInstallPath, constants.W_OK)
      } catch (e) {
        client.emit('stdout', yellow(`The user "${userInfo().username}" does not have write access to the target directory:\n\r\n\r`))
        client.emit('stdout', `${npmInstallPath}\n\r\n\r`)
        client.emit('stdout', yellow('This may cause the operation to fail.\n\r'))
        client.emit('stdout', yellow('See the docs for details on how to enable sudo mode:\n\r'))
        client.emit('stdout', yellow('https://github.com/homebridge/homebridge-config-ui-x/wiki/Manual-Configuration#sudo-mode\n\r\n\r'))
      }
    }

    this.logger.log(`Running command ${command.join(' ')}.`)

    if (!satisfies(process.version, `>=${this.configService.minimumNodeVersion}`)) {
      client.emit('stdout', yellow(`Node.js v${this.configService.minimumNodeVersion} higher is required for ${this.configService.name}.\n\r`))
      client.emit('stdout', yellow(`You may experience issues while running on Node.js ${process.version}.\n\r\n\r`))
    }

    // Build the npm-spawn env from a sanitised copy of process.env so a
    // malicious plugin's postinstall script cannot read secret-shaped
    // keys (cloud creds, CI tokens, *_SECRET / *_PASSWORD / *_PRIVATE_KEY)
    // that happened to be set when the UI was launched.
    const env = this.sanitizeNpmEnv(process.env)
    Object.assign(env, {
      npm_config_global_style: 'true',
      npm_config_update_notifier: 'false',
      npm_config_prefer_online: 'true',
      npm_config_foreground_scripts: 'true',
      npm_config_loglevel: 'error',
    })

    // Set global prefix for unix based systems
    if (command.includes('-g') && basename(cwd) === 'lib') {
      cwd = dirname(cwd)
      Object.assign(env, {
        npm_config_prefix: cwd,
      })
    }

    // On windows, we want to ensure the global prefix is the same as the installation path
    if (platform() === 'win32') {
      Object.assign(env, {
        npm_config_prefix: cwd,
      })
    }

    client.emit('stdout', cyan(`USER: ${userInfo().username}\n\r`))
    client.emit('stdout', cyan(`DIR: ${cwd}\n\r`))
    client.emit('stdout', cyan(`CMD: ${command.join(' ')}\n\r\n\r`))

    this.pluginManagementInProgress += 1
    try {
      await new Promise((res, rej) => {
        // Every caller passes a command that starts with the program to run
        const term = this.nodePtyService.spawn(command.shift()!, command, {
          name: 'xterm-color',
          cols: cols || 80,
          rows: rows || 30,
          cwd,
          env,
        })

        // Send stdout data from the process to all clients
        term.onData((data) => {
          client.emit('stdout', data)
        })

        // Send an error message to the client if the command does not exit with code 0
        // node-pty reports a process ended by a signal (as the time limit below does) as exit code 0 with a
        // `signal`: that run did not finish, so it is a failure
        let timedOut = false
        term.onExit(({ exitCode, signal }) => {
          if (timedOut) {
            clearTimeout(timeoutTimer)
            rej(new Error('npm did not finish in time and was stopped.'))
          } else if (exitCode === 0 && !signal) {
            clearTimeout(timeoutTimer)
            client.emit('stdout', green('\n\rOperation succeeded!.\n\r'))
            res(null)
          } else {
            clearTimeout(timeoutTimer)
            rej(new Error(`Operation failed with code ${exitCode}${signal
              ? ` (signal ${signal})`
              : ''}.\n\rYou can download this log file for future reference.\n\rSee https://github.com/homebridge/homebridge-config-ui-x/wiki/Troubleshooting for help.`))
          }
        })

        // Stop a run that hangs. The limit is long: killing npm part-way can leave a package half-unpacked,
        // and on a Raspberry Pi 1 / Zero a UI update can take 15 minutes. If npm ignores SIGTERM it is killed
        // outright, and the run fails either way, so the package queue (and a waiting restart) moves on.
        timeoutTimer = setTimeout(() => {
          timedOut = true
          client.emit('stdout', red(`\n\rnpm did not finish within ${PluginsService.NPM_RUN_TIMEOUT_MS / 60000} minutes and was stopped.\n\r`))
          try {
            term.kill('SIGTERM')
          } catch {}
          timeoutTimer = setTimeout(() => {
            try {
              term.kill('SIGKILL')
            } catch {}
            rej(new Error('npm did not finish in time and was stopped.'))
          }, 10000)
        }, PluginsService.NPM_RUN_TIMEOUT_MS)
      })
    } finally {
      // Invalidate the cache only after npm exits, not before — invalidating
      // up front would let concurrent /plugins or /auth/settings calls walk
      // the filesystem mid-install and re-cache a half-installed snapshot
      // for 60s, leaving the UI showing the wrong version (or "not
      // installed") for up to a minute after success.
      this.installedPluginsCache.del('installed-plugins')
      this.pluginManagementInProgress -= 1
    }
  }

  /**
   * When npm removes the last plugin in a custom node_modules location it may delete this location
   * which will cause errors. This function ensures the plugin directory is recreated if it was removed.
   */
  private async ensureCustomPluginDirExists() {
    if (!this.configService.customPluginPath) {
      return
    }

    if (!await pathExists(this.configService.customPluginPath)) {
      this.logger.warn(`Custom plugin directory was removed, re-creating ${this.configService.customPluginPath}.`)
      try {
        await ensureDir(this.configService.customPluginPath)
      } catch (e) {
        this.logger.error(`Failed to re-create custom plugin directory as ${e.message}.`)
      }
    }
  }

  /**
   * Build a copy of `process.env` with secret-shaped keys removed before
   * spawning npm. A malicious plugin's postinstall script runs in this
   * env; without the strip, anything the UI inherited (AWS keys, CI
   * tokens, custom *_PASSWORD vars) would be readable by the script.
   *
   * Conservative strip: drop common cloud / CI credential prefixes plus a
   * pattern match for `SECRET`, `PASSWORD`, `PASSWD`, `PRIVATE_KEY`, and
   * trailing-`_TOKEN`. Everything else (PATH, HOME, locale, npm_*,
   * HOMEBRIDGE_*, UIX_*) passes through unchanged because npm and many
   * plugin postinstall steps legitimately depend on it.
   */
  public sanitizeNpmEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    const droppedPrefixes = [
      'AWS_',
      'AZURE_',
      'GOOGLE_APPLICATION_',
      'GCP_',
    ]
    const droppedExact = new Set(['GITHUB_TOKEN', 'GH_TOKEN', 'NPM_TOKEN'])
    const droppedPattern = /SECRET|PASSWORD|PASSWD|PRIVATE_KEY|_TOKEN$/i
    const result: NodeJS.ProcessEnv = {}
    for (const [key, value] of Object.entries(env)) {
      if (droppedExact.has(key)) {
        continue
      }
      if (droppedPrefixes.some(prefix => key.startsWith(prefix))) {
        continue
      }
      if (droppedPattern.test(key)) {
        continue
      }
      result[key] = value
    }
    return result
  }

  /**
   * Remove the Synology @eaDir directories from the plugin folder
   */
  private async removeSynologyMetadata() {
    if (!this.configService.customPluginPath) {
      return
    }

    const offendingPath = resolve(this.configService.customPluginPath, '@eaDir')

    // Synology DSM writes `@eaDir` metadata folders, and npm stops on one in node_modules. This check was the wrong
    // way round from 2020 to 2026 (it only "removed" the folder when there was none); fixed as decided by BP.
    try {
      if (await pathExists(offendingPath)) {
        await remove(offendingPath)
      }
    } catch (e) {
      this.logger.error(`Failed to remove ${offendingPath} as ${e.message}.`)
    }
  }

  /**
   * Clean the npm cache
   * npm cache clean --force
   */
  private async cleanNpmCache() {
    const command: string[] = [
      ...this.npm,
      'cache',
      'clean',
      '--force',
    ]

    if (this.configService.ui.sudo) {
      command.unshift('sudo', '-E', '-n')
    }

    return new Promise((res) => {
      // Array form: this.npm[0] is derived from env vars on Windows, so
      // shell-mode spawn would let any metacharacters in it be interpreted.
      // Node 20+ throws EINVAL synchronously when spawning a .cmd/.bat
      // without shell:true (CVE-2024-27980), and cache clean is
      // best-effort, so swallow either failure mode and continue.
      let child: ReturnType<typeof spawn>
      try {
        child = spawn(command[0], command.slice(1))
      } catch (e) {
        this.logger.warn(`Skipped npm cache clean as ${e.message}.`)
        res(null)
        return
      }

      child.on('exit', (code) => {
        this.logger.log(`Executed npm cache clear command with exit code ${code}.`)
        res(null)
      })

      child.on('error', () => {
        res(null)
      })
    })
  }

  /**
   * Loads the list of plugins from GitHub
   * This is the result of the checks, plugin icons, hidden plugins and more
   */
  private async loadPluginList() {
    clearTimeout(this.pluginListRetryTimeout)
    try {
      const pluginList: PluginListData = (
        await firstValueFrom(this.httpService.get(this.pluginListFile, {
          httpsAgent: null,
        }))
      )
      const pluginListData = pluginList.data

      // Populate locals first, then swap the service fields over in one
      // synchronous block. Clearing the fields up front and pushing into
      // them in-place would let any concurrent reader observe the cache
      // mid-rebuild (the windows are narrow but real on reload paths
      // that fan out to several callers).
      const pluginChecks: Record<string, PluginChecks> = {}
      const pluginNumbers: typeof this.pluginNumbers = {}
      const teamPlugins: string[] = []
      const pluginIcons: Record<string, string> = {}
      const hiddenPlugins: string[] = []
      const hiddenScopes: string[] = []
      const unmaintainedPlugins: string[] = []
      const pluginAuthors: Record<string, string> = {}
      const pluginNames: Record<string, string> = {}
      const pluginChangelogs: Record<string, string> = {}
      const newScopePlugins: Record<string, PluginListNewScopeItem> = {}
      const scopedPluginNames: string[] = []

      Object.keys(pluginListData).forEach((key) => {
        if (key.startsWith('@homebridge-plugins/')) {
          scopedPluginNames.push(key)
        }
        const plugin: PluginListItem = pluginListData[key]
        if (plugin.i) {
          pluginIcons[key] = `icons/${plugin.i}.png`
        }
        if (plugin.h) {
          if (key.endsWith('/')) {
            hiddenScopes.push(key)
          } else {
            hiddenPlugins.push(key)
          }
        }
        if (plugin.care === 'team') {
          teamPlugins.push(key)
        }
        if (plugin.care === 'needs-maintainer') {
          unmaintainedPlugins.push(key)
        }
        if (plugin.a) {
          pluginAuthors[key] = plugin.a
        }
        if (plugin.n) {
          pluginNames[key] = plugin.n
        }
        if (plugin.s) {
          newScopePlugins[key] = plugin.s
        }
        const { open, wait, version, checked, hold, reviewed, forkOf, forkNote, list } = plugin
        if (open || reviewed) {
          pluginChecks[key] = {
            open,
            wait,
            version,
            checked,
            hold,
            reviewed,
            forkOf,
            forkNote,
            list,
          }
        }
        const { stars, downloads, bundleWeek } = plugin
        pluginNumbers[key] = { stars, downloads, bundleWeek }
        if (plugin.c) {
          pluginChangelogs[key] = plugin.c
        }
      })

      this.pluginChecks = pluginChecks
      this.pluginNumbers = pluginNumbers
      this.teamPlugins = teamPlugins
      this.pluginIcons = pluginIcons
      this.hiddenPlugins = hiddenPlugins
      this.hiddenScopes = hiddenScopes
      this.unmaintainedPlugins = unmaintainedPlugins
      this.pluginAuthors = pluginAuthors
      this.pluginNames = pluginNames
      this.pluginChangelogs = pluginChangelogs
      this.newScopePlugins = newScopePlugins
      this.scopedPluginNames = scopedPluginNames
    } catch (e) {
      // Try again in 60 seconds
      this.pluginListRetryTimeout = setTimeout(() => this.loadPluginList(), 60000)
      this.logger.debug(`Could not obtain plugin list from plugins repo as ${e.message}.`)
    }
  }

  private sanitizeCspDomains(domains: unknown): string[] {
    if (!Array.isArray(domains)) {
      return []
    }
    // Only allow https://<domain>.<tld> style domains, no paths or query strings
    const RE_VALID_CSP_DOMAIN = /^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i
    return domains
      .filter((d): d is string => {
        if (typeof d !== 'string') {
          return false
        }
        if (Buffer.byteLength(d, 'utf8') > 256) {
          this.logger.error('Ignoring customUiCspDomains entry longer than 256 bytes.')
          return false
        }
        return RE_VALID_CSP_DOMAIN.test(d)
      })
      .slice(0, 10) // hard cap to stop a runaway/malicious schema
  }
}
