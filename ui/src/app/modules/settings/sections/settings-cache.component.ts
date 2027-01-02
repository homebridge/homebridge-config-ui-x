import { ChangeDetectionStrategy, Component, createEnvironmentInjector, DestroyRef, EnvironmentInjector, inject, signal } from '@angular/core'
import { takeUntilDestroyed } from '@angular/core/rxjs-interop'
import { FormControl, ReactiveFormsModule } from '@angular/forms'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslatePipe, TranslateService } from '@ngx-translate/core'
import { ToastrService } from 'ngx-toastr'
import { debounceTime } from 'rxjs/operators'

import { REMOVE_INDIVIDUAL_ACCESSORIES_MODAL_DATA } from '@/app/core/modal-data-tokens'
import { SettingsService } from '@/app/core/ui/settings.service'
import { HttpErrorService } from '@/app/core/utilities/http-error.service'
import { RemoveAllAccessoriesComponent } from '@/app/modules/settings/remove-all-accessories/remove-all-accessories.component'
import { RemoveBridgeAccessoriesComponent } from '@/app/modules/settings/remove-bridge-accessories/remove-bridge-accessories.component'
import { RemoveIndividualAccessoriesComponent } from '@/app/modules/settings/remove-individual-accessories/remove-individual-accessories.component'
import { SettingsSectionComponent } from '@/app/modules/settings/sections/settings-section.component'

@Component({
  selector: 'app-settings-cache',
  imports: [
    ReactiveFormsModule,
    TranslatePipe,
  ],
  standalone: true,
  templateUrl: './settings-cache.component.html',
  styleUrl: './settings-section.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsCacheComponent extends SettingsSectionComponent {
  private destroyRef = inject(DestroyRef)
  private injector = inject(EnvironmentInjector)
  private $errors = inject(HttpErrorService)
  private $modal = inject(NgbModal)
  private $settings = inject(SettingsService)
  private $toastr = inject(ToastrService)
  private $translate = inject(TranslateService)

  public readonly uiAccDebugIsSaving = signal(false)
  public uiAccDebugFormControl = new FormControl(false)

  /**
   * Fill the fields of this section from the saved settings, and save each field when it changes.
   */
  public init(): void {
    this.uiAccDebugFormControl.patchValue(this.$settings.env.accessoryControl?.debug ?? null, { emitEvent: false })
    this.uiAccDebugFormControl.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef), debounceTime(750))
      .subscribe(value => this.uiAccDebugSave(value!))
  }

  public removeAllCachedAccessories(): void {
    this.$modal.open(RemoveAllAccessoriesComponent, {
      size: 'lg',
      backdrop: 'static',
    })
  }

  public removeSingleCachedAccessories(): void {
    const injector = createEnvironmentInjector([
      {
        provide: REMOVE_INDIVIDUAL_ACCESSORIES_MODAL_DATA,
        useValue: {
          selectedBridge: '',
        },
      },
    ], this.injector)

    this.$modal.open(RemoveIndividualAccessoriesComponent, {
      size: 'lg',
      backdrop: 'static',
      injector,
    })
  }

  public removeBridgeAccessories(): void {
    this.$modal.open(RemoveBridgeAccessoriesComponent, {
      size: 'lg',
      backdrop: 'static',
    })
  }

  private async uiAccDebugSave(value: boolean): Promise<void> {
    try {
      this.uiAccDebugIsSaving.set(true)
      this.$settings.setEnvItem('accessoryControl.debug', value)
      await this.queueUiSettingChange('accessoryControl.debug', value)
      setTimeout(() => {
        this.uiAccDebugIsSaving.set(false)
        this.$settings.showRestartToast()
      }, 1000)
    } catch (error: any) {
      console.error(error)
      this.$toastr.error(this.$errors.toToastMessage(error), this.$translate.instant('toast.title_error'))
      this.uiAccDebugIsSaving.set(false)
    }
  }
}
