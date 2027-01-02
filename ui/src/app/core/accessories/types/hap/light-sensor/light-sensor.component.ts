import { DecimalPipe } from '@angular/common'
import { ChangeDetectionStrategy, Component, input } from '@angular/core'
import { TranslatePipe } from '@ngx-translate/core'

import { ServiceTypeX } from '@/app/core/accessories/accessories.interfaces'
import { HapNumberPipe } from '@/app/core/accessories/types/hap/hap-number.pipe'
import { TileBoxComponent } from '@/app/core/accessories/types/tile-box.component'

@Component({
  selector: 'app-light-sensor',
  imports: [
    TileBoxComponent,
    HapNumberPipe,
    DecimalPipe,
    TranslatePipe,
  ],
  standalone: true,
  templateUrl: './light-sensor.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LightSensorComponent {
  public readonly service = input.required<ServiceTypeX>()
}
