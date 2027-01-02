import type { Plugin } from '@/app/core/plugins/manage-plugins.interfaces'
import type { FakeApi, FakeCache, FakeIoNamespace, FakeModalService, FakeSettings, FakeToastr, FakeWs } from '@/testing'
import type { ComponentFixture } from '@angular/core/testing'

import { NO_ERRORS_SCHEMA } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'
import { provideRouter, Router } from '@angular/router'
import { NgbTooltip } from '@ng-bootstrap/ng-bootstrap/tooltip'
import { Subject } from 'rxjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PluginsCacheService } from '@/app/core/caching/plugins-cache.service'
import { ServerPairingsCacheService } from '@/app/core/caching/server-pairings-cache.service'
import { RestartHomebridgeComponent } from '@/app/core/components/restart-homebridge/restart-homebridge.component'
import { SpinnerComponent } from '@/app/core/components/spinner/spinner.component'
import { ManagePluginsService } from '@/app/core/plugins/manage-plugins.service'
import { UpdateAllModalComponent } from '@/app/core/update-all/update-all-modal.component'
import { ADD_PLUGINS_TEXTS } from '@/app/modules/plugins/add-plugins-texts'
import { PluginCardComponent } from '@/app/modules/plugins/plugin-card/plugin-card.component'
import { PluginSupportComponent } from '@/app/modules/plugins/plugin-support/plugin-support.component'
import { PluginsComponent } from '@/app/modules/plugins/plugins.component'
import { cacheStub, expectMenuKeys, expectOneLineHeader, fakeApi, fakeWs, makeAuth, makeSettings, modalServiceSpy, toastrStub } from '@/testing'
import { provideFakes, provideTestTranslate } from '@/testing/providers'

/**
 * The plugins page.
 *
 * `sortPlugins` is covered on its own in `plugins.component.spec.ts` — this is
 * everything around it, and three parts of it are easy to break quietly:
 *
 * ⚠️ **the metadata is filled in before the grid is published.** Every card reads
 * `isConfigured`, `hasChildBridges` and friends, which are derived here rather than
 * sent by the server. Publishing the list first makes every card flash its "needs
 * setup" icon on each page load.
 *
 * ⚠️ **concurrent loads are deduped.** On a fresh mount the websocket-connected
 * subscriber and the router's NavigationEnd both trigger a load; without sharing
 * the in-flight promise the page does the work twice.
 *
 * ⚠️ **search results hide one of each scoped/unscoped pair.** A plugin that has
 * moved to `@homebridge-plugins/…` appears twice in a search, and which one to show
 * depends on which the user has installed. Showing both offers an install that
 * would clash with what is already there.
 */
