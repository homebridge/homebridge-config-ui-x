import type {
  GitHubRelease,
  INpmRegistryModule,
  SkippedReleases,
} from './plugins.interfaces.js'

import { readFile } from 'node:fs/promises'
import {
  resolve,
} from 'node:path'

import { HttpService } from '@nestjs/axios'
import { Inject, Injectable, NotFoundException } from '@nestjs/common'
import { pathExists } from 'fs-extra/esm'
import { firstValueFrom } from 'rxjs'
import { coerce, compare, gt, lt, prerelease, rcompare, valid } from 'semver'

import {
  RE_ENCODED_AT,
  RE_PRERELEASE_TYPE,
} from '../../core/regex.constants.js'
import { PluginsService } from './plugins.service.js'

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

/**
 * The release notes and the changelog of a plugin, for the update window.
 */
@Injectable()
export class PluginsReleaseNotesService {
  constructor(
    @Inject(HttpService) private readonly httpService: HttpService,
    @Inject(PluginsService) private readonly pluginsService: PluginsService,
  ) {}

  /**
   * Returns the changelog from the npm package for a plugin
   * @param pluginName
   */
  public async getPluginChangeLog(pluginName: string) {
    const installedPlugins = await this.pluginsService.getInstalledPlugins()
    const plugin = installedPlugins.find(x => x.name === pluginName)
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
        const installedPlugins = await this.pluginsService.getInstalledPlugins()
        const plugin = installedPlugins.find(x => x.name === pluginName)
        if (!plugin) {
          throw new NotFoundException()
        }

        // The release and changelog are read from the plugin's GitHub repository, worked out from its homepage,
        // or from its bugs link for a plugin with a custom homepage.
        const github = this.pluginsService.findGitHubRepo([plugin.links?.homepage, plugin.links?.bugs])
        if (!github) {
          throw new NotFoundException()
        }

        // The plugin may have a custom changelog path from pluginChangelogs[pkg.package.name]
        const changelogPaths = this.pluginsService.pluginChangelogs[pluginName]
          ? [this.pluginsService.pluginChangelogs[pluginName]]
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
}
