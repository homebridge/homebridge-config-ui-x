import { ChangeDetectionStrategy, Component, createEnvironmentInjector, DestroyRef, effect, EnvironmentInjector, inject, OnDestroy, OnInit, signal, untracked } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { NgbDropdown, NgbDropdownItem, NgbDropdownMenu, NgbDropdownToggle } from '@ng-bootstrap/ng-bootstrap/dropdown'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { NgbTooltip } from '@ng-bootstrap/ng-bootstrap/tooltip'
import { TranslatePipe, TranslateService } from '@ngx-translate/core'
import { Gridster, GridsterConfig, GridsterItem, GridsterItemConfig } from 'angular-gridster2'
import { ToastrService } from 'ngx-toastr'
import { firstValueFrom, Subject } from 'rxjs'

import { AuthService } from '@/app/core/auth/auth.service'
import { NotificationService } from '@/app/core/communication/notification.service'
import { listenUntilDestroyed } from '@/app/core/communication/socket-listener'
import { IoNamespace, WsService } from '@/app/core/communication/ws.service'
import { SpinnerComponent } from '@/app/core/components/spinner/spinner.component'
import { DASHBOARD_MANAGER_MODAL_DATA, WIDGET_CONTROL_MODAL_DATA, WIDGET_REORDER_MODAL_DATA, WIDGET_VISIBILITY_MODAL_DATA } from '@/app/core/modal-data-tokens'
import { HomebridgeStatusResponse } from '@/app/core/server.interfaces'
import { DirectionService } from '@/app/core/ui/direction.service'
import { SettingsService } from '@/app/core/ui/settings.service'
import { TerminalNavigationGuardService } from '@/app/core/utilities/terminal-navigation-guard.service'
import { CreditsComponent } from '@/app/modules/status/credits/credits.component'
import { DashboardManagerComponent } from '@/app/modules/status/dashboard-manager/dashboard-manager.component'
import { DashboardRef, DashboardsOverview, DashboardSummary, DEFAULT_DASHBOARD_ID } from '@/app/modules/status/dashboards.interfaces'
import { WidgetControlComponent } from '@/app/modules/status/widget-control/widget-control.component'
import { WidgetReorderComponent } from '@/app/modules/status/widget-reorder/widget-reorder.component'
import { WidgetVisibilityComponent, WidgetVisibilityEntry } from '@/app/modules/status/widget-visibility/widget-visibility.component'
import { AVAILABLE_WIDGETS, WIDGETS_WITH_SETTINGS, WidgetsComponent } from '@/app/modules/status/widgets/widgets.component'
import { Widget } from '@/app/modules/status/widgets/widgets.interfaces'

@Component({
  selector: 'app-status',
  imports: [
    NgbDropdown,
    NgbDropdownItem,
    NgbDropdownMenu,
    NgbDropdownToggle,
    NgbTooltip,
    SpinnerComponent,
    Gridster,
    GridsterItem,
    WidgetsComponent,
    TranslatePipe,
  ],
  standalone: true,
  templateUrl: './status.component.html',
  styleUrl: './status.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(window:beforeunload)': 'onBeforeUnload($event)',
  },
})
export class StatusComponent implements OnInit, OnDestroy {
  private destroyRef = inject(DestroyRef)
  private injector = inject(EnvironmentInjector)
  private $auth = inject(AuthService)
  private $direction = inject(DirectionService)
  private $modal = inject(NgbModal)
  private $navigationGuard = inject(TerminalNavigationGuardService)
  private $notification = inject(NotificationService)
  private $settings = inject(SettingsService)
  private $toastr = inject(ToastrService)
  private $translate = inject(TranslateService)
  private $ws = inject(WsService)
  private io!: IoNamespace
  // Flipped to true only once the layout has actually been applied (see
  // loadDashboardInit). Kept as a field — not a local in ngOnInit — so the
  // success handler can set it. While false, every (re)connect retries the
  // load; once true, reconnects skip the reapply so a network blip mid-drag
  // doesn't revert the user's edits.
  private initialLayoutLoaded = false