describe('the plugins page', () => {
  let api: FakeApi
  let ws: FakeWs
  let io: FakeIoNamespace
  let modal: FakeModalService
  let settings: FakeSettings
  let toastr: FakeToastr
  let pluginsCache: FakeCache<Plugin[]>
  let pairingsCache: FakeCache<any[]>
  let managePlugins: { onPluginListRefresh: Subject<void> } & Record<'settings' | 'openUpdateAllModal' | 'pluginInfo' | 'installAlternateVersion', ReturnType<typeof vi.fn>>
  let fixture: ComponentFixture<PluginsComponent>

  /**
   * A plugin as the server reports it.
   * @param name - the plugin name
   * @param overrides - fields to change
   */
  function plugin(name: string, overrides: Partial<Plugin> = {}): Plugin {
    return {
      name,
      displayName: name,
      installedVersion: '1.0.0',
      latestVersion: '1.0.0',
      config: [],
      ...overrides,
    } as Plugin
  }

  /**
   * Build the page.
   * @param options - how to set it up
   * @param options.installed - what the plugins cache holds
   * @param options.env - settings env overrides
   * @param options.admin - whether the signed-in user is an admin
   * @param options.pairings - what the pairings cache holds
   * @param options.url - the current url, for the query-parameter actions
   * @param options.connected - whether the child-bridges socket starts connected
   */
  function create(options: {
    installed?: Plugin[]
    env?: Record<string, any>
    admin?: boolean
    pairings?: any[]
    url?: string
    connected?: boolean
  } = {}) {
    TestBed.resetTestingModule()
    api = fakeApi()
    ws = fakeWs()
    modal = modalServiceSpy()
    toastr = toastrStub()
    settings = makeSettings({
      env: { recommendChildBridges: true, ...options.env },
    })
    pluginsCache = cacheStub<Plugin[]>(options.installed ?? [])
    pairingsCache = cacheStub<any[]>(options.pairings ?? [])
    managePlugins = {
      onPluginListRefresh: new Subject<void>(),
      settings: vi.fn(),
      pluginInfo: vi.fn(),
      installAlternateVersion: vi.fn(),
      // routes through the fake modal service so the specs can reach the ref
      openUpdateAllModal: vi.fn(() => modal.open(UpdateAllModalComponent)),
    }

    io = ws.namespace('child-bridges', { connected: options.connected ?? true })
    io.socket.respondTo('get-homebridge-child-bridge-status', [])

    TestBed.configureTestingModule({
      imports: [PluginsComponent],
      providers: [
        provideRouter([]),
        provideTestTranslate(),
        provideFakes({
          api,
          ws,
          modal,
          settings,
          toastr,
          auth: makeAuth({
            user: { username: 'admin', admin: options.admin ?? true },
          }),
        }),
        { provide: PluginsCacheService, useValue: pluginsCache },
        { provide: ServerPairingsCacheService, useValue: pairingsCache },
        { provide: ManagePluginsService, useValue: managePlugins },
      ],
    })

    TestBed.overrideComponent(PluginsComponent, {
      remove: {
        imports: [PluginCardComponent, SpinnerComponent],
      },
      add: {
        schemas: [NO_ERRORS_SCHEMA],
      },
    })

    const router = TestBed.inject(Router)
    if (options.url) {
      vi.spyOn(router, 'url', 'get').mockReturnValue(options.url)
    }
    vi.spyOn(router, 'navigate').mockResolvedValue(true)

    fixture = TestBed.createComponent(PluginsComponent)
    fixture.detectChanges()
    return fixture.componentInstance
  }

  /** Let the page's loads settle. */
  async function settle() {
    for (let tick = 0; tick < 20; tick += 1) {
      await Promise.resolve()
    }
  }

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(console.error).mockClear()
    document.body.className = ''
  })

  afterEach(() => {
    vi.useRealTimers()
    document.body.className = ''
  })

  describe('loading the installed plugins', () => {
    it('sets the page title', () => {
      create()

      expect(settings.setPageTitle).toHaveBeenCalledWith('menu.label_plugins')
    })

    it('shows what is installed', async () => {
      create({
        installed: [
          plugin('homebridge-example'),
        ],
      })
      const page = fixture.componentInstance
      await settle()

      expect(page.installedPlugins().map(p => p.name)).toEqual(['homebridge-example'])
      expect(page.loading()).toBe(false)
    })

    it('never lists itself', async () => {
      // The UI cannot be managed from its own plugin card
      const page = create({
        installed: [
          plugin('homebridge-config-ui-x'),
          plugin('homebridge-example'),
        ],
      })
      await settle()

      expect(page.installedPlugins().map(p => p.name)).toEqual(['homebridge-example'])
    })

    it('does the work once when both triggers fire on a fresh mount', async () => {
      // ⚠️ The websocket-connected subscriber and the router both ask for a load
      const page = create({
        installed: [
          plugin('homebridge-example'),
        ],
      })
      // Let the mount's own load finish first, or these two just join that one
      // and the test passes without proving anything
      await settle()
      pluginsCache.get.mockClear()

      void (page as any).loadInstalledPlugins()
      void (page as any).loadInstalledPlugins()
      await settle()

      expect(pluginsCache.get).toHaveBeenCalledTimes(1)
    })

    it('loads again once the first load has finished', async () => {
      const page = create({
        installed: [
          plugin('homebridge-example'),
        ],
      })
      await settle()
      pluginsCache.get.mockClear()

      await (page as any).loadInstalledPlugins()
      await (page as any).loadInstalledPlugins()

      expect(pluginsCache.get).toHaveBeenCalledTimes(2)
    })

    it('reloads when the plugin service says the list changed', async () => {
      const page = create({
        installed: [
          plugin('homebridge-example'),
        ],
      })
      await settle()
      pluginsCache.get.mockClear()

      managePlugins.onPluginListRefresh.next()
      await settle()

      expect(pluginsCache.get).toHaveBeenCalled()
      expect(page).toBeDefined()
    })

    it('says so when the list cannot be loaded', async () => {
      // The page is otherwise an empty grid that looks like "no plugins"
      const page = create()
      await settle()
      pluginsCache.get.mockRejectedValue(new Error('server unavailable'))

      await (page as any).loadInstalledPlugins()

      expect(page.mainError()).toBe(true)
      expect(page.loading()).toBe(false)
      expect(toastr.error).toHaveBeenCalled()
    })

    it('clears the error on a load that works', async () => {
      const page = create({
        installed: [
          plugin('homebridge-example'),
        ],
      })
      await settle()
      page.mainError.set(true)

      await (page as any).loadInstalledPlugins()

      expect(page.mainError()).toBe(false)
    })

    it('leaves search mode when the installed list is loaded', async () => {
      // The router and websocket subscribers do not clear the flag themselves
      const page = create({
        installed: [
          plugin('homebridge-example'),
        ],
      })
      await settle()
      page.isSearchMode.set(true)

      await (page as any).loadInstalledPlugins()

      expect(page.isSearchMode()).toBe(false)
      expect(page.showExitButton()).toBe(false)
    })
  })

  describe('the metadata each card reads', () => {
    /**
     * Load one plugin and hand back what the page derived about it.
     * @param overrides - the plugin as the server reports it
     * @param options - page setup
     * @param options.env - settings env overrides
     * @param options.admin - whether the user is an admin
     * @param options.pairings - the pairings cache contents
     * @param options.bridges - the child bridges the socket reports
     */
    async function metaFor(
      overrides: Partial<Plugin>,
      options: { env?: Record<string, any>, admin?: boolean, pairings?: any[], bridges?: any[] } = {},
    ): Promise<Plugin> {
      const page = create({
        installed: [
          plugin('homebridge-example', overrides),
        ],
        ...options,
      })
      if (options.bridges) {
        page.childBridges.set(options.bridges)
        await (page as any).loadInstalledPlugins()
      }
      await settle()
      return page.installedPlugins()[0]
    }

    /**
     * Every non-empty list the page published, as the `isConfigured` of each
     * plugin in it stood at that moment.
     *
     * ⚠️ This is the only way to catch the ordering: by the time a test can read
     * the signal, the metadata is there either way. The mistake it guards against
     * is publishing the list *first* and filling the metadata in afterwards,
     * which flashes the "needs setup" icon on every card on every page load.
     * @param page - the page under test
     */
    function publishedStates(page: PluginsComponent): boolean[][] {
      const snapshots: boolean[][] = []
      const signal = page.installedPlugins as any
      const realSet = signal.set.bind(signal)
      vi.spyOn(signal, 'set').mockImplementation((value: any) => {
        if (value.length) {
          snapshots.push(value.map((p: Plugin) => p.isConfigured))
        }
        realSet(value)
      })
      return snapshots
    }

    it('fills in the metadata before it publishes the grid', async () => {
      const page = create({
        installed: [
          plugin('homebridge-example', {
            config: [
              { platform: 'Example' },
            ],
          }),
        ],
      })
      await settle()
      // ⚠️ A fresh object for the second load. The metadata is derived onto the
      // plugin objects themselves, so re-using the ones the mount already
      // annotated makes this pass whatever the ordering is
      pluginsCache.setValue([
        plugin('homebridge-example', {
          config: [
            { platform: 'Example' },
          ],
        }),
      ])
      const published = publishedStates(page)

      await (page as any).loadInstalledPlugins()

      expect(published.length).toBeGreaterThan(0)
      for (const states of published) {
        expect(states).not.toContain(undefined)
      }
    })

    it('does the same for search results', async () => {
      // Same trap, second code path
      const page = create()
      await settle()
      api.respond('get', /plugins\/search/, [
        plugin('homebridge-hue', {
          config: [
            { platform: 'Hue' },
          ],
        }),
      ])
      const published = publishedStates(page)

      await page.search()

      expect(published.length).toBeGreaterThan(0)
      for (const states of published) {
        expect(states).not.toContain(undefined)
      }
    })

    it('calls a plugin with a config block configured', async () => {
      expect((await metaFor({
        config: [
          { platform: 'Example' },
        ],
      })).isConfigured).toBe(true)
    })

    it('calls a plugin with no config block unconfigured', async () => {
      expect((await metaFor({ config: [] })).isConfigured).toBe(false)
    })

    it('notices a configured dynamic platform', async () => {
      // Which decides whether uninstalling has to offer to remove accessories
      expect((await metaFor({
        config: [
          { platform: 'Example' },
        ],
      })).isConfiguredDynamicPlatform).toBe(true)
    })

    it('does not call an accessory block a dynamic platform', async () => {
      expect((await metaFor({
        config: [
          { accessory: 'Example' },
        ],
      })).isConfiguredDynamicPlatform).toBe(false)
    })

    it('sees the child bridge a config block runs on', async () => {
      const config = [
        {
          platform: 'Example',
          _bridge: { username: '0E:11:22:33:44:55' },
        },
      ]

      expect((await metaFor({ config })).hasChildBridges).toBe(true)
    })

    it('does not count a bridge block with no username', async () => {
      // Half-written config, and it would suppress the setup nudge for nothing
      expect((await metaFor({
        config: [
          { platform: 'Example', _bridge: {} },
        ],
      })).hasChildBridges).toBe(false)
    })

    it('nudges a configured plugin towards a child bridge', async () => {
      expect((await metaFor({
        config: [
          { platform: 'Example' },
        ],
      })).recommendChildBridge).toBe(true)
    })

    it('does not nudge an unconfigured plugin', async () => {
      expect((await metaFor({ config: [] })).recommendChildBridge).toBe(false)
    })

    it('does not nudge when the user switched recommendations off', async () => {
      const meta = await metaFor({
        config: [
          { platform: 'Example' },
        ],
      }, {
        env: { recommendChildBridges: false },
      })

      expect(meta.recommendChildBridge).toBe(false)
    })

    it('does not nudge a plugin the user opted out of', async () => {
      const meta = await metaFor(
        {
          config: [
            { platform: 'Example' },
          ],
        },
        {
          env: {
            plugins: {
              hideChildBridgeSetupFor: ['homebridge-example'],
            },
          },
        },
      )

      expect(meta.recommendChildBridge).toBe(false)
    })

    it('hides an update the user asked not to see', async () => {
      const meta = await metaFor(
        { updateAvailable: true },
        {
          env: {
            plugins: {
              hideUpdatesFor: ['homebridge-example'],
            },
          },
        },
      )

      expect(meta.updateAvailable).toBe(false)
    })

    it('leaves an update alone for a plugin not on that list', async () => {
      const meta = await metaFor({ updateAvailable: true }, {
        env: {
          plugins: {
            hideUpdatesFor: ['homebridge-other'],
          },
        },
      })

      expect(meta.updateAvailable).toBe(true)
    })

    it('derives nothing for a plugin that is not installed', async () => {
      // Search results include plugins the user does not have
      const meta = await metaFor({ installedVersion: undefined as any })

      expect(meta.isConfigured).toBeUndefined()
    })

    it('derives nothing at all for a non-admin', async () => {
      // A non-admin cannot read the config, so the calls would 403
      const meta = await metaFor({
        config: [
          { platform: 'Example' },
        ],
      }, { admin: false })

      expect(meta.isConfigured).toBeUndefined()
    })

    it('assumes the safe answers when deriving throws', async () => {
      // A malformed config block would otherwise leave the whole grid unrendered
      const meta = await metaFor({
        config: [null as any],
      })

      expect(meta.isConfigured).toBe(true)
      expect(meta.hasChildBridges).toBe(true)
      expect(console.error).toHaveBeenCalled()
    })

    describe('the unpaired bridge warning', () => {
      const bridge = (overrides: Record<string, any> = {}) => ({
        plugin: 'homebridge-example',
        username: '0E:11:22:33:44:55',
        paired: true,
        ...overrides,
      })

      it('flags an unpaired hap bridge', async () => {
        const meta = await metaFor({
          config: [
            { platform: 'Example' },
          ],
        }, {
          bridges: [
            bridge({ paired: false }),
          ],
        })

        expect(meta.hasChildBridgesUnpaired).toBe(true)
      })

      it('flags an uncommissioned matter bridge', async () => {
        const meta = await metaFor(
          {
            config: [
              { platform: 'Example' },
            ],
          },
          {
            bridges: [
              bridge({ matterConfig: {}, matterCommissioned: false }),
            ],
          },
        )

        expect(meta.hasChildBridgesUnpaired).toBe(true)
      })

      it('says nothing about a bridge that is paired', async () => {
        const meta = await metaFor({
          config: [
            { platform: 'Example' },
          ],
        }, {
          bridges: [
            bridge(),
          ],
        })

        expect(meta.hasChildBridgesUnpaired).toBe(false)
      })

      it('respects a hidden hap warning', async () => {
        const meta = await metaFor({
          config: [
            { platform: 'Example' },
          ],
        }, {
          bridges: [
            bridge({ paired: false }),
          ],
          env: {
            bridges: [
              { username: '0E:11:22:33:44:55', hideHapAlert: true },
            ],
          },
        })

        expect(meta.hasChildBridgesUnpaired).toBe(false)
      })

      it('respects a hidden matter warning', async () => {
        const meta = await metaFor({
          config: [
            { platform: 'Example' },
          ],
        }, {
          bridges: [
            bridge({ matterConfig: {}, matterCommissioned: false }),
          ],
          env: {
            bridges: [
              { username: '0E:11:22:33:44:55', hideMatterAlert: true },
            ],
          },
        })

        expect(meta.hasChildBridgesUnpaired).toBe(false)
      })

      it('matches the bridge whatever case its username is written in', async () => {
        // The config file and the running bridge do not always agree
        const meta = await metaFor({
          config: [
            { platform: 'Example' },
          ],
        }, {
          bridges: [
            bridge({ paired: false }),
          ],
          env: {
            bridges: [
              { username: '0e:11:22:33:44:55', hideHapAlert: true },
            ],
          },
        })

        expect(meta.hasChildBridgesUnpaired).toBe(false)
      })

      it('does not silence the hap warning with a hidden matter one', async () => {
        const meta = await metaFor({
          config: [
            { platform: 'Example' },
          ],
        }, {
          bridges: [
            bridge({ paired: false }),
          ],
          env: {
            bridges: [
              { username: '0E:11:22:33:44:55', hideMatterAlert: true },
            ],
          },
        })

        expect(meta.hasChildBridgesUnpaired).toBe(true)
      })

      it('ignores the bridges of other plugins', async () => {
        const meta = await metaFor({
          config: [
            { platform: 'Example' },
          ],
        }, {
          bridges: [
            bridge({ plugin: 'homebridge-other', paired: false }),
          ],
        })

        expect(meta.hasChildBridgesUnpaired).toBe(false)
      })
    })

    describe('external accessories', () => {
      it('flags a plugin publishing its own accessories', async () => {
        const meta = await metaFor({
          config: [
            { platform: 'Example' },
          ],
        }, {
          env: {
            featureFlags: { externalAccessoriesAttribution: true },
          },
          pairings: [
            { _plugin: 'homebridge-example', _isExternal: true },
          ],
        })

        expect(meta.hasExternalAccessories).toBe(true)
      })

      it('flags a matter-only pairing the same way', async () => {
        const meta = await metaFor({
          config: [
            { platform: 'Example' },
          ],
        }, {
          env: {
            featureFlags: { externalAccessoriesAttribution: true },
          },
          pairings: [
            { _plugin: 'homebridge-example', _matterOnly: true },
          ],
        })

        expect(meta.hasExternalAccessories).toBe(true)
      })

      it('ignores matter storage that could be left over', async () => {
        const meta = await metaFor({
          config: [
            { platform: 'Example' },
          ],
        }, {
          env: {
            featureFlags: { externalAccessoriesAttribution: true },
          },
          pairings: [
            { _plugin: 'homebridge-example', _matterOnly: true, _couldBeStale: true },
          ],
        })

        // The card would offer a list of external accessories that then opens empty
        expect(meta.hasExternalAccessories).toBe(false)
      })

      it('ignores a child bridge with hap off', async () => {
        const meta = await metaFor({
          config: [
            { platform: 'Example' },
          ],
        }, {
          env: {
            featureFlags: { externalAccessoriesAttribution: true },
          },
          pairings: [
            { _plugin: 'homebridge-example', _category: 'bridge', _matterOnly: true },
          ],
        })

        expect(meta.hasExternalAccessories).toBe(false)
      })

      it('ignores an ordinary bridged pairing', async () => {
        const meta = await metaFor({
          config: [
            { platform: 'Example' },
          ],
        }, {
          env: {
            featureFlags: { externalAccessoriesAttribution: true },
          },
          pairings: [
            { _plugin: 'homebridge-example' },
          ],
        })

        expect(meta.hasExternalAccessories).toBe(false)
      })

      it('does not ask for the pairings while the feature is off', async () => {
        const meta = await metaFor({
          config: [
            { platform: 'Example' },
          ],
        }, {
          pairings: [
            { _plugin: 'homebridge-example', _isExternal: true },
          ],
        })

        expect(meta.hasExternalAccessories).toBe(false)
        expect(pairingsCache.get).not.toHaveBeenCalled()
      })

      it('carries on when the pairings cannot be read', async () => {
        const page = create({
          installed: [
            plugin('homebridge-example', {
              config: [
                { platform: 'Example' },
              ],
            }),
          ],
          env: {
            featureFlags: { externalAccessoriesAttribution: true },
          },
        })
        pairingsCache.get.mockRejectedValue(new Error('server unavailable'))

        await (page as any).loadInstalledPlugins()

        expect(page.installedPlugins()[0].hasExternalAccessories).toBe(false)
        expect(page.mainError()).toBe(false)
      })
    })
  })

  describe('searching', () => {
    it('asks the server for the query', async () => {
      const page = create()
      api.respond('get', /plugins\/search/, [])
      page.form.setValue({ query: 'hue' })

      await page.search()

      expect(api.lastCall('get')?.url).toBe('/plugins/search/hue')
    })

    it('url-encodes a query with a slash in it', async () => {
      // Searching for a scoped plugin by its full name
      const page = create()
      api.respond('get', /plugins\/search/, [])
      page.form.setValue({ query: '@homebridge-plugins/homebridge-hue' })

      await page.search()

      expect(api.lastCall('get')?.url).toBe('/plugins/search/%40homebridge-plugins%2Fhomebridge-hue')
    })

    it('shows what came back', async () => {
      const page = create()
      api.respond('get', /plugins\/search/, [
        plugin('homebridge-hue', { installedVersion: undefined as any }),
      ])
      page.form.setValue({ query: 'hue' })

      await page.search()

      expect(page.installedPlugins().map(p => p.name)).toEqual(['homebridge-hue'])
      expect(page.loading()).toBe(false)
    })

    it('never offers itself in the results', async () => {
      const page = create()
      api.respond('get', /plugins\/search/, [
        plugin('homebridge-config-ui-x'),
        plugin('homebridge-hue'),
      ])
      page.form.setValue({ query: 'homebridge' })

      await page.search()

      expect(page.installedPlugins().map(p => p.name)).toEqual(['homebridge-hue'])
    })

    it('offers a way back out of the results', async () => {
      const page = create()
      api.respond('get', /plugins\/search/, [])

      await page.search()

      expect(page.showExitButton()).toBe(true)
    })

    it('goes back to the installed list when the search fails', async () => {
      const page = create({
        installed: [
          plugin('homebridge-example'),
        ],
      })
      api.fail('get', /plugins\/search/, new Error('npm registry unreachable'))
      page.form.setValue({ query: 'hue' })

      await page.search()
      await settle()

      expect(page.isSearchMode()).toBe(false)
      expect(toastr.error).toHaveBeenCalled()
      expect(page.installedPlugins().map(p => p.name)).toEqual(['homebridge-example'])
    })

    const found = (name: string, overrides: Partial<Plugin> = {}) => plugin(name, { installedVersion: undefined as any, ...overrides })
    const searchFor = async (results: Plugin[]) => {
      const page = create()
      api.respond('get', /plugins\/search/, results)
      page.isSearchMode.set(true)
      page.form.setValue({ query: 'hue' })
      await page.search()
      return page
    }
    const names = (page: PluginsComponent) => page.shownPlugins().map(x => x.name)

    describe('sorting the results', () => {
      const results = () => [
        found('match', { lastUpdated: '2026-01-01T00:00:00.000Z', weeklyDownloads: 5 }),
        found('popular', {
          lastUpdated: '2025-01-01T00:00:00.000Z',
          weeklyDownloads: 900,
          totalDownloads: 1000,
          stars: 0,
        }),
        found('liked', { lastUpdated: '2026-12-01T00:00:00.000Z', stars: 70, totalDownloads: 2000 }),
      ]

      it('keeps the order of the server until the user picks another one', async () => {
        const page = await searchFor(results())
        expect(names(page)).toEqual(['match', 'popular', 'liked'])

        page.setSearchView({ sortBy: 'downloads' })
        expect(names(page)).toEqual(['popular', 'match', 'liked'])
        page.setSearchView({ sortBy: 'total' })
        expect(names(page)).toEqual(['liked', 'popular', 'match'])
        page.setSearchView({ sortBy: 'stars' })
        expect(names(page)).toEqual(['liked', 'popular', 'match'])
        page.setSearchView({ sortBy: 'updated' })
        expect(names(page)).toEqual(['liked', 'match', 'popular'])
        page.setSearchView({ sortBy: 'best' })
        expect(names(page)).toEqual(['match', 'popular', 'liked'])
      })

      it('sorts all results before it shows the first 30', async () => {
        const page = await searchFor([
          ...Array.from({ length: 40 }, (_, i) => found(`plugin-${i}`, { stars: 1 })),
          found('best-known', { stars: 1000 }),
        ])
        expect(names(page)).toHaveLength(30)
        expect(names(page)).not.toContain('best-known')

        page.setSearchView({ sortBy: 'stars' })
        expect(names(page)).toHaveLength(30)
        expect(names(page)[0]).toBe('best-known')
      })

      it('leaves out a way to sort that says nothing about these results', async () => {
        const page = await searchFor([
          found('a', { weeklyDownloads: 1 }),
          found('b', { weeklyDownloads: 2 }),
        ])
        page.setSearchView({ sortBy: 'stars' })

        expect(page.sortOptions().map(x => x.value)).toEqual(['best', 'downloads'])
        expect(page.sortBy()).toBe('best')
        expect(names(page)).toEqual(['a', 'b'])
      })

      it('offers the menu for results, and not for the installed plugins', async () => {
        const page = await searchFor(results())
        const button = () => fixture.nativeElement.querySelector('.plugins-sort-button')
        fixture.detectChanges()
        expect(button()).not.toBeNull()

        const option = fixture.nativeElement.querySelector('[role="menuitemradio"][data-value="stars"]')
        option.click()
        fixture.detectChanges()
        expect(page.sortBy()).toBe('stars')
        expect(option.getAttribute('aria-checked')).toBe('true')

        page.isSearchMode.set(false)
        fixture.detectChanges()
        expect(button()).toBeNull()
        expect(names(page)).toEqual(['match', 'popular', 'liked'])
      })
    })

    it('moves through the sort and filter menu with the arrow keys', async () => {
      await searchFor([
        found('a', { stars: 1 }),
      ])
      fixture.detectChanges()
      fixture.nativeElement.querySelector('.plugins-sort-button').click()
      fixture.detectChanges()
      expectMenuKeys(document.querySelector('.hb-menu.show')!)
    })

    describe('filtering the results', () => {
      const passed = { version: '1.0.0', open: [] }
      const results = () => [
        found('green', { checks: passed, stars: 1 }),
        found('orange', {
          checks: {
            ...passed,
            open: ['recent-version'],
          },
          stars: 2,
        }),
        found('on-hold', {
          checks: {
            ...passed,
            open: ['on-hold'],
            hold: 'reason',
          },
          stars: 4,
        }),
        found('first-check', {
          checks: {
            open: ['first-check'],
          },
          stars: 5,
        }),
        found('reviewed-before', {
          checks: { reviewed: '2021-02-14' },
          stars: 6,
        }),
        found('@homebridge-plugins/homebridge-green', { checks: passed, stars: 7 }),
        found('@homebridge-plugins/homebridge-grey', { stars: 8 }),
        found('@someone/homebridge-plugins', { stars: 9 }),
        // Installed from local files, with the name of a plugin on npm
        found('local', { private: true, stars: 10 }),
      ]
      const saved = () => JSON.parse(localStorage.getItem('plugins-search-v1') ?? 'null')
      const query = <T extends HTMLElement>(selector: string) => fixture.nativeElement.querySelector(selector) as T | null
      const option = (value: string) => query(`[role="menuitemradio"][data-value="${value}"]`)!

      it('shows only plugins of the program', async () => {
        const page = await searchFor(results())
        page.setSearchView({ filter: 'checked' })
        expect(names(page)).toEqual([
          'green',
          'orange',
          'on-hold',
          'first-check',
          '@homebridge-plugins/homebridge-green',
        ])

        page.setSearchView({ filter: 'all' })
        expect(names(page)).toHaveLength(results().length)
      })

      it('counts only a green shield as certified', async () => {
        const page = await searchFor(results())
        page.setSearchView({ filter: 'certified' })
        expect(names(page)).toEqual(['green', '@homebridge-plugins/homebridge-green'])
      })

      it('counts only names in the homebridge scope as co-maintained', async () => {
        const page = await searchFor(results())
        page.setSearchView({ filter: 'coMaintained' })
        expect(names(page)).toEqual(['@homebridge-plugins/homebridge-green', '@homebridge-plugins/homebridge-grey'])
      })

      it('filters all results before it shows the first 30, in the chosen order', async () => {
        const page = await searchFor([
          ...Array.from({ length: 40 }, (_, i) => found(`grey-${i}`, { stars: 100 })),
          ...Array.from({ length: 35 }, (_, i) => found(`green-${i}`, { checks: passed, stars: i })),
        ])
        page.setSearchView({ filter: 'certified' })
        expect(names(page)).toHaveLength(30)
        expect(names(page)[0]).toBe('green-0')

        page.setSearchView({ sortBy: 'stars' })
        expect(names(page)).toHaveLength(30)
        expect(names(page)[0]).toBe('green-34')
      })

      it('leaves the installed plugins alone', async () => {
        const page = await searchFor(results())
        page.setSearchView({ filter: 'certified' })
        expect(names(page)).toHaveLength(2)

        page.isSearchMode.set(false)
        expect(names(page)).toHaveLength(results().length)
      })

      it('has one filter on at a time, next to the sorting, and says which one', async () => {
        const page = await searchFor(results())
        const button = () => query('.plugins-sort-button')!
        const isOn = () => [
          ...fixture.nativeElement.querySelectorAll('[role="menuitemradio"][aria-checked="true"]'),
        ].map(x => x.dataset.value)
        fixture.detectChanges()
        expect(isOn()).toEqual(['best', 'all'])
        expect(button().getAttribute('aria-label')).toBe('plugins.filter.menu')
        expect(button().querySelector('.primary-text')).toBeNull()

        option('certified').click()
        fixture.detectChanges()
        expect(isOn()).toEqual(['best', 'certified'])
        expect(names(page)).toEqual(['green', '@homebridge-plugins/homebridge-green'])
        expect(button().getAttribute('aria-label')).toBe('plugins.filter.menu_active')
        expect(button().querySelector('.primary-text')).not.toBeNull()

        // It replaces the first one
        option('coMaintained').click()
        option('stars').click()
        fixture.detectChanges()
        expect(isOn()).toEqual(['stars', 'coMaintained'])
        expect(names(page)).toEqual(['@homebridge-plugins/homebridge-grey', '@homebridge-plugins/homebridge-green'])

        option('all').click()
        fixture.detectChanges()
        expect(isOn()).toEqual(['stars', 'all'])
        expect(names(page)).toHaveLength(results().length)
      })

      it('says why the list is empty, and can turn the filter off there', async () => {
        const page = await searchFor([
          found('grey'),
        ])
        page.setSearchView({ filter: 'certified' })
        page.setSearchView({ sortBy: 'updated' })
        fixture.detectChanges()
        expect(query('[role="status"]')!.textContent).toContain('plugins.filter.no_matches')
        // Also with a single result, so that a saved filter can always be found
        expect(option('certified')).not.toBeNull()

        query('.plugins-clear-filter')!.click()
        fixture.detectChanges()
        expect(names(page)).toEqual(['grey'])
        expect(query('[role="status"]')).toBeNull()
        expect(saved()).toEqual({ sortBy: 'updated', filter: 'all' })
      })

      it('does not blame the filter when the search found nothing', async () => {
        const page = await searchFor([])
        page.setSearchView({ filter: 'certified' })
        fixture.detectChanges()
        expect(query('[role="status"]')!.textContent).toContain('plugins.placeholder_search_none')
        expect(query('.plugins-clear-filter')).toBeNull()
      })

      it('keeps the sorting and filter for the next visit and the next search', async () => {
        const first = await searchFor(results())
        first.setSearchView({ sortBy: 'stars' })
        first.setSearchView({ filter: 'certified' })

        const next = await searchFor(results())
        expect(next).not.toBe(first)
        expect(next.sortBy()).toBe('stars')
        expect(names(next)).toEqual(['@homebridge-plugins/homebridge-green', 'green'])

        next.onClearSearch()
        await settle()
        next.isSearchMode.set(true)
        await next.search()
        expect(next.sortBy()).toBe('stars')
        expect(names(next)).toEqual(['@homebridge-plugins/homebridge-green', 'green'])
      })

      it('keeps the saved sorting when these results cannot be sorted by it', async () => {
        const first = await searchFor(results())
        first.setSearchView({ sortBy: 'stars' })

        const next = await searchFor([
          found('a', { checks: passed }),
        ])
        expect(next.sortBy()).toBe('best')
        next.setSearchView({ filter: 'certified' })
        expect(saved()).toEqual({
          sortBy: 'stars',
          filter: 'certified',
        })
      })

      it.each([
        ['not json', '{', 'best', 'all'],
        ['null', 'null', 'best', 'all'],
        ['another type', '7', 'best', 'all'],
        [
          'values of the wrong type',
          '{"sortBy":1,"filter":["certified"]}',
          'best',
          'all',
        ],
        [
          'a sorting that is not known',
          '{"sortBy":"price","filter":"certified"}',
          'best',
          'certified',
        ],
        [
          'a filter that is not known',
          '{"sortBy":"stars","filter":"cheap"}',
          'stars',
          'all',
        ],
      ])('starts without what it cannot read: %s', async (_, raw, sortBy, filter) => {
        localStorage.setItem('plugins-search-v1', raw)
        const page = await searchFor(results())
        expect(page.searchView()).toEqual({ sortBy, filter })
        expect(names(page)).toHaveLength(filter === 'all'
          ? results().length
          : 2)
      })

      it('still filters when the browser does not let it save', async () => {
        const page = await searchFor(results())
        const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
          throw new Error('blocked')
        })
        page.setSearchView({ filter: 'certified' })
        expect(setItem).toHaveBeenCalled()
        setItem.mockRestore()
        expect(names(page)).toHaveLength(2)
      })
    })

    describe('a plugin that has moved to the homebridge scope', () => {
      /** The two names the same plugin can go by. */
      const unscoped = (overrides: Partial<Plugin> = {}) => plugin('homebridge-foo', {
        installedVersion: undefined as any,
        newHbScope: { to: '@homebridge-plugins/homebridge-foo' } as any,
        ...overrides,
      })
      const scoped = (overrides: Partial<Plugin> = {}) => plugin('@homebridge-plugins/homebridge-foo', {
        installedVersion: undefined as any,
        ...overrides,
      })

      /**
       * Search and return the names shown.
       * @param results - what the server returns
       */
      async function namesFor(results: Plugin[]) {
        const page = create()
        api.respond('get', /plugins\/search/, results)
        page.form.setValue({ query: 'foo' })
        await page.search()
        return page.installedPlugins().map(p => p.name)
      }

      it('shows only the scoped one when neither is installed', async () => {
        // The scoped name is where the plugin lives now
        expect(await namesFor([
          unscoped(),
          scoped(),
        ])).toEqual(['@homebridge-plugins/homebridge-foo'])
      })

      it('shows the unscoped one when that is what the user has', async () => {
        // Offering the scoped copy would install a second, clashing plugin
        expect(await namesFor([
          unscoped({ installedVersion: '1.0.0' }),
          scoped(),
        ])).toEqual(['homebridge-foo'])
      })

      it('shows the unscoped one when the scoped name is not in the results', async () => {
        // Nothing better to offer
        expect(await namesFor([
          unscoped(),
        ])).toEqual(['homebridge-foo'])
      })

      it('leaves a plugin that has not moved alone', async () => {
        expect(await namesFor([
          plugin('homebridge-other', { installedVersion: undefined as any }),
        ]))
          .toEqual(['homebridge-other'])
      })
    })
  })

  describe('the search bar', () => {
    it('opens on the search button', async () => {
      vi.useFakeTimers()
      const page = create({
        installed: [
          plugin('homebridge-example'),
        ],
      })

      page.showSearch()

      expect(page.showSearchBar()).toBe(true)
    })

    it('points the button at what it opened, and only while that shows', () => {
      // Pointing at something that is not on the page would confuse a screen reader
      const page = create({
        installed: [
          plugin('homebridge-example'),
        ],
      })
      const controls = () => fixture.nativeElement.querySelector('.plugins-add-button').getAttribute('aria-controls')
      expect(controls()).toBeNull()

      page.toggleAddPlugins()
      fixture.detectChanges()
      expect(controls()).toBe('add-plugins-frame')
      expect(fixture.nativeElement.querySelector('#add-plugins-frame')).not.toBeNull()

      page.showSearch()
      fixture.detectChanges()
      expect(controls()).toBe('plugin-search-region')
      expect(fixture.nativeElement.querySelector('#plugin-search-region')).not.toBeNull()
    })

    it('shows the button on every screen size', () => {
      create({
        installed: [
          plugin('homebridge-example'),
        ],
      })
      const { className } = fixture.nativeElement.querySelector('.plugins-add-button') as HTMLButtonElement
      // Bootstrap hides an element with this class, such as \`d-none d-md-inline-block\` on a phone
      expect(className.split(' ')).not.toContain('d-none')
    })

    it('closes the tooltip of the button when clicked, so it does not cover what opens under it', () => {
      create({
        installed: [
          plugin('homebridge-example'),
        ],
      })
      const button = fixture.debugElement.query(By.css('.plugins-add-button'))
      const tip = button.injector.get(NgbTooltip)
      // Shown by the hover just before the click. No fade, so it closes at once
      tip.animation = false
      tip.open()
      expect(tip.isOpen()).toBe(true)

      ;(button.nativeElement as HTMLButtonElement).click()
      fixture.detectChanges()

      expect(tip.isOpen()).toBe(false)
    })

    it('leaves the add plugins page when it opens', () => {
      const page = create({
        installed: [
          plugin('homebridge-example'),
        ],
      })
      page.tab.set('add')

      page.showSearch()

      expect(page.tab()).toBe('main')
    })

    it('closes again on a second press', () => {
      const page = create({
        installed: [
          plugin('homebridge-example'),
        ],
      })
      page.showSearch()

      page.showSearch()

      expect(page.showSearchBar()).toBe(false)
    })

    it('goes back to the installed list when closed while showing results', async () => {
      const page = create({
        installed: [
          plugin('homebridge-example'),
        ],
      })
      page.showSearch()
      page.isSearchMode.set(true)
      page.form.setValue({ query: 'hue' })

      page.showSearch()
      await settle()

      expect(page.isSearchMode()).toBe(false)
      expect(page.form.value.query).toBe('')
    })

    it('searches on submit', async () => {
      const page = create()
      api.respond('get', /plugins\/search/, [])

      page.onSubmit({
        value: { query: 'hue' },
      })
      await settle()

      expect(page.isSearchMode()).toBe(true)
      expect(api.callsTo('get', /plugins\/search/)).toHaveLength(1)
    })

    it('closes the bar on an empty submit', async () => {
      const page = create({
        installed: [
          plugin('homebridge-example'),
        ],
      })
      page.showSearch()

      page.onSubmit({
        value: { query: '' },
      })
      await settle()

      expect(page.showSearchBar()).toBe(false)
      expect(api.callsTo('get', /plugins\/search/)).toEqual([])
    })

    it('goes back to the installed list on an empty submit while showing results', async () => {
      const page = create({
        installed: [
          plugin('homebridge-example'),
        ],
      })
      page.isSearchMode.set(true)

      page.onSubmit({
        value: { query: '' },
      })
      await settle()

      expect(page.isSearchMode()).toBe(false)
      expect(page.installedPlugins().map(p => p.name)).toEqual(['homebridge-example'])
    })

    it('clears the box and goes back on the clear button', async () => {
      const page = create({
        installed: [
          plugin('homebridge-example'),
        ],
      })
      page.isSearchMode.set(true)
      page.form.setValue({ query: 'hue' })

      page.onClearSearch()
      await settle()

      expect(page.form.value.query).toBe('')
      expect(page.showExitButton()).toBe(false)
      expect(page.isSearchMode()).toBe(false)
    })

    it('does not reload when clearing a box that was not searched', async () => {
      const page = create({
        installed: [
          plugin('homebridge-example'),
        ],
      })
      await settle()
      pluginsCache.get.mockClear()

      page.onClearSearch()
      await settle()

      expect(pluginsCache.get).not.toHaveBeenCalled()
    })
  })

  describe('what the child bridge socket reports', () => {
    it('asks to be told about status changes', async () => {
      create()
      await settle()

      expect(io.socket.emitted.map(e => e.event)).toContain('monitor-child-bridge-status')
    })

    it('takes the bridge list from the server', async () => {
      io = fakeWs().namespace('child-bridges')
      const page = create()
      io.socket.respondTo('get-homebridge-child-bridge-status', [
        { username: 'A', plugin: 'homebridge-example' },
      ])
      ;(page as any).getChildBridgeMetadata()
      await settle()

      expect(page.childBridges().map(b => b.username)).toEqual(['A'])
    })

    it('adds a bridge it has not seen before', () => {
      const page = create()

      io.socket.fire('child-bridge-status-update', { username: 'B', plugin: 'homebridge-example' })

      expect(page.childBridges().map(b => b.username)).toEqual(['B'])
    })

    it('updates one it already knows rather than duplicating it', () => {
      const page = create()
      page.childBridges.set([
        { username: 'B', plugin: 'homebridge-example', status: 'up' } as any,
      ])

      io.socket.fire('child-bridge-status-update', { username: 'B', status: 'down' })

      expect(page.childBridges()).toHaveLength(1)
      expect(page.childBridges()[0].status).toBe('down')
    })

    it('publishes a new array, so the cards re-render', () => {
      // Mutating the object in place would leave the grid showing the old status
      const page = create()
      page.childBridges.set([
        { username: 'B', plugin: 'homebridge-example', status: 'up' } as any,
      ])
      const before = page.childBridges()

      io.socket.fire('child-bridge-status-update', { username: 'B', status: 'down' })

      expect(page.childBridges()).not.toBe(before)
    })

    it('gives a plugin only its own bridges', () => {
      const page = create()
      page.childBridges.set([
        { username: 'A', plugin: 'homebridge-example' } as any,
        { username: 'B', plugin: 'homebridge-other' } as any,
      ])

      expect(page.getPluginChildBridges(plugin('homebridge-example')).map(b => b.username)).toEqual(['A'])
    })

    it('closes the socket when the page is left', () => {
      create()

      fixture.destroy()

      expect(io.end).toHaveBeenCalled()
    })
  })

  describe('arriving straight from an install', () => {
    it('asks for a restart when the new plugin has config', async () => {
      create({
        installed: [
          plugin('homebridge-example', {
            config: [
              { platform: 'Example' },
            ],
          }),
        ],
        url: '/plugins?action=just-installed&plugin=homebridge-example',
      })
      await settle()

      expect(modal.opened.map(m => m.content)).toContain(RestartHomebridgeComponent)
    })

    it('opens the settings when it does not', async () => {
      create({
        installed: [
          plugin('homebridge-example', { config: [] }),
        ],
        url: '/plugins?action=just-installed&plugin=homebridge-example',
      })
      await settle()

      expect(managePlugins.settings).toHaveBeenCalled()
    })

    it('does nothing for a plugin that is not installed after all', async () => {
      create({
        installed: [
          plugin('homebridge-example'),
        ],
        url: '/plugins?action=just-installed&plugin=homebridge-missing',
      })
      await settle()

      expect(modal.opened).toEqual([])
      expect(managePlugins.settings).not.toHaveBeenCalled()
    })

    it('clears the query parameters, so a refresh does not repeat it', async () => {
      const router = TestBed.inject(Router)
      create({
        installed: [
          plugin('homebridge-example', { config: [] }),
        ],
        url: '/plugins?action=just-installed&plugin=homebridge-example',
      })
      await settle()

      expect(vi.mocked(TestBed.inject(Router).navigate)).toHaveBeenCalledWith([], expect.objectContaining({ replaceUrl: true }))
      expect(router).toBeDefined()
    })

    it('does nothing at all without an action', async () => {
      create({
        installed: [
          plugin('homebridge-example'),
        ],
        url: '/plugins',
      })
      await settle()

      expect(vi.mocked(TestBed.inject(Router).navigate)).not.toHaveBeenCalled()
    })

    it('opens the add plugins page when nothing is installed', async () => {
      // A brand new install: an empty grid with no way forward would be a dead end
      const page = create({ installed: [] })
      await settle()

      expect(page.tab()).toBe('add')
    })

    it('has a button in the empty list after that page is closed, not a text about a search bar that is not there', async () => {
      const page = create({ installed: [] })
      await settle()
      page.toggleAddPlugins()
      fixture.detectChanges()
      const list = fixture.nativeElement as HTMLElement
      expect(list.textContent).not.toContain('plugins.placeholder_search_first')

      list.querySelector<HTMLButtonElement>('.plugins-add-first')!.click()
      expect(page.tab()).toBe('add')

      page.showSearch()
      fixture.detectChanges()
      expect(list.textContent).toContain('plugins.placeholder_search_first')
      expect(list.querySelector('.plugins-add-first')).toBeNull()
    })

    it('leaves that page open when the connection comes back', async () => {
      const page = create({ installed: [] })
      await settle()

      io.connected!.next()
      await settle()

      expect(page.tab()).toBe('add')
    })

    it('opens the search bar for a user that is not an admin, who cannot add a plugin', async () => {
      const page = create({ installed: [], admin: false })
      await settle()

      expect(page.tab()).toBe('main')
      expect(page.showSearchBar()).toBe(true)
    })

    it('opens neither when there is something to show', async () => {
      const page = create({
        installed: [
          plugin('homebridge-example'),
        ],
      })
      await settle()

      expect(page.isAdding()).toBe(false)
    })
  })

  describe('the header toggles', () => {
    /**
     * The header button with this aria label.
     * @param label - the translation key used as its label
     */
    function headerButton(label: string): HTMLButtonElement {
      return [
        ...fixture.nativeElement.querySelectorAll('.col-auto.text-end button'),
      ]
        .find((button: HTMLButtonElement) => button.getAttribute('aria-label') === label) as HTMLButtonElement
    }

    /** Re-render after a change to a signal. */
    function render() {
      fixture.changeDetectorRef.markForCheck()
      fixture.detectChanges()
    }

    it('has one button to add plugins, which is switched on while the page or the search bar is open', () => {
      // The same on look as Manage Layout on the status page
      const page = create({
        installed: [
          plugin('homebridge-example'),
        ],
      })
      const button = () => headerButton('plugins.add.title')
      const title = () => fixture.nativeElement.querySelector('h3').textContent.trim()
      expect(button().classList).not.toContain('active')
      expect(button().querySelector('i')!.classList).toContain('fa-plus')
      expect(title()).toBe('menu.label_plugins')
      expect(headerButton('form.search')).toBeUndefined()

      for (const open of [
        () => page.toggleAddPlugins(),
        () => page.showSearch(),
      ]) {
        open()
        render()
        expect(button().classList).toContain('active')
        expect(button().getAttribute('aria-expanded')).toBe('true')
        expect(button().querySelector('i')!.classList).toContain('fa-xmark')
        expect(title()).toBe('plugins.add.title')
      }

      // Also closes the search bar
      button().click()
      render()
      expect(page.isAdding()).toBe(false)
      expect(button().classList).not.toContain('active')
    })

    it('keeps the header buttons on one line, letting the title shrink instead', () => {
      // On a phone the buttons would otherwise drop onto a second line
      create({
        installed: [
          plugin('homebridge-example'),
        ],
      })

      expectOneLineHeader(fixture.nativeElement)
    })
  })

  describe('the add plugins page', () => {
    it('is the page of our website, in the lighting mode and the theme of the UI', () => {
      const page = create({
        installed: [
          plugin('homebridge-example'),
        ],
      })
      const address = () => fixture.nativeElement.querySelector('#add-plugins-frame').getAttribute('src')

      for (const mode of ['dark', 'light'] as const) {
        settings.actualLightingMode = mode
        settings.theme = 'blue-grey'
        page.toggleAddPlugins()
        fixture.detectChanges()
        expect(address()).toBe(`https://developers.homebridge.io/analytics/?insideUi=true&theme=${mode}&color=blue-grey&actions=true&view=addPlugins`)

        page.toggleAddPlugins()
        fixture.detectChanges()
      }
    })

    it('goes back to the plugins when its button is used again', () => {
      vi.useFakeTimers()
      const page = create({
        installed: [
          plugin('homebridge-example'),
        ],
      })
      page.toggleAddPlugins()

      page.toggleAddPlugins()

      expect(page.tab()).toBe('main')
      // Nor does the search bar open later
      vi.advanceTimersByTime(60000)
      expect(page.showSearchBar()).toBe(false)
    })

    it('opens the search bar when the page does not answer', () => {
      vi.useFakeTimers()
      const page = create({
        installed: [
          plugin('homebridge-example'),
        ],
      })
      page.toggleAddPlugins()

      vi.advanceTimersByTime(7999)
      expect(page.tab()).toBe('add')

      vi.advanceTimersByTime(1)
      expect(page.tab()).toBe('main')
      expect(page.showSearchBar()).toBe(true)
      expect(toastr.info).toHaveBeenCalledExactlyOnceWith('plugins.add.unavailable', 'plugins.add.title')
    })
  })

  /**
   * The Add Plugins page asks for a window of a plugin, and tells how it is doing.
   *
   * ⚠️ **that page is another website.** Only messages from its own iframe and address count, they only open a window,
   * and a plugin that the UI hides in a search must stay hidden here too.
   */
  describe('a message from the add plugins page', () => {
    const origin = 'https://developers.homebridge.io'
    const name = 'homebridge-example'

    /** Open the page for an admin, with this plugin as the only search result */
    async function openAddPlugins(results: Plugin[], options: Parameters<typeof create>[0] = {}) {
      const page = create(options)
      await vi.waitFor(() => expect(page.loading()).toBe(false))
      api.get.mockResolvedValue(results)
      if (page.tab() !== 'add') {
        page.toggleAddPlugins()
      }
      fixture.detectChanges()
      return page
    }

    /** Send it as the iframe does, and wait until the page is done with it */
    async function send(data: unknown, overrides: { origin?: string, source?: Window } = {}) {
      const source = fixture.nativeElement.querySelector('#add-plugins-frame').contentWindow
      window.dispatchEvent(new MessageEvent('message', { data, origin, source, ...overrides }))
      await vi.waitFor(() => expect(fixture.componentInstance.loading()).toBe(false))
    }

    function expectNothingOpened() {
      expect(managePlugins.pluginInfo).not.toHaveBeenCalled()
      expect(managePlugins.installAlternateVersion).not.toHaveBeenCalled()
    }

    it('opens the information or the version window of the plugin', async () => {
      const result = plugin(name, { installedVersion: undefined })
      await openAddPlugins([
        plugin('homebridge-example-two'),
        result,
      ])

      await send({ type: 'homebridge-plugin', action: 'info', name })
      expect(api.get).toHaveBeenCalledWith(`/plugins/search/${name}`)
      expect(managePlugins.pluginInfo).toHaveBeenCalledExactlyOnceWith(result)
      expect(managePlugins.installAlternateVersion).not.toHaveBeenCalled()

      await send({ type: 'homebridge-plugin', action: 'install', name })
      expect(managePlugins.installAlternateVersion).toHaveBeenCalledExactlyOnceWith(result)
    })

    it('takes the new plugin when the search gives that one for a plugin that moved', async () => {
      const moved = plugin('@homebridge-plugins/homebridge-example', { installedVersion: undefined })
      await openAddPlugins([moved])

      await send({
        type: 'homebridge-plugin',
        action: 'install',
        name,
        movedTo: moved.name,
      })

      expect(managePlugins.installAlternateVersion).toHaveBeenCalledExactlyOnceWith(moved)
    })

    it('takes the installed old plugin and not its new one, as they would clash', async () => {
      const to = '@homebridge-plugins/homebridge-example'
      const old = plugin(name, {
        newHbScope: { from: name, switch: '1.0.0', to },
      })
      await openAddPlugins([
        plugin(to),
      ], {
        installed: [old],
      })

      await send({ type: 'homebridge-plugin', action: 'install', name: to })

      expect(managePlugins.installAlternateVersion).toHaveBeenCalledExactlyOnceWith(old)
    })

    it('opens nothing for a plugin that the search leaves out', async () => {
      await openAddPlugins([
        plugin('homebridge-example-two'),
      ])

      await send({ type: 'homebridge-plugin', action: 'install', name })

      expectNothingOpened()
      expect(toastr.error).toHaveBeenCalledOnce()
    })

    it('ignores another website, another window and another message', async () => {
      await openAddPlugins([
        plugin(name),
      ])
      api.get.mockClear()
      const message = { type: 'homebridge-plugin', action: 'install', name }

      await send(message, { origin: 'https://example.com' })
      await send(message, { source: window })
      await send({ ...message, type: 'something-else' })
      await send({ ...message, action: 'uninstall' })
      await send({ ...message, name: undefined })
      await send(null)

      expect(api.get).not.toHaveBeenCalled()
      expectNothingOpened()
    })

    it('opens one window at a time', async () => {
      await openAddPlugins([
        plugin(name),
      ])
      modal.hasOpenModals.mockReturnValue(true)

      await send({ type: 'homebridge-plugin', action: 'install', name })

      expect(managePlugins.installAlternateVersion).not.toHaveBeenCalled()
    })

    it('does nothing for a user that is not an admin', async () => {
      await openAddPlugins([
        plugin(name),
      ], {
        admin: false,
        installed: [
          plugin('homebridge-other'),
        ],
      })
      api.get.mockClear()

      await send({ type: 'homebridge-plugin', action: 'install', name })

      expect(api.get).not.toHaveBeenCalled()
      expectNothingOpened()
    })

    /** What the UI told the page, each with the address that may read it */
    function watchAnswers() {
      const source = fixture.nativeElement.querySelector('#add-plugins-frame').contentWindow as Window
      return vi.spyOn(source, 'postMessage').mockImplementation(() => {})
    }

    it('gives the page the texts and the installed plugins, and only to our website', async () => {
      await openAddPlugins([], {
        installed: [
          plugin(name),
        ],
        env: {
          plugins: {
            hideUpdatesFor: ['homebridge-three'],
          },
        },
      })
      const answers = watchAnswers()
      // The saved list became too old, so this is a new one from the server, without the changes that the page makes to it
      pluginsCache.setValue([
        plugin('homebridge-one', { updateAvailable: true }),
        plugin('homebridge-two', { installedVersion: '2.0.0' }),
        plugin('homebridge-three', { updateAvailable: true }),
      ])

      await send({ type: 'homebridge-plugins-ready' })
      await vi.waitFor(() => expect(answers).toHaveBeenCalledOnce())

      const [message, target] = answers.mock.calls[0] as unknown as [any, string]
      expect(target).toBe(origin)
      expect(message.type).toBe('homebridge-ui')
      expect(message.installed).toEqual([
        { name: 'homebridge-one', version: '1.0.0', update: true },
        { name: 'homebridge-two', version: '2.0.0', update: false },
        { name: 'homebridge-three', version: '1.0.0', update: false },
      ])
      expect(message.texts.title).toBe('plugins.add.title')
      expect(Object.keys(message.texts)).toEqual(Object.keys(ADD_PLUGINS_TEXTS))
    })

    it('tells the page again when the list of installed plugins changed', async () => {
      const page = await openAddPlugins([], {
        installed: [
          plugin(name),
        ],
      })
      const answers = watchAnswers()
      managePlugins.onPluginListRefresh.next()
      await vi.waitFor(() => expect(page.loading()).toBe(false))
      await settle()
      // The page is not there yet, so it would miss the message
      expect(answers).not.toHaveBeenCalled()

      await send({ type: 'homebridge-plugins-ready' })
      await vi.waitFor(() => expect(answers).toHaveBeenCalledTimes(1))
      managePlugins.onPluginListRefresh.next()
      await vi.waitFor(() => expect(answers).toHaveBeenCalledTimes(2))
    })

    it('keeps the page once it has answered', async () => {
      const page = await openAddPlugins([])
      page.toggleAddPlugins()
      fixture.detectChanges()
      vi.useFakeTimers()
      page.toggleAddPlugins()
      fixture.detectChanges()
      const source = fixture.nativeElement.querySelector('#add-plugins-frame').contentWindow

      window.dispatchEvent(new MessageEvent('message', {
        data: { type: 'homebridge-plugins-ready' },
        origin,
        source,
      }))
      vi.advanceTimersByTime(60000)

      expect(page.tab()).toBe('add')
      expect(toastr.info).not.toHaveBeenCalled()
    })

    it('opens the search bar at once when the page says that it has no list', async () => {
      const page = await openAddPlugins([])

      await send({ type: 'homebridge-plugins-failed' }, { origin: 'https://example.com' })
      expect(page.tab()).toBe('add')

      await send({ type: 'homebridge-plugins-failed' })
      expect(page.tab()).toBe('main')
      expect(page.showSearchBar()).toBe(true)
    })

    it('stops listening when the page is left', async () => {
      await openAddPlugins([
        plugin(name),
      ])
      const source = fixture.nativeElement.querySelector('#add-plugins-frame').contentWindow
      api.get.mockClear()
      fixture.destroy()

      window.dispatchEvent(new MessageEvent('message', {
        data: { type: 'homebridge-plugin', action: 'info', name },
        origin,
        source,
      }))

      expect(api.get).not.toHaveBeenCalled()
    })
  })

  describe('the support panel', () => {
    it('opens it', () => {
      const page = create({
        installed: [
          plugin('homebridge-example'),
        ],
      })

      page.openSupport()

      expect(modal.lastOpened()!.content).toBe(PluginSupportComponent)
      expect(modal.lastOpened()!.options).toMatchObject({ size: 'lg', backdrop: 'static' })
    })
  })

  describe('the update all button', () => {
    it('counts only the plugins that have an update', async () => {
      // The count gates the button: with one update the card's own update
      // button is the right tool, so the page offers this from two
      const page = create({
        installed: [
          plugin('homebridge-a', { updateAvailable: true }),
          plugin('homebridge-b', { updateAvailable: true }),
          plugin('homebridge-c'),
        ],
      })
      await settle()

      expect(page.availableUpdateCount()).toBe(2)
    })

    it('opens the plan modal through the shared opener', async () => {
      // The modal's options (size, static backdrop) are the opener's business
      // and are asserted with ManagePluginsService - both entry points share it
      const page = create({
        installed: [
          plugin('homebridge-a', { updateAvailable: true }),
        ],
      })
      await settle()

      page.updateAllModal()

      expect(managePlugins.openUpdateAllModal).toHaveBeenCalledTimes(1)
      expect(modal.lastOpened()!.content).toBe(UpdateAllModalComponent)
    })

    it('invalidates the cache and reloads the list when the modal is closed', async () => {
      // A run that only restarts child bridges never reloads this page, and
      // the plugin list sits behind a ttl cache - without invalidate + reload
      // the completed updates would keep showing as available
      const page = create({
        installed: [
          plugin('homebridge-a', { updateAvailable: true }),
        ],
      })
      await settle()
      const before = vi.mocked(pluginsCache.get).mock.calls.length

      page.updateAllModal()
      modal.lastOpened()!.ref.close()
      await settle()

      expect(pluginsCache.invalidate).toHaveBeenCalled()
      expect(vi.mocked(pluginsCache.get).mock.calls.length).toBe(before + 1)
    })

    it('does not reload on the handover close - the server is restarting', async () => {
      // The modal closes with 'handover' just before navigating to /restart;
      // a reload taken then would cache pre-update state from a dying server
      const page = create({
        installed: [
          plugin('homebridge-a', { updateAvailable: true }),
        ],
      })
      await settle()
      const before = vi.mocked(pluginsCache.get).mock.calls.length

      page.updateAllModal()
      modal.lastOpened()!.ref.close('handover')
      await settle()

      expect(vi.mocked(pluginsCache.get).mock.calls.length).toBe(before)
    })
  })

  describe('who is signed in', () => {
    it('knows an admin is an admin', () => {
      expect(create({ admin: true }).isAdmin).toBe(true)
    })

    it('knows a non-admin is not', () => {
      expect(create({ admin: false }).isAdmin).toBe(false)
    })
  })
})
