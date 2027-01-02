import { inject, Injectable, signal } from '@angular/core'
import { FormControl, UntypedFormControl } from '@angular/forms'

import { ApiService } from '@/app/core/communication/api.service'
import { SettingsService } from '@/app/core/ui/settings.service'
import { SETTINGS_SECTION_ITEMS } from '@/app/modules/settings/settings-search'

/**
 * What the settings page and its sections share: the search, the open and closed sections, the queue of changes to
 * the UI settings, and the fields that more than one section shows. The page provides it, so it lives as long as the page.
 */
// eslint-disable-next-line angular/use-injectable-provided-in
@Injectable()
export class SettingsPageService {
  private $api = inject(ApiService)
  private $settings = inject(SettingsService)

  private sectionItems = SETTINGS_SECTION_ITEMS

  public readonly searchQuery = signal('')

  public readonly isThemeTransitioning = signal(false)

  public readonly showFields = signal({
    general: true,
    display: true,
    startup: true,
    network: true,
    hap: true,
    matter: true,
    security: true,
    terminal: true,
    reset: true,
    cache: true,
  })

  // Track which items are hidden by search
  public readonly hiddenItems = signal<Record<string, boolean>>({})

  public readonly loading = signal(true)

  public uiAuthFormControl = new UntypedFormControl(true)

  public hapEnabledFormControl = new FormControl(true)

  public matterEnabledFormControl = new FormControl(false)

  // Pending-changes buffer for UI config writes — when several form fields
  // settle around the same time we coalesce their saves into one
  // PATCH /config-editor/ui (one disk write) instead of issuing one PUT per
  // field. The promise returned to each caller resolves when the next flush
  // completes so per-field "isSaving" indicators stay accurate.
  private pendingUiChanges = new Map<string, unknown>()

  private pendingUiFlushTimer: ReturnType<typeof setTimeout> | null = null

  private pendingUiFlush: { promise: Promise<void>, resolve: () => void, reject: (error: any) => void } | null = null

  private static readonly UI_FLUSH_COALESCE_MS = 150

  /**
   * Counts every change of a field that more than one section shows (see the constructor).
   */
  public readonly sharedFieldChanges = signal(0)

  constructor() {
    // Each section is a component of its own, and only draws again when a signal that it read has changed. So when one
    // section changes one of these fields, the other section that shows it would keep the old value on screen. Every
    // section reads `sharedFieldChanges` (in `isSectionVisible()` of SettingsSectionComponent), so a change here makes
    // them all draw again. `setValue()` is wrapped because a save that fails puts the old value back without an event.
    for (const control of [this.uiAuthFormControl, this.hapEnabledFormControl, this.matterEnabledFormControl]) {
      const setValue = control.setValue.bind(control)
      control.setValue = (value: any, options?: object) => {
        setValue(value, options)
        this.sharedFieldChanges.update(count => count + 1)
      }
    }
  }

  public isItemHidden(itemId: string): boolean {
    return !!this.hiddenItems()[itemId]
  }

  public isSectionVisible(sectionName: string): boolean {
    // If no search query, all sections are visible
    if (!this.searchQuery()) {
      return true
    }

    // Get the items for this section
    const items = this.sectionItems[sectionName]
    if (!items) {
      return true // If section not defined, show it by default
    }

    // Check if at least one item in the section is visible
    return items.some(itemId => !this.isItemHidden(itemId))
  }

  public toggleSection(section: keyof ReturnType<typeof this.showFields>): void {
    this.showFields.set({
      ...this.showFields(),
      [section]: !this.showFields()[section],
    })
  }

  /**
   * Queue one UI config change for the next flush.
   *
   * ⚠️ **This rejects when the write fails, and every caller has to let it.** The
   * caller's catch is what reports the failure and stops its spinner; a helper
   * that reported the error and then resolved anyway left every caller running
   * its success path over a write that never landed — clearing the "invalid"
   * marker, asking for a restart that would apply nothing, and in the case of
   * the menu mode reloading the page over the top of its own error toast.
   * @param key - the UI config key
   * @param value - the value to write
   */
  public queueUiSettingChange(key: string, value: unknown): Promise<void> {
    this.pendingUiChanges.set(key, value)

    if (!this.pendingUiFlush) {
      let resolve!: () => void
      let reject!: (error: any) => void
      const promise = new Promise<void>((res, rej) => {
        resolve = res
        reject = rej
      })
      this.pendingUiFlush = { promise, resolve, reject }
    }

    if (this.pendingUiFlushTimer) {
      clearTimeout(this.pendingUiFlushTimer)
    }
    this.pendingUiFlushTimer = setTimeout(
      () => void this.flushPendingUiChanges(),
      SettingsPageService.UI_FLUSH_COALESCE_MS,
    )

    return this.pendingUiFlush.promise
  }

  private async flushPendingUiChanges(): Promise<void> {
    if (this.pendingUiFlushTimer) {
      clearTimeout(this.pendingUiFlushTimer)
      this.pendingUiFlushTimer = null
    }
    if (this.pendingUiChanges.size === 0 || !this.pendingUiFlush) {
      return
    }

    const payload = Object.fromEntries(this.pendingUiChanges)
    const flush = this.pendingUiFlush
    this.pendingUiChanges = new Map()
    this.pendingUiFlush = null

    try {
      await this.$api.patch('/config-editor/ui', payload)
      flush.resolve()
    } catch (error) {
      flush.reject(error)
    }
  }

  public async deleteInvalidSetting(key: string) {
    try {
      await this.$api.delete(`/config-editor/ui/${key}`)
    } catch (error: any) {
      console.error(`Failed to delete invalid setting ${key}:`, error)
    }
  }

  // Flag the next restart as a full service restart — enabling/disabling HAP or
  // Matter changes how the homebridge process starts, so it needs the whole
  // service to restart — then surface the normal restart toast (deferred, the
  // user restarts when ready). Mirrors how other restart-requiring settings save.
  public async requestFullServiceRestart(): Promise<void> {
    try {
      await this.$api.put('/platform-tools/hb-service/set-full-service-restart-flag', {})
    } catch (error) {
      console.error(error)
    } finally {
      this.$settings.showRestartToast()
    }
  }
}
