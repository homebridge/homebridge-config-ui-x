import { ChangeDetectionStrategy, Component, computed, DestroyRef, ElementRef, inject, OnDestroy, OnInit, signal, viewChild } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { FormControl, FormGroup, FormsModule, ReactiveFormsModule } from '@angular/forms'
import { DomSanitizer } from '@angular/platform-browser'
import { NavigationEnd, Router, Event as RouterEvent } from '@angular/router'
import { NgbDropdown, NgbDropdownButtonItem, NgbDropdownItem, NgbDropdownMenu, NgbDropdownToggle } from '@ng-bootstrap/ng-bootstrap/dropdown'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { NgbTooltip } from '@ng-bootstrap/ng-bootstrap/tooltip'
import { TranslatePipe, TranslateService } from '@ngx-translate/core'
import { ToastrService } from 'ngx-toastr'

import { AuthService } from '@/app/core/auth/auth.service'
import { PluginsCacheService } from '@/app/core/caching/plugins-cache.service'
import { ServerPairingsCacheService } from '@/app/core/caching/server-pairings-cache.service'
import { ApiService } from '@/app/core/communication/api.service'
import { listenUntilDestroyed } from '@/app/core/communication/socket-listener'
import { IoNamespace, WsService } from '@/app/core/communication/ws.service'
import { RestartHomebridgeComponent } from '@/app/core/components/restart-homebridge/restart-homebridge.component'
import { SpinnerComponent } from '@/app/core/components/spinner/spinner.component'
import { MenuKeysDirective } from '@/app/core/directives/menu-keys.directive'
import { ChildBridge, Plugin, PluginSort } from '@/app/core/plugins/manage-plugins.interfaces'
import { ManagePluginsService } from '@/app/core/plugins/manage-plugins.service'
import { SettingsService } from '@/app/core/ui/settings.service'
import { ADD_PLUGINS_TEXTS } from '@/app/modules/plugins/add-plugins-texts'
import { PluginCardComponent } from '@/app/modules/plugins/plugin-card/plugin-card.component'
import { FILTER_OPTIONS, loadSearchView, PluginSearchView, saveSearchView, SORT_OPTIONS } from '@/app/modules/plugins/plugin-search-view'
import { PluginSupportComponent } from '@/app/modules/plugins/plugin-support/plugin-support.component'

const MAX_SEARCH_RESULTS = 30
const ADD_PLUGINS_ORIGIN = 'https://developers.homebridge.io'
// How long the Add Plugins page has to answer, before the search bar takes its place
const ADD_PLUGINS_TIMEOUT = 8000

