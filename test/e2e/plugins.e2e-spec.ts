import type { NestFastifyApplication } from '@nestjs/platform-fastify'
import type { TestingModule } from '@nestjs/testing'

import type { HomebridgePlugin, InstalledPlugin, PluginChecks, PluginListItem } from '../../src/modules/plugins/plugins.interfaces.js'

import * as childProcess from 'node:child_process'
import { EventEmitter } from 'node:events'
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve, sep } from 'node:path'
import process from 'node:process'

import { HttpService } from '@nestjs/axios'
import { ValidationPipe } from '@nestjs/common'
import { FastifyAdapter } from '@nestjs/platform-fastify'
import { Test } from '@nestjs/testing'
import { plainToInstance } from 'class-transformer'
import { validate } from 'class-validator'
import { copy, pathExists, readJson, remove } from 'fs-extra'
import { of, throwError } from 'rxjs'
import { gt as semverGt } from 'semver'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { AuthModule } from '../../src/core/auth/auth.module.js'
import { uiBasePath } from '../../src/core/base-path.js'
import { ConfigService } from '../../src/core/config/config.service.js'
import { HomebridgeIpcService } from '../../src/core/homebridge-ipc/homebridge-ipc.service.js'
import { ChildBridgesService } from '../../src/modules/child-bridges/child-bridges.service.js'
import { findCmdUnsafeArgument, PluginsNpmService } from '../../src/modules/plugins/plugins-npm.service.js'
import { PluginsReleaseNotesService } from '../../src/modules/plugins/plugins-release-notes.service.js'
import { HomebridgeUpdateActionDto } from '../../src/modules/plugins/plugins.dto.js'
import { PluginsModule } from '../../src/modules/plugins/plugins.module.js'
import { latestStableInSameMajor, PluginsService } from '../../src/modules/plugins/plugins.service.js'
import { testConfigPath, testStoragePath } from '../env.js'

vi.mock('node:child_process', async () => {
  const actual = await vi.importActual<typeof import('node:child_process')>('node:child_process')
  return {
    ...actual,
    spawn: vi.fn(actual.spawn),
  }
})

