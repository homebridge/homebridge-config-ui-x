import { DatePipe } from '@angular/common'
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslatePipe } from '@ngx-translate/core'

import { CopyButtonComponent } from '@/app/core/components/copy-button/copy-button.component'
import { SettingsService } from '@/app/core/ui/settings.service'
import { SystemUpdatesService } from '@/app/modules/status/widgets/update-info-widget/system-updates.service'

@Component({
  selector: 'app-system-updates-modal',
  imports: [
    CopyButtonComponent,
    DatePipe,
    TranslatePipe,
  ],
  standalone: true,
  templateUrl: './system-updates-modal.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SystemUpdatesModalComponent {
  // Injected dependencies
  private $activeModal = inject(NgbActiveModal)
  private $settings = inject(SettingsService)
  private $systemUpdates = inject(SystemUpdatesService)

  // Signals
  public readonly systemUpdates = this.$systemUpdates.systemUpdates
  public readonly state = this.$systemUpdates.state
  public readonly updates = computed(() => this.systemUpdates()?.updates ?? [])
  public readonly securityCount = computed(() => this.updates().filter(({ isSecurity }) => isSecurity).length)
  public readonly showUpdates = signal(false)

  // Other properties
  public readonly systemName = this.$settings.env.systemName
  public readonly icon = this.systemName === 'Raspberry Pi OS'
    ? 'fa-raspberry-pi'
    : 'fa-linux'

  public readonly command = 'sudo apt update && sudo apt upgrade'

  public dismissModal(): void {
    this.$activeModal.dismiss('Dismiss')
  }

  public check(): void {
    void this.$systemUpdates.check()
  }
}
