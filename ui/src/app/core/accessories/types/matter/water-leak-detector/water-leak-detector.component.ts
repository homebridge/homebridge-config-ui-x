import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core'
import { TranslatePipe } from '@ngx-translate/core'

import { ServiceTypeX } from '@/app/core/accessories/accessories.interfaces'
import { getWaterLeakState } from '@/app/core/accessories/types/matter/matter-device.utils'
import { TileBoxComponent } from '@/app/core/accessories/types/tile-box.component'

@Component({
  selector: 'app-matter-water-leak-detector',
  imports: [
    TileBoxComponent,
    TranslatePipe,
  ],
  standalone: true,
  templateUrl: './water-leak-detector.component.html',
  styleUrl: './water-leak-detector.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MatterWaterLeakDetectorComponent {
  public readonly service = input.required<ServiceTypeX>()

  public readonly isLeaking = computed(() => getWaterLeakState(this.service()))
}