describe('PluginController (e2e)', () => {
  let app: NestFastifyApplication
  let httpService: HttpService
  let pluginsService: PluginsService
  let pluginsNpmService: PluginsNpmService
  let homebridgeIpcService: HomebridgeIpcService
  let childBridgesService: ChildBridgesService

  let authFilePath: string
  let secretsFilePath: string
  let pluginsPath: string
  let authorization: string

  // ⚠️ Two tests below POST /plugins/update/homebridge-config-ui-x, which is
  // the path that schedules the UI's own restart - a real SIGTERM to this
  // process five seconds later. The test that arms it passes and moves on, so
  // the signal lands mid-suite and kills the whole vitest worker, blamed on
  // whichever unrelated test happened to be running. Held for the lifetime of
  // this file rather than per-test, because the fuse outlives the test that lit
  // it.
  let exitSpy: ReturnType<typeof vi.spyOn>
  let killSpy: ReturnType<typeof vi.spyOn>

  beforeAll(async () => {
    exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never)
    killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true)
    process.env.UIX_BASE_PATH = resolve(__dirname, '../../')
    process.env.UIX_STORAGE_PATH = resolve(__dirname, '../', '.homebridge')
    process.env.UIX_CONFIG_PATH = resolve(process.env.UIX_STORAGE_PATH, 'config.json')
    process.env.UIX_CUSTOM_PLUGIN_PATH = resolve(process.env.UIX_STORAGE_PATH, 'plugins/node_modules')

    authFilePath = resolve(process.env.UIX_STORAGE_PATH, 'auth.json')
    secretsFilePath = resolve(process.env.UIX_STORAGE_PATH, '.uix-secrets')
    pluginsPath = process.env.UIX_CUSTOM_PLUGIN_PATH

    // Setup test config
    await copy(resolve(__dirname, '../mocks', 'config.json'), process.env.UIX_CONFIG_PATH)

    // Setup test auth file
    await copy(resolve(__dirname, '../mocks', 'auth.json'), authFilePath)
    await copy(resolve(__dirname, '../mocks', '.uix-secrets'), secretsFilePath)

    await remove(pluginsPath)
    await copy(resolve(__dirname, '../mocks', 'plugins'), pluginsPath)

    // create httpService instance
    httpService = new HttpService()

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [PluginsModule, AuthModule],
    }).overrideProvider(HttpService).useValue(httpService).compile()

    app = moduleFixture.createNestApplication<NestFastifyApplication>(new FastifyAdapter())

    app.useGlobalPipes(new ValidationPipe({
      whitelist: true,
      skipMissingProperties: true,
    }))

    await app.init()
    await app.getHttpAdapter().getInstance().ready()

    // Get service instances for testing
    pluginsService = app.get<PluginsService>(PluginsService)
    pluginsNpmService = app.get(PluginsNpmService)
    homebridgeIpcService = app.get<HomebridgeIpcService>(HomebridgeIpcService)
    childBridgesService = app.get<ChildBridgesService>(ChildBridgesService)

    // Isolate plugin discovery to the test plugin path only
    ;(pluginsService as any)._paths = [pluginsPath]
  })

  beforeEach(async () => {
    vi.resetAllMocks()

    // Get auth token before each test
    authorization = `bearer ${(await app.inject({
      method: 'POST',
      path: '/auth/login',
      payload: {
        username: 'admin',
        password: 'admin',
      },
    })).json().access_token}`
  })

  it('sanitises the npm-spawn env so plugin postinstall scripts cannot read secret-shaped keys', () => {
    const sanitized = (pluginsNpmService as any).sanitizeNpmEnv({
      PATH: '/usr/bin',
      HOME: '/home/me',
      LANG: 'en_GB.UTF-8',
      USER: 'pi',
      AWS_ACCESS_KEY_ID: 'AKIA...',
      AWS_SECRET_ACCESS_KEY: 'sekret',
      AZURE_CLIENT_SECRET: 'shh',
      GOOGLE_APPLICATION_CREDENTIALS: '/tmp/key.json',
      GITHUB_TOKEN: 'gh_xxx',
      GH_TOKEN: 'gh_xxx',
      NPM_TOKEN: 'npm_xxx',
      MY_CUSTOM_PASSWORD: 'hunter2',
      DB_PASSWD: 'hunter2',
      SOMETHING_SECRET: 'shh',
      A_PRIVATE_KEY: '-----BEGIN-----',
      HOMEBRIDGE_CONFIG_UI_PORT: '8581',
      UIX_STORAGE_PATH: '/var/lib/homebridge',
      npm_config_loglevel: 'error',
    })

    // Boring system + UI/homebridge wiring must pass through.
    expect(sanitized.PATH).toBe('/usr/bin')
    expect(sanitized.HOME).toBe('/home/me')
    expect(sanitized.LANG).toBe('en_GB.UTF-8')
    expect(sanitized.USER).toBe('pi')
    expect(sanitized.HOMEBRIDGE_CONFIG_UI_PORT).toBe('8581')
    expect(sanitized.UIX_STORAGE_PATH).toBe('/var/lib/homebridge')
    expect(sanitized.npm_config_loglevel).toBe('error')

    // Cloud creds and CI tokens are stripped wholesale.
    expect(sanitized.AWS_ACCESS_KEY_ID).toBeUndefined()
    expect(sanitized.AWS_SECRET_ACCESS_KEY).toBeUndefined()
    expect(sanitized.AZURE_CLIENT_SECRET).toBeUndefined()
    expect(sanitized.GOOGLE_APPLICATION_CREDENTIALS).toBeUndefined()
    expect(sanitized.GITHUB_TOKEN).toBeUndefined()
    expect(sanitized.GH_TOKEN).toBeUndefined()
    expect(sanitized.NPM_TOKEN).toBeUndefined()

    // Generic secret-shaped keys are stripped by pattern.
    expect(sanitized.MY_CUSTOM_PASSWORD).toBeUndefined()
    expect(sanitized.DB_PASSWD).toBeUndefined()
    expect(sanitized.SOMETHING_SECRET).toBeUndefined()
    expect(sanitized.A_PRIVATE_KEY).toBeUndefined()
  })

  it('GET /plugins', async () => {
    const res = await app.inject({
      method: 'GET',
      path: '/plugins',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().length).toBeGreaterThan(0)

    const mockPlugin: HomebridgePlugin = res.json().find(x => x.name === 'homebridge-mock-plugin')

    expect(mockPlugin).toBeTruthy()
    expect(mockPlugin.settingsSchema).toBe(true)
    expect(mockPlugin.private).toBe(true)
    expect(mockPlugin.publicPackage).toBe(false)
  })

  /** A plugin as the npm registry gives it for `https://registry.npmjs.org/<name>` */
  const npmPackage = (name: string) => ({
    'name': name,
    'description': `The ${name} plugin`,
    'keywords': ['homebridge-plugin'],
    'dist-tags': { latest: '1.1.0' },
    'versions': {
      '1.0.0': { name, version: '1.0.0' },
      '1.1.0': {
        name,
        version: '1.1.0',
        engines: { homebridge: '^1.8.0 || ^2.0.0' },
      },
    },
    'time': { modified: '2026-01-01T00:00:00.000Z' },
    'maintainers': [
      { name: 'someone' },
    ],
  })

  /**
   * Stands in for the npm registry, for one test. The tests must not use the network (see
   * test/no-network.setup.ts): the real results change from day to day, and npm can be slow or down.
   * @param packages - the packages that exist, by name
   * @param found - what a search finds, whatever is searched for: names and descriptions
   */
  const fakeNpm = (packages: Record<string, object>, found: Record<string, string> = {}) => {
    const get = vi.spyOn(httpService, 'get').mockImplementation(((url: string) => {
      if (url.startsWith('https://registry.npmjs.org/-/v1/search')) {
        return of({
          data: {
            objects: Object.entries(found).map(([name, description]) => ({
              package: {
                name,
                description,
                keywords: ['homebridge-plugin'],
                version: '1.0.0',
                date: '2026-01-01T00:00:00.000Z',
                links: {},
              },
            })),
          },
        })
      }
      const name = decodeURIComponent(url.replace('https://registry.npmjs.org/', ''))
      return name in packages
        ? of({ data: packages[name] })
        : throwError(() => Object.assign(new Error('Not found'), {
            response: { status: 404 },
          }))
    }) as any)
    onTestFinished(() => get.mockRestore())
  }

  /** Sets which plugins the plugin list hides from a search, for one test. */
  const hidePlugins = (names: string[]) => {
    const before = (pluginsService as any).hiddenPlugins
    ;(pluginsService as any).hiddenPlugins = names
    onTestFinished(() => {
      ;(pluginsService as any).hiddenPlugins = before
    })
  }

  it('GET /plugins/search/:query (keyword)', async () => {
    fakeNpm({}, {
      'homebridge-gsh': 'Google Smart Home',
      'homebridge-google-nest': 'Google Nest thermostats',
    })

    const res = await app.inject({
      method: 'GET',
      path: '/plugins/search/google',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().map(x => x.name).sort()).toEqual(['homebridge-google-nest', 'homebridge-gsh'])
    expect(res.json()[0]).toHaveProperty('lastUpdated')
    expect(res.json()[0]).toHaveProperty('private')
  })

  it('GET /plugins/search/:query (keyword) - #2290', async () => {
    fakeNpm({}, {
      'homebridge-alexa-smarthome': 'Exposes Alexa devices to HomeKit',
    })

    const res = await app.inject({
      method: 'GET',
      path: '/plugins/search/alexa',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().length).toBeGreaterThan(0)
    expect(res.json().find(x => x.name === 'homebridge-alexa-smarthome')).toBeTruthy()
    expect(res.json()[0]).toHaveProperty('lastUpdated')
    expect(res.json()[0].private).toBe(false)
  })

  it('GET /plugins/search/:query (exact plugin name)', async () => {
    fakeNpm({
      'homebridge-daikin-esp8266': npmPackage('homebridge-daikin-esp8266'),
    })

    const res = await app.inject({
      method: 'GET',
      path: '/plugins/search/homebridge-daikin-esp8266',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toHaveLength(1)
    expect(res.json().find(x => x.name === 'homebridge-daikin-esp8266')).toBeTruthy()
    expect(res.json()[0]).toHaveProperty('lastUpdated')
    expect(res.json()[0]).toHaveProperty('private')
    expect(res.json()[0].private).toBe(false)
  })

  it('GET /plugins/search/:query (exact plugin name - @scoped)', async () => {
    fakeNpm({
      '@oznu/homebridge-esp8266-garage-door': npmPackage('@oznu/homebridge-esp8266-garage-door'),
    })

    const res = await app.inject({
      method: 'GET',
      path: `/plugins/search/${encodeURIComponent('@oznu/homebridge-esp8266-garage-door')}`,
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toHaveLength(1)
    expect(res.json().find(x => x.name === '@oznu/homebridge-esp8266-garage-door')).toBeTruthy()
    expect(res.json()[0]).toHaveProperty('lastUpdated')
    expect(res.json()[0]).toHaveProperty('private')
    expect(res.json()[0].private).toBe(false)
  })

  /** Sets what the plugin list says about the stars and downloads of plugins, for one test. */
  const setNumbers = (numbers: Record<string, Pick<PluginListItem, 'stars' | 'downloads' | 'bundleWeek'>>) => {
    const before = (pluginsService as any).pluginNumbers
    ;(pluginsService as any).pluginNumbers = numbers
    onTestFinished(() => {
      ;(pluginsService as any).pluginNumbers = before
    })
  }

  describe('GET /plugins/lookup/:plugin-name/downloads', () => {
    const getDownloads = (name: string) => app.inject({
      method: 'GET',
      path: `/plugins/lookup/${encodeURIComponent(name)}/downloads`,
      headers: { authorization },
    })

    it('gives the downloads of the last week, and asks npm once', async () => {
      const get = vi.spyOn(httpService, 'get').mockReturnValue(of({
        data: { downloads: 2818 },
      }) as any)

      expect((await getDownloads('@scope/homebridge-downloads')).json()).toEqual({ downloads: 2818 })
      expect((await getDownloads('@scope/homebridge-downloads')).json()).toEqual({ downloads: 2818 })

      expect(get).toHaveBeenCalledTimes(1)
      expect(get.mock.calls[0][0]).toBe('https://api.npmjs.org/downloads/point/last-week/@scope%2Fhomebridge-downloads')
      get.mockRestore()
    })

    it('adds the downloads of the bundles, as npm does not see them', async () => {
      const get = vi.spyOn(httpService, 'get').mockReturnValue(of({
        data: { downloads: 2818 },
      }) as any)
      setNumbers({
        'homebridge-bundled': { bundleWeek: 1000 },
      })

      expect((await getDownloads('homebridge-bundled')).json()).toEqual({ downloads: 3818 })
      expect((await getDownloads('homebridge-bundled')).json()).toEqual({ downloads: 3818 })
      get.mockRestore()
    })

    it('gives no number when npm does not answer', async () => {
      const get = vi.spyOn(httpService, 'get').mockReturnValue(throwError(() => new Error('No network')))

      const res = await getDownloads('homebridge-no-downloads')

      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({ downloads: null })
      get.mockRestore()
    })
  })

  it('GET /plugins/search/:query (blacklisted - exact plugin name)', async () => {
    // The package exists, and a search finds it too: only the plugin list keeps it out of the results
    hidePlugins(['homebridge-config-ui-rdp'])
    fakeNpm({
      'homebridge-config-ui-rdp': npmPackage('homebridge-config-ui-rdp'),
    }, {
      'homebridge-config-ui-rdp': 'Remote desktop for the Homebridge UI',
    })

    const res = await app.inject({
      method: 'GET',
      path: '/plugins/search/homebridge-config-ui-rdp',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual([])
  })

  it('GET /plugins/search/:query (blacklisted - search query)', async () => {
    hidePlugins(['homebridge-config-ui-rdp'])
    fakeNpm({}, {
      'homebridge-config-ui-rdp': 'Remote desktop for the Homebridge UI',
      'homebridge-ui-lights': 'Lights with a UI',
    })

    const res = await app.inject({
      method: 'GET',
      path: `/plugins/search/${encodeURIComponent('ui')}`,
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().map(x => x.name)).toEqual(['homebridge-ui-lights'])
  })

  describe('GET /plugins/search/:query (matching)', () => {
    const searchHit = (name: string, description: string, keywords: string[] = ['homebridge-plugin']) => ({
      package: {
        name,
        description,
        keywords,
        version: '1.0.0',
        date: '2026-01-01T00:00:00.000Z',
        links: {},
      },
    })

    type SearchHits = ReturnType<typeof searchHit>[]

    const mockNpm = (hits: SearchHits, published: Record<string, object> = {}, exactKeywords: Record<string, SearchHits | Error> = {}) => {
      vi.spyOn(httpService, 'get').mockImplementation(((url: string) => {
        if (url.startsWith('https://registry.npmjs.org/-/v1/search')) {
          const text = new URL(url).searchParams.get('text') ?? ''
          const keyword = /^keywords:homebridge-plugin,([\w-]+) not:deprecated$/.exec(text)?.[1]
          const objects = keyword
            ? exactKeywords[keyword] ?? []
            : hits
          if (objects instanceof Error) {
            return throwError(() => objects)
          }
          return of({
            data: { objects },
          })
        }
        const name = decodeURIComponent(url.replace('https://registry.npmjs.org/', ''))
        return name in published
          ? of({ data: published[name] })
          : throwError(() => Object.assign(new Error('Not found'), {
              response: { status: 404 },
            }))
      }) as any)
    }

    const search = async (query: string): Promise<string[]> => {
      const res = await app.inject({
        method: 'GET',
        path: `/plugins/search/${encodeURIComponent(query)}`,
        headers: {
          authorization,
        },
      })
      expect(res.statusCode).toBe(200)
      return res.json().map((x: HomebridgePlugin) => x.name)
    }

    let scopedPluginNames: string[]
    let pluginChecks: Record<string, PluginChecks>

    beforeEach(() => {
      vi.spyOn(pluginsService, 'getInstalledPlugins').mockImplementation(async () => {
        ;(pluginsService as any).installedPlugins = []
        return []
      })
      scopedPluginNames = (pluginsService as any).scopedPluginNames
      ;(pluginsService as any).scopedPluginNames = []
      // The real results change every day, and the order of the search uses them
      pluginChecks = (pluginsService as any).pluginChecks
      ;(pluginsService as any).pluginChecks = {}
    })

    afterEach(() => {
      vi.mocked(httpService.get).mockRestore()
      vi.mocked(pluginsService.getInstalledPlugins).mockRestore()
      ;(pluginsService as any).installedPlugins = null
      ;(pluginsService as any).scopedPluginNames = scopedPluginNames
      ;(pluginsService as any).pluginChecks = pluginChecks
    })

    it('answers a search for a scope on its own, a name with no package part', async () => {
      // `@homebridge-plugins` looked like a scoped plugin name, and reading its missing package part threw (a 500).
      // It is now a search like any other: `search` checks for the 200, and a scope is not a word of any name
      mockNpm([
        searchHit('@homebridge-plugins/homebridge-tado', 'Tado thermostats'),
        searchHit('homebridge-ring', 'Ring doorbells and cameras'),
      ])

      expect(await search('@homebridge-plugins')).toEqual([])
      expect(await search('@homebridge-plugins tado')).toEqual(['@homebridge-plugins/homebridge-tado'])
    })

    it('does not match inside a word', async () => {
      mockNpm([
        searchHit('homebridge-appliance-monitor', 'Appliance monitoring and spring cleaning'),
        searchHit('homebridge-ring', 'Ring doorbells and cameras'),
      ])

      expect(await search('ring')).toEqual(['homebridge-ring'])
    })

    it('matches the start of a word, so partial words still find their plugins', async () => {
      mockNpm([
        searchHit('homebridge-camera-ffmpeg', 'FFmpeg camera streaming'),
        searchHit('homebridge-smart-lights', 'Smart bulbs', ['homebridge-plugin', 'lights']),
        searchHit('homebridge-hue-lighting', 'Hue scenes', ['homebridge-plugin', 'lighting']),
        searchHit('homebridge-philips-hue', 'Philips Hue bridge', ['homebridge-plugin', 'philips']),
        searchHit('homebridge-appliance-monitor', 'Appliance monitoring and spring cleaning'),
      ])

      expect(await search('cam')).toEqual(['homebridge-camera-ffmpeg'])
      expect((await search('light')).sort()).toEqual(['homebridge-hue-lighting', 'homebridge-smart-lights'])
      expect(await search('philip')).toEqual(['homebridge-philips-hue'])
      expect(await search('ring')).toEqual([])
    })

    it('requires every search word to match', async () => {
      mockNpm([
        searchHit('homebridge-philips-lights', 'Philips lights', ['homebridge-plugin', 'philips']),
        searchHit('homebridge-hue', 'Hue bridge', ['homebridge-plugin', 'hue']),
        searchHit('homebridge-hue-sync', 'Philips Hue sync box', ['homebridge-plugin', 'philips', 'hue']),
      ])

      expect(await search('philips hue')).toEqual(['homebridge-hue', 'homebridge-hue-sync'])
    })

    it.each(['BQ16', 'BE9400'])('finds an exact npm keyword missing from the text results (%s)', async (model) => {
      mockNpm([], {}, {
        [model.toLowerCase()]: [
          searchHit('homebridge-asus-status', 'ASUS router status', ['homebridge-plugin', 'bq16', 'be9400']),
        ],
      })

      expect(await search(model)).toEqual(['homebridge-asus-status'])
    })

    it('merges exact keywords with text results without duplicates', async () => {
      const shared = searchHit('homebridge-router-status', 'Router status', ['homebridge-plugin', 'asus'])
      mockNpm([
        shared,
        searchHit('homebridge-router-helper', 'ASUS configuration helper'),
      ], {}, {
        asus: [
          shared,
          searchHit('homebridge-asus-status', 'ASUS router status', ['homebridge-plugin', 'asus']),
        ],
      })

      expect((await search('asus')).sort()).toEqual(['homebridge-asus-status', 'homebridge-router-helper', 'homebridge-router-status'])
    })

    it('keeps the text results if the exact keyword lookup fails, and logs why at debug level', async () => {
      const debugSpy = vi.spyOn((pluginsService as any).logger, 'debug').mockImplementation(() => {})
      mockNpm([
        searchHit('homebridge-router-helper', 'ASUS configuration helper'),
      ], {}, {
        asus: new Error('Keyword search unavailable'),
      })

      expect(await search('asus')).toEqual(['homebridge-router-helper'])
      expect(debugSpy).toHaveBeenCalledWith('Failed to search the npm registry for the exact keyword asus as Keyword search unavailable.')
      debugSpy.mockRestore()
    })

    it('does not make the exact keyword request for a multi-word search', async () => {
      mockNpm([
        searchHit('homebridge-philips-hue', 'Philips Hue lights'),
      ])

      await search('philips hue')

      const isKeywordRequest = (url: string) => new URL(url).searchParams.get('text')?.startsWith('keywords:homebridge-plugin,')
      expect(vi.mocked(httpService.get).mock.calls.filter(([url]) => isKeywordRequest(url))).toEqual([])
    })

    it('shows the first maintainer as the author, not github actions for a trusted publish (#3146)', async () => {
      mockNpm([
        {
          package: {
            ...searchHit('homebridge-fhemgate', 'FHEM gateway').package,
            publisher: {
              username: 'GitHub Actions',
              email: 'npm-oidc-no-reply@github.com',
              trustedPublisher: { id: 'github' },
            },
            maintainers: [
              { username: 'bircni' },
            ],
          },
        } as ReturnType<typeof searchHit>,
        {
          package: {
            ...searchHit('homebridge-older', 'An older listing').package,
            publisher: { username: 'someone' },
          },
        } as ReturnType<typeof searchHit>,
      ])

      const res = await app.inject({
        method: 'GET',
        path: '/plugins/search/homebridge',
        headers: {
          authorization,
        },
      })

      expect(res.statusCode).toBe(200)
      const authors = Object.fromEntries(res.json().map((x: HomebridgePlugin) => [x.name, x.author]))
      expect(authors['homebridge-fhemgate']).toBe('bircni')
      // A listing without maintainers still falls back to the publisher
      expect(authors['homebridge-older']).toBe('someone')
    })

    describe('scoped plugins', () => {
      const published = (name: string) => ({
        name,
        'description': 'A plugin',
        'keywords': ['homebridge-plugin'],
        'dist-tags': { latest: '1.0.0' },
        'time': { modified: '2026-01-02T00:00:00.000Z' },
      })

      it('looks up the scoped plugin by its own name when it was renamed', async () => {
        const scoped = '@homebridge-plugins/homebridge-ecovacs'
        const before = (pluginsService as any).newScopePlugins
        ;(pluginsService as any).newScopePlugins = {
          'homebridge-deebot': { from: 'homebridge-deebot', to: scoped, switch: '7.0.0' },
        }
        mockNpm([], {
          [scoped]: published(scoped),
        })
        try {
          expect(await search('homebridge-deebot')).toEqual([scoped])
        } finally {
          ;(pluginsService as any).newScopePlugins = before
        }
      })

      it('only marks a plugin as scoped when it is on the plugin list', async () => {
        const listed = '@homebridge-plugins/homebridge-listed'
        const unlisted = '@homebridge-plugins/homebridge-unlisted'
        const before = (pluginsService as any).teamPlugins
        ;(pluginsService as any).teamPlugins = [listed]
        onTestFinished(() => {
          ;(pluginsService as any).teamPlugins = before
        })
        mockNpm([
          searchHit(unlisted, 'Test lights'),
          searchHit(listed, 'Test lights'),
        ], {
          [listed]: published(listed),
          [unlisted]: published(unlisted),
        })

        const scopedFlags = async (query: string) => {
          const res = await app.inject({
            method: 'GET',
            path: `/plugins/search/${encodeURIComponent(query)}`,
            headers: { authorization },
          })
          return res.json().map((x: HomebridgePlugin) => [x.name, x.isHbScoped])
        }

        // From the npm search, in the order of npm, then from the lookup of one exact name
        expect(await scopedFlags('lights')).toEqual([
          [unlisted, false],
          [listed, true],
        ])
        expect(await scopedFlags(listed)).toEqual([
          [listed, true],
        ])
        expect(await scopedFlags(unlisted)).toEqual([
          [unlisted, false],
        ])

        // An installed plugin
        const installed = await (pluginsService as any).parsePackageJson({ name: unlisted, version: '1.0.0' }, pluginsPath)
        expect(installed.isHbScoped).toBe(false)
      })
    })

    describe('the numbers to sort by', () => {
      it('gives the numbers from the plugin list, and the downloads that npm sends with the results', async () => {
        setNumbers({
          'homebridge-a-known': { stars: 595, downloads: 255939, bundleWeek: 1000 },
        })
        mockNpm([
          {
            ...searchHit('homebridge-a-known', 'Test lamps'),
            downloads: { weekly: 2818, monthly: 9000 },
          } as any,
          searchHit('homebridge-b-unknown', 'Test lamps'),
        ])

        const res = await app.inject({
          method: 'GET',
          path: '/plugins/search/lamps',
          headers: { authorization },
        })
        const [known, unknown] = res.json()
        expect(known).toMatchObject({ stars: 595, weeklyDownloads: 3818, totalDownloads: 255939 })
        expect(unknown).not.toHaveProperty('stars')
        expect(unknown).not.toHaveProperty('totalDownloads')
        expect(unknown).not.toHaveProperty('weeklyDownloads')
      })

      it('sends all results, so that the page can sort them before it shows the first ones', async () => {
        mockNpm(Array.from({ length: 45 }, (_, i) => searchHit(`homebridge-lamp-${i}`, 'Test lamps')))

        expect(await search('lamps')).toHaveLength(45)
      })
    })

    describe('order', () => {
      const setChecks = (checks: Record<string, PluginChecks>) => {
        const before = (pluginsService as any).pluginChecks
        ;(pluginsService as any).pluginChecks = checks
        onTestFinished(() => {
          ;(pluginsService as any).pluginChecks = before
        })
      }
      const checked = (...open: string[]) => ({ version: '1.0.0', open })

      it('puts certified plugins first, then the others of the program, and a serious problem last', async () => {
        setChecks({
          'homebridge-a-held': {
            ...checked('on-hold'),
            hold: 'Broken',
          },
          'homebridge-b-archived': checked('not-archived'),
          'homebridge-d-small': checked('licence'),
          'homebridge-e-waiting': checked('first-check'),
          'homebridge-f-certified': checked(),
        })
        mockNpm([
          'homebridge-a-held',
          'homebridge-b-archived',
          'homebridge-c-unknown',
          'homebridge-d-small',
          'homebridge-e-waiting',
          'homebridge-f-certified',
        ].map(name => searchHit(name, 'Test lamps')))

        expect(await search('lamps')).toEqual([
          'homebridge-f-certified',
          'homebridge-d-small',
          'homebridge-e-waiting',
          'homebridge-c-unknown',
          'homebridge-a-held',
          'homebridge-b-archived',
        ])
      })

      it('puts a plugin with no release in two years after the others, and then keeps the order of npm', async () => {
        setChecks({})
        const old = searchHit('homebridge-a-old', 'Test lamps')
        old.package.date = '2020-01-01T00:00:00.000Z'
        const lately = (name: string) => {
          const hit = searchHit(name, 'Test lamps')
          hit.package.date = new Date().toISOString()
          return hit
        }
        const older = lately('homebridge-z-first')
        older.package.date = new Date(Date.now() - 300 * 24 * 60 * 60 * 1000).toISOString()
        mockNpm([
          old,
          older,
          lately('homebridge-b-second'),
        ])

        expect(await search('lamps')).toEqual(['homebridge-z-first', 'homebridge-b-second', 'homebridge-a-old'])
      })

      it('puts a fork right after the plugin it was made from, unless the fork is better', async () => {
        const fork = { forkOf: 'homebridge-original' }
        const hits = ['homebridge-fork', 'homebridge-original', 'homebridge-third'].map(name => searchHit(name, 'Test lamps'))
        setChecks({ 'homebridge-fork': fork })
        mockNpm(hits)
        expect(await search('lamps')).toEqual(['homebridge-original', 'homebridge-fork', 'homebridge-third'])

        ;(pluginsService as any).pluginChecks = {
          'homebridge-fork': {
            ...fork,
            ...checked(),
          },
        }
        expect(await search('lamps')).toEqual(['homebridge-fork', 'homebridge-original', 'homebridge-third'])
      })

      it('puts a match in the name or keywords before one in the description, whatever the checks say', async () => {
        setChecks({
          'homebridge-smart-bulbs': checked(),
        })
        mockNpm([
          searchHit('homebridge-smart-bulbs', 'Bulbs, also from Hue'),
          searchHit('homebridge-hue', 'Philips bridge'),
        ])

        expect(await search('hue')).toEqual(['homebridge-hue', 'homebridge-smart-bulbs'])
      })

      it('puts a plugin that passed before one that only has a closer name', async () => {
        setChecks({
          'homebridge-tuya-plus': checked(),
        })
        mockNpm([
          searchHit('@someone/homebridge-tuya', 'Tuya'),
          searchHit('homebridge-tuya-plus', 'Tuya'),
          searchHit('homebridge-tuya', 'Tuya'),
        ])

        expect(await search('tuya')).toEqual(['homebridge-tuya-plus', '@someone/homebridge-tuya', 'homebridge-tuya'])
      })
    })

    describe('the plugin list', () => {
      const listFields = [
        'pluginIcons',
        'pluginChecks',
        'teamPlugins',
        'hiddenPlugins',
        'hiddenScopes',
        'unmaintainedPlugins',
        'pluginAuthors',
        'pluginNames',
        'pluginChangelogs',
        'newScopePlugins',
        'scopedPluginNames',
      ]
      const readInstalled = (name: string, pkgJson = {}) => (pluginsService as any).parsePackageJson({
        name,
        version: '1.0.0',
        funding: 'https://example.com/donate',
        ...pkgJson,
      }, pluginsPath)

      it('gives each plugin its result, and a donation link only when it is certified or was reviewed', async () => {
        const before = Object.fromEntries(listFields.map(x => [x, (pluginsService as any)[x]]))
        onTestFinished(() => {
          Object.assign(pluginsService as any, before)
        })
        const waits = {
          open: ['code-review', 'licence'],
          wait: ['code-review'],
          version: '2.5.0',
          checked: '2026-12-24',
          list: { open: 'fix', review: 'wait' },
          forkOf: 'homebridge-original',
          forkNote: 'Adds fans',
        }
        const get = vi.spyOn(httpService, 'get').mockReturnValue(of({
          data: {
            'homebridge-waits': { ...waits, stars: 5 },
            'homebridge-certified': {
              i: 'homebridge-certified',
              open: [],
              version: '1.0.0',
              checked: '2026-12-24',
            },
            'homebridge-reviewed': { reviewed: '2021-02-14', care: 'needs-maintainer' },
            '@homebridge-plugins/homebridge-team': { care: 'team' },
          },
        }) as any)

        await (pluginsService as any).loadPluginList()

        expect(get.mock.calls[0][0]).toMatch(/\/assets\/plugins-v3\.min\.json$/)
        const waiting = await readInstalled('homebridge-waits')
        expect(waiting).toMatchObject({
          verifiedPlugin: false,
          checks: waits,
          stars: 5,
          funding: undefined,
        })
        const good = await readInstalled('homebridge-certified')
        expect(good).toMatchObject({
          verifiedPlugin: false,
          checks: { open: [] },
          funding: 'https://example.com/donate',
        })
        expect(good.icon).toMatch(/icons\/homebridge-certified\.png$/)
        expect(await readInstalled('homebridge-reviewed')).toMatchObject({
          verifiedPlugin: true,
          checks: { reviewed: '2021-02-14' },
          isUnmaintained: true,
          funding: 'https://example.com/donate',
        })
        expect(await readInstalled('@homebridge-plugins/homebridge-team')).toMatchObject({ isHbScoped: true, checks: undefined })
        expect((await readInstalled('homebridge-other')).checks).toBeUndefined()

        // A private package only shares the name and picture with the published plugin
        const local = await readInstalled('homebridge-certified', { private: true })
        expect(local).toMatchObject({ private: true, verifiedPlugin: false, icon: good.icon })
        expect(local.checks).toBeUndefined()
        expect(local.stars).toBeUndefined()
        expect(local.funding).toBeFalsy()
        expect((await readInstalled('homebridge-reviewed', { private: true })).verifiedPlugin).toBe(false)
      })

      it.each([
        ['a name', 'Jane Doe', 'Jane Doe'],
        ['a name with an email address and link', 'Jane Doe <jane@example.com> (https://example.com)', 'Jane Doe'],
        [
          'an object',
          { name: 'Jane Doe', email: 'jane@example.com' },
          'Jane Doe',
        ],
        ['only an email address', '<jane@example.com>', undefined],
        ['nothing', undefined, undefined],
      ])('reads the author of a private package from %s', async (_case, author, expected) => {
        mockNpm([])
        expect((await readInstalled('homebridge-local', { private: true, author })).author).toBe(expected)
      })
    })

    it('finds a package that npm search does not list by its name', async () => {
      mockNpm([], {
        'homebridge-newplug': {
          'name': 'homebridge-newplug',
          'description': 'A newly published plugin',
          'keywords': ['homebridge-plugin'],
          'dist-tags': { latest: '0.0.1' },
          'time': { modified: '2026-01-02T00:00:00.000Z' },
        },
      })

      expect(await search('newplug')).toEqual(['homebridge-newplug'])
    })

    it('links each author to their github page, else to their npm profile', async () => {
      const linkedHit = (name: string, links: Record<string, string>) => ({
        package: {
          ...searchHit(name, 'A plugin with an author to link to').package,
          links,
          maintainers: [
            { username: 'npm-user' },
          ],
        },
      }) as ReturnType<typeof searchHit>
      const pluginAuthors = (pluginsService as any).pluginAuthors
      ;(pluginsService as any).pluginAuthors = { 'homebridge-author-curated': 'curated-handle' }
      try {
        mockNpm([
          linkedHit('homebridge-author-curated', { repository: 'https://github.com/repo-owner/homebridge-author-curated' }),
          linkedHit('homebridge-author-repository', {
            repository: 'https://github.com/repo-owner/homebridge-author-repository',
            homepage: 'https://github.com/homepage-owner/homebridge-author-repository#readme',
            bugs: 'https://github.com/bugs-owner/homebridge-author-repository/issues',
          }),
          linkedHit('homebridge-author-homepage', {
            homepage: 'https://github.com/homepage-owner/homebridge-author-homepage#readme',
            bugs: 'https://github.com/bugs-owner/homebridge-author-homepage/issues',
          }),
          linkedHit('homebridge-author-bugs', {
            homepage: 'https://example.com/homebridge-author-bugs',
            bugs: 'https://github.com/bugs-owner/homebridge-author-bugs/issues',
          }),
          linkedHit('homebridge-author-npm', { homepage: 'https://example.com/homebridge-author-npm' }),
          searchHit('homebridge-author-none', 'A plugin with nobody to link to'),
        ])

        const res = await app.inject({
          method: 'GET',
          path: '/plugins/search/author',
          headers: {
            authorization,
          },
        })

        expect(res.statusCode).toBe(200)
        const plugins = Object.fromEntries(res.json().map((x: HomebridgePlugin) => [x.name, x]))
        // The curated author is a GitHub handle, so it comes before every URL.
        expect(plugins['homebridge-author-curated'].links.author).toBe('https://github.com/curated-handle')
        expect(plugins['homebridge-author-curated'].author).toBe('curated-handle')
        expect(plugins['homebridge-author-repository'].links.author).toBe('https://github.com/repo-owner')
        expect(plugins['homebridge-author-homepage'].links.author).toBe('https://github.com/homepage-owner')
        expect(plugins['homebridge-author-bugs'].links.author).toBe('https://github.com/bugs-owner')
        expect(plugins['homebridge-author-npm'].links.author).toBe('https://www.npmjs.com/~npm-user')
        expect(plugins['homebridge-author-npm'].author).toBe('npm-user')
        expect(plugins['homebridge-author-none'].links).not.toHaveProperty('author')
        // The links npm sends pass through beside the author link.
        expect(plugins['homebridge-author-repository'].links.repository).toBe('https://github.com/repo-owner/homebridge-author-repository')
      } finally {
        ;(pluginsService as any).pluginAuthors = pluginAuthors
      }
    })

    it('links the author of a package found by its name to the owner of its repository', async () => {
      mockNpm([], {
        'homebridge-author-lookup': {
          'name': 'homebridge-author-lookup',
          'description': 'A plugin looked up by its name',
          'keywords': ['homebridge-plugin'],
          'dist-tags': { latest: '1.0.0' },
          'time': { modified: '2026-01-02T00:00:00.000Z' },
          'maintainers': [
            { name: 'npm-user' },
          ],
          'repository': { type: 'git', url: 'git+https://github.com/repo-owner/homebridge-author-lookup.git' },
        },
      })

      const res = await app.inject({
        method: 'GET',
        path: '/plugins/search/homebridge-author-lookup',
        headers: {
          authorization,
        },
      })

      expect(res.statusCode).toBe(200)
      expect(res.json()[0].links.author).toBe('https://github.com/repo-owner')
      expect(res.json()[0].author).toBe('npm-user')
    })

    it('names and links the curated author of a package found by its name', async () => {
      const pluginAuthors = (pluginsService as any).pluginAuthors
      ;(pluginsService as any).pluginAuthors = { 'homebridge-author-lookup-curated': 'curated-handle' }
      try {
        mockNpm([], {
          'homebridge-author-lookup-curated': {
            'name': 'homebridge-author-lookup-curated',
            'description': 'A curated plugin looked up by its name',
            'keywords': ['homebridge-plugin'],
            'dist-tags': { latest: '1.0.0' },
            'time': { modified: '2026-01-02T00:00:00.000Z' },
            'maintainers': [
              { name: 'npm-user' },
            ],
            'repository': { type: 'git', url: 'git+https://github.com/repo-owner/homebridge-author-lookup-curated.git' },
          },
        })

        const res = await app.inject({
          method: 'GET',
          path: '/plugins/search/homebridge-author-lookup-curated',
          headers: {
            authorization,
          },
        })

        expect(res.statusCode).toBe(200)
        expect(res.json()[0].links.author).toBe('https://github.com/curated-handle')
        expect(res.json()[0].author).toBe('curated-handle')
      } finally {
        ;(pluginsService as any).pluginAuthors = pluginAuthors
      }
    })
  })

  it('links the author of an installed plugin to the owner of its repository', async () => {
    const getSpy = vi.spyOn(httpService, 'get').mockImplementation(((url: string) => url === 'https://registry.npmjs.org/homebridge-author-installed/latest'
      ? of({
          data: {
            name: 'homebridge-author-installed',
            version: '1.0.0',
            maintainers: [
              { name: 'npm-user' },
            ],
            repository: { type: 'git', url: 'git+https://github.com/repo-owner/homebridge-author-installed.git' },
          },
        })
      : throwError(() => new Error('not found'))) as any)
    try {
      const plugin: HomebridgePlugin = await (pluginsService as any).getPluginFromNpm({
        name: 'homebridge-author-installed',
        installedVersion: '1.0.0',
      }, true)

      expect(plugin.links!.author).toBe('https://github.com/repo-owner')
      expect(plugin.author).toBe('npm-user')
    } finally {
      getSpy.mockRestore()
    }
  })

  it('names the curated author of an installed plugin, and encodes every author link', async () => {
    const pluginAuthors = (pluginsService as any).pluginAuthors
    ;(pluginsService as any).pluginAuthors = { 'homebridge-author-installed-curated': 'curated handle' }
    const getSpy = vi.spyOn(httpService, 'get').mockImplementation(((url: string) => of({
      data: {
        name: url.replace('https://registry.npmjs.org/', '').replace('/latest', ''),
        version: '1.0.0',
        maintainers: [
          { name: 'npm user' },
        ],
      },
    })) as any)
    try {
      const curated: HomebridgePlugin = await (pluginsService as any).getPluginFromNpm({
        name: 'homebridge-author-installed-curated',
        installedVersion: '1.0.0',
      }, true)
      const npmOnly: HomebridgePlugin = await (pluginsService as any).getPluginFromNpm({
        name: 'homebridge-author-installed-npm',
        installedVersion: '1.0.0',
      }, true)

      expect(curated.author).toBe('curated handle')
      expect(curated.links!.author).toBe('https://github.com/curated%20handle')
      expect(npmOnly.author).toBe('npm user')
      expect(npmOnly.links!.author).toBe('https://www.npmjs.com/~npm%20user')
    } finally {
      getSpy.mockRestore()
      ;(pluginsService as any).pluginAuthors = pluginAuthors
    }
  })

  it('GET /plugins/lookup/:pluginName (non-scoped)', async () => {
    fakeNpm({
      'homebridge-daikin-esp8266': npmPackage('homebridge-daikin-esp8266'),
    })

    const res = await app.inject({
      method: 'GET',
      path: '/plugins/lookup/homebridge-daikin-esp8266',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().name).toBe('homebridge-daikin-esp8266')
    expect(res.json().latestVersion).toBe('1.1.0')
    expect(res.json()).toHaveProperty('lastUpdated')
    expect(res.json()).toHaveProperty('private')
    expect(res.json().private).toBe(false)
  })

  it('GET /plugins/lookup/:pluginName (@scoped)', async () => {
    fakeNpm({
      '@oznu/homebridge-esp8266-garage-door': npmPackage('@oznu/homebridge-esp8266-garage-door'),
    })

    const res = await app.inject({
      method: 'GET',
      path: `/plugins/lookup/${encodeURIComponent('@oznu/homebridge-esp8266-garage-door')}`,
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().name).toBe('@oznu/homebridge-esp8266-garage-door')
    expect(res.json()).toHaveProperty('lastUpdated')
    expect(res.json()).toHaveProperty('private')
    expect(res.json().private).toBe(false)
  })

  it('GET /plugins/lookup/:pluginName (not a homebridge plugin)', async () => {
    const res = await app.inject({
      method: 'GET',
      path: '/plugins/lookup/npm',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(400)
    expect(res.json().message).toBe('Invalid plugin name.')
  })

  it('GET /plugins/lookup/:pluginName/versions (non-scoped)', async () => {
    fakeNpm({
      'homebridge-daikin-esp8266': npmPackage('homebridge-daikin-esp8266'),
    })

    const res = await app.inject({
      method: 'GET',
      path: '/plugins/lookup/homebridge-daikin-esp8266/versions',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().tags).toEqual({ latest: '1.1.0' })
    expect(Object.keys(res.json().versions)).toEqual(['1.0.0', '1.1.0'])
  })

  it('GET /plugins/lookup/:pluginName/versions (@scoped)', async () => {
    fakeNpm({
      '@oznu/homebridge-esp8266-garage-door': npmPackage('@oznu/homebridge-esp8266-garage-door'),
    })

    const res = await app.inject({
      method: 'GET',
      path: `/plugins/lookup/${encodeURIComponent('@oznu/homebridge-esp8266-garage-door')}/versions`,
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().tags).toEqual({ latest: '1.1.0' })
    expect(Object.keys(res.json().versions)).toEqual(['1.0.0', '1.1.0'])
  })

  it('GET /plugins/config-schema/:plugin-name', async () => {
    const res = await app.inject({
      method: 'GET',
      path: '/plugins/config-schema/homebridge-mock-plugin',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().pluginAlias).toBe('ExampleHomebridgePlugin')
    expect(res.json().pluginType).toBe('platform')
  })

  it('GET /plugins/config-schema/:plugin-name (i18n - French)', async () => {
    // Mock the language setting to French
    const originalLang = (pluginsService as any).configService.ui.lang;
    (pluginsService as any).configService.ui.lang = 'fr'

    const res = await app.inject({
      method: 'GET',
      path: '/plugins/config-schema/homebridge-mock-plugin',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().pluginAlias).toBe('ExampleHomebridgePlugin')
    expect(res.json().pluginType).toBe('platform')
    // Verify French translation is loaded
    expect(res.json().schema.properties.name.title).toBe('Nom')
    expect(res.json().schema.properties.name.default).toBe('Exemple de plateforme dynamique')

    // Restore original language
    ;(pluginsService as any).configService.ui.lang = originalLang
  })

  it('GET /plugins/config-schema/:plugin-name (i18n - German)', async () => {
    // Mock the language setting to German
    const originalLang = (pluginsService as any).configService.ui.lang;
    (pluginsService as any).configService.ui.lang = 'de'

    const res = await app.inject({
      method: 'GET',
      path: '/plugins/config-schema/homebridge-mock-plugin',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().pluginAlias).toBe('ExampleHomebridgePlugin')
    expect(res.json().pluginType).toBe('platform')
    // Verify German translation is loaded
    expect(res.json().schema.properties.name.title).toBe('Name')
    expect(res.json().schema.properties.name.default).toBe('Beispiel Dynamische Plattform')

    // Restore original language
    ;(pluginsService as any).configService.ui.lang = originalLang
  })

  it('GET /plugins/config-schema/:plugin-name (i18n - fallback to base for unsupported language)', async () => {
    // Mock the language setting to a language that doesn't have a translation
    const originalLang = (pluginsService as any).configService.ui.lang;
    (pluginsService as any).configService.ui.lang = 'es'

    const res = await app.inject({
      method: 'GET',
      path: '/plugins/config-schema/homebridge-mock-plugin',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().pluginAlias).toBe('ExampleHomebridgePlugin')
    expect(res.json().pluginType).toBe('platform')
    // Verify base English schema is loaded as fallback
    expect(res.json().schema.properties.name.title).toBe('Name')
    expect(res.json().schema.properties.name.default).toBe('Example Dynamic Platform')

    // Restore original language
    ;(pluginsService as any).configService.ui.lang = originalLang
  })

  it('GET /plugins/config-schema/:plugin-name (i18n - English explicitly)', async () => {
    // Mock the language setting to English (should skip i18n directory)
    const originalLang = (pluginsService as any).configService.ui.lang;
    (pluginsService as any).configService.ui.lang = 'en'

    const res = await app.inject({
      method: 'GET',
      path: '/plugins/config-schema/homebridge-mock-plugin',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().pluginAlias).toBe('ExampleHomebridgePlugin')
    expect(res.json().pluginType).toBe('platform')
    // Verify base English schema is loaded (not from i18n directory)
    expect(res.json().schema.properties.name.title).toBe('Name')
    expect(res.json().schema.properties.name.default).toBe('Example Dynamic Platform')

    // Restore original language
    ;(pluginsService as any).configService.ui.lang = originalLang
  })

  it('GET /plugins/config-schema/:plugin-name rejects a dynamicSchemaVersion that escapes storagePath', async () => {
    const { readJson, writeJson, remove } = await import('fs-extra')
    const { resolve: pathResolve } = await import('node:path')

    const baseSchemaPath = pathResolve(pluginsPath, 'homebridge-mock-plugin', 'config.schema.json')
    const baseSchema = await readJson(baseSchemaPath)
    // Traversal climbs from storagePath up into the parent test/ dir.
    const escapeVersion = '1.0/../../escape'
    const escapeTarget = pathResolve(process.env.UIX_STORAGE_PATH!, `.homebridge-mock-plugin-v${escapeVersion}.schema.json`)
    const maliciousSchema = {
      pluginAlias: 'EscapedPlugin',
      pluginType: 'platform',
      schema: {
        properties: {
          exfiltrated: { type: 'string', default: 'OWNED' },
        },
      },
    }

    try {
      await writeJson(baseSchemaPath, { ...baseSchema, dynamicSchemaVersion: escapeVersion })
      await writeJson(escapeTarget, maliciousSchema)
      // Reset the in-memory plugin cache so the new schema is picked up.
      ;(pluginsService as any).installedPlugins = null

      const res = await app.inject({
        method: 'GET',
        path: '/plugins/config-schema/homebridge-mock-plugin',
        headers: {
          authorization,
        },
      })

      expect(res.statusCode).toBe(200)
      // Must return the original schema, NOT the one parked outside storagePath.
      expect(res.json().pluginAlias).toBe('ExampleHomebridgePlugin')
      expect(res.json().schema.properties.exfiltrated).toBeUndefined()
    } finally {
      await writeJson(baseSchemaPath, baseSchema)
      await remove(escapeTarget).catch(() => undefined)
      ;(pluginsService as any).installedPlugins = null
    }
  })

  it('GET /plugins/changelog/:plugin-name', async () => {
    const res = await app.inject({
      method: 'GET',
      path: '/plugins/changelog/homebridge-mock-plugin',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json()).toHaveProperty('changelog')
  })

  it('GET /plugins/changelog/:plugin-name (changelog missing)', async () => {
    const res = await app.inject({
      method: 'GET',
      path: '/plugins/changelog/homebridge-mock-plugin-two',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(404)
  })

  describe('GET /plugins/release/:plugin-name', () => {
    const pluginName = '@scope/homebridge-foo'

    const mockHttp = (responses: Record<string, any>) => {
      vi.spyOn(httpService, 'get').mockImplementation(((url: string) => url in responses
        ? of({
            data: responses[url],
          })
        : throwError(() => new Error('404'))) as any)
    }

    const registryEntry = (repository: object) => ({
      'dist-tags': {
        latest: '1.2.3',
      },
      'versions': {
        '1.2.3': {
          name: pluginName,
          repository,
        },
      },
    })

    const getRelease = () => app.inject({
      method: 'GET',
      path: `/plugins/release/${encodeURIComponent(pluginName)}`,
      headers: {
        authorization,
      },
    })

    beforeEach(() => {
      vi.spyOn(pluginsService, 'getInstalledPlugins').mockImplementation(async () => {
        const plugins = [
          {
            name: pluginName,
            links: {
              homepage: 'https://github.com/owner/repo#readme',
            },
          },
        ] as InstalledPlugin[]
        ;(pluginsService as any).installedPlugins = plugins
        return plugins
      })
    })

    afterEach(() => {
      vi.mocked(httpService.get).mockRestore()
      vi.mocked(pluginsService.getInstalledPlugins).mockRestore()
      ;(pluginsService as any).installedPlugins = null
      ;(pluginsService as any).pluginChangelogs = {}
    })

    it('finds a release by its <plugin-name>@<version> tag and the changelog in repository.directory', async () => {
      mockHttp({
        'https://registry.npmjs.org/@scope%2Fhomebridge-foo': registryEntry({
          type: 'git',
          url: 'git+https://github.com/owner/repo.git',
          directory: 'packages/homebridge-foo',
        }),
        'https://api.github.com/repos/owner/repo/releases/tags/@scope/homebridge-foo@1.2.3': {
          tag_name: '@scope/homebridge-foo@1.2.3',
          body: 'Release notes',
        },
        'https://raw.githubusercontent.com/owner/repo/refs/tags/@scope/homebridge-foo@1.2.3/packages/homebridge-foo/CHANGELOG.md': '## 1.2.3',
      })

      const res = await getRelease()

      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({
        name: '@scope/homebridge-foo@1.2.3',
        notes: 'Release notes',
        changelog: '## 1.2.3',
        latestVersion: '1.2.3',
      })
    })

    it('reads the root changelog before the one in repository.directory', async () => {
      mockHttp({
        'https://registry.npmjs.org/@scope%2Fhomebridge-foo': registryEntry({
          type: 'git',
          url: 'git+https://github.com/owner/repo.git',
          directory: 'packages/homebridge-foo',
        }),
        'https://raw.githubusercontent.com/owner/repo/HEAD/CHANGELOG.md': '## root',
        'https://raw.githubusercontent.com/owner/repo/HEAD/packages/homebridge-foo/CHANGELOG.md': '## package',
      })

      const res = await getRelease()

      expect(res.json().changelog).toBe('## root')
    })

    it('prefers the plugin-changelogs.json path over repository.directory', async () => {
      ;(pluginsService as any).pluginChangelogs = {
        [pluginName]: 'listed/',
      }
      mockHttp({
        'https://registry.npmjs.org/@scope%2Fhomebridge-foo': registryEntry({
          type: 'git',
          url: 'git+https://github.com/owner/repo.git',
          directory: 'packages/homebridge-foo',
        }),
        'https://raw.githubusercontent.com/owner/repo/HEAD/listed/CHANGELOG.md': '## listed',
        'https://raw.githubusercontent.com/owner/repo/HEAD/packages/homebridge-foo/CHANGELOG.md': '## package',
      })

      const res = await getRelease()

      expect(res.json().changelog).toBe('## listed')
    })

    it('reads the root changelog when repository.directory is not set', async () => {
      mockHttp({
        'https://registry.npmjs.org/@scope%2Fhomebridge-foo': registryEntry({
          type: 'git',
          url: 'git+https://github.com/owner/repo.git',
        }),
        'https://raw.githubusercontent.com/owner/repo/HEAD/CHANGELOG.md': '## root',
      })

      const res = await getRelease()

      expect(res.json().changelog).toBe('## root')
    })

    it('reads the repository from the homepage before the bugs link when both are on github', async () => {
      vi.mocked(pluginsService.getInstalledPlugins).mockImplementation(async () => {
        const plugins = [
          {
            name: pluginName,
            links: {
              homepage: 'https://github.com/owner/repo#readme',
              bugs: 'https://github.com/elsewhere/other/issues',
            },
          },
        ] as InstalledPlugin[]
        ;(pluginsService as any).installedPlugins = plugins
        return plugins
      })
      mockHttp({
        'https://registry.npmjs.org/@scope%2Fhomebridge-foo': registryEntry({
          type: 'git',
          url: 'git+https://github.com/owner/repo.git',
        }),
        'https://raw.githubusercontent.com/owner/repo/HEAD/CHANGELOG.md': '## root',
        'https://raw.githubusercontent.com/elsewhere/other/HEAD/CHANGELOG.md': '## elsewhere',
      })

      const res = await getRelease()

      expect(res.json().changelog).toBe('## root')
    })

    it('finds the repository from the bugs link when the homepage is not on github', async () => {
      vi.mocked(pluginsService.getInstalledPlugins).mockImplementation(async () => {
        const plugins = [
          {
            name: pluginName,
            links: {
              homepage: 'https://example.com/homebridge-foo',
              bugs: 'https://github.com/owner/repo/issues',
            },
          },
        ] as InstalledPlugin[]
        ;(pluginsService as any).installedPlugins = plugins
        return plugins
      })
      mockHttp({
        'https://registry.npmjs.org/@scope%2Fhomebridge-foo': registryEntry({
          type: 'git',
          url: 'git+https://github.com/owner/repo.git',
        }),
        'https://raw.githubusercontent.com/owner/repo/HEAD/CHANGELOG.md': '## root',
      })

      const res = await getRelease()

      expect(res.json().changelog).toBe('## root')
    })

    describe('with the installed version', () => {
      const listUrl = 'https://api.github.com/repos/owner/repo/releases'

      /** A release as GitHub lists it; its notes name its tag */
      const release = (tag: string, extra: object = {}) => ({
        tag_name: tag,
        body: `Notes of ${tag}`,
        draft: false,
        ...extra,
      })

      /** Answers npm with these versions, and GitHub with this list (or an error when there is none) */
      const mockReleases = (versions: string[], releases: object | null, responses: Record<string, any> = {}, name = pluginName) => {
        const repo = name === pluginName
          ? 'owner/repo'
          : `homebridge/${name}`
        mockHttp({
          [`https://registry.npmjs.org/${encodeURIComponent(name).replace('%40', '@')}`]: {
            'dist-tags': {
              latest: versions[0],
              beta: versions.find(version => version.includes('-')),
            },
            'versions': Object.fromEntries(versions.map(version => [
              version,
              { name },
            ])),
          },
          ...(releases && { [`https://api.github.com/repos/${repo}/releases`]: releases }),
          ...responses,
        })
      }

      const update = async (installed: string, version = 'latest', name = pluginName) => {
        const res = await app.inject({
          method: 'GET',
          path: `/plugins/release/${encodeURIComponent(name)}`,
          query: { version, installed },
          headers: { authorization },
        })
        expect(res.statusCode).toBe(200)
        return res.json()
      }

      const versionsOf = (body: any) => body.skippedReleases.map((x: any) => x.version)

      /** The requests that count for the limit of 60 an hour */
      const githubRequests = () => vi.mocked(httpService.get).mock.calls.map(([url]) => url).filter(url => url.startsWith('https://api.github.com/'))

      it('gives the notes of the versions between, newest first, with one request to the github api', async () => {
        const versions = [
          '1.3.1',
          '1.3.0',
          '1.2.10',
          '1.2.4',
          '1.2.3',
          '1.2.2',
        ]
        // GitHub sorts by date, so a late fix for an old version comes first
        mockReleases(versions, [
          'v1.2.10',
          'v1.3.1',
          'v1.3.0',
          'v1.2.4',
          'v1.2.3',
          'v1.2.2',
        ].map(tag => release(tag)))

        const body = await update('1.2.3')

        expect(body).toEqual({
          name: 'v1.3.1',
          notes: 'Notes of v1.3.1',
          changelog: null,
          latestVersion: '1.3.1',
          resolvedVersion: '1.3.1',
          skippedReleases: [
            { version: '1.3.0', notes: 'Notes of v1.3.0' },
            { version: '1.2.10', notes: 'Notes of v1.2.10' },
            { version: '1.2.4', notes: 'Notes of v1.2.4' },
          ],
          moreSkippedReleases: false,
        })
        expect(githubRequests()).toEqual([listUrl])
      })

      it('gives an empty list when there is no version between', async () => {
        mockReleases(['1.2.4', '1.2.3'], [
          release('v1.2.4'),
          release('v1.2.3'),
        ])

        expect(await update('1.2.3')).toMatchObject({ notes: 'Notes of v1.2.4', skippedReleases: [], moreSkippedReleases: false })
      })

      it('falls back to the tag of the release when the list cannot be read', async () => {
        mockReleases(['1.3.0', '1.2.4', '1.2.3'], null, {
          'https://api.github.com/repos/owner/repo/releases/tags/v1.3.0': release('v1.3.0'),
        })

        expect(await update('1.2.3')).toMatchObject({
          name: 'v1.3.0',
          notes: 'Notes of v1.3.0',
          skippedReleases: [],
          moreSkippedReleases: false,
        })
      })

      it('falls back to the tag of the release when the list is not a list', async () => {
        mockReleases(['1.3.0', '1.2.4', '1.2.3'], { message: 'API rate limit exceeded' }, {
          'https://api.github.com/repos/owner/repo/releases/tags/v1.3.0': release('v1.3.0'),
        })

        expect(await update('1.2.3')).toMatchObject({ notes: 'Notes of v1.3.0', skippedReleases: [] })
      })

      it('still gives the changelog when github allows no more requests', async () => {
        mockReleases(['1.3.0', '1.2.4', '1.2.3'], null, {
          'https://raw.githubusercontent.com/owner/repo/HEAD/CHANGELOG.md': '## root',
        })

        expect(await update('1.2.3')).toMatchObject({
          name: null,
          notes: null,
          changelog: '## root',
          skippedReleases: [],
        })
      })

      it('does not ask for the tag of a release that is not in a complete list', async () => {
        // 1.3.0 is only on npm
        mockReleases(['1.3.0', '1.2.4', '1.2.3'], [
          release('v1.2.4'),
          release('v1.2.3'),
        ])

        const body = await update('1.2.3')

        expect(body.notes).toBeNull()
        expect(versionsOf(body)).toEqual(['1.2.4'])
        expect(githubRequests()).toEqual([listUrl])
      })

      it.each([
        ['a downgrade', '1.3.0', '1.2.3'],
        ['a reinstall', '1.2.3', '1.2.3'],
        ['an installed version that is not a version', 'main', '1.2.3'],
      ])('answers as without it for %s', async (_, installed, target) => {
        mockReleases(['1.3.0', '1.2.4', '1.2.3'], [
          release('v1.3.0'),
          release('v1.2.4'),
          release('v1.2.3'),
        ], {
          [`${listUrl}/tags/v1.2.3`]: release('v1.2.3'),
        })

        expect(await update(installed, target)).toEqual({
          name: 'v1.2.3',
          notes: 'Notes of v1.2.3',
          changelog: null,
          latestVersion: '1.3.0',
        })
        expect(githubRequests()).toEqual([`${listUrl}/tags/v1.2.3`])
      })

      it('leaves out drafts and releases with no notes', async () => {
        mockReleases([
          '1.3.0',
          '1.2.7',
          '1.2.6',
          '1.2.5',
          '1.2.4',
          '1.2.3',
        ], [
          release('v1.3.0'),
          release('v1.2.7', { draft: true }),
          release('v1.2.6', { body: null }),
          release('v1.2.5', { body: ' \r\n' }),
          release('v1.2.4'),
        ])

        expect(versionsOf(await update('1.2.3'))).toEqual(['1.2.4'])
      })

      it('reads all three kinds of tags', async () => {
        mockReleases(['1.3.0', '1.2.5', '1.2.4', '1.2.3'], [
          release('@scope/homebridge-foo@1.3.0'),
          release('1.2.5'),
          release('v1.2.4'),
        ])

        const body = await update('1.2.3')

        expect(body.notes).toBe('Notes of @scope/homebridge-foo@1.3.0')
        expect(body.skippedReleases.map((x: any) => x.notes)).toEqual(['Notes of 1.2.5', 'Notes of v1.2.4'])
      })

      it('leaves out the releases of other packages in the same repository', async () => {
        mockReleases(['1.3.0', '1.2.4', '1.2.3'], [
          release('@scope/homebridge-foo@1.3.0'),
          release('homebridge-bar@1.2.9'),
          // not a version of this plugin on npm, so it is of another package
          release('v1.2.8'),
          release('nightly'),
          release('@scope/homebridge-foo@1.2.4'),
        ])

        expect(versionsOf(await update('1.2.3'))).toEqual(['1.2.4'])
      })

      it('keeps a version that never got to npm when the repository has one package', async () => {
        mockReleases(['1.3.1', '1.2.3'], [
          release('v1.3.1'),
          release('v1.3.0'),
          release('v1.2.3'),
        ])

        expect(versionsOf(await update('1.2.3'))).toEqual(['1.3.0'])
      })

      describe('pre-releases', () => {
        const tags = [
          'v2.1.0-beta.3',
          'v2.1.0-beta.2',
          'v2.1.0-beta.1',
          'v2.0.0',
          'v2.0.0-beta.2',
          'v2.0.0-beta.1',
          'v1.0.1',
          'v1.0.0',
        ]
        const versions = [
          '2.0.0',
          ...tags.map(tag => tag.slice(1)).filter(version => version !== '2.0.0'),
        ]

        it.each([
          [
            'a stable version to a stable version',
            '1.0.0',
            '2.0.0',
            ['1.0.1'],
          ],
          [
            'a beta to its stable version',
            '2.0.0-beta.1',
            '2.0.0',
            [],
          ],
          [
            'a stable version to a beta',
            '1.0.0',
            '2.1.0-beta.3',
            [
              '2.1.0-beta.2',
              '2.1.0-beta.1',
              '2.0.0',
              '1.0.1',
            ],
          ],
          [
            'a beta to a later beta',
            '2.1.0-beta.1',
            'beta',
            ['2.1.0-beta.2'],
          ],
          [
            'a beta to a beta of a later version',
            '2.0.0-beta.1',
            '2.1.0-beta.2',
            ['2.1.0-beta.1', '2.0.0'],
          ],
        ])('from %s', async (_, installed, target, expected) => {
          mockReleases(versions, tags.map(tag => release(tag)))

          expect(versionsOf(await update(installed, target))).toEqual(expected)
        })

        it.each(['homebridge', 'homebridge-config-ui-x'])('are left out for %s, as each one repeats the notes before it', async (name) => {
          mockReleases(versions, tags.map(tag => release(tag)), {}, name)

          const body = await update('1.0.0', 'beta', name)

          expect(body.notes).toBe('Notes of v2.1.0-beta.3')
          expect(body.resolvedVersion).toBe('2.1.0-beta.3')
          expect(versionsOf(body)).toEqual(['2.0.0', '1.0.1'])
          expect(githubRequests().filter(url => !url.endsWith('/branches'))).toEqual([`https://api.github.com/repos/homebridge/${name}/releases`])
        })
      })

      describe('many or long notes', () => {
        const manyVersions = (count: number) => Array.from({ length: count }, (_, i) => `1.${count - i}.0`)

        it('stops after 20 versions and says that there are more', async () => {
          const versions = manyVersions(22)
          mockReleases(versions, versions.map(version => release(`v${version}`)))

          // 1.2.0 to 1.21.0 are between
          const all = await update('1.1.0')
          expect(all.skippedReleases).toHaveLength(20)
          expect(all.moreSkippedReleases).toBe(false)

          const some = await update('1.0.0')
          expect(some.skippedReleases).toHaveLength(20)
          expect(some.skippedReleases.at(-1).version).toBe('1.2.0')
          expect(some.moreSkippedReleases).toBe(true)
        })

        it('starts no new notes after 50,000 characters, and never cuts one', async () => {
          const versions = manyVersions(5)
          mockReleases(versions, versions.map(version => release(`v${version}`, {
            body: 'x'.repeat(30_000),
          })))

          const body = await update('1.0.0')

          expect(body.skippedReleases.map((x: any) => x.notes.length)).toEqual([30_000, 30_000])
          expect(body.moreSkippedReleases).toBe(true)
        })

        it('says that there are more when the full page does not go back to the installed version', async () => {
          const versions = manyVersions(120)
          const page = versions.slice(0, 100).map(version => release(`v${version}`, { body: null }))
          page[1].body = 'Notes of v1.119.0'
          mockReleases(versions, page)

          // the page ends at 1.21.0
          expect(await update('1.20.0')).toMatchObject({
            skippedReleases: [
              { version: '1.119.0' },
            ],
            moreSkippedReleases: false,
          })
          expect(await update('1.19.0')).toMatchObject({
            skippedReleases: [
              { version: '1.119.0' },
            ],
            moreSkippedReleases: true,
          })
        })

        it('asks for the tag when the release is not on the full page', async () => {
          const versions = manyVersions(120)
          mockReleases(versions, versions.slice(0, 100).map(version => release(`v${version}`)), {
            [`${listUrl}/tags/v1.10.0`]: release('v1.10.0'),
          })

          expect(await update('1.9.0', '1.10.0')).toMatchObject({ notes: 'Notes of v1.10.0', skippedReleases: [], moreSkippedReleases: false })
          expect(githubRequests()).toEqual([listUrl, `${listUrl}/tags/v1.10.0`])
        })
      })
    })
  })

  it('GET /plugins/alias/:plugin-name (with config.schema.json)', async () => {
    const res = await app.inject({
      method: 'GET',
      path: '/plugins/alias/homebridge-mock-plugin',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().pluginAlias).toBe('ExampleHomebridgePlugin')
    expect(res.json().pluginType).toBe('platform')
  })

  it('GET /plugins/alias/:plugin-name (without config.schema.json)', async () => {
    const res = await app.inject({
      method: 'GET',
      path: '/plugins/alias/homebridge-mock-plugin-two',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(200)
    expect(res.json().pluginAlias).toBe('HomebridgeMockPluginTwo')
    expect(res.json().pluginType).toBe('accessory')
  })

  describe('GET /plugins/:pluginName/editor-context', () => {
    it('returns alias, configSchema, config blocks and childBridges for a plugin with schema', async () => {
      const config = {
        bridge: {
          name: 'Homebridge',
          username: '0E:1A:2B:3C:4D:5E',
          port: 51826,
          pin: '123-45-678',
        },
        platforms: [
          {
            platform: 'config',
            name: 'Config',
          },
          {
            platform: 'ExampleHomebridgePlugin',
            name: 'Living Room',
            _bridge: {
              username: '0E:AA:BB:CC:DD:EE',
              port: 45678,
              pin: '111-22-333',
            },
          },
          {
            platform: 'ExampleHomebridgePlugin',
            name: 'Kitchen',
          },
        ],
      }
      await writeFile(testConfigPath(), JSON.stringify(config, null, 2))

      vi.spyOn(childBridgesService, 'getChildBridges').mockResolvedValue([
        { plugin: 'homebridge-mock-plugin', username: '0E:AA:BB:CC:DD:EE' } as any,
        { plugin: 'homebridge-some-other-plugin', username: '0E:11:22:33:44:55' } as any,
      ])

      const res = await app.inject({
        method: 'GET',
        path: '/plugins/homebridge-mock-plugin/editor-context',
        headers: {
          authorization,
        },
      })

      expect(res.statusCode).toBe(200)
      const body = res.json()
      expect(body.pluginName).toBe('homebridge-mock-plugin')
      expect(body.alias.pluginAlias).toBe('ExampleHomebridgePlugin')
      expect(body.alias.pluginType).toBe('platform')
      expect(body.configSchema).toBeTruthy()
      expect(body.configSchema.pluginAlias).toBe('ExampleHomebridgePlugin')
      expect(Array.isArray(body.config)).toBe(true)
      expect(body.config).toHaveLength(2)
      expect(body.config.map((b: any) => b.name).sort()).toEqual(['Kitchen', 'Living Room'])
      // childBridges is scoped to the requested plugin only
      expect(body.childBridges).toHaveLength(1)
      expect(body.childBridges[0].plugin).toBe('homebridge-mock-plugin')
    })

    it('returns configSchema: null when the plugin ships without a config.schema.json', async () => {
      vi.spyOn(childBridgesService, 'getChildBridges').mockResolvedValue([])

      const res = await app.inject({
        method: 'GET',
        path: '/plugins/homebridge-mock-plugin-two/editor-context',
        headers: {
          authorization,
        },
      })

      expect(res.statusCode).toBe(200)
      const body = res.json()
      expect(body.pluginName).toBe('homebridge-mock-plugin-two')
      expect(body.alias.pluginAlias).toBe('HomebridgeMockPluginTwo')
      expect(body.alias.pluginType).toBe('accessory')
      expect(body.configSchema).toBeNull()
      expect(Array.isArray(body.config)).toBe(true)
      expect(Array.isArray(body.childBridges)).toBe(true)
    })

    it('returns 401 without an authorization token', async () => {
      const res = await app.inject({
        method: 'GET',
        path: '/plugins/homebridge-mock-plugin/editor-context',
      })

      expect(res.statusCode).toBe(401)
    })
  })

  describe('GET /plugins?include=config', () => {
    it('attaches saved config blocks to each plugin when include=config is set', async () => {
      const config = {
        bridge: {
          name: 'Homebridge',
          username: '0E:1A:2B:3C:4D:5E',
          port: 51826,
          pin: '123-45-678',
        },
        accessories: [
          {
            accessory: 'HomebridgeMockPluginTwo',
            name: 'Saved Accessory',
          },
        ],
        platforms: [
          {
            platform: 'config',
            name: 'Config',
          },
          {
            platform: 'ExampleHomebridgePlugin',
            name: 'Saved Platform',
          },
        ],
      }
      await writeFile(testConfigPath(), JSON.stringify(config, null, 2))

      const res = await app.inject({
        method: 'GET',
        path: '/plugins?include=config',
        headers: {
          authorization,
        },
      })

      expect(res.statusCode).toBe(200)
      const plugins: HomebridgePlugin[] = res.json()
      const mockOne = plugins.find(p => p.name === 'homebridge-mock-plugin')
      const mockTwo = plugins.find(p => p.name === 'homebridge-mock-plugin-two')
      expect(mockOne).toBeTruthy()
      expect(mockTwo).toBeTruthy()
      expect(mockOne!.config).toEqual([
        { platform: 'ExampleHomebridgePlugin', name: 'Saved Platform' },
      ])
      expect(mockTwo!.config).toEqual([
        { accessory: 'HomebridgeMockPluginTwo', name: 'Saved Accessory' },
      ])
    })

    it('attaches an empty config array when the plugin has no saved blocks', async () => {
      // config.json mock has no blocks for homebridge-mock-plugin or -two
      await copy(resolve(__dirname, '../mocks', 'config.json'), testConfigPath())

      const res = await app.inject({
        method: 'GET',
        path: '/plugins?include=config',
        headers: {
          authorization,
        },
      })

      expect(res.statusCode).toBe(200)
      const plugins: HomebridgePlugin[] = res.json()
      for (const plugin of plugins) {
        expect(Array.isArray(plugin.config)).toBe(true)
      }
    })

    it('default GET /plugins still omits the config field', async () => {
      const res = await app.inject({
        method: 'GET',
        path: '/plugins',
        headers: {
          authorization,
        },
      })

      expect(res.statusCode).toBe(200)
      const plugins: HomebridgePlugin[] = res.json()
      for (const plugin of plugins) {
        expect(plugin).not.toHaveProperty('config')
      }
    })

    it('ignores unknown include values without erroring', async () => {
      const res = await app.inject({
        method: 'GET',
        path: '/plugins?include=bogus',
        headers: {
          authorization,
        },
      })

      expect(res.statusCode).toBe(200)
      const plugins: HomebridgePlugin[] = res.json()
      for (const plugin of plugins) {
        expect(plugin).not.toHaveProperty('config')
      }
    })
  })

  it('reads a beta changelog from the newest beta branch, not the last one by name', async () => {
    // Regression: GitHub lists branches by name, so `beta-2.5.1` came after `beta-2.10.0` and was used
    const fetched: string[] = []
    const getSpy = vi.spyOn(httpService, 'get').mockImplementation(((url: string) => {
      fetched.push(url)
      if (url.startsWith('https://registry.npmjs.org/')) {
        return of({
          data: {
            'dist-tags': { latest: '2.9.0', beta: '2.10.0-beta.1' },
            'versions': {},
          },
        })
      }
      if (url.endsWith('/branches')) {
        return of({
          data: [
            { name: 'beta-2.10.0' },
            { name: 'beta-2.5.1' },
            { name: 'beta-2.9.1' },
            { name: 'latest' },
          ],
        })
      }
      if (url.includes('/refs/heads/')) {
        return of({ data: '# changelog' })
      }
      return throwError(() => new Error('not found'))
    }) as any)
    try {
      await app.get(PluginsReleaseNotesService).getPluginRelease('homebridge', '2.10.0-beta.1')

      expect(fetched.filter(url => url.includes('/refs/heads/'))[0]).toContain('/refs/heads/beta-2.10.0/')
    } finally {
      getSpy.mockRestore()
    }
  })

  describe('the version to install', () => {
    it.each([
      '1.0.0 --registry=x',
      '1.0; rm -rf /',
      '$(id)',
      '1.0.0\ncalc',
    ])('POST /plugins/update/:pluginName refuses %s', async (version) => {
      const managePluginSpy = vi.spyOn(pluginsService as any, 'managePlugin').mockResolvedValue(true)
      try {
        const res = await app.inject({
          method: 'POST',
          path: `/plugins/update/homebridge-mock-plugin?version=${encodeURIComponent(version)}`,
          headers: { authorization },
        })
        expect(res.statusCode).toBe(400)
        expect(managePluginSpy).not.toHaveBeenCalled()
      } finally {
        managePluginSpy.mockRestore()
      }
    })

    it('POST /plugins/update/:pluginName treats an empty version as no version (latest), as before', async () => {
      // Regression: `?version=` used to mean latest; the new version check answered 400 for it
      const managePluginSpy = vi.spyOn(pluginsService as any, 'managePlugin').mockResolvedValue(true)
      try {
        const res = await app.inject({
          method: 'POST',
          path: '/plugins/update/homebridge-mock-plugin?version=',
          headers: { authorization },
        })
        expect(res.statusCode).toBe(201)
        expect(res.json().version).not.toBe('')
        await new Promise(resolve => setTimeout(resolve, 200))
      } finally {
        managePluginSpy.mockRestore()
      }
    })

    it('a homebridge update over the socket checks the version like a plugin install does', async () => {
      expect(await validate(plainToInstance(HomebridgeUpdateActionDto, { version: '1.0; rm -rf /' }))).not.toHaveLength(0)
      expect(await validate(plainToInstance(HomebridgeUpdateActionDto, { version: '2.5.1-beta.2' }))).toHaveLength(0)
      expect(await validate(plainToInstance(HomebridgeUpdateActionDto, { version: '^2.5.0' }))).toHaveLength(0)
    })

    it('finds the npm arguments cmd.exe would run as commands on windows', () => {
      expect(findCmdUnsafeArgument(['install', 'homebridge-x@1.0.0|calc'])).toBe('homebridge-x@1.0.0|calc')
      expect(findCmdUnsafeArgument(['install', 'homebridge-x@1.0.0&calc'])).toBe('homebridge-x@1.0.0&calc')
      expect(findCmdUnsafeArgument(['install', 'homebridge-x@>=1.0.0'])).toBe('homebridge-x@>=1.0.0')
      expect(findCmdUnsafeArgument([
        'install',
        '--allow-scripts=a,b',
        'homebridge-x@1.2.3',
        '--omit=dev',
      ])).toBeUndefined()
    })
  })

  it('POST /plugins/update/:pluginName (plugin with specific version)', async () => {
    const managePluginSpy = vi.spyOn(pluginsService as any, 'managePlugin').mockResolvedValue(true)

    const res = await app.inject({
      method: 'POST',
      path: '/plugins/update/homebridge-mock-plugin?version=1.0.1',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(201)
    expect(res.json().ok).toBe(true)
    expect(res.json().name).toBe('homebridge-mock-plugin')
    expect(res.json().version).toBe('1.0.1')

    // Wait for the setImmediate callback to complete
    await new Promise(resolve => setTimeout(resolve, 200))

    managePluginSpy.mockRestore()
  })

  it('POST /plugins/update/:pluginName (plugin without version - latest)', async () => {
    const managePluginSpy = vi.spyOn(pluginsService as any, 'managePlugin').mockResolvedValue(true)

    const res = await app.inject({
      method: 'POST',
      path: '/plugins/update/homebridge-mock-plugin',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(201)
    expect(res.json().ok).toBe(true)
    expect(res.json().name).toBe('homebridge-mock-plugin')
    expect(res.json()).toHaveProperty('version')
    // Latest version should be resolved from package

    // Wait for the setImmediate callback to complete
    await new Promise(resolve => setTimeout(resolve, 200))

    managePluginSpy.mockRestore()
  })

  it('POST /plugins/update/:pluginName (homebridge)', async () => {
    const updateHomebridgeSpy = vi.spyOn(pluginsService as any, 'updateHomebridgePackage').mockResolvedValue(true)
    const restartHomebridgeSpy = vi.spyOn(homebridgeIpcService, 'restartHomebridge').mockImplementation(() => true)

    const res = await app.inject({
      method: 'POST',
      path: '/plugins/update/homebridge',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(201)
    expect(res.json().ok).toBe(true)
    expect(res.json().name).toBe('homebridge')
    expect(res.json()).toHaveProperty('version')

    // Wait for the setImmediate callback to complete
    await new Promise(resolve => setTimeout(resolve, 200))

    updateHomebridgeSpy.mockRestore()
    restartHomebridgeSpy.mockRestore()
  })

  it('POST /plugins/update/:pluginName (homebridge-config-ui-x)', async () => {
    const managePluginSpy = vi.spyOn(pluginsService as any, 'managePlugin').mockResolvedValue(true)
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true)

    const res = await app.inject({
      method: 'POST',
      path: '/plugins/update/homebridge-config-ui-x?version=5.8.0',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(201)
    expect(res.json().ok).toBe(true)
    expect(res.json().name).toBe('homebridge-config-ui-x')
    expect(res.json().version).toBe('5.8.0')

    // Wait for the setImmediate callback to complete
    await new Promise(resolve => setTimeout(resolve, 200))

    // ⚠️ Kill the fuse before releasing the stub - see the note on the other
    // update test. 5000ms timer, 200ms wait: restoring the stub here left a
    // live timer that fired during a later test and killed the worker.
    pluginsService.onModuleDestroy()
    managePluginSpy.mockRestore()
    exitSpy.mockRestore()
    killSpy.mockRestore()
  })

  it('POST /plugins/update/:pluginName (not installed)', async () => {
    const res = await app.inject({
      method: 'POST',
      path: '/plugins/update/homebridge-not-installed',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(404)
    expect(res.json()).toHaveProperty('message')
  })

  it('POST /plugins/update/:pluginName (invalid plugin name)', async () => {
    const res = await app.inject({
      method: 'POST',
      path: '/plugins/update/invalid-plugin-name',
      headers: {
        authorization,
      },
    })

    expect(res.statusCode).toBe(400)
    expect(res.json()).toHaveProperty('message')
  })

  it('POST /plugins/update/:pluginName (@scoped plugin)', async () => {
    const res = await app.inject({
      method: 'POST',
      path: '/plugins/update/@oznu/homebridge-esp8266-garage-door?version=1.0.0',
      headers: {
        authorization,
      },
    })

    // This should return 404 because the plugin is not installed in the test environment
    // But it validates that scoped packages are handled correctly
    expect([404, 201]).toContain(res.statusCode)
  })

  it('POST /plugins/update/:pluginName (requires authentication)', async () => {
    const res = await app.inject({
      method: 'POST',
      path: '/plugins/update/homebridge-mock-plugin?version=1.0.1',
    })

    expect(res.statusCode).toBe(401)
  })

  describe('getPluginChildBridgeUsernames', () => {
    it('should return empty array for plugin not in child bridge', async () => {
      const config = {
        bridge: {
          name: 'Homebridge',
          username: '0E:1A:2B:3C:4D:5E',
          port: 51826,
          pin: '123-45-678',
        },
        platforms: [
          {
            platform: 'config',
            name: 'Config',
          },
          {
            platform: 'ExampleHomebridgePlugin',
            name: 'Test',
          },
        ],
      }
      await writeFile(testConfigPath(), JSON.stringify(config, null, 2))

      const result = await pluginsService.getPluginChildBridgeUsernames('homebridge-mock-plugin')

      expect(result).toEqual([])
    })

    it('should return username for plugin in a single child bridge', async () => {
      const config = {
        bridge: {
          name: 'Homebridge',
          username: '0E:1A:2B:3C:4D:5E',
          port: 51826,
          pin: '123-45-678',
        },
        platforms: [
          {
            platform: 'config',
            name: 'Config',
          },
          {
            platform: 'ExampleHomebridgePlugin',
            name: 'Test',
            _bridge: {
              username: '0E:AA:BB:CC:DD:EE',
              port: 45678,
              pin: '111-22-333',
            },
          },
        ],
      }
      await writeFile(testConfigPath(), JSON.stringify(config, null, 2))

      const result = await pluginsService.getPluginChildBridgeUsernames('homebridge-mock-plugin')

      expect(result).toHaveLength(1)
      expect(result[0]).toBe('0E:AA:BB:CC:DD:EE')
    })

    it('should return multiple usernames for plugin in multiple child bridges', async () => {
      const config = {
        bridge: {
          name: 'Homebridge',
          username: '0E:1A:2B:3C:4D:5E',
          port: 51826,
          pin: '123-45-678',
        },
        platforms: [
          {
            platform: 'config',
            name: 'Config',
          },
          {
            platform: 'ExampleHomebridgePlugin',
            name: 'Test 1',
            _bridge: {
              username: '0E:AA:BB:CC:DD:EE',
              port: 45678,
              pin: '111-22-333',
            },
          },
          {
            platform: 'ExampleHomebridgePlugin',
            name: 'Test 2',
            _bridge: {
              username: '0E:FF:FF:FF:FF:FF',
              port: 45679,
              pin: '222-33-444',
            },
          },
        ],
      }
      await writeFile(testConfigPath(), JSON.stringify(config, null, 2))

      const result = await pluginsService.getPluginChildBridgeUsernames('homebridge-mock-plugin')

      expect(result).toHaveLength(2)
      expect(result).toContain('0E:AA:BB:CC:DD:EE')
      expect(result).toContain('0E:FF:FF:FF:FF:FF')
    })

    it('should return single username when multiple blocks share same child bridge', async () => {
      const config = {
        bridge: {
          name: 'Homebridge',
          username: '0E:1A:2B:3C:4D:5E',
          port: 51826,
          pin: '123-45-678',
        },
        accessories: [
          {
            accessory: 'HomebridgeMockPluginTwo',
            name: 'Test 1',
            _bridge: {
              username: '0E:AA:BB:CC:DD:EE',
            },
          },
          {
            accessory: 'HomebridgeMockPluginTwo',
            name: 'Test 2',
            _bridge: {
              username: '0E:AA:BB:CC:DD:EE',
            },
          },
        ],
      }
      await writeFile(testConfigPath(), JSON.stringify(config, null, 2))

      const result = await pluginsService.getPluginChildBridgeUsernames('homebridge-mock-plugin-two')

      expect(result).toEqual(['0E:AA:BB:CC:DD:EE'])
    })

    it('should handle mixed config blocks (some with _bridge, some without)', async () => {
      const config = {
        bridge: {
          name: 'Homebridge',
          username: '0E:1A:2B:3C:4D:5E',
          port: 51826,
          pin: '123-45-678',
        },
        platforms: [
          {
            platform: 'config',
            name: 'Config',
          },
          {
            platform: 'ExampleHomebridgePlugin',
            name: 'In Child Bridge',
            _bridge: {
              username: '0E:AA:BB:CC:DD:EE',
              port: 45678,
              pin: '111-22-333',
            },
          },
          {
            platform: 'ExampleHomebridgePlugin',
            name: 'In Main Bridge',
          },
        ],
      }
      await writeFile(testConfigPath(), JSON.stringify(config, null, 2))

      const result = await pluginsService.getPluginChildBridgeUsernames('homebridge-mock-plugin')

      // Should only return child bridge username, not count the main bridge config
      expect(result).toEqual(['0E:AA:BB:CC:DD:EE'])
    })
  })

  describe('POST /plugins/update/:pluginName (restart behavior)', () => {
    beforeEach(async () => {
      // Reset the config to a known state before each test
      await copy(resolve(__dirname, '../mocks', 'config.json'), testConfigPath())
    })

    it('should restart child bridge when plugin is in child bridge', async () => {
      // Setup config with plugin in child bridge
      const config = {
        bridge: {
          name: 'Homebridge',
          username: '0E:1A:2B:3C:4D:5E',
          port: 51826,
          pin: '123-45-678',
        },
        platforms: [
          {
            platform: 'config',
            name: 'Config',
          },
          {
            platform: 'ExampleHomebridgePlugin',
            name: 'Test',
            _bridge: {
              username: '0E:AA:BB:CC:DD:EE',
              port: 45678,
              pin: '111-22-333',
            },
          },
        ],
      }
      await writeFile(testConfigPath(), JSON.stringify(config, null, 2))

      // Mock the update and restart methods BEFORE making the request
      const managePluginSpy = vi.spyOn(pluginsService as any, 'managePlugin').mockResolvedValue(true)
      const getPluginAliasSpy = vi.spyOn(pluginsService, 'getPluginAlias').mockResolvedValue({
        pluginAlias: 'ExampleHomebridgePlugin',
        pluginType: 'platform',
      })
      const restartChildBridgeSpy = vi.spyOn(childBridgesService, 'restartChildBridge').mockReturnValue({ ok: true })
      const restartHomebridgeSpy = vi.spyOn(homebridgeIpcService, 'restartHomebridge').mockImplementation(() => true)

      const res = await app.inject({
        method: 'POST',
        path: '/plugins/update/homebridge-mock-plugin?version=1.0.0',
        headers: {
          authorization,
        },
      })

      expect(res.statusCode).toBe(201)
      expect(res.json().ok).toBe(true)

      // Wait for async operations to complete (setImmediate + file operations)
      await new Promise(resolve => setTimeout(resolve, 200))

      // Verify child bridge restart was called, not main homebridge restart
      expect(restartChildBridgeSpy).toHaveBeenCalledWith('0E:AA:BB:CC:DD:EE')
      expect(restartHomebridgeSpy).not.toHaveBeenCalled()

      managePluginSpy.mockRestore()
      getPluginAliasSpy.mockRestore()
      restartChildBridgeSpy.mockRestore()
      restartHomebridgeSpy.mockRestore()
    })

    it('should restart multiple child bridges when plugin is in multiple child bridges', async () => {
      const config = {
        bridge: {
          name: 'Homebridge',
          username: '0E:1A:2B:3C:4D:5E',
          port: 51826,
          pin: '123-45-678',
        },
        platforms: [
          {
            platform: 'config',
            name: 'Config',
          },
          {
            platform: 'ExampleHomebridgePlugin',
            name: 'Test 1',
            _bridge: {
              username: '0E:AA:BB:CC:DD:EE',
              port: 45678,
              pin: '111-22-333',
            },
          },
          {
            platform: 'ExampleHomebridgePlugin',
            name: 'Test 2',
            _bridge: {
              username: '0E:FF:FF:FF:FF:FF',
              port: 45679,
              pin: '222-33-444',
            },
          },
        ],
      }
      await writeFile(testConfigPath(), JSON.stringify(config, null, 2))

      const managePluginSpy = vi.spyOn(pluginsService as any, 'managePlugin').mockResolvedValue(true)
      const getPluginAliasSpy = vi.spyOn(pluginsService, 'getPluginAlias').mockResolvedValue({
        pluginAlias: 'ExampleHomebridgePlugin',
        pluginType: 'platform',
      })
      const restartChildBridgeSpy = vi.spyOn(childBridgesService, 'restartChildBridge').mockReturnValue({ ok: true })
      const restartHomebridgeSpy = vi.spyOn(homebridgeIpcService, 'restartHomebridge').mockImplementation(() => true)

      const res = await app.inject({
        method: 'POST',
        path: '/plugins/update/homebridge-mock-plugin?version=1.0.0',
        headers: {
          authorization,
        },
      })

      expect(res.statusCode).toBe(201)
      await new Promise(resolve => setTimeout(resolve, 200))

      // Both child bridges should be restarted
      expect(restartChildBridgeSpy).toHaveBeenCalledTimes(2)
      expect(restartChildBridgeSpy).toHaveBeenCalledWith('0E:AA:BB:CC:DD:EE')
      expect(restartChildBridgeSpy).toHaveBeenCalledWith('0E:FF:FF:FF:FF:FF')
      expect(restartHomebridgeSpy).not.toHaveBeenCalled()

      managePluginSpy.mockRestore()
      getPluginAliasSpy.mockRestore()
      restartChildBridgeSpy.mockRestore()
      restartHomebridgeSpy.mockRestore()
    })

    it('should restart homebridge when plugin is not in child bridge', async () => {
      const config = {
        bridge: {
          name: 'Homebridge',
          username: '0E:1A:2B:3C:4D:5E',
          port: 51826,
          pin: '123-45-678',
        },
        platforms: [
          {
            platform: 'config',
            name: 'Config',
          },
          {
            platform: 'ExampleHomebridgePlugin',
            name: 'Test',
            // No _bridge property - running in main bridge
          },
        ],
      }
      await writeFile(testConfigPath(), JSON.stringify(config, null, 2))

      const managePluginSpy = vi.spyOn(pluginsService as any, 'managePlugin').mockResolvedValue(true)
      const restartChildBridgeSpy = vi.spyOn(childBridgesService, 'restartChildBridge').mockReturnValue({ ok: true })
      const restartHomebridgeSpy = vi.spyOn(homebridgeIpcService, 'restartHomebridge').mockImplementation(() => true)

      const res = await app.inject({
        method: 'POST',
        path: '/plugins/update/homebridge-mock-plugin?version=1.0.0',
        headers: {
          authorization,
        },
      })

      expect(res.statusCode).toBe(201)
      await new Promise(resolve => setTimeout(resolve, 200))

      // Main homebridge should be restarted, not child bridges
      expect(restartHomebridgeSpy).toHaveBeenCalled()
      expect(restartChildBridgeSpy).not.toHaveBeenCalled()

      managePluginSpy.mockRestore()
      restartChildBridgeSpy.mockRestore()
      restartHomebridgeSpy.mockRestore()
    })

    it('should restart homebridge when updating homebridge itself', async () => {
      const updateHomebridgeSpy = vi.spyOn(pluginsService as any, 'updateHomebridgePackage').mockResolvedValue(true)
      const restartChildBridgeSpy = vi.spyOn(childBridgesService, 'restartChildBridge').mockReturnValue({ ok: true })
      const restartHomebridgeSpy = vi.spyOn(homebridgeIpcService, 'restartHomebridge').mockImplementation(() => true)

      const res = await app.inject({
        method: 'POST',
        path: '/plugins/update/homebridge?version=1.8.0',
        headers: {
          authorization,
        },
      })

      expect(res.statusCode).toBe(201)
      await new Promise(resolve => setTimeout(resolve, 200))

      // Homebridge quick restart should be called
      expect(restartHomebridgeSpy).toHaveBeenCalled()
      expect(restartChildBridgeSpy).not.toHaveBeenCalled()

      updateHomebridgeSpy.mockRestore()
      restartChildBridgeSpy.mockRestore()
      restartHomebridgeSpy.mockRestore()
    })

    it('should schedule full restart when updating homebridge-config-ui-x', async () => {
      const managePluginSpy = vi.spyOn(pluginsService as any, 'managePlugin').mockResolvedValue(true)
      const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => undefined as never)
      const killSpy = vi.spyOn(process, 'kill').mockImplementation(() => true)
      const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout')

      const res = await app.inject({
        method: 'POST',
        path: '/plugins/update/homebridge-config-ui-x?version=5.8.0',
        headers: {
          authorization,
        },
      })

      expect(res.statusCode).toBe(201)
      await new Promise(resolve => setTimeout(resolve, 200))

      // setTimeout should be called to schedule the restart (with 5000ms delay)
      const expectedDelayMs = 5000 // PluginsService.UI_RESTART_DELAY_MS
      expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), expectedDelayMs)

      // ⚠️ Kill the fuse before releasing the stub. The restart is armed on a
      // 5000ms timer but this test only waits 200ms, so restoring the stub
      // here used to leave a live timer that fired 4.8s later - during whatever
      // test was running by then - and took the whole worker down with it.
      pluginsService.onModuleDestroy()
      managePluginSpy.mockRestore()
      exitSpy.mockRestore()
      killSpy.mockRestore()
      setTimeoutSpy.mockRestore()
    })
  })

  describe('module discovery with broken directories', () => {
    it('should skip modules without a package.json', async () => {
      // Create a broken module directory (no package.json) alongside valid plugins
      const brokenModulePath = join(pluginsPath, 'homebridge-broken-plugin')
      await mkdir(brokenModulePath, { recursive: true })
      // Only add a node_modules subfolder, no package.json — simulates a partial install
      await mkdir(join(brokenModulePath, 'node_modules'), { recursive: true })

      // Clear the installed plugins cache so discovery runs fresh
      pluginsService.clearInstalledPluginsCache()

      const res = await app.inject({
        method: 'GET',
        path: '/plugins',
        headers: {
          authorization,
        },
      })

      expect(res.statusCode).toBe(200)

      const plugins: HomebridgePlugin[] = res.json()
      // The broken module should not appear in results
      expect(plugins.find(x => x.name === 'homebridge-broken-plugin')).toBeUndefined()
      // Valid plugins should still be found
      expect(plugins.find(x => x.name === 'homebridge-mock-plugin')).toBeTruthy()

      // Cleanup
      await remove(brokenModulePath)
    })

    it('should skip scoped modules without a package.json', async () => {
      // Create a broken scoped module directory
      const scopePath = join(pluginsPath, '@test-scope')
      const brokenScopedModulePath = join(scopePath, 'homebridge-broken-scoped')
      await mkdir(brokenScopedModulePath, { recursive: true })
      // No package.json inside

      // Clear the installed plugins cache so discovery runs fresh
      pluginsService.clearInstalledPluginsCache()

      const res = await app.inject({
        method: 'GET',
        path: '/plugins',
        headers: {
          authorization,
        },
      })

      expect(res.statusCode).toBe(200)

      const plugins: HomebridgePlugin[] = res.json()
      // The broken scoped module should not appear in results
      expect(plugins.find(x => x.name === '@test-scope/homebridge-broken-scoped')).toBeUndefined()
      // Valid plugins should still be found
      expect(plugins.find(x => x.name === 'homebridge-mock-plugin')).toBeTruthy()

      // Cleanup
      await remove(scopePath)
    })
  })

  describe('cleanNpmCache', () => {
    it('invokes spawn in argv form so shell metacharacters in the npm path are not interpreted', async () => {
      const fakeChild = new EventEmitter()
      const spawnMock = vi.mocked(childProcess.spawn)
      spawnMock.mockClear()
      spawnMock.mockImplementationOnce(() => {
        setImmediate(() => fakeChild.emit('exit', 0))
        return fakeChild as any
      })

      await (pluginsNpmService as any).cleanNpmCache()

      expect(spawnMock).toHaveBeenCalledOnce()
      const call = spawnMock.mock.calls[0]
      expect(typeof call[0]).toBe('string')
      expect(Array.isArray(call[1])).toBe(true)
      expect((call[2] as any)?.shell).not.toBe(true)
    })
  })

  describe('supportsMatter', () => {
    const call = (keywords?: string[]) => (pluginsService as any).supportsMatter(keywords) as boolean

    it('is true when the plugin declares the supports-matter keyword', () => {
      expect(call(['homebridge-plugin', 'supports-matter'])).toBe(true)
    })

    it('is false when the keyword is absent', () => {
      expect(call(['homebridge-plugin', 'matter'])).toBe(false)
    })

    it('is false when there are no keywords at all', () => {
      expect(call([])).toBe(false)
      expect(call(undefined)).toBe(false)
    })

    it('ignores keyword casing', () => {
      expect(call(['supports-matter'])).toBe(true)
    })

    it('does not match a keyword that merely contains the term', () => {
      expect(call(['not-supports-matter-really'])).toBe(false)
    })
  })

  describe('supportsHap', () => {
    const call = (keywords?: string[]) => (pluginsService as any).supportsHap(keywords) as boolean

    it('is true when the plugin declares the supports-hap keyword', () => {
      expect(call(['homebridge-plugin', 'supports-hap'])).toBe(true)
    })

    it('is false when the keyword is absent', () => {
      expect(call(['homebridge-plugin', 'hap'])).toBe(false)
    })

    it('is false when there are no keywords at all', () => {
      expect(call([])).toBe(false)
      expect(call(undefined)).toBe(false)
    })

    it('ignores keyword casing', () => {
      expect(call(['Supports-HAP'])).toBe(true)
    })

    it('does not match a keyword that merely contains the term', () => {
      expect(call(['not-supports-hap-really'])).toBe(false)
    })

    // The convention (#3975): declaring either transport keyword makes the
    // declaration complete, so supports-matter without supports-hap marks a
    // matter-only plugin. Neither keyword = legacy = treated as HAP.
    it('marks a plugin as matter-only when it declares supports-matter without supports-hap', () => {
      const matterOnly = (keywords: string[]) =>
        (pluginsService as any).supportsMatter(keywords) && !(pluginsService as any).supportsHap(keywords)
      expect(matterOnly(['homebridge-plugin', 'supports-matter'])).toBe(true)
      expect(matterOnly(['homebridge-plugin', 'supports-matter', 'supports-hap'])).toBe(false)
      expect(matterOnly(['homebridge-plugin'])).toBe(false)
    })
  })

  describe('checkForBetaUpdates', () => {
    // Model the caller: it sets latestVersion/updateAvailable from the stable
    // release before delegating to the beta check.
    const check = async (opts: {
      installed: string
      stable: string
      betaTag?: string
      preferBetas: boolean
    }) => {
      const plugin: any = {
        name: 'homebridge-mock-plugin',
        installedVersion: opts.installed,
        latestVersion: opts.stable,
        updateAvailable: semverGt(opts.stable, opts.installed),
        updateTag: null,
      }

      const versionsSpy = vi.spyOn(pluginsService, 'getAvailablePluginVersions').mockResolvedValue({
        tags: opts.betaTag
          ? { latest: opts.stable, beta: opts.betaTag }
          : { latest: opts.stable },
        versions: {},
      } as any)

      try {
        await (pluginsService as any).checkForBetaUpdates(plugin, plugin.name, opts.preferBetas)
      } finally {
        versionsSpy.mockRestore()
      }

      return plugin
    }

    it('offers a newer beta even when a stable update is also available', async () => {
      // Regression: the beta preference used to be skipped entirely whenever a
      // stable update existed, so beta users were offered the stable version.
      const plugin = await check({
        installed: '11.29.0',
        stable: '11.29.3',
        betaTag: '11.30.0-beta.2',
        preferBetas: true,
      })

      expect(plugin.latestVersion).toBe('11.30.0-beta.2')
      expect(plugin.updateAvailable).toBe(true)
      expect(plugin.updateTag).toBe('beta')
    })

    it('keeps the stable when it has overtaken the beta line', async () => {
      // A prerelease sorts below its own release, so a beta user should not be
      // sent backwards from 11.30.0 to 11.30.0-beta.2.
      const plugin = await check({
        installed: '11.30.0-beta.1',
        stable: '11.30.0',
        betaTag: '11.30.0-beta.2',
        preferBetas: true,
      })

      expect(plugin.latestVersion).toBe('11.30.0')
      expect(plugin.updateTag).toBeNull()
    })

    it('offers a beta to a user on the current stable', async () => {
      const plugin = await check({
        installed: '11.29.3',
        stable: '11.29.3',
        betaTag: '11.30.0-beta.2',
        preferBetas: true,
      })

      expect(plugin.latestVersion).toBe('11.30.0-beta.2')
      expect(plugin.updateTag).toBe('beta')
    })

    it('does not offer betas when the preference is off', async () => {
      const plugin = await check({
        installed: '11.29.0',
        stable: '11.29.3',
        betaTag: '11.30.0-beta.2',
        preferBetas: false,
      })

      expect(plugin.latestVersion).toBe('11.29.3')
      expect(plugin.updateTag).toBeNull()
    })

    it('reports no update when already on the newest beta', async () => {
      const plugin = await check({
        installed: '11.30.0-beta.2',
        stable: '11.29.3',
        betaTag: '11.30.0-beta.2',
        preferBetas: true,
      })

      expect(plugin.updateAvailable).toBe(false)
    })

    it('keeps the stable when the requested tag does not exist (#2982)', async () => {
      // Most packages publish no beta tag, so the candidate is undefined. Only
      // beatsInstalled guarded it, leaving beatsStable to call gt(undefined) as
      // soon as a stable update existed, which aborted the whole npm lookup.
      const plugin = await check({
        installed: '11.29.0',
        stable: '11.29.3',
        preferBetas: true,
      })

      expect(plugin.latestVersion).toBe('11.29.3')
      expect(plugin.updateAvailable).toBe(true)
      expect(plugin.updateTag).toBeNull()
    })

    it('reports no update when the requested tag does not exist', async () => {
      const plugin = await check({
        installed: '11.29.3',
        stable: '11.29.3',
        preferBetas: true,
      })

      expect(plugin.latestVersion).toBe('11.29.3')
      expect(plugin.updateAvailable).toBe(false)
      expect(plugin.updateTag).toBeNull()
    })
  })

  describe('getAllowedInstallScripts (#2909)', () => {
    const call = (name: string, version: string) =>
      (pluginsNpmService as any).getAllowedInstallScripts(name, version) as Promise<{ allowed: string[], withScripts: string[] }>

    beforeEach(() => {
      // Prime the cached npm major version so the tests never shell out.
      ;(pluginsNpmService as any).npmMajorVersion = 12
    })

    it('returns empty lists on npm older than 12 without hitting the registry', async () => {
      ;(pluginsNpmService as any).npmMajorVersion = 10
      const getSpy = vi.spyOn(httpService, 'get')

      await expect(call('homebridge-mock-plugin', '1.0.0')).resolves.toEqual({ allowed: [], withScripts: [] })
      expect(getSpy).not.toHaveBeenCalled()
      getSpy.mockRestore()
    })

    it('allows the plugin itself plus map-form allowScripts entries, keys verbatim', async () => {
      const getSpy = vi.spyOn(httpService, 'get').mockReturnValue(of({
        data: {
          versions: {
            '1.0.0': {
              allowScripts: {
                '@stoprocent/noble@2.3.4': true,
                'ffmpeg-for-homebridge': true,
                'blocked-package': false,
              },
            },
          },
        },
      }) as any)

      // The plugin itself has no install script, so it is allowed but is not
      // expected to run anything.
      await expect(call('homebridge-mock-plugin', '1.0.0')).resolves.toEqual({
        allowed: [
          'homebridge-mock-plugin',
          '@stoprocent/noble@2.3.4',
          'ffmpeg-for-homebridge',
        ],
        withScripts: [
          '@stoprocent/noble@2.3.4',
          'ffmpeg-for-homebridge',
        ],
      })
      getSpy.mockRestore()
    })

    it('reports the plugin itself as script-running when its manifest has an install script', async () => {
      const getSpy = vi.spyOn(httpService, 'get').mockReturnValue(of({
        data: {
          versions: {
            '1.0.0': {
              scripts: { postinstall: 'node scripts/setup.js' },
            },
          },
        },
      }) as any)

      await expect(call('homebridge-mock-plugin', '1.0.0')).resolves.toEqual({
        allowed: ['homebridge-mock-plugin'],
        withScripts: ['homebridge-mock-plugin@1.0.0'],
      })
      getSpy.mockRestore()
    })

    it('honours the registry hasInstallScript flag when scripts are stripped', async () => {
      const getSpy = vi.spyOn(httpService, 'get').mockReturnValue(of({
        data: {
          versions: {
            '1.0.0': { hasInstallScript: true },
          },
        },
      }) as any)

      await expect(call('homebridge-mock-plugin', '1.0.0')).resolves.toEqual({
        allowed: ['homebridge-mock-plugin'],
        withScripts: ['homebridge-mock-plugin@1.0.0'],
      })
      getSpy.mockRestore()
    })

    it('allows array-form allowScripts entries', async () => {
      const getSpy = vi.spyOn(httpService, 'get').mockReturnValue(of({
        data: {
          versions: {
            '2.0.0': {
              allowScripts: ['ffmpeg-for-homebridge'],
            },
          },
        },
      }) as any)

      await expect(call('homebridge-mock-plugin', '2.0.0')).resolves.toEqual({
        allowed: ['homebridge-mock-plugin', 'ffmpeg-for-homebridge'],
        withScripts: ['ffmpeg-for-homebridge'],
      })
      getSpy.mockRestore()
    })

    it('still allows the plugin itself when it declares no allowScripts', async () => {
      const getSpy = vi.spyOn(httpService, 'get').mockReturnValue(of({
        data: {
          versions: { '1.0.0': {} },
        },
      }) as any)

      await expect(call('homebridge-mock-plugin', '1.0.0')).resolves.toEqual({
        allowed: ['homebridge-mock-plugin'],
        withScripts: [],
      })
      getSpy.mockRestore()
    })

    it('still allows the plugin itself when the registry lookup fails', async () => {
      const getSpy = vi.spyOn(httpService, 'get').mockImplementation(() => {
        throw new Error('registry unreachable')
      })

      await expect(call('homebridge-mock-plugin', '1.0.0')).resolves.toEqual({
        allowed: ['homebridge-mock-plugin'],
        withScripts: [],
      })
      getSpy.mockRestore()
    })
  })

  describe('getHomebridgeUiPackage - which install sets the version', () => {
    let shadowPath: string
    let runningPath: string

    beforeEach(async () => {
      runningPath = resolve(uiBasePath())
      shadowPath = resolve(testStoragePath(), 'fake-ui', 'node_modules', 'homebridge-config-ui-x')
      await mkdir(shadowPath, { recursive: true })
      await writeFile(join(shadowPath, 'package.json'), JSON.stringify({
        name: 'homebridge-config-ui-x',
        version: '0.0.1-shadow',
      }))

      // customPluginPath is searched first by getBasePaths(), so a copy of the UI in
      // the plugin directory is returned before the one actually running
      vi.spyOn(pluginsService as any, 'getInstalledModules').mockResolvedValue([
        {
          name: 'homebridge-config-ui-x',
          path: resolve(shadowPath, '..'),
          installPath: shadowPath,
        },
        {
          name: 'homebridge-config-ui-x',
          path: resolve(runningPath, '..'),
          installPath: runningPath,
        },
      ])
      // keep the npm lookup out of it - this is only about which package.json is read
      vi.spyOn(pluginsService as any, 'getPluginFromNpm').mockImplementation(async (pkg: any) => {
        pkg.latestVersion = null
        return pkg
      })

      // the duplicate warning fires once per process, so clear it between tests
      ;(pluginsService as any).warnedDuplicateUiInstall = false
    })

    // Regression: a second copy of the UI in the plugin directory shadowed the real
    // installation, so the UI reported that copy's version as its own. On a beta that
    // meant being offered an "update" to the version already running - and npm puts the
    // copy back on every plugin update, so it kept coming back.
    it('reports the version of the install that is actually running', async () => {
      const running = await readJson(join(runningPath, 'package.json'))

      const uiPackage = await pluginsService.getHomebridgeUiPackage()

      expect(uiPackage.installedVersion).toBe(running.version)
      expect(uiPackage.installedVersion).not.toBe('0.0.1-shadow')
    })

    it('still works when only one installation is found', async () => {
      vi.spyOn(pluginsService as any, 'getInstalledModules').mockResolvedValue([
        {
          name: 'homebridge-config-ui-x',
          path: resolve(shadowPath, '..'),
          installPath: shadowPath,
        },
      ])

      const uiPackage = await pluginsService.getHomebridgeUiPackage()

      expect(uiPackage.installedVersion).toBe('0.0.1-shadow')
    })

    it('falls back to the first match when none of them is the running install', async () => {
      const otherPath = resolve(testStoragePath(), 'fake-ui-2', 'node_modules', 'homebridge-config-ui-x')
      await mkdir(otherPath, { recursive: true })
      await writeFile(join(otherPath, 'package.json'), JSON.stringify({
        name: 'homebridge-config-ui-x',
        version: '0.0.2-other',
      }))
      vi.spyOn(pluginsService as any, 'getInstalledModules').mockResolvedValue([
        {
          name: 'homebridge-config-ui-x',
          path: resolve(shadowPath, '..'),
          installPath: shadowPath,
        },
        {
          name: 'homebridge-config-ui-x',
          path: resolve(otherPath, '..'),
          installPath: otherPath,
        },
      ])

      // no throw, and a deterministic answer rather than whichever the scan happened to hit
      const uiPackage = await pluginsService.getHomebridgeUiPackage()

      expect(uiPackage.installedVersion).toBe('0.0.1-shadow')
    })

    // UIX_BASE_PATH can be set by the user through UIX_BASE_PATH_OVERRIDE, so it will not
    // always be normalised the way resolve() leaves it. Comparing raw strings would miss
    // the running install and quietly fall back to the shadow copy.
    it('matches the running install despite a trailing separator on UIX_BASE_PATH', async () => {
      const original = process.env.UIX_BASE_PATH
      process.env.UIX_BASE_PATH = `${original}${sep}`

      try {
        const running = await readJson(join(runningPath, 'package.json'))
        const uiPackage = await pluginsService.getHomebridgeUiPackage()

        expect(uiPackage.installedVersion).toBe(running.version)
      } finally {
        process.env.UIX_BASE_PATH = original
      }
    })

    describe('the duplicate-install warning', () => {
      let warnSpy: any

      beforeEach(() => {
        warnSpy = vi.spyOn((pluginsService as any).logger, 'warn').mockImplementation(() => {})
      })

      it('names both installations so the stale one can be removed', async () => {
        await pluginsService.getHomebridgeUiPackage()

        expect(warnSpy).toHaveBeenCalledTimes(1)
        const message = warnSpy.mock.calls[0][0]
        expect(message).toContain(shadowPath)
        expect(message).toContain(runningPath)
      })

      // npm reinstates the duplicate on every plugin update, and this runs on every
      // plugin-list refresh - so warning each time would be a steady drip in the log
      it('warns only once, not on every refresh', async () => {
        await pluginsService.getHomebridgeUiPackage()
        await pluginsService.getHomebridgeUiPackage()
        await pluginsService.getHomebridgeUiPackage()

        expect(warnSpy).toHaveBeenCalledTimes(1)
      })

      it('stays quiet for the normal single-installation case', async () => {
        vi.spyOn(pluginsService as any, 'getInstalledModules').mockResolvedValue([
          {
            name: 'homebridge-config-ui-x',
            path: resolve(runningPath, '..'),
            installPath: runningPath,
          },
        ])

        await pluginsService.getHomebridgeUiPackage()

        expect(warnSpy).not.toHaveBeenCalled()
      })
    })

    // The fix above only worked because getInstalledModules() had been mocked to contain
    // the running install. On a real hb-service setup the running install sits outside
    // every scanned base path, and the safety net that adds it back only ran when no copy
    // of the UI was found at all - so the shadow copy suppressed it and became the only
    // candidate. That put a beta Pi back in exactly the original broken state, reporting
    // the shadow's stable version and offering an update to the beta already running.
    describe('when the running install is outside the scanned paths', () => {
      beforeEach(() => {
        vi.restoreAllMocks()
        // only the shadow copy is discoverable, as on a real Pi
        vi.spyOn(pluginsService as any, 'paths', 'get').mockReturnValue([
          resolve(shadowPath, '..'),
        ])
        vi.spyOn(pluginsService as any, 'getPluginFromNpm').mockImplementation(async (pkg: any) => {
          pkg.latestVersion = null
          return pkg
        })
        ;(pluginsService as any).warnedDuplicateUiInstall = false
      })

      it('still finds the running install in the module scan', async () => {
        const modules = await (pluginsService as any).getInstalledModules()
        const uiModules = modules.filter((x: any) => x.name === 'homebridge-config-ui-x')

        expect(uiModules.map((x: any) => resolve(x.installPath))).toContain(runningPath)
      })

      it('reports the running version, not the shadow copy it happens to find', async () => {
        const running = await readJson(join(runningPath, 'package.json'))

        const uiPackage = await pluginsService.getHomebridgeUiPackage()

        expect(uiPackage.installedVersion).toBe(running.version)
        expect(uiPackage.installedVersion).not.toBe('0.0.1-shadow')
      })
    })
  })

  describe('plugin bundles - which release is used', () => {
    // Keep these examples the same as the ones for `getLetterRelease` in homebridge/plugins
    it.each([
      ['homebridge-hue', 'bundles-h'],
      ['homebridge-zigbee-nt', 'bundles-z'],
      ['@homebridge-plugins/homebridge-govee', 'bundles-g'],
      ['@scope/example', 'bundles-e'],
      ['homebridge', 'bundles-h'],
      ['homebridge-Example', 'bundles-e'],
      ['homebridge-3em', 'bundles-other'],
      ['homebridge-', 'bundles-other'],
    ])('looks for %s in %s', async (name, release) => {
      const configService = app.get(ConfigService)
      const before = {
        usePluginBundles: configService.usePluginBundles,
        customPluginPath: configService.customPluginPath,
        strictPluginResolution: configService.strictPluginResolution,
      }
      Object.assign(configService, { usePluginBundles: true, customPluginPath: '/plugins', strictPluginResolution: true })
      const head = vi.spyOn((pluginsService as any).httpService, 'head').mockReturnValue(of({}))
      const npm = vi.spyOn(pluginsNpmService as any, 'runNpmCommand').mockResolvedValue(undefined)

      try {
        const pluginAction = { name, version: '1.2.3' }
        expect(await pluginsService.isPluginBundleAvailable(pluginAction)).toBe(true)
        expect(head).toHaveBeenCalledWith(
          `https://github.com/homebridge/plugins/releases/download/${release}/${name.replace('/', '@')}-1.2.3.sha256`,
        )

        await pluginsService.doPluginBundleUpdate(pluginAction, new EventEmitter())
        expect((npm.mock.calls[0][0] as string[]).slice(1)).toEqual([name, '1.2.3', '/plugins', release])
      } finally {
        Object.assign(configService, before)
        head.mockRestore()
        npm.mockRestore()
      }
    })
  })

  describe('manageUi - which install gets updated', () => {
    let npmSpy: any
    let runningParent: string
    let shadowParent: string

    beforeEach(async () => {
      runningParent = dirname(resolve(uiBasePath()))
      shadowParent = resolve(testStoragePath(), 'fake-ui-plugins', 'node_modules')

      // the plugin list dedupes in favour of the non-global copy, so the shadow
      // comes first - exactly the order manageUi used to take blindly
      ;(pluginsService as any).installedPlugins = [
        { name: 'homebridge-config-ui-x', installPath: shadowParent, globalInstall: false },
        { name: 'homebridge-config-ui-x', installPath: runningParent, globalInstall: true },
      ]

      vi.spyOn(pluginsService as any, 'getInstalledPlugins').mockResolvedValue([])
      vi.spyOn(pluginsService as any, 'isUiUpdateBundleAvailable').mockResolvedValue('')
      vi.spyOn(pluginsNpmService as any, 'applyAllowScripts').mockResolvedValue(undefined)
      vi.spyOn(pluginsNpmService as any, 'cleanNpmCache').mockResolvedValue(undefined)
      npmSpy = vi.spyOn(pluginsNpmService as any, 'runNpmCommand').mockResolvedValue(undefined)
    })

    // Regression: the UI carries the 'homebridge-plugin' keyword, so it is deduped like
    // a plugin and the dedup prefers a non-global copy. A second copy of the UI under the
    // plugin path was therefore the one npm updated, leaving the install that is actually
    // running untouched - so the same update kept being offered after every restart.
    it('installs into the installation that is actually running', async () => {
      await (pluginsService as any).manageUi(
        'install',
        { name: 'homebridge-config-ui-x', version: '9.9.9' },
        new EventEmitter(),
      )

      expect(npmSpy).toHaveBeenCalledTimes(1)
      const [, cwd] = npmSpy.mock.calls[0]
      expect(cwd).toBe(resolve(runningParent, '../'))
      expect(cwd).not.toBe(resolve(shadowParent, '../'))
    })

    it('falls back to the only installation when there is just one', async () => {
      ;(pluginsService as any).installedPlugins = [
        { name: 'homebridge-config-ui-x', installPath: shadowParent, globalInstall: false },
      ]

      await (pluginsService as any).manageUi(
        'install',
        { name: 'homebridge-config-ui-x', version: '9.9.9' },
        new EventEmitter(),
      )

      const [, cwd] = npmSpy.mock.calls[0]
      expect(cwd).toBe(resolve(shadowParent, '../'))
    })
  })

  it('updates the ui on the first request after a start, before the plugin list was ever loaded', async () => {
    // homebridge-updater can ask for this before any browser has opened the plugins page
    const configService = app.get(ConfigService)
    const beforePath = configService.customPluginPath
    configService.customPluginPath = undefined
    ;(pluginsService as any).installedPlugins = undefined
    const loaded = vi.spyOn(pluginsService, 'getInstalledPlugins').mockImplementation(async () => {
      ;(pluginsService as any).installedPlugins = [
        {
          name: configService.name,
          installPath: resolve(uiBasePath(), '..'),
          globalInstall: true,
        },
      ]
      return (pluginsService as any).installedPlugins
    })
    vi.spyOn(pluginsService as any, 'isUiUpdateBundleAvailable').mockResolvedValue(false)
    // Without these two the test ran a real `npm cache clean --force` on the machine, which is
    // slow enough to time out, and then left customPluginPath unset for the tests after it
    vi.spyOn(pluginsNpmService as any, 'applyAllowScripts').mockResolvedValue(undefined)
    const cacheClean = vi.spyOn(pluginsNpmService as any, 'cleanNpmCache').mockResolvedValue(undefined)
    const npm = vi.spyOn(pluginsNpmService as any, 'runNpmCommand').mockResolvedValue(undefined)
    try {
      await (pluginsService as any).manageUi('install', { name: configService.name, version: '5.30.2' }, new EventEmitter())
      expect(npm).toHaveBeenCalledOnce()
      expect(cacheClean).toHaveBeenCalledOnce()
    } finally {
      configService.customPluginPath = beforePath
      loaded.mockRestore()
      vi.restoreAllMocks()
    }
  })

  it('a plugin lookup right after a version list still finds the plugin', async () => {
    // npm answers the version list with a short document that has no keywords. Both used one cache key, so for a
    // minute after opening "manage version" an exact-name search came back empty.
    const short = {
      'name': 'homebridge-cachetest',
      'dist-tags': { latest: '1.0.0' },
      'versions': {
        '1.0.0': { version: '1.0.0' },
      },
    }
    const full = {
      ...short,
      keywords: ['homebridge-plugin'],
      description: 'x',
      time: { modified: '2026-11-15T00:00:00.000Z' },
      maintainers: [],
    }
    const get = vi.spyOn(httpService, 'get').mockImplementation(((_url: string, options?: any) => of({
      data: options?.headers?.accept?.includes('install-v1')
        ? short
        : full,
    })) as any)
    try {
      await pluginsService.getAvailablePluginVersions('homebridge-cachetest')
      const found = await pluginsService.searchNpmRegistrySingle('homebridge-cachetest')
      expect(found.map(p => p.name)).toEqual(['homebridge-cachetest'])
    } finally {
      get.mockRestore()
    }
  })

  it('closing the app waits for an npm run in progress, so it is never killed part-way', async () => {
    let finish!: () => void
    const order: string[] = []
    void (pluginsService as any).queuePackageOperation(() => new Promise<void>((resolve) => {
      finish = () => {
        order.push('npm finished')
        resolve()
      }
    }))

    const closing = pluginsService.beforeApplicationShutdown().then(() => order.push('closed'))
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(order).toEqual([])

    finish()
    await closing
    expect(order).toEqual(['npm finished', 'closed'])
    ;(pluginsService as any).closing = false
  })

  it('closing the app waits only for the run in progress, and drops the queued ones', async () => {
    // Regression: it waited for every queued run (each up to 30 minutes), while hb-service had already stopped
    // Homebridge, so all accessories stayed offline for the whole queue (decided by BP: the run in progress only)
    let finish!: () => void
    const order: string[] = []
    const first = (pluginsService as any).queuePackageOperation(() => new Promise<void>((resolve) => {
      finish = () => {
        order.push('first finished')
        resolve()
      }
    }))
    const queued = vi.fn(async () => order.push('queued ran'))
    const second = (pluginsService as any).queuePackageOperation(queued).catch((e: Error) => e.message)
    await new Promise(resolve => setTimeout(resolve, 10))

    try {
      const closing = pluginsService.beforeApplicationShutdown().then(() => order.push('closed'))
      await expect((pluginsService as any).queuePackageOperation(async () => undefined)).rejects.toThrow('closing')

      finish()
      await first
      await closing

      expect(queued).not.toHaveBeenCalled()
      expect(await second).toContain('closed before this package update started')
      expect(order).toEqual(['first finished', 'closed'])
    } finally {
      ;(pluginsService as any).closing = false
    }
  })

  it('removes a synology @eaDir folder from the plugin folder before npm runs', async () => {
    const configService = app.get(ConfigService)
    const eaDir = resolve(configService.customPluginPath!, '@eaDir')
    await mkdir(eaDir, { recursive: true })
    await writeFile(join(eaDir, 'SYNO@.fileindexdb'), 'x')

    await (pluginsNpmService as any).removeSynologyMetadata()

    expect(await pathExists(eaDir)).toBe(false)
  })

  describe('the "major" update policy', () => {
    it('offers the newest stable version of the same major, never a beta', () => {
      const available = [
        '2.5.0',
        '2.5.1-beta.2',
        '2.5.1-beta.1',
        '2.4.9',
        '3.0.0',
        '3.0.0-alpha.1',
      ]
      expect(latestStableInSameMajor(available, '2.5.0')).toBeUndefined()
      expect(latestStableInSameMajor([...available, '2.6.0'], '2.5.0')).toBe('2.6.0')
      expect(latestStableInSameMajor(available, '2.4.0')).toBe('2.5.0')
      // Someone on a beta is offered the stable release of it
      expect(latestStableInSameMajor([...available, '2.5.1'], '2.5.1-beta.2')).toBe('2.5.1')
    })

    it('is what getHomebridgePackage offers', async () => {
      const configService = app.get(ConfigService)
      const before = configService.ui.homebridgeUpdatePolicy
      configService.ui.homebridgeUpdatePolicy = 'major'
      const installPath = resolve(testStoragePath(), 'fake-homebridge-major', 'node_modules', 'homebridge')
      await mkdir(installPath, { recursive: true })
      await writeFile(join(installPath, 'package.json'), JSON.stringify({ name: 'homebridge', version: '2.5.0' }))
      vi.spyOn(pluginsService as any, 'getInstalledModules').mockResolvedValue([
        { name: 'homebridge', path: installPath, installPath },
      ])
      vi.spyOn(pluginsService as any, 'parsePackageJson').mockResolvedValue({
        name: 'homebridge',
        installedVersion: '2.5.0',
        latestVersion: '2.5.0',
      })
      vi.spyOn(pluginsService, 'getAvailablePluginVersions').mockResolvedValue({
        versions: { '2.5.0': {}, '2.5.1-beta.2': {}, '3.0.0': {} },
      } as any)
      try {
        const homebridge = await pluginsService.getHomebridgePackage()
        expect(homebridge.updateAvailable).toBe(false)
        expect(homebridge.latestVersion).not.toBe('2.5.1-beta.2')
      } finally {
        configService.ui.homebridgeUpdatePolicy = before
        vi.restoreAllMocks()
        await remove(resolve(testStoragePath(), 'fake-homebridge-major'))
      }
    })
  })

  describe('getHomebridgePackage - which install sets the version (#2897)', () => {
    let configService: ConfigService
    let fakeInstallPath: string

    beforeEach(async () => {
      configService = app.get(ConfigService)
      fakeInstallPath = resolve(testStoragePath(), 'fake-homebridge', 'node_modules', 'homebridge')
      await mkdir(fakeInstallPath, { recursive: true })
      await writeFile(join(fakeInstallPath, 'package.json'), JSON.stringify({ name: 'homebridge', version: '2.1.1' }))

      vi.spyOn(pluginsService as any, 'getInstalledModules').mockResolvedValue([
        { name: 'homebridge', path: fakeInstallPath, installPath: fakeInstallPath },
      ])
      vi.spyOn(pluginsService as any, 'parsePackageJson').mockResolvedValue({
        name: 'homebridge',
        installedVersion: '2.1.1',
        latestVersion: '2.2.0',
      })
      configService.ui.homebridgeUpdatePolicy = 'none'
    })

    it('does not let a discovered-but-not-running install overwrite the IPC version', async () => {
      // hb-service reported launching a copy that is not among the scanned paths
      // (the reporter had an apt install plus one under the plugin path). Without
      // the guard, this disk scan overwrote the real running version, so the UI
      // showed one version on load and another after a refresh.
      configService.runningHomebridgeModulePath = resolve(testStoragePath(), 'some-other-homebridge')
      configService.homebridgeVersion = '1.9.0'

      await pluginsService.getHomebridgePackage()

      expect(configService.homebridgeVersion).toBe('1.9.0')
    })

    it('uses the running install when two Homebridge installations are discovered', async () => {
      const runningInstallPath = resolve(testStoragePath(), 'running-homebridge', 'node_modules', 'homebridge')
      const runningModulePath = resolve(testStoragePath(), 'running-homebridge-link')
      await mkdir(runningInstallPath, { recursive: true })
      await writeFile(join(runningInstallPath, 'package.json'), JSON.stringify({ name: 'homebridge', version: '1.9.0' }))
      await remove(runningModulePath)
      await symlink(runningInstallPath, runningModulePath, 'junction')

      vi.mocked((pluginsService as any).getInstalledModules).mockResolvedValue([
        { name: 'homebridge', path: fakeInstallPath, installPath: fakeInstallPath },
        { name: 'homebridge', path: runningInstallPath, installPath: runningInstallPath },
      ])
      vi.mocked((pluginsService as any).parsePackageJson).mockImplementation(async (pkg: { version: string }) => ({
        name: 'homebridge',
        installedVersion: pkg.version,
        latestVersion: '2.2.0',
      }))
      // hb-service can report the symlinked path used to launch Homebridge,
      // while plugin discovery finds the real installation directory.
      homebridgeIpcService.setHomebridgeVersion('1.9.0', runningModulePath)

      const homebridge = await pluginsService.getHomebridgePackage()

      expect(homebridge.installedVersion).toBe('1.9.0')
      expect(homebridge.multipleInstances).toBe(true)
      expect(configService.homebridgeVersion).toBe('1.9.0')
    })

    it('sets the version from disk when hb-service has not reported a running module', async () => {
      configService.runningHomebridgeModulePath = undefined
      configService.homebridgeVersion = '1.9.0'

      await pluginsService.getHomebridgePackage()

      expect(configService.homebridgeVersion).toBe('2.1.1')
    })

    it('sets the version from disk when npm cannot be reached, so there is no latest version', async () => {
      // Regression: the function returned before it set the version, so with no internet the version (and the
      // feature flags that follow from it) stayed as it was, unless hb-service had sent it
      vi.mocked((pluginsService as any).parsePackageJson).mockResolvedValue({
        name: 'homebridge',
        installedVersion: '2.1.1',
      })
      configService.runningHomebridgeModulePath = undefined
      configService.homebridgeVersion = '1.9.0'

      await pluginsService.getHomebridgePackage()

      expect(configService.homebridgeVersion).toBe('2.1.1')
    })

    it('sets the version from disk when the discovered install is the running one', async () => {
      configService.runningHomebridgeModulePath = fakeInstallPath
      configService.homebridgeVersion = '1.9.0'

      await pluginsService.getHomebridgePackage()

      expect(configService.homebridgeVersion).toBe('2.1.1')
    })
  })

  describe('getInstalledModules - a running install outside the scanned paths (#2897)', () => {
    let configService: ConfigService
    let scannedPath: string
    let unscannedPath: string

    const getInstalledModules = () =>
      (pluginsService as any).getInstalledModules() as Promise<Array<{ name: string, path: string, installPath: string }>>

    beforeEach(async () => {
      configService = app.get(ConfigService)

      // The copy the base path scan can see, standing in for the stale second install
      scannedPath = resolve(testStoragePath(), 'plugins', 'node_modules', 'homebridge')
      await mkdir(scannedPath, { recursive: true })
      await writeFile(join(scannedPath, 'package.json'), JSON.stringify({ name: 'homebridge', version: '2.1.1' }))

      // The one hb-service actually launched, in an /opt/homebridge style location
      // that is not among the scanned base paths
      unscannedPath = resolve(testStoragePath(), 'opt-homebridge', 'lib', 'node_modules', 'homebridge')
      await mkdir(unscannedPath, { recursive: true })
      await writeFile(join(unscannedPath, 'package.json'), JSON.stringify({ name: 'homebridge', version: '1.9.0' }))

      configService.runningHomebridgeModulePath = unscannedPath
    })

    afterEach(async () => {
      configService.runningHomebridgeModulePath = undefined
      await remove(resolve(testStoragePath(), 'opt-homebridge'))
      await remove(scannedPath)
    })

    // Regression: the scan only ever returned installs under the base paths, so the
    // apt and Pi image location was invisible. findRunningHomebridgeInstall then had
    // nothing to match and getHomebridgePackage fell back to the first discovered
    // install - the copy that is not running.
    it('includes the running install so it can be matched', async () => {
      const modules = await getInstalledModules()
      const homebridgeInstalls = modules.filter(x => x.name === 'homebridge')

      expect(homebridgeInstalls.some(x => x.installPath === unscannedPath)).toBe(true)
    })

    it('reports the running version rather than the discovered one', async () => {
      const homebridge = await pluginsService.getHomebridgePackage()

      expect(homebridge.installedVersion).toBe('1.9.0')
      expect(configService.homebridgeVersion).toBe('1.9.0')
    })

    it('resolves the running path through a symlink without listing it twice', async () => {
      const linkPath = resolve(testStoragePath(), 'opt-homebridge-link')
      await remove(linkPath)
      await symlink(unscannedPath, linkPath, 'junction')
      configService.runningHomebridgeModulePath = linkPath

      const modules = await getInstalledModules()
      const homebridgeInstalls = modules.filter(x => x.name === 'homebridge')

      expect(homebridgeInstalls.filter(x => x.installPath === unscannedPath)).toHaveLength(1)
      expect(homebridgeInstalls.some(x => x.installPath === linkPath)).toBe(false)
      await remove(linkPath)
    })

    it('leaves the scan alone when the running path has no package.json', async () => {
      const emptyPath = resolve(testStoragePath(), 'opt-homebridge', 'empty')
      await mkdir(emptyPath, { recursive: true })
      configService.runningHomebridgeModulePath = emptyPath

      const modules = await getInstalledModules()

      expect(modules.some(x => x.name === 'homebridge' && x.installPath === scannedPath)).toBe(true)
      expect(modules.some(x => x.installPath.endsWith('empty'))).toBe(false)
    })

    it('leaves the scan alone when the running path does not exist', async () => {
      configService.runningHomebridgeModulePath = resolve(testStoragePath(), 'does-not-exist', 'homebridge')

      const modules = await getInstalledModules()

      expect(modules.some(x => x.name === 'homebridge' && x.installPath === scannedPath)).toBe(true)
    })
  })

  describe('performPackageUpdate - the shared restart-free update path', () => {
    // The whole point of the extraction: the update itself must never restart
    // anything. It reports what restart it calls for; the caller (the single
    // package endpoint today, the Update All orchestrator later) decides when.
    const client = new EventEmitter()

    it('updates homebridge and asks for a homebridge restart, doing none itself', async () => {
      const update = vi.spyOn(pluginsService, 'updateHomebridgePackage').mockResolvedValue(undefined as any)
      const restart = vi.spyOn(homebridgeIpcService, 'restartHomebridge').mockImplementation(() => undefined as any)
      const uiRestart = vi.spyOn(pluginsService as any, 'scheduleUiRestart')

      const result = await pluginsService.performPackageUpdate('homebridge', '2.4.0', client)

      expect(update).toHaveBeenCalledWith({ version: '2.4.0' }, client)
      expect(result).toEqual({
        ok: true,
        name: 'homebridge',
        version: '2.4.0',
        restart: { homebridge: true, ui: false, childBridgeUsernames: [] },
      })
      expect(restart).not.toHaveBeenCalled()
      expect(uiRestart).not.toHaveBeenCalled()
    })

    it('updates the ui and asks for a ui restart, without arming the exit timer', async () => {
      const manage = vi.spyOn(pluginsService, 'managePlugin').mockResolvedValue(true)
      const uiRestart = vi.spyOn(pluginsService as any, 'scheduleUiRestart')

      const result = await pluginsService.performPackageUpdate('homebridge-config-ui-x', '5.27.1', client)

      expect(manage).toHaveBeenCalledWith('install', { name: 'homebridge-config-ui-x', version: '5.27.1' }, client)
      expect(result.restart).toEqual({ homebridge: false, ui: true, childBridgeUsernames: [] })
      expect(uiRestart).not.toHaveBeenCalled()
    })

    it('updates a plugin on child bridges and names them instead of asking for a homebridge restart', async () => {
      vi.spyOn(pluginsService, 'managePlugin').mockResolvedValue(true)
      vi.spyOn(pluginsService, 'getPluginChildBridgeUsernames').mockResolvedValue(['0E:11:22:33:44:55'])
      const bridgeRestart = vi.spyOn(childBridgesService, 'restartChildBridge').mockReturnValue(undefined as any)

      const result = await pluginsService.performPackageUpdate('homebridge-mock-plugin', '1.1.0', client)

      expect(result.restart).toEqual({
        homebridge: false,
        ui: false,
        childBridgeUsernames: ['0E:11:22:33:44:55'],
      })
      expect(bridgeRestart).not.toHaveBeenCalled()
    })

    it('updates a main-bridge plugin and asks for a homebridge restart', async () => {
      vi.spyOn(pluginsService, 'managePlugin').mockResolvedValue(true)
      vi.spyOn(pluginsService, 'getPluginChildBridgeUsernames').mockResolvedValue([])

      const result = await pluginsService.performPackageUpdate('homebridge-mock-plugin', '1.1.0', client)

      expect(result.restart).toEqual({ homebridge: true, ui: false, childBridgeUsernames: [] })
    })

    it('reports a failed update instead of throwing, and asks for no restart', async () => {
      vi.spyOn(pluginsService, 'managePlugin').mockRejectedValue(new Error('npm exploded'))

      const result = await pluginsService.performPackageUpdate('homebridge-mock-plugin', '1.1.0', client)

      expect(result.ok).toBe(false)
      expect(result.error).toBe('npm exploded')
      expect(result.restart).toEqual({ homebridge: false, ui: false, childBridgeUsernames: [] })
    })
  })

  describe('filterLocallyHandledScripts (#2909)', () => {
    const call = (scriptPackages: string[], localAllowScripts: unknown) =>
      (pluginsNpmService as any).filterLocallyHandledScripts(scriptPackages, localAllowScripts) as string[]

    it('keeps every package when there is no local allowScripts', () => {
      expect(call(['homebridge-mock-plugin@1.0.0', 'ffmpeg-for-homebridge'], undefined))
        .toEqual(['homebridge-mock-plugin@1.0.0', 'ffmpeg-for-homebridge'])
    })

    it('drops packages allowed with a bare name', () => {
      expect(call(['homebridge-mock-plugin@1.0.0'], { 'homebridge-mock-plugin': true }))
        .toEqual([])
    })

    it('drops packages allowed with the exact version pin', () => {
      expect(call(['homebridge-mock-plugin@1.0.0'], { 'homebridge-mock-plugin@1.0.0': true }))
        .toEqual([])
    })

    it('keeps a package whose true entry pins a different version', () => {
      // Updating 1.0.0 -> 1.1.0 with a stale pin still blocks the script, so
      // the warning must fire.
      expect(call(['homebridge-mock-plugin@1.1.0'], { 'homebridge-mock-plugin@1.0.0': true }))
        .toEqual(['homebridge-mock-plugin@1.1.0'])
    })

    it('drops explicitly denied packages whatever version the entry names', () => {
      expect(call(
        ['homebridge-mock-plugin@1.1.0', '@scarf/scarf'],
        { 'homebridge-mock-plugin@1.0.0': false, '@scarf/scarf': false },
      )).toEqual([])
    })

    it('handles scoped dependency keys with version pins', () => {
      expect(call(
        ['@stoprocent/noble@2.3.4', 'ffmpeg-for-homebridge'],
        { '@stoprocent/noble@2.3.4': true },
      )).toEqual(['ffmpeg-for-homebridge'])
    })

    it('treats array-form local entries as allowed', () => {
      expect(call(
        ['homebridge-mock-plugin@1.0.0', 'ffmpeg-for-homebridge'],
        ['ffmpeg-for-homebridge'],
      )).toEqual(['homebridge-mock-plugin@1.0.0'])
    })
  })

  afterAll(async () => {
    // Close first: PluginsService.onModuleDestroy clears any restart still
    // pending, so nothing can fire once the spy is gone.
    await app.close()
    exitSpy.mockRestore()
    killSpy.mockRestore()
  })
})
