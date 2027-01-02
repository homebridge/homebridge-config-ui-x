import { afterNextRender, AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, EnvironmentInjector, inject, runInInjectionContext, signal, viewChild } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { NgbTooltip } from '@ng-bootstrap/ng-bootstrap/tooltip'
import { TranslatePipe, TranslateService } from '@ngx-translate/core'

import { SpinnerComponent } from '@/app/core/components/spinner/spinner.component'
import { SettingsService } from '@/app/core/ui/settings.service'
import { SettingsCacheComponent, SettingsDisplayComponent, SettingsGeneralComponent, SettingsHapComponent, SettingsMatterComponent, SettingsNetworkComponent, SettingsResetComponent, SettingsSecurityComponent, SettingsStartupComponent, SettingsTerminalComponent } from '@/app/modules/settings/sections'
import { SettingsPageService } from '@/app/modules/settings/settings-page.service'
import { getSettingsItemsContent, getSettingsSectionContent, SETTINGS_SECTION_ITEMS } from '@/app/modules/settings/settings-search'

@Component({
  selector: 'app-settings',
  imports: [
    FormsModule,
    TranslatePipe,
    SpinnerComponent,
    NgbTooltip,
    SettingsGeneralComponent,
    SettingsDisplayComponent,
    SettingsStartupComponent,
    SettingsNetworkComponent,
    SettingsHapComponent,
    SettingsMatterComponent,
    SettingsTerminalComponent,
    SettingsSecurityComponent,
    SettingsCacheComponent,
    SettingsResetComponent,
  ],
  standalone: true,
  templateUrl: './settings.component.html',
  styleUrl: './settings.component.scss',
  providers: [SettingsPageService],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsComponent implements AfterViewInit {
  private injector = inject(EnvironmentInjector)
  private $settings = inject(SettingsService)
  private $translate = inject(TranslateService)
  private $page = inject(SettingsPageService)

  // The sections of the page. Each one has its own fields and saves them itself
  private readonly general = viewChild.required(SettingsGeneralComponent)
  private readonly display = viewChild.required(SettingsDisplayComponent)
  private readonly startup = viewChild.required(SettingsStartupComponent)
  private readonly network = viewChild.required(SettingsNetworkComponent)
  private readonly hap = viewChild.required(SettingsHapComponent)
  private readonly matter = viewChild.required(SettingsMatterComponent)
  private readonly terminal = viewChild.required(SettingsTerminalComponent)
  private readonly security = viewChild.required(SettingsSecurityComponent)
  private readonly cache = viewChild.required(SettingsCacheComponent)

  readonly searchInput = viewChild<ElementRef>('searchInput')
  public readonly showSearchBar = signal(false)

  // The sections read these too, so the page service keeps them
  public readonly searchQuery = this.$page.searchQuery
  public readonly isThemeTransitioning = this.$page.isThemeTransitioning
  public readonly hiddenItems = this.$page.hiddenItems
  public readonly loading = this.$page.loading

  // Define which items belong to which section
  private sectionItems = SETTINGS_SECTION_ITEMS

  public toggleSearch(): void {
    this.showSearchBar.update(current => !current)
    if (this.showSearchBar()) {
      // Focus on search input after next render
      runInInjectionContext(this.injector, () => {
        afterNextRender(() => {
          const input = this.searchInput()
          if (input) {
            input.nativeElement.focus()
          }
        })
      })
    } else {
      // Clear search when hiding
      this.clearSearch()
    }
  }

  public onSearchChange(value: string): void {
    this.searchQuery.set(value)
    this.filterSettings()
  }

  public clearSearch(): void {
    this.searchQuery.set('')
    this.filterSettings()
  }

  public filterSettings(): void {
    // Clear all hidden items
    this.hiddenItems.set({})

    if (!this.searchQuery()) {
      // If no search query, show everything
      return
    }

    const query = this.searchQuery().toLowerCase()
    const itemsContent = this.getItemsContent()
    const sectionContent = this.getSectionContent()

    // Determine which sections match by title or description
    const matchedSections = new Set<string>()
    for (const [sectionName, searchableText] of Object.entries(sectionContent)) {
      if (searchableText.toLowerCase().includes(query)) {
        matchedSections.add(sectionName)
      }
    }

    // Check each item and hide those that don't match
    const newHiddenItems: Record<string, boolean> = {}
    Object.entries(itemsContent).forEach(([itemId, searchableText]) => {
      // If this item belongs to a section that matched, keep it visible
      const belongsToMatchedSection = Object.entries(this.sectionItems).some(
        ([sectionName, items]) => matchedSections.has(sectionName) && items.includes(itemId),
      )
      if (belongsToMatchedSection) {
        return
      }

      const matches = searchableText && searchableText.toLowerCase().includes(query)
      if (!matches) {
        newHiddenItems[itemId] = true
      }
    })
    // Also hide items whose non-search rendering conditions are false,
    // so isSectionVisible correctly excludes items not in the DOM.
    for (const itemId of this.getUnavailableItems()) {
      newHiddenItems[itemId] = true
    }

    this.hiddenItems.set(newHiddenItems)
  }

  /**
   * Returns item IDs that are not currently rendered due to non-search
   * template conditions (platform checks, dependent toggles, etc.).
   */
  private getUnavailableItems(): string[] {
    const unavailable: string[] = []

    if (this.startup().platform !== 'linux') {
      unavailable.push('setting-linux-shutdown', 'setting-linux-restart', 'setting-linux-temp')
    } else if (!this.startup().runningOnRaspberryPi) {
      unavailable.push('setting-linux-temp')
    }

    if (!this.startup().runningInDocker) {
      unavailable.push('setting-docker-startup')
    }

    if (!this.$page.matterEnabledFormControl.value) {
      unavailable.push('setting-matter-port', 'setting-matter-port-range', 'setting-matter-disable-ipv4')
    }

    if (!this.matter().isMatterDisableIpv4Enabled) {
      unavailable.push('setting-matter-disable-ipv4')
    }

    if (!this.hap().isHapDisableIdentifyingMaterialEnabled) {
      unavailable.push('setting-hap-disable-identifying-material')
    }

    if (!(this.terminal().hbLogSizeFormControl.value! > 0)) {
      unavailable.push('setting-terminal-log-truncate')
    }

    if (!this.terminal().enableTerminalAccess) {
      unavailable.push('setting-terminal-persistence', 'setting-terminal-warning', 'setting-terminal-buffer')
    } else if (this.terminal().uiTerminalPersistenceFormControl.value) {
      unavailable.push('setting-terminal-warning')
    } else {
      unavailable.push('setting-terminal-buffer')
    }

    if (!this.$page.uiAuthFormControl.value) {
      unavailable.push('setting-session-inactivity', 'setting-security-session', 'setting-logout-all')
    }

    return unavailable
  }

  private getSectionContent(): Record<string, string> {
    return getSettingsSectionContent(this.$translate)
  }

  private getItemsContent(): Record<string, string> {
    return getSettingsItemsContent(this.$translate)
  }

  public ngAfterViewInit(): void {
    // Not in ngOnInit: the sections do not exist before the page has been drawn for the first time
    void this.initialize()
  }

  private async initialize(): Promise<void> {
    // Set page title
    const title = this.$translate.instant('menu.label_settings')
    this.$settings.setPageTitle(title)

    await this.network().initNetworkingOptions()
    await this.startup().initStartupSettings()

    // Each section fills its own fields from the saved settings
    this.general().init()
    this.display().init()
    this.startup().init()
    this.network().init()
    this.terminal().init()
    this.security().init()
    this.cache().init()

    await this.matter().initMatterSettings()
    await this.hap().initHapSettings()

    this.loading.set(false)
  }
}
