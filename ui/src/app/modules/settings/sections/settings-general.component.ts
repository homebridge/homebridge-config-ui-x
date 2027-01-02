import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { FormControl, ReactiveFormsModule } from '@angular/forms'
import { Router, RouterLink } from '@angular/router'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslatePipe, TranslateService } from '@ngx-translate/core'
import { ToastrService } from 'ngx-toastr'
import { debounceTime } from 'rxjs/operators'

import { AuthService } from '@/app/core/auth/auth.service'
import { ApiService } from '@/app/core/communication/api.service'
import { FieldErrorComponent } from '@/app/core/components/field-error/field-error.component'
import { RE_HAP_NAME_PATTERN } from '@/app/core/regex.constants'
import { SettingsService } from '@/app/core/ui/settings.service'
import { HttpErrorService } from '@/app/core/utilities/http-error.service'
import { BackupComponent } from '@/app/modules/settings/backup/backup.component'
import { SettingsSectionComponent } from '@/app/modules/settings/sections/settings-section.component'

@Component({
  selector: 'app-settings-general',
  imports: [
    RouterLink,
    ReactiveFormsModule,
    TranslatePipe,
    FieldErrorComponent,
  ],
  standalone: true,
  templateUrl: './settings-general.component.html',
  styleUrl: './settings-section.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsGeneralComponent extends SettingsSectionComponent {
  private destroyRef = inject(DestroyRef)
  private $api = inject(ApiService)
  private $auth = inject(AuthService)
  private $errors = inject(HttpErrorService)
  private $modal = inject(NgbModal)
  private $router = inject(Router)
  private $settings = inject(SettingsService)
  private $toastr = inject(ToastrService)
  private $translate = inject(TranslateService)

  // These fields are shown by more than one section, so the page keeps them
  public uiAuthFormControl = this.$page.uiAuthFormControl

  public readonly hbNameIsInvalid = signal(false)
  public readonly hbNameIsSaving = signal(false)
  public hbNameFormControl = new FormControl('')

  /**
   * Fill the fields of this section from the saved settings, and save each field when it changes.
   */
  public init(): void {
    this.hbNameFormControl.patchValue(this.$settings.env.homebridgeInstanceName, { emitEvent: false })
    this.hbNameFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(1500))
      .subscribe(value => this.hbNameSave(value!))
  }

  public openBackupModal(): void {
    this.$modal.open(BackupComponent, {
      size: 'lg',
      backdrop: 'static',
    })
  }

  public openConfigBackup(): void {
    // Go to /config?action=restore
    void this.$router.navigate(['/config'], {
      queryParams: { action: 'restore' },
    })
  }

  public logoutAllDevices(): void {
    // Revokes every session for the signed-in account, this browser included (#3169)
    this.$auth.logout({ scope: 'everywhere' })
  }

  private async hbNameSave(value: string): Promise<void> {
    if (!value || !RE_HAP_NAME_PATTERN.test(value)) {
      this.hbNameIsInvalid.set(true)
      return
    }

    try {
      this.hbNameIsSaving.set(true)
      await this.$api.put('/server/name', { name: value })
      this.$settings.setEnvItem('homebridgeInstanceName', value)
      this.hbNameIsInvalid.set(false)
      setTimeout(() => {
        this.hbNameIsSaving.set(false)
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.hbNameIsSaving.set(false)
    }
  }
}
