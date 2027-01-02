import { ChangeDetectionStrategy, Component, createEnvironmentInjector, DestroyRef, EnvironmentInjector, inject, signal } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { FormControl, ReactiveFormsModule } from '@angular/forms'
import { RouterLink } from '@angular/router'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslatePipe, TranslateService } from '@ngx-translate/core'
import { ToastrService } from 'ngx-toastr'
import { debounceTime } from 'rxjs/operators'

import { ApiService } from '@/app/core/communication/api.service'
import { FieldErrorComponent } from '@/app/core/components/field-error/field-error.component'
import { ACCESSORY_CONTROL_LISTS_MODAL_DATA } from '@/app/core/modal-data-tokens'
import { RE_CRON_FIELD, RE_WHITESPACE_SINGLE } from '@/app/core/regex.constants'
import { SettingsService } from '@/app/core/ui/settings.service'
import { HttpErrorService } from '@/app/core/utilities/http-error.service'
import { AccessoryControlListsComponent } from '@/app/modules/settings/accessory-control-lists/accessory-control-lists.component'
import { SettingsSectionComponent } from '@/app/modules/settings/sections/settings-section.component'

@Component({
  selector: 'app-settings-startup',
  imports: [
    RouterLink,
    ReactiveFormsModule,
    TranslatePipe,
    FieldErrorComponent,
  ],
  standalone: true,
  templateUrl: './settings-startup.component.html',
  styleUrl: './settings-section.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsStartupComponent extends SettingsSectionComponent {
  private destroyRef = inject(DestroyRef)
  private injector = inject(EnvironmentInjector)
  private $api = inject(ApiService)
  private $errors = inject(HttpErrorService)
  private $modal = inject(NgbModal)
  private $settings = inject(SettingsService)
  private $toastr = inject(ToastrService)
  private $translate = inject(TranslateService)

  public debugFieldDesc = 'settings.startup.debug_desc_v1' // default, may be changed in ngOnInit
  public runningInDocker = this.$settings.env.runningInDocker
  public runningOnRaspberryPi = this.$settings.env.runningOnRaspberryPi
  public platform = this.$settings.env.platform
  public readonly hbDebugIsSaving = signal(false)
  public hbDebugFormControl = new FormControl(false)
  public readonly hbInsecureIsSaving = signal(false)
  public hbInsecureFormControl = new FormControl(false)
  public readonly hbKeepIsSaving = signal(false)
  public hbKeepFormControl = new FormControl(false)
  public readonly hbEnvDebugIsSaving = signal(false)
  public hbEnvDebugFormControl = new FormControl('')
  public readonly hbEnvNodeIsSaving = signal(false)
  public hbEnvNodeFormControl = new FormControl('')
  public readonly hbPackageIsSaving = signal(false)
  public hbPackageFormControl = new FormControl('')
  public readonly uiMetricsIsSaving = signal(false)
  public uiMetricsFormControl = new FormControl(true)
  public readonly uiTempFileIsSaving = signal(false)
  public uiTempFileFormControl = new FormControl('')
  public readonly hbLinuxShutdownIsSaving = signal(false)
  public hbLinuxShutdownFormControl = new FormControl('')
  public readonly hbLinuxRestartIsSaving = signal(false)
  public hbLinuxRestartFormControl = new FormControl('')
  public readonly scheduledRestartCronIsInvalid = signal(false)
  public readonly scheduledRestartCronIsSaving = signal(false)
  public scheduledRestartCronFormControl = new FormControl('')

  /** A schedule that the check accepts (04:00 each day), for the text under the field when the value is wrong */
  protected readonly cronExample = { example: '0 4 * * *' }
  public readonly linkDebug = '<a href="https://github.com/homebridge/homebridge-config-ui-x/wiki/Debug-Common-Values" target="_blank" rel="noopener noreferrer"><i class="fas fa-up-right-from-square primary-text"></i></a>'
  public readonly linkCron = '<a href="https://crontab.guru/" target="_blank" rel="noopener noreferrer"><i class="fas fa-up-right-from-square primary-text"></i></a>'

  /**
   * Fill the fields of this section from the saved settings, and save each field when it changes.
   */
  public init(): void {
    if (this.$settings.isFeatureEnabled('childBridgeDebugMode')) {
      this.debugFieldDesc = 'settings.startup.debug_desc_v2'
    }

    this.hbPackageFormControl.patchValue(this.$settings.env.homebridgePackagePath || '', { emitEvent: false })
    this.hbPackageFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(1500))
      .subscribe(value => this.hbPackageSave(value!))

    this.uiMetricsFormControl.patchValue(!this.$settings.env.disableServerMetricsMonitoring, { emitEvent: false })
    this.uiMetricsFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(750))
      .subscribe(value => this.uiMetricsSave(value!))

    this.uiTempFileFormControl.patchValue(this.$settings.env.temp ?? null, { emitEvent: false })
    this.uiTempFileFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(1500))
      .subscribe(value => this.uiTempFileSave(value!))

    this.hbLinuxShutdownFormControl.patchValue(this.$settings.env.linux?.shutdown ?? null, { emitEvent: false })
    this.hbLinuxShutdownFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(1500))
      .subscribe(value => this.hbLinuxShutdownSave(value!))

    this.hbLinuxRestartFormControl.patchValue(this.$settings.env.linux?.restart ?? null, { emitEvent: false })
    this.hbLinuxRestartFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(1500))
      .subscribe(value => this.hbLinuxRestartSave(value!))

    this.scheduledRestartCronFormControl.patchValue(this.$settings.env.scheduledRestartCron || '', { emitEvent: false })
    this.scheduledRestartCronFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(1500))
      .subscribe(value => this.scheduledRestartCronSave(value!))
  }

  public async accessoryUiControl(): Promise<void> {
    try {
      const injector = createEnvironmentInjector([
        {
          provide: ACCESSORY_CONTROL_LISTS_MODAL_DATA,
          useValue: {
            existingBlacklist: this.$settings.env.accessoryControl?.instanceBlacklist || [],
          },
        },
      ], this.injector)

      const ref = this.$modal.open(AccessoryControlListsComponent, {
        size: 'lg',
        backdrop: 'static',
        injector,
      })

      await ref.result
      this.$settings.showRestartToast()
    } catch (error: any) {
      if (error !== 'Dismiss') {
        console.error(error)
        this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      }
    }
  }

  public async initStartupSettings(): Promise<void> {
    try {
      const startupSettingsData = await this.$api.get('/platform-tools/hb-service/homebridge-startup-settings')

      this.hbDebugFormControl.patchValue(startupSettingsData.HOMEBRIDGE_DEBUG, { emitEvent: false })
      this.hbDebugFormControl.valueChanges
        .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(750))
        .subscribe(value => this.hbDebugSave(value!))

      this.hbInsecureFormControl.patchValue(startupSettingsData.HOMEBRIDGE_INSECURE, { emitEvent: false })
      this.hbInsecureFormControl.valueChanges
        .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(750))
        .subscribe(value => this.hbInsecureSave(value!))

      this.hbKeepFormControl.patchValue(startupSettingsData.HOMEBRIDGE_KEEP_ORPHANS, { emitEvent: false })
      this.hbKeepFormControl.valueChanges
        .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(750))
        .subscribe(value => this.hbKeepSave(value!))

      this.hbEnvDebugFormControl.patchValue(startupSettingsData.ENV_DEBUG, { emitEvent: false })
      this.hbEnvDebugFormControl.valueChanges
        .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(1500))
        .subscribe(value => this.hbEnvDebugSave(value!))

      this.hbEnvNodeFormControl.patchValue(startupSettingsData.ENV_NODE_OPTIONS, { emitEvent: false })
      this.hbEnvNodeFormControl.valueChanges
        .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(1500))
        .subscribe(value => this.hbEnvNodeSave(value!))
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
    }
  }

  private async hbDebugSave(value: boolean): Promise<void> {
    try {
      this.hbDebugIsSaving.set(true)
      await this.$api.put('/platform-tools/hb-service/homebridge-startup-settings', {
        HOMEBRIDGE_DEBUG: value,
        HOMEBRIDGE_KEEP_ORPHANS: this.hbKeepFormControl.value,
        HOMEBRIDGE_INSECURE: this.hbInsecureFormControl.value,
        ENV_DEBUG: this.hbEnvDebugFormControl.value,
        ENV_NODE_OPTIONS: this.hbEnvNodeFormControl.value,
      })
      setTimeout(() => {
        this.hbDebugIsSaving.set(false)
        this.$api.put('/platform-tools/hb-service/set-full-service-restart-flag', {})
          .catch(error => console.error(error))
          .finally(() => this.$settings.showRestartToast())
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.hbDebugIsSaving.set(false)
    }
  }

  private async hbInsecureSave(value: boolean): Promise<void> {
    try {
      this.hbInsecureIsSaving.set(true)
      await this.$api.put('/platform-tools/hb-service/homebridge-startup-settings', {
        HOMEBRIDGE_DEBUG: this.hbDebugFormControl.value,
        HOMEBRIDGE_KEEP_ORPHANS: this.hbKeepFormControl.value,
        HOMEBRIDGE_INSECURE: value,
        ENV_DEBUG: this.hbEnvDebugFormControl.value,
        ENV_NODE_OPTIONS: this.hbEnvNodeFormControl.value,
      })
      setTimeout(() => {
        this.hbInsecureIsSaving.set(false)
        this.$api.put('/platform-tools/hb-service/set-full-service-restart-flag', {})
          .catch(error => console.error(error))
          .finally(() => this.$settings.showRestartToast())
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.hbInsecureIsSaving.set(false)
    }
  }

  private async hbKeepSave(value: boolean): Promise<void> {
    try {
      this.hbKeepIsSaving.set(true)
      await this.$api.put('/platform-tools/hb-service/homebridge-startup-settings', {
        HOMEBRIDGE_DEBUG: this.hbDebugFormControl.value,
        HOMEBRIDGE_KEEP_ORPHANS: value,
        HOMEBRIDGE_INSECURE: this.hbInsecureFormControl.value,
        ENV_DEBUG: this.hbEnvDebugFormControl.value,
        ENV_NODE_OPTIONS: this.hbEnvNodeFormControl.value,
      })
      this.$settings.setKeepOrphans(value)
      setTimeout(() => {
        this.hbKeepIsSaving.set(false)
        this.$api.put('/platform-tools/hb-service/set-full-service-restart-flag', {})
          .catch(error => console.error(error))
          .finally(() => this.$settings.showRestartToast())
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.hbKeepIsSaving.set(false)
    }
  }

  private async hbEnvDebugSave(value: string): Promise<void> {
    try {
      this.hbEnvDebugIsSaving.set(true)
      await this.$api.put('/platform-tools/hb-service/homebridge-startup-settings', {
        HOMEBRIDGE_DEBUG: this.hbDebugFormControl.value,
        HOMEBRIDGE_KEEP_ORPHANS: this.hbKeepFormControl.value,
        HOMEBRIDGE_INSECURE: this.hbInsecureFormControl.value,
        ENV_DEBUG: value,
        ENV_NODE_OPTIONS: this.hbEnvNodeFormControl.value,
      })
      setTimeout(() => {
        this.hbEnvDebugIsSaving.set(false)
        this.$api.put('/platform-tools/hb-service/set-full-service-restart-flag', {})
          .catch(error => console.error(error))
          .finally(() => this.$settings.showRestartToast())
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.hbEnvDebugIsSaving.set(false)
    }
  }

  private async hbEnvNodeSave(value: string): Promise<void> {
    try {
      this.hbEnvNodeIsSaving.set(true)
      await this.$api.put('/platform-tools/hb-service/homebridge-startup-settings', {
        HOMEBRIDGE_DEBUG: this.hbDebugFormControl.value,
        HOMEBRIDGE_KEEP_ORPHANS: this.hbKeepFormControl.value,
        HOMEBRIDGE_INSECURE: this.hbInsecureFormControl.value,
        ENV_DEBUG: this.hbEnvDebugFormControl.value,
        ENV_NODE_OPTIONS: value,
      })
      setTimeout(() => {
        this.hbEnvNodeIsSaving.set(false)
        this.$api.put('/platform-tools/hb-service/set-full-service-restart-flag', {})
          .catch(error => console.error(error))
          .finally(() => this.$settings.showRestartToast())
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.hbEnvNodeIsSaving.set(false)
    }
  }

  private async hbPackageSave(value: string): Promise<void> {
    try {
      this.hbPackageIsSaving.set(true)
      this.$settings.setEnvItem('homebridgePackagePath', value)
      await this.queueUiSettingChange('homebridgePackagePath', value)
      setTimeout(() => {
        this.hbPackageIsSaving.set(false)
        this.$settings.showRestartToast()
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.hbPackageIsSaving.set(false)
    }
  }

  private async uiMetricsSave(value: boolean): Promise<void> {
    try {
      this.uiMetricsIsSaving.set(true)
      this.$settings.setEnvItem('disableServerMetricsMonitoring', !value)
      await this.queueUiSettingChange('disableServerMetricsMonitoring', !value)
      setTimeout(() => {
        this.uiMetricsIsSaving.set(false)
        this.$api.put('/platform-tools/hb-service/set-full-service-restart-flag', {})
          .catch(error => console.error(error))
          .finally(() => this.$settings.showRestartToast())
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.uiMetricsIsSaving.set(false)
    }
  }

  private async uiTempFileSave(value: string): Promise<void> {
    try {
      this.uiTempFileIsSaving.set(true)
      this.$settings.setEnvItem('temp', value)
      await this.queueUiSettingChange('temp', value)
      setTimeout(() => {
        this.uiTempFileIsSaving.set(false)
        this.$api.put('/platform-tools/hb-service/set-full-service-restart-flag', {})
          .catch(error => console.error(error))
          .finally(() => this.$settings.showRestartToast())
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.uiTempFileIsSaving.set(false)
    }
  }

  private async hbLinuxShutdownSave(value: string): Promise<void> {
    try {
      this.hbLinuxShutdownIsSaving.set(true)
      this.$settings.setEnvItem('linux.shutdown', value)
      await this.queueUiSettingChange('linux.shutdown', value)
      setTimeout(() => {
        this.hbLinuxShutdownIsSaving.set(false)
        this.$api.put('/platform-tools/hb-service/set-full-service-restart-flag', {})
          .catch(error => console.error(error))
          .finally(() => this.$settings.showRestartToast())
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.hbLinuxShutdownIsSaving.set(false)
    }
  }

  private async hbLinuxRestartSave(value: string): Promise<void> {
    try {
      this.hbLinuxRestartIsSaving.set(true)
      this.$settings.setEnvItem('linux.restart', value)
      await this.queueUiSettingChange('linux.restart', value)
      setTimeout(() => {
        this.hbLinuxRestartIsSaving.set(false)
        this.$api.put('/platform-tools/hb-service/set-full-service-restart-flag', {})
          .catch(error => console.error(error))
          .finally(() => this.$settings.showRestartToast())
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.hbLinuxRestartIsSaving.set(false)
    }
  }

  private validateCronExpression(cron: string): boolean {
    // Empty is valid (disables scheduled restart)
    if (!cron || !cron.trim()) {
      return true
    }

    // Must have exactly 5 fields: minute hour day month weekday
    const fields = cron.trim().split(RE_WHITESPACE_SINGLE)
    if (fields.length !== 5) {
      return false
    }

    return fields.every(field => RE_CRON_FIELD.test(field))
  }

  private async scheduledRestartCronSave(value: string): Promise<void> {
    // Validate cron expression
    if (!this.validateCronExpression(value)) {
      this.scheduledRestartCronIsInvalid.set(true)
      return
    }

    this.scheduledRestartCronIsInvalid.set(false)

    try {
      this.scheduledRestartCronIsSaving.set(true)
      // Convert empty string to null
      const cronValue = value?.trim()
        ? value
        : null
      this.$settings.setEnvItem('scheduledRestartCron', cronValue)
      await this.queueUiSettingChange('scheduledRestartCron', cronValue)
      setTimeout(() => {
        this.scheduledRestartCronIsSaving.set(false)
        this.$api.put('/platform-tools/hb-service/set-full-service-restart-flag', {})
          .catch(error => console.error(error))
          .finally(() => this.$settings.showRestartToast())
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.scheduledRestartCronIsSaving.set(false)
    }
  }
}
