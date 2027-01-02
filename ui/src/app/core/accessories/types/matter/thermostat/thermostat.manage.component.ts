import type { SliderMove } from '@/app/core/accessories/types/slider-user-move.directive'

import { DecimalPipe, UpperCasePipe } from '@angular/common'
import { ChangeDetectionStrategy, Component, inject } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { TranslatePipe } from '@ngx-translate/core'
import { NouisliderComponent } from 'ng2-nouislider'
import { Subject } from 'rxjs'

import { BaseManageComponent } from '@/app/core/accessories/types/base-manage.component'
import { ThermostatSystemMode } from '@/app/core/accessories/types/matter/matter-device.constants'
import {
  getThermostatCoolingSetpoint,
  getThermostatHeatingSetpoint,
  getThermostatLocalTemperature,
  getThermostatSupportedModes,
  getThermostatSystemMode,
  setThermostatCoolingSetpoint,
  setThermostatHeatingSetpoint,
  setThermostatSystemMode,
} from '@/app/core/accessories/types/matter/matter-device.utils'
import { SliderUserMoveDirective } from '@/app/core/accessories/types/slider-user-move.directive'
import { ConvertTempPipe } from '@/app/core/pipes/convert-temp.pipe'
import { SettingsService } from '@/app/core/ui/settings.service'

@Component({
  selector: 'app-thermostat-manage',
  imports: [
    FormsModule,
    NouisliderComponent,
    SliderUserMoveDirective,
    DecimalPipe,
    TranslatePipe,
    ConvertTempPipe,
    UpperCasePipe,
  ],
  standalone: true,
  templateUrl: './thermostat.manage.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MatterThermostatManageComponent extends BaseManageComponent {
  private $settings = inject(SettingsService)

  public targetMode!: number
  // Only offer the modes the device actually has - a thermostat without the
  // AutoMode feature must not show an Auto button (the write would be rejected)
  public supportedModes: { heat: boolean, cool: boolean, auto: boolean } = { heat: true, cool: true, auto: true }
  public targetHeatingTemp!: number
  public targetCoolingTemp!: number
  public autoTemp!: [number, number]
  public temperatureUnits = this.$settings.env.temperatureUnits

  private heatingTempChanged: Subject<number> = new Subject<number>()
  private coolingTempChanged: Subject<number> = new Subject<number>()

  // Temperature range limits (in Celsius, will be converted if needed)
  public minHeatSetpoint: number = 7
  public maxHeatSetpoint: number = 30
  public minCoolSetpoint: number = 10
  public maxCoolSetpoint: number = 35

  protected setupComponent() {
    this.supportedModes = getThermostatSupportedModes(this.service)

    // Each limit is sent on its own, and only when the user moved it. In auto mode the other handle holds a value
    // the thermostat reported, which the slider has rounded to its steps.
    this.createDebouncedSubscription(this.heatingTempChanged, async (temperature) => {
      try {
        await setThermostatHeatingSetpoint(this.service, temperature)
      } catch (error) {
        this.showGenericErrorToast(error)
        // Revert to current value on error
        this.targetHeatingTemp = getThermostatHeatingSetpoint(this.service)
        this.autoTemp = [this.targetHeatingTemp, this.autoTemp[1]]
        this.cdr.markForCheck()
      }
    })

    this.createDebouncedSubscription(this.coolingTempChanged, async (temperature) => {
      try {
        await setThermostatCoolingSetpoint(this.service, temperature)
      } catch (error) {
        this.showGenericErrorToast(error)
        // Revert to current value on error
        this.targetCoolingTemp = getThermostatCoolingSetpoint(this.service)
        this.autoTemp = [this.autoTemp[0], this.targetCoolingTemp]
        this.cdr.markForCheck()
      }
    })

    this.targetMode = getThermostatSystemMode(this.service)
    this.targetHeatingTemp = getThermostatHeatingSetpoint(this.service)
    this.targetCoolingTemp = getThermostatCoolingSetpoint(this.service)
    this.autoTemp = [this.targetHeatingTemp, this.targetCoolingTemp]

    // Get limits from cluster if available
    const cluster = this.service.clusters?.thermostat
    if (cluster) {
      // A limit of 0 (0°C) is legitimate, so only fall back when the attribute is absent
      this.minHeatSetpoint = cluster.minHeatSetpointLimit != null
        ? cluster.minHeatSetpointLimit / 100
        : 7
      this.maxHeatSetpoint = cluster.maxHeatSetpointLimit != null
        ? cluster.maxHeatSetpointLimit / 100
        : 30
      this.minCoolSetpoint = cluster.minCoolSetpointLimit != null
        ? cluster.minCoolSetpointLimit / 100
        : 10
      this.maxCoolSetpoint = cluster.maxCoolSetpointLimit != null
        ? cluster.maxCoolSetpointLimit / 100
        : 35
    }

    this.applySliderGradient('linear-gradient(to right, rgb(80, 80, 179), rgb(173, 216, 230), rgb(255, 185, 120), rgb(139, 90, 60))')
  }

  protected handleAccessoryUpdate() {
    const previousMode = this.targetMode
    this.targetMode = getThermostatSystemMode(this.service)
    this.targetHeatingTemp = getThermostatHeatingSetpoint(this.service)
    this.targetCoolingTemp = getThermostatCoolingSetpoint(this.service)
    this.autoTemp = [this.targetHeatingTemp, this.targetCoolingTemp]

    // Only re-apply gradient when mode changes (new slider is created)
    if (previousMode !== this.targetMode) {
      this.applySliderGradient('linear-gradient(to right, rgb(80, 80, 179), rgb(173, 216, 230), rgb(255, 185, 120), rgb(139, 90, 60))')
    }
  }

  public getStatusClass(): string {
    if (this.targetMode === ThermostatSystemMode.Cool) {
      return 'status-color-cooling'
    }

    if (this.targetMode === ThermostatSystemMode.Heat) {
      return 'status-color-heating'
    }

    if (this.targetMode === ThermostatSystemMode.Auto) {
      return 'status-color-active'
    }

    return 'status-color-inactive'
  }

  public async setTargetMode(value: number, event: MouseEvent) {
    const previousMode = this.targetMode

    try {
      this.targetMode = value
      this.cdr.markForCheck()

      await setThermostatSystemMode(this.service, this.targetMode)

      this.blurTarget(event)

      // Apply gradient to the new slider after it's created
      this.applySliderGradient('linear-gradient(to right, rgb(80, 80, 179), rgb(173, 216, 230), rgb(255, 185, 120), rgb(139, 90, 60))')
    } catch (error) {
      this.showGenericErrorToast(error)
      // Revert to previous mode on error
      this.targetMode = previousMode
      this.cdr.markForCheck()
    }
  }

  public onHeatingTempChange(temperature: number) {
    this.heatingTempChanged.next(temperature)
  }

  public onCoolingTempChange(temperature: number) {
    this.coolingTempChanged.next(temperature)
  }

  /** The slider with both limits: the lower handle is the heating limit, the upper one the cooling limit. */
  public onAutoTempChange(move: SliderMove) {
    if (move.handle === 0) {
      // The slider of heat mode shows the same limit
      this.targetHeatingTemp = move.value
      this.onHeatingTempChange(move.value)
    } else {
      this.targetCoolingTemp = move.value
      this.onCoolingTempChange(move.value)
    }
  }

  public get currentTemperature(): number | null {
    return getThermostatLocalTemperature(this.service)
  }
}
