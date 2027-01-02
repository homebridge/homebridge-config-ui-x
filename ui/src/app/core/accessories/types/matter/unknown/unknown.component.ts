import { ChangeDetectionStrategy, Component, input } from '@angular/core'

import { ServiceTypeX } from '@/app/core/accessories/accessories.interfaces'
import { TileBoxComponent } from '@/app/core/accessories/types/tile-box.component'

@Component({
  selector: 'app-matter-unknown',
  imports: [TileBoxComponent],
  standalone: true,
  templateUrl: './unknown.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MatterUnknownComponent {
  public readonly service = input.required<ServiceTypeX>()
}
