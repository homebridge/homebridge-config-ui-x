import { TitleCasePipe } from '@angular/common'
import { ChangeDetectionStrategy, Component, inject } from '@angular/core'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslatePipe } from '@ngx-translate/core'

import { ResetAllBridgesComponent } from '@/app/modules/settings/reset-all-bridges/reset-all-bridges.component'
import { ResetIndividualBridgesComponent } from '@/app/modules/settings/reset-individual-bridges/reset-individual-bridges.component'
import { SettingsSectionComponent } from '@/app/modules/settings/sections/settings-section.component'

@Component({
  selector: 'app-settings-reset',
  imports: [
    TitleCasePipe,
    TranslatePipe,
  ],
  standalone: true,
  templateUrl: './settings-reset.component.html',
  styleUrl: './settings-section.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsResetComponent extends SettingsSectionComponent {
  private $modal = inject(NgbModal)

  public resetHomebridgeState(): void {
    this.$modal.open(ResetAllBridgesComponent, {
      size: 'lg',
      backdrop: 'static',
    })
  }

  public unpairAccessory(): void {
    this.$modal.open(ResetIndividualBridgesComponent, {
      size: 'lg',
      backdrop: 'static',
    })
  }
}
