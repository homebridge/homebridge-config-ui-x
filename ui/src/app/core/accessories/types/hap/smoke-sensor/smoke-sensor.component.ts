import { ChangeDetectionStrategy, Component, input } from '@angular/core'
import { TranslatePipe } from '@ngx-translate/core'

import { ServiceTypeX } from '@/app/core/accessories/accessories.interfaces'
import { TileBoxComponent } from '@/app/core/accessories/types/tile-box.component'

@Component({
  selector: 'app-smoke-sensor',
  imports: [
    TileBoxComponent,
    TranslatePipe,
  ],
  standalone: true,
  templateUrl: './smoke-sensor.component.html',
  styleUrl: './smoke-sensor.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SmokeSensorComponent {
  public readonly service = input.required<ServiceTypeX>()
}
