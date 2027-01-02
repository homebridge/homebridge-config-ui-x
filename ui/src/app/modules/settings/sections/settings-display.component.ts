import { ChangeDetectionStrategy, Component, DestroyRef, inject, LOCALE_ID, signal } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { FormControl, ReactiveFormsModule } from '@angular/forms'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslatePipe, TranslateService } from '@ngx-translate/core'
import { ToastrService } from 'ngx-toastr'
import { debounceTime } from 'rxjs/operators'

import { chooseStartupLanguage, localeIdFor } from '@/app/core/locales'
import { SettingsService } from '@/app/core/ui/settings.service'
import { HttpErrorService } from '@/app/core/utilities/http-error.service'
import { SettingsSectionComponent } from '@/app/modules/settings/sections/settings-section.component'
import { WallpaperComponent } from '@/app/modules/settings/wallpaper/wallpaper.component'

@Component({
  selector: 'app-settings-display',
  imports: [
    ReactiveFormsModule,
    TranslatePipe,
  ],
  standalone: true,
  templateUrl: './settings-display.component.html',
  styleUrl: './settings-section.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsDisplayComponent extends SettingsSectionComponent {
  private destroyRef = inject(DestroyRef)
  private $errors = inject(HttpErrorService)
  private $modal = inject(NgbModal)
  private $settings = inject(SettingsService)
  private $toastr = inject(ToastrService)
  private $translate = inject(TranslateService)
  private $locale = inject(LOCALE_ID)

  // The page fades all of its sections out and in again while the theme changes
  public readonly isThemeTransitioning = this.$page.isThemeTransitioning

  public readonly uiLangIsSaving = signal(false)
  public uiLangFormControl = new FormControl('')
  public readonly uiThemeIsSaving = signal(false)
  public uiThemeFormControl = new FormControl('')
  public readonly uiLightIsSaving = signal(false)
  public uiLightFormControl = new FormControl('')
  public readonly uiMenuIsSaving = signal(false)
  public uiMenuFormControl = new FormControl('')
  public readonly uiTempIsSaving = signal(false)
  public uiTempFormControl = new FormControl('')
  public readonly uiTerminalFontSizeIsSaving = signal(false)
  public uiTerminalFontSizeFormControl = new FormControl(13)
  public fontSizes = [
    10,
    11,
    12,
    13,
    14,
    15,
    16,
    17,
    18,
    19,
    20,
  ]

  public readonly uiTerminalFontWeightIsSaving = signal(false)
  public uiTerminalFontWeightFormControl = new FormControl('400')
  public fontWeights = [
    '100',
    '200',
    '300',
    '400',
    '500',
    '600',
    '700',
    '800',
    '900',
    'bold',
    'normal',
  ]

  public readonly uiTerminalLightingModeIsSaving = signal(false)
  public uiTerminalLightingModeFormControl = new FormControl('dark')
  // Only allow light theme when in light mode
  public get terminalThemes(): string[] {
    return this.$settings.actualLightingMode === 'light'
      ? ['light', 'dark']
      : ['dark']
  }

  // Disable terminal theme dropdown when in dark mode (since terminal must be dark)
  public get isTerminalLightingModeDisabled(): boolean {
    return this.$settings.actualLightingMode === 'dark'
  }

  public readonly uiCamerasIsSaving = signal(false)
  public uiCamerasFormControl = new FormControl(true)

  /**
   * Fill the fields of this section from the saved settings, and save each field when it changes.
   */
  public init(): void {
    this.uiLangFormControl.patchValue(this.$settings.env.lang, { emitEvent: false })
    this.uiLangFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(750))
      .subscribe(value => this.uiLangSave(value!))

    this.uiThemeFormControl.patchValue(this.$settings.theme, { emitEvent: false })
    this.uiThemeFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(750))
      .subscribe(value => this.uiThemeSave(value!))

    this.uiLightFormControl.patchValue(this.$settings.lightingMode, { emitEvent: false })
    this.uiLightFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(750))
      .subscribe(value => this.uiLightSave(value as 'auto' | 'light' | 'dark'))

    this.uiMenuFormControl.patchValue(this.$settings.menuMode, { emitEvent: false })
    this.uiMenuFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(750))
      .subscribe(value => this.uiMenuSave(value as 'default' | 'freeze'))

    this.uiTempFormControl.patchValue(this.$settings.env.temperatureUnits, { emitEvent: false })
    this.uiTempFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(750))
      .subscribe(value => this.uiTempSave(value!))

    // Validate and set terminal fontSize
    const savedFontSize = this.$settings.env.terminal?.fontSize
    if (savedFontSize !== undefined && (savedFontSize < 10 || savedFontSize > 20)) {
      // Invalid value, delete it from config
      void this.deleteInvalidSetting('terminal.fontSize')
      this.uiTerminalFontSizeFormControl.patchValue(13, { emitEvent: false })
    } else {
      this.uiTerminalFontSizeFormControl.patchValue(savedFontSize || 13, { emitEvent: false })
    }
    this.uiTerminalFontSizeFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(750))
      .subscribe(value => this.uiTerminalFontSizeSave(value!))

    // Validate and set terminal fontWeight
    const savedFontWeight = this.$settings.env.terminal?.fontWeight
    if (savedFontWeight !== undefined && !this.fontWeights.includes(String(savedFontWeight))) {
      // Invalid value, delete it from config
      void this.deleteInvalidSetting('terminal.fontWeight')
      this.uiTerminalFontWeightFormControl.patchValue('400', { emitEvent: false })
    } else {
      this.uiTerminalFontWeightFormControl.patchValue(savedFontWeight || '400', { emitEvent: false })
    }
    this.uiTerminalFontWeightFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(750))
      .subscribe(value => this.uiTerminalFontWeightSave(value!))

    // Terminal lighting mode - default to dark, but allow light if main theme is light
    const savedTerminalTheme = this.$settings.env.terminal?.lightingMode
    const defaultTheme = this.$settings.actualLightingMode === 'light'
      ? (savedTerminalTheme || 'dark')
      : 'dark'
    this.uiTerminalLightingModeFormControl.patchValue(defaultTheme, { emitEvent: false })
    if (this.isTerminalLightingModeDisabled) {
      this.uiTerminalLightingModeFormControl.disable({ emitEvent: false })
    }
    this.uiTerminalLightingModeFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(750))
      .subscribe(value => this.uiTerminalLightingModeSave(value!))

    this.uiCamerasFormControl.patchValue(this.$settings.env.accessoryCameras !== false, { emitEvent: false })
    this.uiCamerasFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(value => this.uiCamerasSave(value!))
  }

  public openWallpaperModal(): void {
    this.$modal.open(WallpaperComponent, {
      size: 'lg',
      backdrop: 'static',
    })
  }

  private async uiLangSave(value: string): Promise<void> {
    try {
      this.uiLangIsSaving.set(true)
      this.$settings.setLang(value)
      await this.queueUiSettingChange('lang', value)

      // Reload once the choice is safely saved, if the new language formats its
      // dates and numbers differently.
      //
      // Translated text switches straight away, but LOCALE_ID - which every date,
      // time and number pipe reads - is resolved once by Angular at bootstrap and
      // cannot be resolved again in a running app. Without this the page would go
      // on formatting for the previous language until the user happened to reload.
      //
      // Only when the locale actually differs: switching between two languages
      // that share one (pt and pt-BR), or picking 'auto' when the browser is
      // already set to the same language, should not throw the page away.
      if (this.localeAfterReload() !== this.$locale) {
        window.location.reload()
        return
      }

      setTimeout(() => {
        this.uiLangIsSaving.set(false)
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.uiLangIsSaving.set(false)
    }
  }

  /**
   * The locale the UI will format with after the next load.
   *
   * `setLang` has already stored the choice, so this asks the same question the
   * LOCALE_ID factory will ask at the next bootstrap rather than repeating its
   * rules - 'auto' and a language the app no longer ships included.
   */
  private localeAfterReload(): string {
    return localeIdFor(chooseStartupLanguage(this.$translate.getBrowserLang(), this.$translate.getBrowserCultureLang()))
  }

  private async uiThemeSave(value: string): Promise<void> {
    try {
      this.uiThemeIsSaving.set(true)

      // Start fade-out animation
      this.isThemeTransitioning.set(true)

      // Wait for fade-out to complete
      await new Promise(resolve => setTimeout(resolve, 250))

      // Change the theme (background will transition)
      this.$settings.setTheme(value)
      await this.queueUiSettingChange('theme', value)

      // Wait for background transition to start, then fade content back in
      await new Promise(resolve => setTimeout(resolve, 100))
      this.isThemeTransitioning.set(false)

      setTimeout(() => {
        this.uiThemeIsSaving.set(false)
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.uiThemeIsSaving.set(false)
      this.isThemeTransitioning.set(false)
    }
  }

  private async uiLightSave(value: 'auto' | 'light' | 'dark'): Promise<void> {
    try {
      this.uiLightIsSaving.set(true)

      // Start fade-out animation
      this.isThemeTransitioning.set(true)

      // Wait for fade-out to complete
      await new Promise(resolve => setTimeout(resolve, 250))

      // Change the lighting mode (background will transition)
      this.$settings.setLightingMode(value, 'user')
      await this.queueUiSettingChange('lightingMode', value)

      // Wait for background transition to start, then fade content back in
      await new Promise(resolve => setTimeout(resolve, 100))
      this.isThemeTransitioning.set(false)

      setTimeout(() => {
        this.uiLightIsSaving.set(false)
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.uiLightIsSaving.set(false)
      this.isThemeTransitioning.set(false)
    }
  }

  private async uiMenuSave(value: 'default' | 'freeze'): Promise<void> {
    try {
      this.uiMenuIsSaving.set(true)
      this.$settings.setMenuMode(value)
      await this.queueUiSettingChange('menuMode', value)
      window.location.reload()
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.uiMenuIsSaving.set(false)
    }
  }

  private async uiTempSave(value: string): Promise<void> {
    try {
      this.uiTempIsSaving.set(true)
      this.$settings.setEnvItem('temperatureUnits', value)
      await this.queueUiSettingChange('tempUnits', value)
      setTimeout(() => {
        this.uiTempIsSaving.set(false)
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.uiTempIsSaving.set(false)
    }
  }

  private async uiTerminalFontSizeSave(value: number): Promise<void> {
    try {
      this.uiTerminalFontSizeIsSaving.set(true)
      this.$settings.setEnvItem('terminal.fontSize', value)
      await this.queueUiSettingChange('terminal.fontSize', value)
      setTimeout(() => {
        this.uiTerminalFontSizeIsSaving.set(false)
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.uiTerminalFontSizeIsSaving.set(false)
    }
  }

  private async uiTerminalFontWeightSave(value: string): Promise<void> {
    try {
      this.uiTerminalFontWeightIsSaving.set(true)
      this.$settings.setEnvItem('terminal.fontWeight', value)
      await this.queueUiSettingChange('terminal.fontWeight', value)
      setTimeout(() => {
        this.uiTerminalFontWeightIsSaving.set(false)
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.uiTerminalFontWeightIsSaving.set(false)
    }
  }

  private async uiTerminalLightingModeSave(value: string): Promise<void> {
    try {
      this.uiTerminalLightingModeIsSaving.set(true)
      this.$settings.setEnvItem('terminal.lightingMode', value)
      await this.queueUiSettingChange('terminal.lightingMode', value)
      setTimeout(() => {
        this.uiTerminalLightingModeIsSaving.set(false)
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.uiTerminalLightingModeIsSaving.set(false)
    }
  }

  private async uiCamerasSave(value: boolean): Promise<void> {
    try {
      this.uiCamerasIsSaving.set(true)
      this.$settings.setEnvItem('accessoryCameras', value)
      await this.queueUiSettingChange('accessoryCameras', value)
      setTimeout(() => {
        this.uiCamerasIsSaving.set(false)
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.uiCamerasIsSaving.set(false)
    }
  }
}
