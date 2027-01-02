import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core'
import { TranslatePipe } from '@ngx-translate/core'

import { ServiceTypeX } from '@/app/core/accessories/accessories.interfaces'
import { getContactSensorState } from '@/app/core/accessories/types/matter/matter-device.utils'
import { TileBoxComponent } from '@/app/core/accessories/types/tile-box.component'

@Component({
  selector: 'app-matter-contact-sensor',
  imports: [
    TileBoxComponent,
    TranslatePipe,
  ],
  standalone: true,
  templateUrl: './contact-sensor.component.html',
  styleUrl: './contact-sensor.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MatterContactSensorComponent {
  public readonly service = input.required<ServiceTypeX>()

  public readonly isOpen = computed(() => getContactSensorState(this.service()))
}