@Component({
  selector: 'app-plugins',
  imports: [
    MenuKeysDirective,
    SpinnerComponent,
    FormsModule,
    ReactiveFormsModule,
    PluginCardComponent,
    TranslatePipe,
    NgbDropdown,
    NgbDropdownButtonItem,
    NgbDropdownItem,
    NgbDropdownMenu,
    NgbDropdownToggle,
    NgbTooltip,
  ],
  standalone: true,
  templateUrl: './plugins.component.html',
  styleUrl: './plugins.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})

export class PluginsComponent implements OnInit, OnDestroy {
  // Injected dependencies
  private destroyRef = inject(DestroyRef)
  private $api = inject(ApiService)
  private $auth = inject(AuthService)
  private $modal = inject(NgbModal)
  private $plugin = inject(ManagePluginsService)
  private $pluginsCache = inject(PluginsCacheService)
  private $pairingsCache = inject(ServerPairingsCacheService)
  private $router = inject(Router)
  private $settings = inject(SettingsService)
  private $toastr = inject(ToastrService)
  private $translate = inject(TranslateService)
  private $ws = inject(WsService)
  private sanitizer = inject(DomSanitizer)

  // ViewChild queries
  readonly searchInput = viewChild<ElementRef>('searchInput')
  private readonly addFrame = viewChild<ElementRef<HTMLIFrameElement>>('addFrame')

  // Signals
  public readonly mainError = signal(false)
  public readonly loading = signal(true)
  public readonly tab = signal<'main' | 'add'>('main')
  public readonly installedPlugins = signal<Plugin[]>([])
  public readonly childBridges = signal<ChildBridge[]>([])
  public readonly showSearchBar = signal(false)
  public readonly showExitButton = signal(false)
  // True while the grid is showing search results rather than the installed
  // list. Read by the template to decide what a plugin card may show.
  public readonly isSearchMode = signal(false)
  public readonly sortMenuOpen = signal(false)
  /** What the user chose, which stays the same for each search and visit */
  public readonly searchView = signal<PluginSearchView>(loadSearchView())
  public readonly filterOptions = FILTER_OPTIONS

  public readonly chosenFilter = computed(() => FILTER_OPTIONS.find(x => x.value === this.searchView().filter)!)

  /** Only what these results can be sorted by: the plugins of a small search may all have no stars */
  public readonly sortOptions = computed(() => SORT_OPTIONS.filter(({ value }) => value === 'best'
    || this.installedPlugins().some(plugin => this.getSortValue(plugin, value) !== undefined)))

  public readonly sortBy = computed<PluginSort>(() => this.sortOptions().some(x => x.value === this.searchView().sortBy)
    ? this.searchView().sortBy
    : 'best')

  /** The cards on the page. The server sends all results of a search, with the best match first. */
  public readonly shownPlugins = computed(() => {
    const plugins = this.installedPlugins()
    if (!this.isSearchMode()) {
      return plugins
    }
    const matches = plugins.filter(this.chosenFilter().matches)
    const sortBy = this.sortBy()
    const value = (plugin: Plugin) => this.getSortValue(plugin, sortBy) ?? -1
    return (sortBy === 'best'
      ? matches
      : matches.sort((a, b) => value(b) - value(a))).slice(0, MAX_SEARCH_RESULTS)
  })

  /**
   * How many installed packages show an update, gating the Update All button
   * (≥2 - with one update the card's own update button is the right tool).
   * The UI package is filtered out of the plugin list before display but
   * still counts here - it is an item Update All would offer, and without it
   * this gate disagrees with the status widget's for the same state. This
   * count still cannot see a Homebridge core update (this page never loads
   * it); the widget's gate can, so the two can differ by that one item.
   * The modal fetches the authoritative plan itself.
   */
  public readonly availableUpdateCount = computed(() =>
    this.installedPlugins().filter(x => x.updateAvailable).length + (this.uiUpdateAvailable()
      ? 1
      : 0))

  /**
   * Whether homebridge-config-ui-x itself has an update, captured before the
   * list filters it out for display
   */
  private readonly uiUpdateAvailable = signal(false)

  /** The user is looking for a plugin to add: on the Add Plugins page, or with the search bar when that page is not there */
  public readonly isAdding = computed(() => this.tab() === 'add' || this.showSearchBar())

  /**
   * The Add Plugins page is part of our website, so that it can improve without an update of the UI. It looks like the UI,
   * in the same lighting mode and theme. Reading the tab gives a new address each time the page opens, as these settings
   * are not signals.
   */
  public readonly addPluginsUrl = computed(() => {
    if (this.tab() !== 'add') {
      return null
    }
    const { actualLightingMode, theme } = this.$settings
    return this.sanitizer.bypassSecurityTrustResourceUrl(
      `${ADD_PLUGINS_ORIGIN}/analytics/?insideUi=true&theme=${actualLightingMode}&color=${encodeURIComponent(theme)}&actions=true&view=addPlugins`,
    )
  })

  // Other properties
  private io!: IoNamespace
  private addPluginsTimeout?: ReturnType<typeof setTimeout>
  private isAddPluginsReady = false
  // Dedupes concurrent loads — without this, the websocket-connected subscriber
  // and the router NavigationEnd subscriber both fire `loadInstalledPlugins()`
  // on a fresh mount, doubling the work and (worse) sometimes leaving the grid
  // briefly rendered with metadata-less plugin objects (#2806-adjacent).
  private inFlightLoad?: Promise<Plugin[] | undefined>
  public readonly isAdmin = this.$auth.user.admin
  public form = new FormGroup({
    query: new FormControl<string>(''),
  })

  public ngOnInit(): void {
    // Set page title
    const title = this.$translate.instant('menu.label_plugins')
    this.$settings.setPageTitle(title)

    // Subscribe to plugin list refresh events
    this.$plugin.onPluginListRefresh
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        void this.loadInstalledPlugins()
        this.getChildBridgeMetadata()
      })

    // The Add Plugins page asks for a window of a plugin with a message
    window.addEventListener('message', this.handleAddPluginsMessage)

    this.io = this.$ws.connectToNamespace('child-bridges')

    // Subscribe to connection events for reconnections
    this.io.connected!.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      void this.initialize()
    })

    listenUntilDestroyed(this.destroyRef, this.io.socket).on('child-bridge-status-update', (data) => {
      const existingBridge = this.childBridges().find(x => x.username === data.username)
      if (existingBridge) {
        Object.assign(existingBridge, data)

        // Trigger signal update
        this.childBridges.set([
          ...this.childBridges(),
        ])
      } else {
        this.childBridges.update(bridges => [...bridges, data])
      }
    })

    this.$router.events
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((e: RouterEvent) => {
        // If it is a NavigationEnd event re-initialize the component
        if (e instanceof NavigationEnd) {
          void this.loadInstalledPlugins()
        }
      })
  }

  public async search(): Promise<void> {
    this.loading.set(true)
    this.installedPlugins.set([])
    this.showExitButton.set(true)

    try {
      const data = await this.$api.get<Plugin[]>(`/plugins/search/${encodeURIComponent(this.form.value.query!)}`)

      // Some filtering in regard to the changeover to scoped plugins
      // A plugin may have two versions, like homebridge-foo and @homebridge-plugins/homebridge-foo
      // If the user does not have either installed, or has the scoped version installed, then hide the unscoped version
      // If the user has the unscoped version installed, but not the scoped version, then hide the scoped version
      const hiddenPlugins = new Set<string>()
      const pluginMap = new Map(data.map((plugin: Plugin) => [plugin.name, plugin]))
      const filtered = data.reduce((acc: Plugin[], x: Plugin) => {
        if (x.name === 'homebridge-config-ui-x' || hiddenPlugins.has(x.name)) {
          return acc
        }
        if (x.newHbScope) {
          const y = x.newHbScope.to
          const yExists = pluginMap.has(y)
          if (x.installedVersion || !yExists) {
            hiddenPlugins.add(y)
            acc.push(x)
          }
        } else {
          acc.push(x)
        }
        return acc
      }, [])

      // Populate metadata before publishing so cards render fully-formed.
      await this.appendMetaInfo(filtered)
      this.installedPlugins.set(filtered)
    } catch (error) {
      this.isSearchMode.set(false)
      console.error(error)
      const message = error instanceof Error
        ? error.message
        : this.$translate.instant('plugins.toast_failed_to_search_plugins')
      this.$toastr.error(message, this.$translate.instant('toast.title_error'))
      void this.loadInstalledPlugins()
    } finally {
      this.loading.set(false)
    }
  }

  public setSearchView(change: Partial<PluginSearchView>): void {
    this.searchView.update(view => ({
      ...view,
      ...change,
    }))
    saveSearchView(this.searchView())
  }

  public onClearSearch(): void {
    this.form.setValue({ query: '' })
    this.showExitButton.set(false)
    if (this.isSearchMode()) {
      this.isSearchMode.set(false)
      void this.loadInstalledPlugins()
    }
  }

  public onSubmit({ value }: { value: Partial<{ query: string | null }> }): void {
    if (!value.query?.length) {
      // Close search mode if in search mode
      if (this.isSearchMode()) {
        this.isSearchMode.set(false)
        void this.loadInstalledPlugins()
      }
      // Close search bar if empty
      this.showSearchBar.set(false)
    } else {
      this.isSearchMode.set(true)
      void this.search()
    }
  }

  public updateAllModal(): void {
    const ref = this.$plugin.openUpdateAllModal()

    // A run that only restarts child bridges never reloads this page, so
    // refresh the list once the modal is closed - completed updates should
    // stop showing as available. The cache must be invalidated first or the
    // reload would serve the same stale list back.
    // `closed` (not `hidden`): a plan-phase dismiss ran nothing, and the
    // 'handover' close means the server is restarting RIGHT NOW - reloading
    // then would cache pre-update state fetched from a dying process. The
    // destroy guard matters for the same reason: hidden/closed emit after the
    // fade, by which time the hand-over has navigated away from this page
    ref.closed
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((reason) => {
        if (reason === 'handover') {
          return
        }
        this.$pluginsCache.invalidate()
        void this.loadInstalledPlugins()
      })
  }

  public showSearch(): void {
    if (this.showSearchBar()) {
      this.showSearchBar.set(false)
      if (this.isSearchMode()) {
        this.isSearchMode.set(false)
        this.form.setValue({ query: '' })
        void this.loadInstalledPlugins()
      }
    } else {
      this.tab.set('main')
      this.showSearchBar.set(true)
      setTimeout(() => this.searchInput()?.nativeElement.focus(), 0)
    }
  }

  public toggleAddPlugins(): void {
    if (this.tab() === 'add') {
      this.closeAddPlugins()
    } else if (this.showSearchBar()) {
      this.showSearch()
    } else {
      this.isAddPluginsReady = false
      this.tab.set('add')
      this.addPluginsTimeout = setTimeout(() => this.searchWithoutAddPlugins(), ADD_PLUGINS_TIMEOUT)
    }
  }

  private closeAddPlugins(): void {
    clearTimeout(this.addPluginsTimeout)
    this.tab.set('main')
  }

  /** The browser has no internet, or something is wrong with the page. The server can often still search */
  private searchWithoutAddPlugins(): void {
    this.closeAddPlugins()
    this.$toastr.info(this.$translate.instant('plugins.add.unavailable'), this.$translate.instant('plugins.add.title'))
    this.showSearch()
  }

  public openSupport(): void {
    this.$modal.open(PluginSupportComponent, {
      size: 'lg',
      backdrop: 'static',
    })
  }

  public ngOnDestroy() {
    window.removeEventListener('message', this.handleAddPluginsMessage)
    clearTimeout(this.addPluginsTimeout)
    this.io?.end?.()
  }

  public getPluginChildBridges(plugin: Plugin): ChildBridge[] {
    return this.childBridges().filter(x => x.plugin === plugin.name)
  }

  /**
   * The Add Plugins page is on another website, so a message can only open a window here, and the user still has to choose
   * to install something in that window.
   */
  private handleAddPluginsMessage = (event: MessageEvent): void => {
    const source = this.addFrame()?.nativeElement.contentWindow
    if (!source || event.source !== source || event.origin !== ADD_PLUGINS_ORIGIN || !this.isAdmin) {
      return
    }
    const { type, action, name, movedTo } = event.data ?? {}
    if (type === 'homebridge-plugins-ready') {
      clearTimeout(this.addPluginsTimeout)
      this.isAddPluginsReady = true
      // The browser only lets the page put the cursor in its search field when its frame has the focus
      this.addFrame()?.nativeElement.focus({ preventScroll: true })
      void this.tellAddPlugins()
      return
    }
    if (type === 'homebridge-plugins-failed') {
      this.searchWithoutAddPlugins()
      return
    }
    if (type !== 'homebridge-plugin' || !['info', 'install'].includes(action) || typeof name !== 'string') {
      return
    }
    // One at a time: a second click would put a second window on top of the first
    if (!this.loading() && !this.$modal.hasOpenModals()) {
      void this.openFromAddPlugins(action, name, movedTo)
    }
  }

  /**
   * The page has no texts of its own in the language of the user, and does not know what is installed. This only goes to
   * our own website, and the page keeps it in the browser.
   */
  private async tellAddPlugins(): Promise<void> {
    const installed = await this.$pluginsCache.get()
    const source = this.addFrame()?.nativeElement.contentWindow
    if (!source || !this.isAddPluginsReady) {
      return
    }
    const hideUpdatesFor = this.$settings.env.plugins?.hideUpdatesFor ?? []
    source.postMessage({
      type: 'homebridge-ui',
      language: this.$translate.currentLang() ?? undefined,
      // The page fills in the values, such as {{ count }}
      texts: Object.fromEntries(Object.entries(ADD_PLUGINS_TEXTS).map(([key, textKey]) => [
        key,
        this.$translate.instant(textKey, { count: '{{ count }}', name: '{{ name }}' }),
      ])),
      installed: installed.map(({ name, installedVersion, updateAvailable }) => ({
        name,
        version: installedVersion,
        update: !!updateAvailable && !hideUpdatesFor.includes(name),
      })),
    }, ADD_PLUGINS_ORIGIN)
  }

  private async openFromAddPlugins(action: 'info' | 'install', name: string, movedTo: unknown): Promise<void> {
    this.loading.set(true)
    try {
      // With the old version of a plugin installed, the new one in our scope would clash with it, so show the old one
      const installed = (await this.$pluginsCache.get()).find(x => x.newHbScope?.to === name)
      // Like in a search, this leaves out the hidden plugins, and gives the new one for a plugin that moved
      const plugin = installed
        ?? (await this.$api.get<Plugin[]>(`/plugins/search/${encodeURIComponent(name)}`)).find(x => x.name === name || x.name === movedTo)
      if (!plugin) {
        throw new Error(`${this.$translate.instant('plugins.toast_failed_to_search_plugins')}: ${name}`)
      }
      await this.appendMetaInfo([plugin])
      if (action === 'info') {
        void this.$plugin.pluginInfo(plugin)
      } else {
        void this.$plugin.installAlternateVersion(plugin)
      }
    } catch (error) {
      console.error(error)
      this.$toastr.error(
        error instanceof Error
          ? error.message
          : this.$translate.instant('plugins.toast_failed_to_search_plugins'),
        this.$translate.instant('toast.title_error'),
      )
    } finally {
      this.loading.set(false)
    }
  }

  private async initialize(): Promise<void> {
    this.getChildBridgeMetadata()
    this.io.socket.emit('monitor-child-bridge-status')

    // Load list of installed plugins
    await this.loadInstalledPlugins()

    // This also runs after the connection was lost, so leave a page that is open alone
    if (!this.installedPlugins().length && !this.isAdding()) {
      if (this.isAdmin) {
        this.toggleAddPlugins()
      } else {
        this.showSearch()
      }
    }

    // Get any query parameters
    const { action: queryAction, plugin: queryPlugin } = this.$router.parseUrl(this.$router.url).queryParams
    if (queryAction) {
      const plugin: Plugin | undefined = this.installedPlugins().find(x => x.name === queryPlugin)
      switch (queryAction) {
        case 'just-installed': {
          if (plugin) {
            if (plugin.isConfigured) {
              this.$modal.open(RestartHomebridgeComponent, {
                size: 'lg',
                backdrop: 'static',
              })
            } else {
              void this.$plugin.settings(plugin)
            }
          }
          break
        }
      }

      // Clear the query parameters so that we don't keep showing the same action
      void this.$router.navigate([], {
        queryParams: {},
        replaceUrl: true,
        queryParamsHandling: '',
      })
    }
  }

  private loadInstalledPlugins(): Promise<Plugin[] | undefined> {
    // Share a single in-flight load across concurrent triggers (ws-connected
    // subscribe + NavigationEnd both fire on a fresh mount).
    if (this.inFlightLoad) {
      return this.inFlightLoad
    }
    this.inFlightLoad = this.runLoadInstalledPlugins()
      .finally(() => {
        this.inFlightLoad = undefined
      })
    return this.inFlightLoad
  }

  private async runLoadInstalledPlugins(): Promise<Plugin[] | undefined> {
    this.form.setValue({ query: '' })
    this.showExitButton.set(false)
    // Loading the installed list is by definition leaving search mode. Most
    // callers already clear the flag first, but the router and websocket
    // subscribers below do not, which would leave it set over installed plugins
    this.isSearchMode.set(false)
    this.loading.set(true)
    this.installedPlugins.set([])
    this.mainError.set(false)

    try {
      const installedPlugins = await this.$pluginsCache.get()
      this.uiUpdateAvailable.set(installedPlugins.some((x: Plugin) => x.name === 'homebridge-config-ui-x' && x.updateAvailable))
      const plugins = installedPlugins.filter((x: Plugin) => x.name !== 'homebridge-config-ui-x')

      // Populate per-plugin metadata BEFORE publishing to the signal so the
      // grid never renders with `plugin.isConfigured === undefined`, which
      // would flash the "needs setup" icon on every card (#2806-adjacent).
      await this.appendMetaInfo(plugins)

      const sortedList = this.sortPlugins(plugins)
      this.installedPlugins.set(sortedList)
      // After an install, the page shows the plugin as installed
      if (this.tab() === 'add') {
        void this.tellAddPlugins()
      }
      return sortedList
    } catch (error) {
      console.error(error)
      const message = error instanceof Error
        ? error.message
        : this.$translate.instant('plugins.toast_failed_to_load_plugins')
      this.$toastr.error(message, this.$translate.instant('toast.title_error'))
      this.mainError.set(true)
      return undefined
    } finally {
      this.loading.set(false)
    }
  }

  /** The number to sort by, with the highest first. Not set when nobody knows it. */
  private getSortValue(plugin: Plugin, sortBy: PluginSort): number | undefined {
    switch (sortBy) {
      case 'downloads':
        return plugin.weeklyDownloads
      case 'total':
        return plugin.totalDownloads
      case 'stars':
        return plugin.stars
      case 'updated':
        return plugin.lastUpdated
          ? Date.parse(plugin.lastUpdated)
          : undefined
      default:
        return undefined
    }
  }

  private sortPlugins(plugins: Plugin[]): Plugin[] {
    const recommendChildBridges = this.$settings.env.recommendChildBridges
    const hideChildBridgeSetupFor = this.$settings.env.plugins?.hideChildBridgeSetupFor ?? []

    // True when a plugin shouldn't be nudged toward a child bridge — either it
    // already runs on one, or the user opted it out via `hideChildBridgeSetupFor`.
    // Such plugins sink below ones that still need setting up, so we only keep a
    // plugin prioritised when it's both not on a child bridge AND not opted out
    // (and only while child-bridge recommendations are enabled at all).
    const deprioritiseChildBridge = (plugin: Plugin): boolean =>
      recommendChildBridges
      && (plugin.hasChildBridges || hideChildBridgeSetupFor.includes(plugin.name))

    // Multi-criteria sorting
    // Priority 1: updateAvailable (=true)
    // Priority 2: newHbScope (=true)
    // Priority 3: disabled (=false)
    // Priority 4: isConfigured (=false) - unconfigured plugins need setup
    // Priority 5: hasChildBridgesUnpaired (=true) - unpaired bridges need pairing
    // Priority 6: needs child bridge setup (not on a bridge and not opted out)
    return [...plugins].sort((a, b) => {
      const aScore = (a.updateAvailable ? 1000 : 0)
        + (a.newHbScope ? 100 : 0)
        + (a.disabled
          ? -10
          : 0)
        + (a.isConfigured
          ? -20
          : 0)
        + (a.hasChildBridgesUnpaired ? 5 : 0)
        + (deprioritiseChildBridge(a)
          ? -1
          : 0)

      const bScore = (b.updateAvailable ? 1000 : 0)
        + (b.newHbScope ? 100 : 0)
        + (b.disabled
          ? -10
          : 0)
        + (b.isConfigured
          ? -20
          : 0)
        + (b.hasChildBridgesUnpaired ? 5 : 0)
        + (deprioritiseChildBridge(b)
          ? -1
          : 0)

      // Compare scores first, then fallback to name
      return aScore !== bScore
        ? bScore - aScore
        : a.name.localeCompare(b.name)
    })
  }

  private async appendMetaInfo(plugins: Plugin[]): Promise<void> {
    if (!this.isAdmin) {
      return
    }

    // Config blocks are attached server-side via /plugins?include=config
    // (admin only) — we used to issue one /config-editor/plugin/:name call
    // per installed plugin here, which was an N+1 on every page load.
    //
    // Search results come from /plugins/search/:query which doesn't attach
    // configs, so for any installed plugin that arrives without one we look
    // it up in the installed-plugins cache (already warm during normal use).
    const needsCacheLookup = plugins.some(p => p.installedVersion && p.config === undefined)
    const externalsFeatureEnabled = this.$settings.isFeatureEnabled('externalAccessoriesAttribution')

    const [cachedConfigList, pairings] = await Promise.all([
      needsCacheLookup
        ? this.$pluginsCache.get()
        : Promise.resolve(null),
      externalsFeatureEnabled
        ? this.$pairingsCache.get<any[]>().catch(() => [])
        : Promise.resolve([]),
    ])

    const cachedConfigByName = cachedConfigList
      ? new Map(cachedConfigList.map(p => [p.name, p.config ?? []]))
      : null

    const externalPluginNames = new Set<string>()
    for (const pairing of pairings ?? []) {
      // Matter storage that could be left over is not an accessory the plugin publishes now, and a child bridge
      // with HAP off is matter-only without being an external accessory
      if (typeof pairing?._plugin === 'string'
        && (pairing._isExternal === true || (pairing._matterOnly === true && pairing._category !== 'bridge'))
        && !pairing._couldBeStale) {
        externalPluginNames.add(pairing._plugin)
      }
    }

    for (const plugin of plugins) {
      if (!plugin.installedVersion) {
        continue
      }

      try {
        const configBlocks = plugin.config ?? cachedConfigByName?.get(plugin.name) ?? []
        plugin.isConfigured = configBlocks.length > 0
        plugin.isConfiguredDynamicPlatform = plugin.isConfigured && Object.hasOwn(configBlocks[0], 'platform')

        plugin.recommendChildBridge = plugin.isConfigured
          && this.$settings.env.recommendChildBridges
          && !['homebridge', 'homebridge-config-ui-x'].includes(plugin.name)
          && !this.$settings.env.plugins?.hideChildBridgeSetupFor?.includes(plugin.name)

        plugin.hasChildBridges = plugin.isConfigured && configBlocks.some(x => x._bridge && x._bridge.username)
        plugin.hasExternalAccessories = externalsFeatureEnabled && externalPluginNames.has(plugin.name)

        const pluginChildBridges = this.getPluginChildBridges(plugin)

        // Check for unpaired HAP bridges OR unpaired Matter bridges that are NOT hidden
        plugin.hasChildBridgesUnpaired = pluginChildBridges.some((x) => {
          const hasUnpairedHap = x.paired === false && !this.isBridgeAlertHidden(x.username, 'hap')
          const hasUnpairedMatter = x.matterConfig && x.matterCommissioned === false && !this.isBridgeAlertHidden(x.username, 'matter')

          return hasUnpairedHap || hasUnpairedMatter
        })

        if (this.$settings.env.plugins?.hideUpdatesFor?.includes(plugin.name)) {
          plugin.updateAvailable = false
        }
      } catch (error) {
        console.error(`Failed to derive metadata for ${plugin.name}:`, error)

        // If something goes wrong, assume it is configured — same fallback
        // the previous per-plugin fetch used.
        plugin.isConfigured = true
        plugin.hasChildBridges = true
        plugin.hasExternalAccessories = false
      }
    }
  }

  private getChildBridgeMetadata(): void {
    this.io.request('get-homebridge-child-bridge-status').subscribe((data) => {
      this.childBridges.set(data)
    })
  }

  /**
   * Check if a specific bridge protocol alert is hidden
   */
  private isBridgeAlertHidden(username: string, protocol: 'hap' | 'matter'): boolean {
    const bridge = this.$settings.env.bridges?.find(b => b.username.toUpperCase() === username.toUpperCase())
    if (!bridge) {
      return false
    }
    return protocol === 'hap'
      ? !!bridge.hideHapAlert
      : !!bridge.hideMatterAlert
  }
}
