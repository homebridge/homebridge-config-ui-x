import { ChangeDetectionStrategy, Component, input } from '@angular/core'
import { TranslatePipe } from '@ngx-translate/core'

import { ServiceTypeX } from '@/app/core/accessories/accessories.interfaces'
import { TileBoxComponent } from '@/app/core/accessories/types/tile-box.component'

@Component({
  selector: 'app-stateless-programmable-switch',
  imports: [TranslatePipe, TileBoxComponent],
  standalone: true,
  templateUrl: './stateless-programmable-switch.component.html',
  styleUrl: './stateless-programmable-switch.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class StatelessProgrammableSwitchComponent {
  public readonly service = input.required<ServiceTypeX>()
}
