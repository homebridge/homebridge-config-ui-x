import { ChangeDetectionStrategy, Component, createEnvironmentInjector, DestroyRef, EnvironmentInjector, inject, signal } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { FormControl, ReactiveFormsModule } from '@angular/forms'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslatePipe, TranslateService } from '@ngx-translate/core'
import { ToastrService } from 'ngx-toastr'
import { debounceTime } from 'rxjs/operators'

import { ConfirmComponent } from '@/app/core/components/confirm/confirm.component'
import { FieldErrorComponent } from '@/app/core/components/field-error/field-error.component'
import { CONFIRM_MODAL_DATA } from '@/app/core/modal-data-tokens'
import { SettingsService } from '@/app/core/ui/settings.service'
import { HttpErrorService } from '@/app/core/utilities/http-error.service'
import { TerminalService } from '@/app/core/utilities/terminal.service'
import { SettingsSectionComponent } from '@/app/modules/settings/sections/settings-section.component'
import { LOG_SIZE_MIN } from '@/app/modules/settings/settings-limits'

@Component({
  selector: 'app-settings-terminal',
  imports: [
    ReactiveFormsModule,
    TranslatePipe,
    FieldErrorComponent,
  ],
  standalone: true,
  templateUrl: './settings-terminal.component.html',
  styleUrl: './settings-section.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsTerminalComponent extends SettingsSectionComponent {
  private destroyRef = inject(DestroyRef)
  private injector = inject(EnvironmentInjector)
  private $errors = inject(HttpErrorService)
  private $modal = inject(NgbModal)
  private $settings = inject(SettingsService)
  private $terminal = inject(TerminalService)
  private $toastr = inject(ToastrService)
  private $translate = inject(TranslateService)

  public enableTerminalAccess = this.$settings.env.enableTerminalAccess
  protected readonly logSizeLimits = { min: LOG_SIZE_MIN }
  protected readonly fromZero = { min: 0 }
  public readonly uiTerminalPersistenceIsSaving = signal(false)
  public uiTerminalPersistenceFormControl = new FormControl(false)
  public readonly uiTerminalHideWarningIsSaving = signal(false)
  public uiTerminalHideWarningFormControl = new FormControl(false)
  public readonly uiTerminalBufferSizeIsSaving = signal(false)
  public readonly uiTerminalBufferSizeIsInvalid = signal(false)
  public uiTerminalBufferSizeFormControl = new FormControl(globalThis.terminal.bufferSize)
  public readonly hbLogSizeIsInvalid = signal(false)
  public readonly hbLogSizeIsSaving = signal(false)
  public hbLogSizeFormControl = new FormControl(-1)
  public readonly hbLogTruncateIsInvalid = signal(false)
  public readonly hbLogTruncateIsSaving = signal(false)
  public hbLogTruncateFormControl = new FormControl(0)

  /**
   * Fill the fields of this section from the saved settings, and save each field when it changes.
   */
  public init(): void {
    this.uiTerminalPersistenceFormControl.patchValue(this.$settings.env.terminal?.persistence ?? null, { emitEvent: false })
    this.uiTerminalPersistenceFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(750))
      .subscribe(value => this.uiTerminalPersistenceSave(value!))

    this.uiTerminalHideWarningFormControl.patchValue(this.$settings.env.terminal?.hideWarning ?? null, { emitEvent: false })
    this.uiTerminalHideWarningFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(750))
      .subscribe(value => this.uiTerminalHideWarningSave(value!))

    this.uiTerminalBufferSizeFormControl.patchValue(this.$settings.env.terminal?.bufferSize ?? null, { emitEvent: false })
    this.uiTerminalBufferSizeFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(1500))
      .subscribe(value => this.uiTerminalBufferSizeSave(value!))

    this.hbLogSizeFormControl.patchValue(this.$settings.env.log?.maxSize ?? null, { emitEvent: false })
    this.hbLogSizeFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(1500))
      .subscribe(value => this.hbLogSizeSave(value!))

    this.hbLogTruncateFormControl.patchValue(this.$settings.env.log?.truncateSize ?? null, { emitEvent: false })
    this.hbLogTruncateFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(1500))
      .subscribe(value => this.hbLogTruncateSave(value!))
  }

  private async uiTerminalPersistenceSave(value: boolean): Promise<void> {
    // If turning off persistence and there's an active session, show confirmation
    if (!value && this.$terminal.hasActiveSession()) {
      const injector = createEnvironmentInjector([
        {
          provide: CONFIRM_MODAL_DATA,
          useValue: {
            title: this.$translate.instant('settings.terminal.persistence_confirm_title'),
            message: this.$translate.instant('settings.terminal.persistence_confirm_message'),
            message2: this.$translate.instant('common.phrases.are_you_sure'),
            confirmButtonLabel: this.$translate.instant('form.button_continue'),
            confirmButtonClass: 'btn-primary',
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
        // An error will throw if the user cancels the modal
        await ref.result
      } catch {
        // User canceled, revert the form control value
        this.uiTerminalPersistenceFormControl.patchValue(true, { emitEvent: false })
        return
      }
    }

    try {
      this.uiTerminalPersistenceIsSaving.set(true)

      // If persistence is being turned off, clean up any existing session completely
      if (!value) {
        void this.$terminal.destroyPersistentSession()
      }

      this.$settings.setEnvItem('terminal.persistence', value)
      await this.queueUiSettingChange('terminal.persistence', value)
      setTimeout(() => {
        this.uiTerminalPersistenceIsSaving.set(false)
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.uiTerminalPersistenceIsSaving.set(false)
    }
  }

  private async uiTerminalHideWarningSave(value: boolean): Promise<void> {
    try {
      this.uiTerminalHideWarningIsSaving.set(true)
      this.$settings.setEnvItem('terminal.hideWarning', value)
      await this.queueUiSettingChange('terminal.hideWarning', value)
      setTimeout(() => {
        this.uiTerminalHideWarningIsSaving.set(false)
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.uiTerminalHideWarningIsSaving.set(false)
    }
  }

  private async uiTerminalBufferSizeSave(value: number): Promise<void> {
    if (value && (typeof value !== 'number' || value < this.fromZero.min || Number.isInteger(value) === false)) {
      this.uiTerminalBufferSizeIsInvalid.set(true)
      return
    }

    try {
      this.uiTerminalBufferSizeIsSaving.set(true)
      this.$settings.setEnvItem('terminal.bufferSize', value)
      await this.queueUiSettingChange('terminal.bufferSize', value)
      this.uiTerminalBufferSizeIsInvalid.set(false)
      setTimeout(() => {
        this.uiTerminalBufferSizeIsSaving.set(false)
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.uiTerminalBufferSizeIsSaving.set(false)
    }
  }

  private async hbLogSizeSave(value: number): Promise<void> {
    if (value && (typeof value !== 'number' || value < LOG_SIZE_MIN || Number.isInteger(value) === false)) {
      this.hbLogSizeIsInvalid.set(true)
      return
    }

    try {
      this.hbLogSizeIsSaving.set(true)
      this.$settings.setEnvItem('log.maxSize', value)
      if (!value || value === -1) {
        // If the value is -1, we set the log.maxSize to undefined
        // This will remove the setting from the config file
        await this.queueUiSettingChange('log.truncateSize', null)
        this.hbLogTruncateIsInvalid.set(false)
      }
      await this.queueUiSettingChange('log.maxSize', value)
      this.hbLogSizeIsInvalid.set(false)
      setTimeout(() => {
        this.hbLogSizeIsSaving.set(false)
        this.$settings.showRestartToast()
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.hbLogSizeIsSaving.set(false)
    }
  }

  private async hbLogTruncateSave(value: number): Promise<void> {
    if (value && (typeof value !== 'number' || value < 0 || Number.isInteger(value) === false)) {
      this.hbLogTruncateIsInvalid.set(true)
      return
    }

    try {
      this.hbLogTruncateIsSaving.set(true)
      this.$settings.setEnvItem('log.truncateSize', value)
      await this.queueUiSettingChange('log.truncateSize', value)
      this.hbLogTruncateIsInvalid.set(false)
      setTimeout(() => {
        this.hbLogTruncateIsSaving.set(false)
        this.$settings.showRestartToast()
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.hbLogTruncateIsSaving.set(false)
    }
  }
}
