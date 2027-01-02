import {
  ChangeDetectionStrategy,
  Component,
  createEnvironmentInjector,
  EnvironmentInjector,
  inject,
  input,
} from '@angular/core'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslatePipe } from '@ngx-translate/core'

import { ServiceTypeX } from '@/app/core/accessories/accessories.interfaces'
import { AccessoriesService } from '@/app/core/accessories/accessories.service'
import { ACCESSORY_MANAGE_MODAL_DATA } from '@/app/core/accessories/types/base-manage.component'
import { isOneOf, numberValue } from '@/app/core/accessories/types/hap/hap-values'
import { SpeakerManageComponent } from '@/app/core/accessories/types/hap/speaker/speaker.manage.component'
import { TileBoxComponent } from '@/app/core/accessories/types/tile-box.component'
import { LongClickDirective } from '@/app/core/directives/long-click.directive'

@Component({
  selector: 'app-speaker',
  imports: [
    TileBoxComponent,
    LongClickDirective,
    TranslatePipe,
  ],
  standalone: true,
  templateUrl: './speaker.component.html',
  styleUrl: './speaker.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SpeakerComponent {
  private $accessories = inject(AccessoriesService)
  private injector = inject(EnvironmentInjector)
  private $modal = inject(NgbModal)

  public readonly service = input.required<ServiceTypeX>()
  public readonly readyForControl = input<boolean>(false)

  public isOn(): boolean {
    const values = this.service().values
    if ('On' in values) {
      return !!values?.On
    }
    if ('Active' in values) {
      return !!values?.Active
    }
    if ('CurrentMediaState' in values) {
      return isOneOf(values?.CurrentMediaState, [0, 1])
    }
    if ('Mute' in values && 'Volume' in values) {
      return !values?.Mute && (numberValue(values, 'Volume') ?? 0) > 0
    }
    return 'Mute' in values && !values?.Mute
  }

  public onClick() {
    if (!this.readyForControl()) {
      return
    }

    if ('On' in this.service().values) {
      void this.service().getCharacteristic?.('On')?.setValue?.(!this.service().values.On)
    } else if ('Active' in this.service().values) {
      void this.service().getCharacteristic?.('Active')?.setValue?.(this.service().values.Active === 0
        ? 1
        : 0)
    } else if ('TargetMediaState' in this.service().values) {
      void this.service().getCharacteristic?.('TargetMediaState')?.setValue?.(this.service().values.TargetMediaState === 0
        ? 1
        : 0)
    } else if ('Mute' in this.service().values) {
      void this.service().getCharacteristic?.('Mute')?.setValue?.(!this.service().values.Mute)
    }
  }

  public onLongClick() {
    if (!this.readyForControl()) {
      return
    }

    if ('Active' in this.service().values || 'TargetMediaState' in this.service().values || 'Volume' in this.service().values || 'Mute' in this.service().values) {
      const modalInjector = createEnvironmentInjector(
        [
          {
            provide: ACCESSORY_MANAGE_MODAL_DATA,
            useValue: {
              service: this.service(),
              $accessories: this.$accessories,
            },
          },
        ],
        this.injector,
      )

      this.$modal.open(SpeakerManageComponent, {
        size: 'md',
        backdrop: 'static',
        injector: modalInjector,
      })
    }
  }
}