  public isAdmin = this.$auth.user.admin
  // The dashboard on screen, which is the one an admin's edits are saved to. Every user starts on the dashboard
  // assigned to them; an admin can switch to any other to edit it.
  public readonly currentDashboard = signal<DashboardRef>({ id: DEFAULT_DASHBOARD_ID, name: '' })
  // Every dashboard, for an admin's switcher (left empty for other users)
  public readonly dashboards = signal<DashboardSummary[]>([])
  public isMatterSupported = this.$settings.isFeatureEnabled('matterSupport')
  public saveWidgetsEvent = new Subject()
  public options!: GridsterConfig
  public readonly dashboard = signal<Widget[]>([])
  public readonly consoleStatus = signal<'up' | 'down'>('down')
  public currentYear!: number
  // Dragging, the edit buttons and the widget cogs are only offered while unlocked
  public readonly isUnlocked = signal(false)
  public readonly page = signal({
    mobile: (window.innerWidth < 1024),
    phone: (window.innerWidth < 576),
  })

  public widgetsWithSettings: readonly string[] = WIDGETS_WITH_SETTINGS

  constructor() {
    // The grid counts its columns from the side where reading starts: the left, or the right in a right-to-left
    // page. The page can turn around while the dashboard is open (the styles for it arrive a moment after the
    // language is known), so follow it
    effect(() => {
      const dirType = this.$direction.rtl()
        ? 'rtl'
        : 'ltr'
      untracked(() => {
        if (this.options && this.options.dirType !== dirType) {
          this.options = { ...this.options, dirType }
          this.setLayout(this.dashboard())
        }
      })
    })
  }

