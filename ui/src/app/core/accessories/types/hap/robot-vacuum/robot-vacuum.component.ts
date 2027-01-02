import { ChangeDetectionStrategy, Component, input } from '@angular/core'
import { TranslatePipe } from '@ngx-translate/core'

import { ServiceTypeX } from '@/app/core/accessories/accessories.interfaces'
import { numberValue } from '@/app/core/accessories/types/hap/hap-values'
import { TileBoxComponent } from '@/app/core/accessories/types/tile-box.component'
import { LongClickDirective } from '@/app/core/directives/long-click.directive'

@Component({
  selector: 'app-robot-vacuum',
  imports: [
    TileBoxComponent,
    LongClickDirective,
    TranslatePipe,
  ],
  standalone: true,
  templateUrl: './robot-vacuum.component.html',
  styleUrl: './robot-vacuum.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RobotVacuumComponent {
  public readonly service = input.required<ServiceTypeX>()
  public readonly readyForControl = input<boolean>(false)

  public onClick() {
    if (!this.readyForControl()) {
      return
    }

    if ('On' in this.service().values) {
      void this.service().getCharacteristic?.('On')?.setValue?.(!this.service().values.On)
    } else if ('Active' in this.service().values) {
      void this.service().getCharacteristic?.('Active')?.setValue?.(this.service().values.Active
        ? 0
        : 1)
    }
  }

  public hasCurrentConsumption(): boolean {
    return 'Consumption' in this.service().values
  }

  public currentConsumption(): number | undefined {
    if (!this.hasCurrentConsumption()) {
      return undefined
    }

    return numberValue(this.service().values, 'Consumption')
  }
}
