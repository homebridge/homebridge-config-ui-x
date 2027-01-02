import type { WritableSignal } from '@angular/core'

import { ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, inject, signal } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { FormControl, ReactiveFormsModule } from '@angular/forms'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslatePipe, TranslateService } from '@ngx-translate/core'
import { isStandalonePWA } from 'is-standalone-pwa'
import { ToastrService } from 'ngx-toastr'
import { debounceTime } from 'rxjs/operators'

import { NotificationService } from '@/app/core/communication/notification.service'
import { FieldErrorComponent } from '@/app/core/components/field-error/field-error.component'
import { SettingsService } from '@/app/core/ui/settings.service'
import { HttpErrorService } from '@/app/core/utilities/http-error.service'
import { SettingsSectionComponent } from '@/app/modules/settings/sections/settings-section.component'
import { SESSION_MAX_DAYS, SESSION_MAX_HOURS, SESSION_MAX_MINUTES, SESSION_MIN_MINUTES } from '@/app/modules/settings/settings-limits'
import { SslSettingsModalComponent } from '@/app/modules/settings/ssl-settings-modal/ssl-settings-modal.component'

@Component({
  selector: 'app-settings-security',
  imports: [
    ReactiveFormsModule,
    TranslatePipe,
    FieldErrorComponent,
  ],
  standalone: true,
  templateUrl: './settings-security.component.html',
  styleUrl: './settings-section.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsSecurityComponent extends SettingsSectionComponent {
  private destroyRef = inject(DestroyRef)
  private cdr = inject(ChangeDetectorRef)
  private $errors = inject(HttpErrorService)
  private $modal = inject(NgbModal)
  private $notification = inject(NotificationService)
  private $settings = inject(SettingsService)
  private $toastr = inject(ToastrService)
  private $translate = inject(TranslateService)

  // These fields are shown by more than one section, so the page keeps them
  public uiAuthFormControl = this.$page.uiAuthFormControl

  public isPwa = Boolean(isStandalonePWA())

  public runningOnRaspbianImage = this.$settings.env.runningOnRaspbianImage
  protected readonly sessionLimits = {
    days: SESSION_MAX_DAYS,
    hours: SESSION_MAX_HOURS,
    minutes: SESSION_MAX_MINUTES,
    min: SESSION_MIN_MINUTES,
  }

  public readonly uiAuthIsSaving = signal(false)
  public readonly uiSessionTimeoutDaysIsInvalid = signal(false)
  public readonly uiSessionTimeoutHoursIsInvalid = signal(false)
  public readonly uiSessionTimeoutMinutesIsInvalid = signal(false)
  public readonly uiSessionTimeoutIsSaving = signal(false)
  public uiSessionTimeoutDaysFormControl = new FormControl(0)
  public uiSessionTimeoutHoursFormControl = new FormControl(8)
  public uiSessionTimeoutMinutesFormControl = new FormControl(0)
  public readonly uiSessionTimeoutInactivityBasedIsSaving = signal(false)
  public uiSessionTimeoutInactivityBasedFormControl = new FormControl(false)
  // The SSL certificate details themselves are managed by the SSL settings
  // modal - this control only tracks the current mode for display
  public uiSslTypeFormControl = new FormControl('off')
  public readonly linkRaspbianSsl = '<a href="https://github.com/homebridge/homebridge-raspbian-image/wiki/SSL-HTTPS-Access" target="_blank" rel="noopener noreferrer"><i class="fas fa-up-right-from-square primary-text"></i></a>'

  /**
   * Fill the fields of this section from the saved settings, and save each field when it changes.
   */
  public init(): void {
    // (2) Disable the setting that can modify the URL from being changed from a PWA
    //     This is to stop users from getting stuck if they change it
    if (this.isPwa) {
      this.uiSslTypeFormControl.disable()
    }

    // (2) Disable the SSL select box if running in raspbian image (externally managed)
    if (this.runningOnRaspbianImage) {
      this.uiSslTypeFormControl.disable()
    }

    this.uiAuthFormControl.patchValue(this.$settings.formAuth, { emitEvent: false })
    this.uiAuthFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(750))
      .subscribe(value => this.uiAuthSave(value!))

    // Convert seconds to days, hours, minutes
    const sessionTimeoutSeconds = this.$settings.sessionTimeout
    const days = Math.floor(sessionTimeoutSeconds / 86400)
    const hours = Math.floor((sessionTimeoutSeconds % 86400) / 3600)
    const minutes = Math.floor((sessionTimeoutSeconds % 3600) / 60)

    this.uiSessionTimeoutDaysFormControl.patchValue(days, { emitEvent: false })
    this.uiSessionTimeoutHoursFormControl.patchValue(hours, { emitEvent: false })
    this.uiSessionTimeoutMinutesFormControl.patchValue(minutes, { emitEvent: false })

    this.uiSessionTimeoutDaysFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(750))
      .subscribe(() => this.uiSessionTimeoutSaveFromFields())

    this.uiSessionTimeoutHoursFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(750))
      .subscribe(() => this.uiSessionTimeoutSaveFromFields())

    this.uiSessionTimeoutMinutesFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(750))
      .subscribe(() => this.uiSessionTimeoutSaveFromFields())

    this.uiSessionTimeoutInactivityBasedFormControl.patchValue(this.$settings.sessionTimeoutInactivityBased || false, { emitEvent: false })
    this.uiSessionTimeoutInactivityBasedFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(750))
      .subscribe(value => this.uiSessionTimeoutInactivityBasedSave(value!))

    this.uiSslTypeFormControl.patchValue(
      this.$settings.env.ssl?.selfSigned
        ? 'selfsigned'
        : this.$settings.env.ssl?.key || this.$settings.env.ssl?.cert
          ? 'keycert'
          : (this.$settings.env.ssl?.pfx || this.$settings.env.ssl?.hasPassphrase)
              ? 'pfx'
              : 'off',
      { emitEvent: false },
    )
  }

  public async openSslModal(): Promise<void> {
    const modalRef = this.$modal.open(SslSettingsModalComponent, {
      size: 'lg',
      backdrop: 'static',
    })

    try {
      // Modal returns the selected mode when saved successfully
      const newSslType = await modalRef.result
      // Update form control without emitting events, then manually trigger change detection
      this.uiSslTypeFormControl.patchValue(newSslType, { emitEvent: false })
      this.cdr.detectChanges()
      // Show the global restart toast since SSL changes require a restart
      this.$settings.showRestartToast()
    } catch (error: any) {
      // Modal was dismissed without saving, do nothing
    }
  }

  private async uiAuthSave(value: boolean): Promise<void> {
    try {
      this.uiAuthIsSaving.set(true)
      this.$settings.setItem('formAuth', value)
      await this.queueUiSettingChange('auth', value ? 'form' : 'none')
      this.$notification.formAuthEnabled.set(value)
      setTimeout(() => {
        this.uiAuthIsSaving.set(false)
        this.$settings.showRestartToast()
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.uiAuthIsSaving.set(false)
    }
  }

  private async uiSessionTimeoutSaveFromFields(): Promise<void> {
    const days = this.normalizeSessionTimeoutField(this.uiSessionTimeoutDaysFormControl, this.uiSessionTimeoutDaysIsInvalid, 0, SESSION_MAX_DAYS)
    const hours = this.normalizeSessionTimeoutField(this.uiSessionTimeoutHoursFormControl, this.uiSessionTimeoutHoursIsInvalid, 0, SESSION_MAX_HOURS)
    const minutes = this.normalizeSessionTimeoutField(this.uiSessionTimeoutMinutesFormControl, this.uiSessionTimeoutMinutesIsInvalid, 0, SESSION_MAX_MINUTES)

    if (days === null || hours === null || minutes === null) {
      return
    }

    // Convert to seconds
    const totalSeconds = (days * 86400) + (hours * 3600) + (minutes * 60)

    // Validate total: minimum 10 minutes (600 seconds)
    if (totalSeconds < SESSION_MIN_MINUTES * 60) {
      this.uiSessionTimeoutMinutesIsInvalid.set(true)
      return
    }

    try {
      this.uiSessionTimeoutIsSaving.set(true)
      this.$settings.setItem('sessionTimeout', totalSeconds)
      await this.queueUiSettingChange('sessionTimeout', totalSeconds)
      this.uiSessionTimeoutDaysIsInvalid.set(false)
      this.uiSessionTimeoutHoursIsInvalid.set(false)
      this.uiSessionTimeoutMinutesIsInvalid.set(false)
      setTimeout(() => {
        this.uiSessionTimeoutIsSaving.set(false)
        this.$settings.showRestartToast()
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.uiSessionTimeoutIsSaving.set(false)
    }
  }

  private normalizeSessionTimeoutField(
    control: FormControl<number | null>,
    invalidSignal: WritableSignal<boolean>,
    min: number,
    max: number,
  ): number | null {
    const value = control.value ?? 0

    if (typeof value !== 'number' || Number.isNaN(value) || value < min || value > max || !Number.isInteger(value)) {
      invalidSignal.set(true)
      return null
    }

    invalidSignal.set(false)
    control.patchValue(value, { emitEvent: false })
    return value
  }

  private async uiSessionTimeoutInactivityBasedSave(value: boolean): Promise<void> {
    try {
      this.uiSessionTimeoutInactivityBasedIsSaving.set(true)
      this.$settings.setItem('sessionTimeoutInactivityBased', value)
      await this.queueUiSettingChange('sessionTimeoutInactivityBased', value)
      setTimeout(() => {
        this.uiSessionTimeoutInactivityBasedIsSaving.set(false)
        this.$settings.showRestartToast()
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.uiSessionTimeoutInactivityBasedIsSaving.set(false)
    }
  }
}
