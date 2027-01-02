import { ChangeDetectionStrategy, Component, inject } from '@angular/core'

import { SettingsPageService } from '@/app/modules/settings/settings-page.service'

/**
 * Base class for one section of the settings page.
 * A section has its own fields and saves them itself. What all sections share comes from the page (SettingsPageService).
 */
@Component({
  selector: 'app-settings-section',
  template: '',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export abstract class SettingsSectionComponent {
  protected readonly $page = inject(SettingsPageService)

  public readonly loading = this.$page.loading
  public readonly showFields = this.$page.showFields

  public isItemHidden(itemId: string): boolean {
    return this.$page.isItemHidden(itemId)
  }

  public isSectionVisible(sectionName: string): boolean {
    // Every section calls this when it draws. Reading the count here makes the section draw again when a field
    // that another section owns has changed (see the constructor of SettingsPageService).
    this.$page.sharedFieldChanges()
    return this.$page.isSectionVisible(sectionName)
  }

  public toggleSection(section: Parameters<SettingsPageService['toggleSection']>[0]): void {
    this.$page.toggleSection(section)
  }

  protected queueUiSettingChange(key: string, value: unknown): Promise<void> {
    return this.$page.queueUiSettingChange(key, value)
  }

  protected deleteInvalidSetting(key: string): Promise<void> {
    return this.$page.deleteInvalidSetting(key)
  }

  protected requestFullServiceRestart(): Promise<void> {
    return this.$page.requestFullServiceRestart()
  }
}
