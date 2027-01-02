import type { SliderControlConfig } from '@/app/core/accessories/accessories.interfaces'
import type { SliderMove } from '@/app/core/accessories/types/slider-user-move.directive'
import type { CharacteristicType } from '@homebridge/hap-client'

import { DecimalPipe, UpperCasePipe } from '@angular/common'
import { ChangeDetectionStrategy, Component, inject } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { TranslatePipe } from '@ngx-translate/core'
import { NouisliderComponent } from 'ng2-nouislider'
import { Subject } from 'rxjs'

import { BaseManageComponent } from '@/app/core/accessories/types/base-manage.component'
import { numberList, numberValue } from '@/app/core/accessories/types/hap/hap-values'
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
export class ThermostatManageComponent extends BaseManageComponent {
  private $settings = inject(SettingsService)

  public targetMode: number | undefined
  public targetTemperature!: SliderControlConfig
  public targetTemperatureChanged: Subject<number> = new Subject<number>()
  public heatingThresholdChanged: Subject<number> = new Subject<number>()
  public coolingThresholdChanged: Subject<number> = new Subject<number>()
  public targetStateValidValues: number[] = []
  public CoolingThresholdTemperature: CharacteristicType | undefined
  public HeatingThresholdTemperature: CharacteristicType | undefined
  public targetCoolingTemp!: number
  public targetHeatingTemp!: number
  public autoTemp!: [number, number]
  public hasHumidity: boolean = false
  public temperatureUnits = this.$settings.env.temperatureUnits

  protected setupComponent() {
    this.createDebouncedSubscription(this.targetTemperatureChanged, (temperature) => {
      void this.service.getCharacteristic?.('TargetTemperature')?.setValue?.(temperature)
    })

    // Each limit is sent on its own, and only when the user moved it. The other one holds a value the accessory
    // reported, which the slider has rounded to its steps.
    this.createDebouncedSubscription(this.heatingThresholdChanged, (temperature) => {
      void this.service.getCharacteristic?.('HeatingThresholdTemperature')?.setValue?.(temperature)
    })

    this.createDebouncedSubscription(this.coolingThresholdChanged, (temperature) => {
      void this.service.getCharacteristic?.('CoolingThresholdTemperature')?.setValue?.(temperature)
    })

    this.targetMode = numberValue(this.service.values, 'TargetHeatingCoolingState')
    this.CoolingThresholdTemperature = this.service.getCharacteristic?.('CoolingThresholdTemperature')
    this.HeatingThresholdTemperature = this.service.getCharacteristic?.('HeatingThresholdTemperature')
    this.targetStateValidValues = numberList(this.service.getCharacteristic?.('TargetHeatingCoolingState')?.validValues)
    this.loadTargetTemperature()
    if (this.service.getCharacteristic?.('CurrentRelativeHumidity')) {
      this.hasHumidity = true
    }
    this.applyThermostatGradient()
  }

  protected handleAccessoryUpdate() {
    this.targetMode = numberValue(this.service.values, 'TargetHeatingCoolingState')
    if (this.targetTemperature) {
      this.targetTemperature.value = this.service.getCharacteristic?.('TargetTemperature')?.value as number
    }
    if (this.CoolingThresholdTemperature) {
      this.targetCoolingTemp = this.service.getCharacteristic?.('CoolingThresholdTemperature')?.value as number
    }
    if (this.HeatingThresholdTemperature) {
      this.targetHeatingTemp = this.service.getCharacteristic?.('HeatingThresholdTemperature')?.value as number
    }
    this.autoTemp = [this.targetHeatingTemp, this.targetCoolingTemp]

    // Apply gradient when mode changes externally
    this.applyThermostatGradient()
  }

  public getStatusClass(): string {
    const state = this.service.values?.CurrentHeatingCoolingState
    const target = this.service.values?.TargetHeatingCoolingState
    if (state === 2) {
      return 'status-color-cooling'
    }

    if (state === 1) {
      return 'status-color-heating'
    }

    if (target === 3) {
      return 'status-color-active'
    }

    return 'status-color-inactive'
  }

  public setTargetMode(value: number, event: MouseEvent) {
    this.targetMode = value
    void this.service.getCharacteristic?.('TargetHeatingCoolingState')?.setValue?.(this.targetMode)

    this.blurTarget(event)

    // Apply gradient to the new slider after it's created
    this.applyThermostatGradient()
  }

  public onTemperatureStateChange(temperature: number) {
    this.targetTemperatureChanged.next(temperature)
  }

  public onHeatingThresholdChange(temperature: number) {
    this.heatingThresholdChanged.next(temperature)
  }

  public onCoolingThresholdChange(temperature: number) {
    this.coolingThresholdChanged.next(temperature)
  }

  /** The slider with both limits: the lower handle is the heating limit, the upper one the cooling limit. */
  public onAutoThresholdStateChange(move: SliderMove) {
    if (move.handle === 0) {
      this.onHeatingThresholdChange(move.value)
    } else {
      this.onCoolingThresholdChange(move.value)
    }
  }

  private loadTargetTemperature() {
    const TargetTemperature = this.service.getCharacteristic?.('TargetTemperature')
    if (TargetTemperature) {
      this.targetTemperature = {
        value: TargetTemperature.value as number,
        min: TargetTemperature.minValue,
        max: TargetTemperature.maxValue,
        step: TargetTemperature.minStep || 0.5,
      }
    }
    this.targetCoolingTemp = this.service.getCharacteristic?.('CoolingThresholdTemperature')?.value as number
    this.targetHeatingTemp = this.service.getCharacteristic?.('HeatingThresholdTemperature')?.value as number
    this.autoTemp = [this.targetHeatingTemp, this.targetCoolingTemp]
  }

  private applyThermostatGradient() {
    this.applySliderGradient('linear-gradient(to right, rgb(80, 80, 179), rgb(173, 216, 230), rgb(255, 185, 120), rgb(139, 90, 60))')
  }
}
