import { ChangeDetectionStrategy, Component, createEnvironmentInjector, DestroyRef, EnvironmentInjector, inject, signal } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { FormControl, ReactiveFormsModule } from '@angular/forms'
import { Router } from '@angular/router'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslatePipe, TranslateService } from '@ngx-translate/core'
import { ToastrService } from 'ngx-toastr'

import { ApiService } from '@/app/core/communication/api.service'
import { ConfirmComponent } from '@/app/core/components/confirm/confirm.component'
import { CONFIRM_MODAL_DATA } from '@/app/core/modal-data-tokens'
import { SettingsService } from '@/app/core/ui/settings.service'
import { HttpErrorService } from '@/app/core/utilities/http-error.service'
import { SettingsSectionComponent } from '@/app/modules/settings/sections/settings-section.component'

@Component({
  selector: 'app-settings-hap',
  imports: [
    ReactiveFormsModule,
    TranslatePipe,
  ],
  standalone: true,
  templateUrl: './settings-hap.component.html',
  styleUrl: './settings-section.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsHapComponent extends SettingsSectionComponent {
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

  // When true (Homebridge >= 2.2.2-beta.0), HAP exposes a toggle that disables
  // username-derived identifying material in bridge and mDNS service names.
  public isHapDisableIdentifyingMaterialEnabled = this.$settings.isFeatureEnabled('hapDisableIdentifyingMaterial')
  public readonly hapEnabledIsSaving = signal(false)
  // externalsOnly is only meaningful when HAP is disabled. The toggle is
  // hidden in the UI when hapEnabledFormControl.value === true.
  public readonly hapExternalsOnlyIsSaving = signal(false)
  public hapExternalsOnlyFormControl = new FormControl(false)
  public readonly hapDisableIdentifyingMaterialIsSaving = signal(false)
  public hapDisableIdentifyingMaterialFormControl = new FormControl(false)

  public async initHapSettings(): Promise<void> {
    try {
      const { enabled, externalsOnly, disableIdentifyingMaterial } = await this.$api.get<{ enabled: boolean, externalsOnly?: boolean, disableIdentifyingMaterial?: boolean }>('/config-editor/hap')
      this.hapEnabledFormControl.patchValue(enabled, { emitEvent: false })
      this.hapExternalsOnlyFormControl.patchValue(externalsOnly === true, { emitEvent: false })
      this.hapDisableIdentifyingMaterialFormControl.patchValue(disableIdentifyingMaterial === true, { emitEvent: false })
    } catch (error: any) {
      console.error(error)
      // Fall back to enabled (default) — subscribe regardless so user can change it
      this.hapEnabledFormControl.patchValue(true, { emitEvent: false })
      this.hapExternalsOnlyFormControl.patchValue(false, { emitEvent: false })
      this.hapDisableIdentifyingMaterialFormControl.patchValue(false, { emitEvent: false })
    }
    this.hapEnabledFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(value => this.hapEnabledSave(value!))
    if (this.isProtocolExternalsOnlyEnabled) {
      this.hapExternalsOnlyFormControl.valueChanges
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(value => this.hapExternalsOnlySave(value === true))
    }
    if (this.isHapDisableIdentifyingMaterialEnabled) {
      this.hapDisableIdentifyingMaterialFormControl.valueChanges
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(value => this.hapDisableIdentifyingMaterialSave(value === true))
    }
  }

  /**
   * Save the HAP externalsOnly flag. Only meaningful when HAP is disabled.
   * Re-uses the existing /hap endpoint with `enabled: false` plus the new
   * `externalsOnly` field, which the backend writes alongside enabled: false.
   */
  private async hapExternalsOnlySave(value: boolean): Promise<void> {
    if (this.hapEnabledFormControl.value !== false) {
      // Defensive: should be hidden in the UI but guard against direct invocation.
      return
    }
    try {
      this.hapExternalsOnlyIsSaving.set(true)
      await this.$api.put('/config-editor/hap', {
        enabled: false,
        externalsOnly: value,
        disableIdentifyingMaterial: this.hapDisableIdentifyingMaterialFormControl.value === true,
        restart: false,
      })
      await this.requestFullServiceRestart()
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.hapExternalsOnlyFormControl.patchValue(!value, { emitEvent: false })
    } finally {
      this.hapExternalsOnlyIsSaving.set(false)
    }
  }

  /**
   * Save whether HAP-NodeJS should omit username-derived identifying material
   * from bridge display names and mDNS service instance names.
   */
  private async hapDisableIdentifyingMaterialSave(value: boolean): Promise<void> {
    try {
      this.hapDisableIdentifyingMaterialIsSaving.set(true)
      await this.$api.put('/config-editor/hap', {
        enabled: this.hapEnabledFormControl.value !== false,
        externalsOnly: this.hapExternalsOnlyFormControl.value === true,
        disableIdentifyingMaterial: value,
        restart: false,
      })
      await this.requestFullServiceRestart()
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.hapDisableIdentifyingMaterialFormControl.patchValue(!value, { emitEvent: false })
    } finally {
      this.hapDisableIdentifyingMaterialIsSaving.set(false)
    }
  }

  private async hapEnabledSave(value: boolean): Promise<void> {
    // Refuse to disable HAP unless Matter is enabled — at least one protocol is
    // required unless the running Homebridge supports disabling all protocols.
    if (!value && !this.matterEnabledFormControl.value && !this.allowDisableAllProtocols) {
      this.$toastr.info(
        this.$translate.instant('settings.hap.requires_matter'),
        this.$translate.instant('toast.title_notice'),
      )
      this.hapEnabledFormControl.patchValue(true, { emitEvent: false })
      return
    }

    if (this.allowMatterDisableInPlace) {
      // Non-destructive: HAP pairing is always preserved, so skip the confirm
      // modal and the immediate restart. Write the change, flag a full service
      // restart, and let the user restart via the toast when ready.
      try {
        this.hapEnabledIsSaving.set(true)
        const body: { enabled: boolean, restart: boolean, externalsOnly?: boolean, disableIdentifyingMaterial?: boolean } = { enabled: value, restart: false }
        // When disabling HAP, propagate the current externalsOnly setting (if the
        // feature is supported). When re-enabling, clear it from the form too;
        // the backend removes externalsOnly while retaining independent options.
        if (this.isProtocolExternalsOnlyEnabled) {
          if (!value) {
            body.externalsOnly = this.hapExternalsOnlyFormControl.value === true
          } else {
            this.hapExternalsOnlyFormControl.patchValue(false, { emitEvent: false })
          }
        }
        if (this.isHapDisableIdentifyingMaterialEnabled) {
          body.disableIdentifyingMaterial = this.hapDisableIdentifyingMaterialFormControl.value === true
        }
        await this.$api.put('/config-editor/hap', body)
        await this.requestFullServiceRestart()
      } catch (error: any) {
        console.error(error)
        this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
        this.hapEnabledFormControl.patchValue(!value, { emitEvent: false })
      } finally {
        this.hapEnabledIsSaving.set(false)
      }
      return
    }

    try {
      this.hapEnabledIsSaving.set(true)
      if (value) {
        await this.$api.put('/config-editor/hap', {
          enabled: true,
          disableIdentifyingMaterial: this.isHapDisableIdentifyingMaterialEnabled
            ? this.hapDisableIdentifyingMaterialFormControl.value === true
            : undefined,
        })
        setTimeout(() => {
          this.hapEnabledIsSaving.set(false)
          this.$settings.showRestartToast()
        }, 1000)
      } else {
        // Disabling HAP — confirm first
        const injector = createEnvironmentInjector([
          {
            provide: CONFIRM_MODAL_DATA,
            useValue: {
              title: this.$translate.instant('settings.hap.disable'),
              message: this.$translate.instant('settings.hap.disable_desc'),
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
          await ref.result

          if (this.$settings.restartToastRef) {
            this.$toastr.clear(this.$settings.restartToastRef.toastId)
            this.$settings.restartToastRef = null
          }

          void this.$router.navigate(['/restart'], {
            // `restarting` is the name the restart page reads. The request below makes the server restart
            // Homebridge itself, so the page must only wait, not ask for a second restart
            queryParams: { restarting: true },
          })
          await this.$api.put('/config-editor/hap', {
            enabled: false,
            disableIdentifyingMaterial: this.isHapDisableIdentifyingMaterialEnabled
              ? this.hapDisableIdentifyingMaterialFormControl.value === true
              : undefined,
          })
        } catch (error: any) {
          if (error === 'Dismiss') {
            this.hapEnabledFormControl.patchValue(true, { emitEvent: false })
            this.hapEnabledIsSaving.set(false)
          } else {
            console.error(error)
            this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
            this.hapEnabledFormControl.patchValue(true, { emitEvent: false })
            this.hapEnabledIsSaving.set(false)
          }
        }
      }
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.hapEnabledFormControl.patchValue(!value, { emitEvent: false })
      this.hapEnabledIsSaving.set(false)
    }
  }
}
