import { DecimalPipe } from '@angular/common'
import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core'
import { TranslatePipe } from '@ngx-translate/core'

import { ServiceTypeX } from '@/app/core/accessories/accessories.interfaces'
import { controlDevice, getActivePowerWatts, getDeviceActiveState } from '@/app/core/accessories/types/matter/matter-device.utils'
import { OutletHolesComponent } from '@/app/core/accessories/types/outlet-holes/outlet-holes.component'
import { TileBoxComponent } from '@/app/core/accessories/types/tile-box.component'

@Component({
  selector: 'app-on-off-plug-in-unit',
  imports: [
    TileBoxComponent,
    DecimalPipe,
    OutletHolesComponent,
    TranslatePipe,
  ],
  standalone: true,
  templateUrl: './on-off-plug-in-unit.component.html',
  styleUrl: './on-off-plug-in-unit.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OnOffPlugInUnitComponent {
  public readonly service = input.required<ServiceTypeX>()
  public readonly readyForControl = input<boolean>(false)

  public onClick() {
    if (!this.readyForControl()) {
      return
    }

    controlDevice(this.service())
  }

  public readonly isOn = computed(() => getDeviceActiveState(this.service()))

  // Live power reading in watts, or null when the outlet does not expose the
  // ElectricalPowerMeasurement cluster (or has no reading yet)
  public readonly activePowerWatts = computed(() => getActivePowerWatts(this.service()))
}
