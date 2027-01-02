import { ChangeDetectionStrategy, Component } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { TranslatePipe } from '@ngx-translate/core'
import { NouisliderComponent } from 'ng2-nouislider'
import { Subject } from 'rxjs'

import { BaseManageComponent } from '@/app/core/accessories/types/base-manage.component'
import { getFanPercentSetting, isFanOn, setFanSpeed } from '@/app/core/accessories/types/matter/matter-device.utils'
import { SliderUserMoveDirective } from '@/app/core/accessories/types/slider-user-move.directive'

@Component({
  selector: 'app-fan-manage',
  imports: [
    FormsModule,
    NouisliderComponent,
    SliderUserMoveDirective,
    TranslatePipe,
  ],
  standalone: true,
  templateUrl: './fan.manage.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MatterFanManageComponent extends BaseManageComponent {
  public targetMode!: boolean
  public targetSpeed!: {
    value: number
    min: number
    max: number
    step: number
  }

  public targetSpeedChanged: Subject<number> = new Subject<number>()

  protected setupComponent() {
    this.createDebouncedSubscription(
      this.targetSpeedChanged,
      async (speed) => {
        const previousSpeed = getFanPercentSetting(this.service)
        try {
          await setFanSpeed(this.service, speed)
        } catch (error) {
          this.showGenericErrorToast(error)
          // Revert to previous value on error
          this.targetSpeed.value = previousSpeed
          this.targetMode = isFanOn(this.service)
          this.cdr.markForCheck()
        }
      },
    )

    this.targetMode = isFanOn(this.service)
    this.loadSpeed()
  }

  protected handleAccessoryUpdate() {
    this.targetMode = isFanOn(this.service)
    if (this.targetSpeed) {
      this.targetSpeed.value = getFanPercentSetting(this.service)
    }
  }

  public async setTargetMode(value: boolean, event: MouseEvent) {
    const previousMode = this.targetMode
    const previousSpeed = this.targetSpeed.value

    try {
      this.targetMode = value

      if (value) {
        // Turn on - set to 100% if currently 0%
        const speed = this.targetSpeed.value || 100
        await setFanSpeed(this.service, speed)
        this.targetSpeed.value = speed
      } else {
        // Turn off
        await setFanSpeed(this.service, 0)
        this.targetSpeed.value = 0
      }

      this.blurTarget(event)
    } catch (error) {
      this.showGenericErrorToast(error)
      // Revert to previous state on error
      this.targetMode = previousMode
      this.targetSpeed.value = previousSpeed
      this.cdr.markForCheck()
    }
  }

  public onTargetSpeedChange(speed: number) {
    this.targetSpeedChanged.next(speed)

    // Update targetMode based on speed
    this.targetMode = speed > 0
  }

  private loadSpeed() {
    this.targetSpeed = {
      value: getFanPercentSetting(this.service),
      min: 0,
      max: 100,
      step: 1,
    }

    this.applySliderGradient('linear-gradient(to right, #add8e6, #416bdf)')
  }
}