  public ngOnInit() {
    // Set page title (status page should only show instance name)
    this.$settings.setPageTitle()

    this.currentYear = new Date().getFullYear()
    this.io = this.$ws.connectToNamespace('status')
    this.options = {
      mobileBreakpoint: 1023,
      keepFixedHeightInMobile: false,
      itemChangeCallback: this.gridChangedEvent.bind(this),
      itemResizeCallback: this.gridResizeEvent.bind(this),
      draggable: {
        enabled: this.isUnlocked(),
      },
      resizable: {
        enabled: this.isUnlocked(),
      },
      gridType: 'verticalFixed',
      dirType: this.$direction.rtl()
        ? 'rtl'
        : 'ltr',
      margin: 8,
      minCols: 20,
      maxCols: 20,
      minRows: 20,
      maxRows: 40,
      fixedColWidth: 36,
      fixedRowHeight: 36,
      disableScrollHorizontal: true,
      disableScrollVertical: false,
      pushItems: true,
      displayGrid: 'none',
    }

    // Subscribe for reconnections — fires once for cache-hit-while-connected
    // and on every (re)connect thereafter. `consoleStatus` starts as 'down' and
    // is flipped back to 'down' by the 'disconnect' handler below.
    this.io.connected!.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.consoleStatus.set('up')
      this.io.socket.emit('monitor-server-status')
      if (!this.initialLayoutLoaded) {
        // Loads layout + rpiThrottled. The "loaded" flag is set inside
        // loadDashboardInit only after the layout is applied, so a dropped ack
        // or error on the first connect retries on the next (re)connect rather
        // than leaving the dashboard permanently empty.
        this.loadDashboardInit()
      } else {
        // On reconnect we still want to refresh the RPi throttled banner,
        // but skip the layout reapply.
        this.refreshRpiThrottledStatus()
      }
    })

    listenUntilDestroyed(this.destroyRef, this.io.socket).on('disconnect', () => {
      this.consoleStatus.set('down')
    })

    listenUntilDestroyed(this.destroyRef, this.io.socket).on('homebridge-status', (data: HomebridgeStatusResponse) => {
      // Check if client is up-to-date
      if (data.packageVersion && data.packageVersion !== this.$settings.uiVersion) {
        window.location.reload()
      }
    })

    // This allows widgets to trigger a save to the grid layout
    // E.g. when the order of the accessories in the accessories widget changes
    this.saveWidgetsEvent.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        void this.gridChangedEvent()
      },
    })
  }

  public lockLayout() {
    this.options = {
      ...this.options,
      draggable: { enabled: false },
      resizable: { enabled: false },
    }
    this.isUnlocked.set(false)
    this.setLayout(this.dashboard())
  }

  public toggleLock() {
    if (this.isUnlocked()) {
      this.lockLayout()
    } else {
      this.unlockLayout()
    }
  }

  public unlockLayout() {
    this.options = {
      ...this.options,
      draggable: { enabled: true },
      resizable: { enabled: true },
    }
    this.isUnlocked.set(true)
    this.setLayout(this.dashboard())
  }

  public async addWidget(): Promise<void> {
    const injector = createEnvironmentInjector([
      {
        provide: WIDGET_VISIBILITY_MODAL_DATA,
        useValue: {
          dashboard: this.dashboard(),
          resetLayout: this.resetLayout.bind(this),
        },
      },
    ], this.injector)

    const ref = this.$modal.open(WidgetVisibilityComponent, {
      size: 'lg',
      backdrop: 'static',
      injector,
    })

    try {
      const entries: WidgetVisibilityEntry[] = await ref.result
      const currentDashboard = [
        ...this.dashboard(),
      ]

      for (const entry of entries) {
        const existingIndex = currentDashboard.findIndex(x => x.component === entry.component)
        const visibleAnywhere = entry.showOnDesktop || entry.showOnMobile

        if (visibleAnywhere && existingIndex === -1) {
          // Widget needs to be in dashboard but isn't — add it
          // Place at the bottom of the grid so it doesn't disrupt existing layout
          const maxY = currentDashboard.reduce((max, item) => Math.max(max, (item.y ?? 0) + (item.rows ?? 0)), 0)
          currentDashboard.push({
            x: 0,
            y: maxY,
            component: entry.component,
            cols: entry.cols,
            rows: entry.rows,
            mobileOrder: entry.mobileOrder,
            hideOnDesktop: entry.hideOnDesktop,
            hideOnMobile: entry.hideOnMobile,
            $resizeEvent: new Subject(),
            $configureEvent: new Subject(),
            $saveWidgetsEvent: this.saveWidgetsEvent,
            draggable: this.options.draggable!.enabled!,
          })
        } else if (!visibleAnywhere && existingIndex > -1) {
          // Widget hidden on both desktop and mobile — remove it
          currentDashboard.splice(existingIndex, 1)
        } else if (visibleAnywhere && existingIndex > -1) {
          // Widget exists — update visibility flags
          currentDashboard[existingIndex] = {
            ...currentDashboard[existingIndex],
            hideOnDesktop: entry.hideOnDesktop,
            hideOnMobile: entry.hideOnMobile,
            $resizeEvent: currentDashboard[existingIndex].$resizeEvent,
            $configureEvent: currentDashboard[existingIndex].$configureEvent,
            $saveWidgetsEvent: currentDashboard[existingIndex].$saveWidgetsEvent,
          }
        }
      }

      this.dashboard.set(currentDashboard)
      void this.gridChangedEvent()
    } catch {
      // Modal dismissed, do nothing
    }
  }

  public async manageWidget(item: Widget): Promise<void> {
    const injector = createEnvironmentInjector([
      {
        provide: WIDGET_CONTROL_MODAL_DATA,
        useValue: {
          widget: item,
        },
      },
    ], this.injector)

    const ref = this.$modal.open(WidgetControlComponent, {
      size: 'lg',
      backdrop: 'static',
      injector,
    })
    try {
      await ref.result
      // Update the dashboard signal to trigger change detection with new object reference
      const currentDashboard = this.dashboard()
      const index = currentDashboard.findIndex(w => w.component === item.component)
      if (index > -1) {
        // Create new array with new object reference for the modified widget
        const updated = [...currentDashboard]
        updated[index] = {
          ...updated[index],
          // Preserve the Subjects
          $resizeEvent: updated[index].$resizeEvent,
          $configureEvent: updated[index].$configureEvent,
          $saveWidgetsEvent: updated[index].$saveWidgetsEvent,
        }
        this.dashboard.set(updated)

        // Defer to avoid NG0100 error when widget updates its configuration
        queueMicrotask(() => updated[index].$configureEvent.next())
      }
      void this.gridChangedEvent()
    } catch {
      // Modal dismissed, do nothing
    }
  }

  public dashboardName(dashboard: DashboardRef): string {
    return dashboard.id === DEFAULT_DASHBOARD_ID
      ? this.$translate.instant('status.dashboards.default_name')
      : dashboard.name
  }

  /**
   * Show another dashboard (admin only), so its widgets can be edited. Edits made while it is on screen are saved
   * to it, not to the admin's own dashboard.
   */
  public switchDashboard(id: string): void {
    if (id === this.currentDashboard().id) {
      return
    }
    this.io.request('get-dashboard', { id }).subscribe({
      next: (response: { id: string, name: string, layout: GridsterItemConfig[] }) => {
        this.currentDashboard.set({ id: response.id, name: response.name })
        this.applyDashboardLayout(response.layout ?? [])
      },
      error: () => {
        this.$toastr.error(
          this.$translate.instant('toast.api_error_generic'),
          this.$translate.instant('toast.title_error'),
        )
      },
    })
  }

  public async manageDashboards(): Promise<void> {
    const injector = createEnvironmentInjector([
      {
        provide: DASHBOARD_MANAGER_MODAL_DATA,
        useValue: { io: this.io },
      },
    ], this.injector)

    const ref = this.$modal.open(DashboardManagerComponent, {
      size: 'lg',
      backdrop: 'static',
      injector,
    })

    try {
      await ref.result
    } catch {
      // Dismissed: changes may still have been made, so refresh either way
    }

    const list = await this.loadDashboardList()
    if (!list) {
      return
    }
    const current = list.find(d => d.id === this.currentDashboard().id)
    if (current) {
      // It may have been renamed
      this.currentDashboard.set({ id: current.id, name: current.name })
    } else {
      // The dashboard on screen was deleted
      this.switchDashboard(DEFAULT_DASHBOARD_ID)
    }
  }

  public openCreditsModal() {
    this.$modal.open(CreditsComponent, {
      size: 'lg',
      backdrop: 'static',
    })
  }

  public manageWidgetByComponent(component: string): void {
    const item = this.dashboard().find(x => x?.component === component)
    if (item) {
      void this.manageWidget(item)
    }
  }

  /**
   * Open the reorder modal. Saving it changes the order of the dashboard list
   * and its mobileOrder - the order of the single-column phone layout. Desktop
   * grid positions are left alone.
   */
  public async reorderWidgets(): Promise<void> {
    const injector = createEnvironmentInjector([
      {
        provide: WIDGET_REORDER_MODAL_DATA,
        useValue: {
          widgets: this.dashboard()
            .map(x => x?.component)
            .filter((c): c is string => typeof c === 'string' && c.length > 0)
            .map(component => ({
              component,
              name: this.getWidgetDisplayName(component),
            })),
        },
      },
    ], this.injector)

    const ref = this.$modal.open(WidgetReorderComponent, {
      size: 'lg',
      backdrop: 'static',
      injector,
    })

    try {
      const order: string[] = await ref.result
      const rank = (w: Widget) => {
        const i = order.indexOf(w.component)
        return i === -1
          ? order.length
          : i
      }
      const updated = [
        ...this.dashboard(),
      ].sort((a, b) => rank(a) - rank(b))
      // Changed in place rather than copied: a new object would make the grid
      // rebuild that widget, and a terminal widget would lose its session
      updated.forEach((w, i) => {
        w.mobileOrder = i
      })
      this.dashboard.set(updated)
      void this.gridChangedEvent()
    } catch {
      // Modal dismissed, do nothing
    }
  }

  public getWidgetSettingsAriaLabel(item: { component?: string }): string {
    const name = this.getWidgetDisplayName(item?.component || '')
    return this.$translate.instant('status.reorder.widget_settings', { name })
  }

  public getWidgetDisplayName(component: string): string {
    switch (component) {
      case 'UpdateInfoWidgetComponent':
        return this.$translate.instant('status.services.updates')
      case 'WeatherWidgetComponent':
        return this.$translate.instant('status.widget.weather.title_weather')
      case 'AccessoriesWidgetComponent':
        return this.$translate.instant('menu.label_accessories')
      case 'BridgesWidgetComponent':
        return this.$translate.instant('child_bridge.bridges')
      case 'CpuWidgetComponent':
        return this.$translate.instant('status.cpu.title_cpu')
      case 'MemoryWidgetComponent':
        return this.$translate.instant('status.memory.title_memory')
      case 'NetworkWidgetComponent':
        return this.$translate.instant('status.network.title_network')
      case 'UptimeWidgetComponent':
        return this.$translate.instant('status.uptime.title_uptime')
      case 'SystemInfoWidgetComponent':
        return this.$translate.instant('status.widget.info')
      case 'HapQrcodeWidgetComponent':
        return this.$translate.instant('status.widget.add.label_pairing_code')
      case 'MatterQrcodeWidgetComponent':
        return this.$translate.instant('status.widget.add.matter_pairing_code')
      case 'HomebridgeLogsWidgetComponent':
        return this.$translate.instant('status.widget.homebridge_logs')
      case 'TerminalWidgetComponent':
        return `Homebridge ${this.$translate.instant('menu.docker.terminal')}`
      case 'ClockWidgetComponent':
        return this.$translate.instant('status.widget.clock')
      default: {
        const base = component
          .replace(/WidgetComponent$/, '')
          .replace(/Component$/, '')
          .replace(/Widget$/, '')
        return base.replace(/([a-z0-9])([A-Z])/g, '$1 $2').trim() || component
      }
    }
  }

  public ngOnDestroy() {
    this.io.end!()
    this.saveWidgetsEvent.complete()
  }

  /**
   * Dashboard page init — one WS round-trip (`get-dashboard-init`) that
   * returns the saved layout plus, on Raspberry Pi hosts, the throttled
   * status. Replaces the historical `get-dashboard-layout` + conditional
   * `get-raspberry-pi-throttled-status` pair.
   */
  private loadDashboardInit() {
    this.io.request('get-dashboard-init').subscribe({
      next: (response: any) => {
        if (response?.rpiThrottled) {
          this.$notification.raspberryPiThrottled.set(response.rpiThrottled)
        }
        this.currentDashboard.set({
          id: response?.dashboard?.id ?? DEFAULT_DASHBOARD_ID,
          name: response?.dashboard?.name ?? '',
        })
        this.applyDashboardLayout(response?.layout ?? [])
        if (this.isAdmin) {
          void this.loadDashboardList()
        }
        // Only mark loaded once the layout is actually applied. If the first
        // connect's ack is dropped (socket reconnect) or errors, this stays
        // false so the next (re)connect retries instead of leaving the
        // dashboard empty.
        this.initialLayoutLoaded = true
      },
      error: () => {
        // Leave initialLayoutLoaded false so a reconnect re-attempts the load.
        this.$toastr.error(
          this.$translate.instant('toast.api_error_generic'),
          this.$translate.instant('toast.title_error'),
        )
      },
    })
  }

  /**
   * Fetch every dashboard for the admin's switcher. Resolves to undefined when it fails, which only leaves the
   * switcher out of date.
   */
  private async loadDashboardList(): Promise<DashboardSummary[] | undefined> {
    try {
      const overview: DashboardsOverview = await firstValueFrom(this.io.request('get-dashboards'))
      this.dashboards.set(overview.dashboards)
      return overview.dashboards
    } catch (e) {
      console.error('Failed to load the list of dashboards')
      console.error(e)
      return undefined
    }
  }

  private refreshRpiThrottledStatus() {
    this.io.request('get-dashboard-init').subscribe((response: any) => {
      if (response?.rpiThrottled) {
        this.$notification.raspberryPiThrottled.set(response.rpiThrottled)
      }
    })
  }

  private applyDashboardLayout(layout: any) {
    if (!layout.length) {
      return this.resetLayout()
    }

    let saveNeeded = false
    this.setLayout(layout.map((item: GridsterItemConfig) => {
      // Renamed between v4.68.0 and v4.69.0
      if (item.component === 'HomebridgeStatusWidgetComponent') {
        item.component = 'UpdateInfoWidgetComponent'
        saveNeeded = true
      } else if (item.component === 'ChildBridgeWidgetComponent') {
        item.component = 'BridgesWidgetComponent'
        saveNeeded = true
      }

      // Hide terminal for non-admin users
      if (item.component === 'TerminalWidgetComponent' && !this.isAdmin) {
        return null
      }

      // Hide the pairing code widgets for non-admin users
      if (['HapQrcodeWidgetComponent', 'MatterQrcodeWidgetComponent'].includes(item.component) && !this.isAdmin) {
        return null
      }

      // Hide matter qr code if not supported
      if (item.component === 'MatterQrcodeWidgetComponent' && !this.isMatterSupported) {
        return null
      }

      // Hide items not in the list of available widgets
      if (!AVAILABLE_WIDGETS.includes(item.component)) {
        return null
      }

      // If accessory control is disabled (insecure mode is disabled), hide the accessories widget
      if (item.component === 'AccessoriesWidgetComponent' && !this.$settings.env.enableAccessories) {
        return null
      }

      return item
    }).filter(Boolean))

    if (saveNeeded) {
      void this.gridChangedEvent()
    }
  }

  private setLayout(layout: GridsterItemConfig[]) {
    this.dashboard.set(layout.map(item => ({
      // Create new object instead of mutating to ensure proper signal change detection
      ...item,
      // Preserve existing Subjects to maintain subscriptions, or create new ones if they don't exist
      $resizeEvent: item.$resizeEvent || new Subject(),
      $configureEvent: item.$configureEvent || new Subject(),
      $saveWidgetsEvent: this.saveWidgetsEvent,
      draggable: this.options.draggable!.enabled!,
    }) as Widget))
  }

  private resetLayout() {
    // `require` returns a shared cached array, so clone it before mutating —
    // otherwise the splice below permanently strips the Matter widget from the
    // cached default, and a later reset on a matter-capable view would be
    // missing it.

    const layout = [
      // eslint-disable-next-line ts/no-require-imports
      ...require('./default-dashboard-layout.json'),
    ]

    // If matter is not supported, remove the Matter QR code widget
    if (!this.isMatterSupported) {
      const index = layout.findIndex((item: GridsterItemConfig) => item.component === 'MatterQrcodeWidgetComponent')
      if (index !== -1) {
        layout.splice(index, 1)
      }
    }

    this.setLayout(layout)
    void this.gridChangedEvent()
  }

  private gridResizeEvent(_item: GridsterItemConfig) {
    _item.$resizeEvent.next('resize')
    this.page.set({
      mobile: (window.innerWidth < 1024),
      phone: (window.innerWidth < 576),
    })
  }

  private async gridChangedEvent() {
    // Sort the array to ensure mobile displays correctly
    const currentDashboard = [
      ...this.dashboard(),
    ]
    currentDashboard.sort((a, b) => a.mobileOrder - b.mobileOrder)
    this.dashboard.set(currentDashboard)

    // Remove private properties
    const layout = currentDashboard.map((item) => {
      // eslint-disable-next-line unused-imports/no-unused-vars
      const { $resizeEvent, $configureEvent, $saveWidgetsEvent, ...cleanItem } = item
      return cleanItem
    })

    // A dashboard can be shared by several users and only an admin may change it. A non-admin's copy has the
    // widgets they may not use (the terminal) taken out, so saving it would take them off for everyone else too.
    if (!this.isAdmin) {
      return
    }

    // Save to the dashboard on screen
    try {
      await firstValueFrom(this.io.request('set-dashboard-layout', { id: this.currentDashboard().id, layout }))
    } catch (e) {
      console.error('Failed to save dashboard layout')
      console.error(e)
    }
  }

  onBeforeUnload(event: BeforeUnloadEvent) {
    // Check if any terminal widget needs to warn about navigation
    const hasTerminalWidget = this.dashboard().some(item => item.component === 'TerminalWidgetComponent')

    if (hasTerminalWidget) {
      return this.$navigationGuard.handleBeforeUnload(event)
    }
    return undefined
  }

  public canDeactivate(): Promise<boolean> | boolean {
    // Check if any terminal widget needs to confirm navigation
    const hasTerminalWidget = this.dashboard().some(item => item.component === 'TerminalWidgetComponent')

    if (!hasTerminalWidget) {
      return true
    }

    return this.$navigationGuard.canDeactivate()
  }
}
