import { ChangeDetectionStrategy, Component, createEnvironmentInjector, DestroyRef, EnvironmentInjector, inject, signal } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { FormControl, ReactiveFormsModule } from '@angular/forms'
import { Router } from '@angular/router'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslatePipe, TranslateService } from '@ngx-translate/core'
import { ToastrService } from 'ngx-toastr'
import { debounceTime } from 'rxjs/operators'

import { ApiService } from '@/app/core/communication/api.service'
import { ConfirmComponent } from '@/app/core/components/confirm/confirm.component'
import { FieldErrorComponent } from '@/app/core/components/field-error/field-error.component'
import { CONFIRM_MODAL_DATA } from '@/app/core/modal-data-tokens'
import { SettingsService } from '@/app/core/ui/settings.service'
import { HttpErrorService } from '@/app/core/utilities/http-error.service'
import { SettingsSectionComponent } from '@/app/modules/settings/sections/settings-section.component'
import { MATTER_PORT_MAX, MATTER_PORT_MIN, MATTER_RESERVED_PORTS, PORT_MAX, PORT_MIN } from '@/app/modules/settings/settings-limits'

@Component({
  selector: 'app-settings-matter',
  imports: [
    ReactiveFormsModule,
    TranslatePipe,
    FieldErrorComponent,
  ],
  standalone: true,
  templateUrl: './settings-matter.component.html',
  styleUrl: './settings-section.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsMatterComponent extends SettingsSectionComponent {
  private destroyRef = inject(DestroyRef)
  private injector = inject(EnvironmentInjector)
  private $api = inject(ApiService)
  private $errors = inject(HttpErrorService)
  private $modal = inject(NgbModal)
  private $router = inject(Router)
  private $settings = inject(SettingsService)
  private $toastr = inject(ToastrService)
  private $translate = inject(TranslateService)

  // These fields are shown by more than one section, so the page keeps them
  public hapEnabledFormControl = this.$page.hapEnabledFormControl
  public matterEnabledFormControl = this.$page.matterEnabledFormControl

  public isMatterSupported = this.$settings.isFeatureEnabled('matterSupport')
  // When false (older Homebridge), at least one of HAP/Matter must stay enabled.
  public allowDisableAllProtocols = this.$settings.isFeatureEnabled('disableAllProtocols')
  // When true (Homebridge >= 2.0.3-beta.22), disabling Matter is non-destructive
  // (matter.enabled=false, storage kept) rather than a teardown.
  public allowMatterDisableInPlace = this.$settings.isFeatureEnabled('matterDisableInPlace')
  // When true (Homebridge >= 2.0.3-beta.26), HAP config uses the nested object
  // form and both HAP and Matter expose an externalsOnly toggle.
  public isProtocolExternalsOnlyEnabled = this.$settings.isFeatureEnabled('protocolExternalsOnly')
  // The numbers for the texts under the fields that are not valid
  protected readonly portLimits = { min: PORT_MIN, max: PORT_MAX }

  // When true (Homebridge >= 2.2.0), Matter exposes a disableIpv4 toggle that
  // makes the Matter mDNS responder IPv6-only.
  public isMatterDisableIpv4Enabled = this.$settings.isFeatureEnabled('matterDisableIpv4')
  protected readonly matterPortLimits = { min: MATTER_PORT_MIN, max: MATTER_PORT_MAX }
  public readonly matterEnabledIsSaving = signal(false)
  public readonly matterExternalsOnlyIsSaving = signal(false)
  public matterExternalsOnlyFormControl = new FormControl(false)
  public readonly matterPortIsInvalid = signal(false)
  public readonly matterPortIsSaving = signal(false)
  public matterPortFormControl = new FormControl(0)
  public readonly matterStartPortIsInvalid = signal(false)
  public readonly matterStartPortIsSaving = signal(false)
  public matterStartPortFormControl = new FormControl(0)
  public readonly matterEndPortIsInvalid = signal(false)
  public readonly matterEndPortIsSaving = signal(false)
  public matterEndPortFormControl = new FormControl(0)
  public readonly matterDisableIpv4IsSaving = signal(false)
  public matterDisableIpv4FormControl = new FormControl(false)
  // Cache for Matter config values (in-memory only, for restoring after accidental disable)
  private matterConfigCache: { port?: number, disableIpv4?: boolean } = {}

  public async initMatterSettings(): Promise<void> {
    try {
      const [matterConfig, matterPorts] = await Promise.all([
        this.$api.get('/config-editor/matter'),
        this.$api.get<{ start?: number, end?: number }>('/config-editor/matter/ports'),
      ])

      // null = Matter not configured. A block with `enabled: false` is the
      // in-place disabled state (configured but off) — treat it as disabled.
      const isEnabled = matterConfig !== null && matterConfig.enabled !== false

      // Remember the configured port (even when disabled in place) so re-enabling
      // reuses it and keeps the existing commissioning storage.
      if (matterConfig?.port || matterConfig?.disableIpv4) {
        this.matterConfigCache = { port: matterConfig.port, disableIpv4: matterConfig.disableIpv4 === true || undefined }
      }

      if (isEnabled) {
        // Matter is enabled - populate fields with config values
        this.matterPortFormControl.patchValue(matterConfig.port || '', { emitEvent: false })
      } else {
        // Matter is disabled - set default values but don't show fields
        this.matterPortFormControl.patchValue(0, { emitEvent: false })
      }

      // Subscribe to form changes
      this.matterPortFormControl.valueChanges
        .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(1500))
        .subscribe(value => this.matterPortSave(value!))

      // disableIpv4 toggle (Homebridge >= 2.2.0 only)
      this.matterDisableIpv4FormControl.patchValue(matterConfig?.disableIpv4 === true, { emitEvent: false })
      if (this.isMatterDisableIpv4Enabled) {
        this.matterDisableIpv4FormControl.valueChanges
          .pipe(takeUntilDestroyed(this.destroyRef))
          .subscribe(value => this.matterDisableIpv4Save(value === true))
      }

      // Matter port range
      this.matterStartPortFormControl.patchValue(matterPorts.start ?? null, { emitEvent: false })
      this.matterStartPortFormControl.valueChanges
        .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(1500))
        .subscribe(value => this.matterStartPortSave(value!))

      this.matterEndPortFormControl.patchValue(matterPorts.end ?? null, { emitEvent: false })
      this.matterEndPortFormControl.valueChanges
        .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(1500))
        .subscribe(value => this.matterEndPortSave(value!))

      // Set enabled state
      this.matterEnabledFormControl.patchValue(isEnabled, { emitEvent: false })
      // externalsOnly is only meaningful when matter.enabled === false. Read
      // and subscribe regardless so toggling produces a save.
      this.matterExternalsOnlyFormControl.patchValue(matterConfig?.externalsOnly === true, { emitEvent: false })

      // Subscribe to toggle changes. takeUntilDestroyed prevents the
      // patchValue from a slow save fanning out a stale save back into
      // the API after the user has navigated away.
      this.matterEnabledFormControl.valueChanges
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(value => this.matterEnabledSave(value!))
      if (this.isProtocolExternalsOnlyEnabled) {
        this.matterExternalsOnlyFormControl.valueChanges
          .pipe(takeUntilDestroyed(this.destroyRef))
          .subscribe(value => this.matterExternalsOnlySave(value === true))
      }
    } catch (error: any) {
      console.error(error)
      // Don't show error toast - Matter might not be configured yet
      // Subscribe to toggle changes even if config doesn't exist yet
      this.matterEnabledFormControl.valueChanges
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(value => this.matterEnabledSave(value!))
    }
  }

  /**
   * Save the Matter externalsOnly flag. Only meaningful when Matter is
   * disabled in place. Uses the existing /matter/enabled endpoint with
   * `enabled: false` plus the new `externalsOnly` field.
   */
  private async matterExternalsOnlySave(value: boolean): Promise<void> {
    if (this.matterEnabledFormControl.value !== false) {
      return
    }
    try {
      this.matterExternalsOnlyIsSaving.set(true)
      await this.$api.put('/config-editor/matter/enabled', { enabled: false, externalsOnly: value, restart: false })
      await this.requestFullServiceRestart()
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.matterExternalsOnlyFormControl.patchValue(!value, { emitEvent: false })
    } finally {
      this.matterExternalsOnlyIsSaving.set(false)
    }
  }

  /**
   * Save the Matter disableIpv4 flag. PUT /config-editor/matter replaces the
   * whole bridge.matter block, so the current port is sent alongside to
   * preserve it (and vice versa in matterPortSave).
   */
  private async matterDisableIpv4Save(value: boolean): Promise<void> {
    try {
      this.matterDisableIpv4IsSaving.set(true)
      const port = this.matterPortFormControl.value
      await this.$api.put('/config-editor/matter', {
        port: port || undefined,
        disableIpv4: value || undefined,
      })
      setTimeout(() => {
        this.matterDisableIpv4IsSaving.set(false)
        this.$settings.showRestartToast()
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.matterDisableIpv4FormControl.patchValue(!value, { emitEvent: false })
      this.matterDisableIpv4IsSaving.set(false)
    }
  }

  /**
   * The text to show under the Matter port while it is not valid.
   * @returns the key of a translation, or null while the port is fine
   */
  protected matterPortErrorText(): string | null {
    if (!this.matterPortIsInvalid()) {
      return null
    }
    return MATTER_RESERVED_PORTS.includes(this.matterPortFormControl.value as number)
      ? 'settings.matter.port_reserved'
      : 'form.error.port'
  }

  private async matterPortSave(value: number): Promise<void> {
    // Port is optional - if empty/null/undefined, just save without validation
    if (!value && value !== 0) {
      // Empty value is valid (optional field)
      try {
        this.matterPortIsSaving.set(true)
        this.matterPortIsInvalid.set(false)
        await this.$api.put('/config-editor/matter', {
          port: undefined,
          disableIpv4: this.matterDisableIpv4FormControl.value || undefined,
        })
        setTimeout(() => {
          this.matterPortIsSaving.set(false)
          this.$settings.showRestartToast()
        }, 1000)
      } catch (error: any) {
        console.error(error)
        this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
        this.matterPortIsSaving.set(false)
      }
      return
    }

    // If a value is provided, validate it
    if (typeof value !== 'number' || value < MATTER_PORT_MIN || value > MATTER_PORT_MAX || Number.isInteger(value) === false) {
      this.matterPortIsInvalid.set(true)
      return
    }

    // Check for reserved ports
    if (MATTER_RESERVED_PORTS.includes(value)) {
      this.matterPortIsInvalid.set(true)
      this.$toastr.error(this.$translate.instant('settings.matter.port_reserved'), this.$translate.instant('toast.title_error'))
      return
    }

    try {
      this.matterPortIsSaving.set(true)
      this.matterPortIsInvalid.set(false)
      await this.$api.put('/config-editor/matter', {
        port: value,
        disableIpv4: this.matterDisableIpv4FormControl.value || undefined,
      })
      setTimeout(() => {
        this.matterPortIsSaving.set(false)
        this.$settings.showRestartToast()
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.matterPortIsSaving.set(false)
      this.matterPortIsInvalid.set(true)
    }
  }

  private async matterStartPortSave(value: number): Promise<void> {
    if (value && (typeof value !== 'number' || !Number.isInteger(value) || value < PORT_MIN || value > PORT_MAX)) {
      this.matterStartPortIsInvalid.set(true)
      return
    }
    const end = this.matterEndPortFormControl.value
    if (value && end && value >= end) {
      this.matterStartPortIsInvalid.set(true)
      return
    }
    try {
      this.matterStartPortIsSaving.set(true)
      this.matterStartPortIsInvalid.set(false)
      await this.$api.put('/config-editor/matter/ports', { start: value || undefined, end: end || undefined })
      setTimeout(() => {
        this.matterStartPortIsSaving.set(false)
        this.$settings.showRestartToast()
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.matterStartPortIsSaving.set(false)
      this.matterStartPortIsInvalid.set(true)
    }
  }

  private async matterEndPortSave(value: number): Promise<void> {
    if (value && (typeof value !== 'number' || !Number.isInteger(value) || value < PORT_MIN || value > PORT_MAX)) {
      this.matterEndPortIsInvalid.set(true)
      return
    }
    const start = this.matterStartPortFormControl.value
    if (value && start && start >= value) {
      this.matterEndPortIsInvalid.set(true)
      return
    }
    try {
      this.matterEndPortIsSaving.set(true)
      this.matterEndPortIsInvalid.set(false)
      await this.$api.put('/config-editor/matter/ports', { start: start || undefined, end: value || undefined })
      setTimeout(() => {
        this.matterEndPortIsSaving.set(false)
        this.$settings.showRestartToast()
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.matterEndPortIsSaving.set(false)
      this.matterEndPortIsInvalid.set(true)
    }
  }

  private async matterEnabledSave(value: boolean): Promise<void> {
    // Refuse to disable Matter unless HAP is enabled — at least one protocol is
    // required unless the running Homebridge supports disabling all protocols.
    if (!value && !this.hapEnabledFormControl.value && !this.allowDisableAllProtocols) {
      this.$toastr.info(
        this.$translate.instant('settings.matter.requires_hap'),
        this.$translate.instant('toast.title_notice'),
      )
      this.matterEnabledFormControl.patchValue(true, { emitEvent: false })
      return
    }

    if (this.allowMatterDisableInPlace) {
      // Non-destructive: Matter commissioning is preserved (matter.enabled=false),
      // so skip the confirm modal and the immediate restart. Write the change,
      // flag a full service restart, and let the user restart via the toast.
      try {
        this.matterEnabledIsSaving.set(true)
        if (value) {
          // Enable: reuse the cached/allocated port. Writing the block clears any
          // `enabled: false`, and the preserved storage keeps commissioning.
          let port: number | undefined = this.matterConfigCache.port
          if (!port) {
            try {
              const portResponse = await this.$api.get('/server/port/new/matter')
              port = portResponse!.port
            } catch (error: any) {
              console.error('Failed to get Matter port, using fallback', error)
              port = Math.floor(Math.random() * (5541 - 5530 + 1) + 5530)
            }
          }
          const disableIpv4 = this.matterConfigCache.disableIpv4 || undefined
          await this.$api.put('/config-editor/matter', { port, disableIpv4 })
          if (port !== undefined) {
            this.matterPortFormControl.patchValue(port, { emitEvent: false })
          }
          this.matterDisableIpv4FormControl.patchValue(disableIpv4 === true, { emitEvent: false })
          this.matterConfigCache = { port, disableIpv4 }
          // Re-enabling clears externalsOnly — validation rejects enabled + externalsOnly.
          if (this.isProtocolExternalsOnlyEnabled) {
            this.matterExternalsOnlyFormControl.patchValue(false, { emitEvent: false })
          }
        } else {
          // Disable in place: keep the block, port and commissioning storage.
          this.matterConfigCache = {
            port: this.matterPortFormControl.value || undefined,
            disableIpv4: this.matterDisableIpv4FormControl.value || undefined,
          }
          const body: { enabled: boolean, restart: boolean, externalsOnly?: boolean } = { enabled: false, restart: false }
          if (this.isProtocolExternalsOnlyEnabled) {
            body.externalsOnly = this.matterExternalsOnlyFormControl.value === true
          }
          await this.$api.put('/config-editor/matter/enabled', body)
        }
        await this.requestFullServiceRestart()
      } catch (error: any) {
        console.error(error)
        this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
        this.matterEnabledFormControl.patchValue(!value, { emitEvent: false })
      } finally {
        this.matterEnabledIsSaving.set(false)
      }
      return
    }

    try {
      this.matterEnabledIsSaving.set(true)
      if (value) {
        // When enabling, restore cached port if it exists, otherwise query for available port
        let port: number | undefined

        if (this.matterConfigCache.port) {
          // Restore from cache
          port = this.matterConfigCache.port
        } else {
          // First time enabling - get an available Matter port from the server
          try {
            const portResponse = await this.$api.get('/server/port/new/matter')
            port = portResponse!.port
          } catch (error: any) {
            console.error('Failed to get Matter port, using fallback', error)
            // Fallback to Matter port range if API call fails
            port = Math.floor(Math.random() * (5541 - 5530 + 1) + 5530)
          }
        }

        const disableIpv4 = this.matterConfigCache.disableIpv4 || undefined
        await this.$api.put('/config-editor/matter', {
          port,
          disableIpv4,
        })

        // Update the form value
        if (port !== undefined) {
          this.matterPortFormControl.patchValue(port, { emitEvent: false })
        }
        this.matterDisableIpv4FormControl.patchValue(disableIpv4 === true, { emitEvent: false })

        // Update cache with current value
        this.matterConfigCache = { port, disableIpv4 }

        setTimeout(() => {
          this.matterEnabledIsSaving.set(false)
          this.$settings.showRestartToast()
        }, 1000)
      } else {
        // When disabling, show confirmation modal
        const injector = createEnvironmentInjector([
          {
            provide: CONFIRM_MODAL_DATA,
            useValue: {
              title: this.$translate.instant('settings.matter.disable'),
              message: this.$translate.instant(this.allowMatterDisableInPlace ? 'settings.matter.disable_desc_in_place' : 'settings.matter.disable_desc'),
              message2: this.$translate.instant('common.phrases.are_you_sure'),
              confirmButtonLabel: this.$translate.instant('form.button_continue'),
              confirmButtonClass: 'btn-danger',
              faIconClass: 'fas fa-exclamation-triangle text-warning',
            },
          },
        ], this.injector)

        const ref = this.$modal.open(ConfirmComponent, {
          size: 'lg',
          backdrop: 'static',
          injector,
        })

        try {
          // Wait for user confirmation
          await ref.result

          // User confirmed - cache the current port value before deleting
          this.matterConfigCache = {
            port: this.matterPortFormControl.value || undefined,
          }

          // Hide the restart toast if it's shown
          if (this.$settings.restartToastRef) {
            this.$toastr.clear(this.$settings.restartToastRef.toastId)
            this.$settings.restartToastRef = null
          }

          void this.$router.navigate(['/restart'], {
            // `restarting` is the name the restart page reads. The request below makes the server restart
            // Homebridge itself, so the page must only wait, not ask for a second restart
            queryParams: { restarting: true },
          })
          if (this.allowMatterDisableInPlace) {
            // Non-destructive disable: keep the config block + commissioning
            // storage, just mark Matter off so re-enabling needs no re-pairing.
            await this.$api.put('/config-editor/matter/enabled', { enabled: false })
          } else {
            // Legacy teardown on older Homebridge: remove the block and its storage.
            await this.$api.delete('/config-editor/matter')
          }
        } catch (error: any) {
          if (error === 'Dismiss') {
            // User canceled - revert the toggle
            this.matterEnabledFormControl.patchValue(true, { emitEvent: false })
            this.matterEnabledIsSaving.set(false)
          } else {
            // Actual error - show error message and revert toggle
            console.error(error)
            this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
            this.matterEnabledFormControl.patchValue(true, { emitEvent: false })
            this.matterEnabledIsSaving.set(false)
          }
        }
      }
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.matterEnabledFormControl.patchValue(value, { emitEvent: false })
      this.matterEnabledIsSaving.set(false)
    }
  }
}
