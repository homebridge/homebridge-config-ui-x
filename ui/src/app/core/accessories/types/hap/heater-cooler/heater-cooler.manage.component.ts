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
  selector: 'app-heater-cooler-manage',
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
  templateUrl: './heater-cooler.manage.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HeaterCoolerManageComponent extends BaseManageComponent {
  private $settings = inject(SettingsService)

  public type: 'heater' | 'cooler' | undefined

  public temperatureUnits = this.$settings.env.temperatureUnits
  public targetState: number | undefined
  public targetMode: number | undefined
  public heatingThresholdChanged: Subject<number> = new Subject<number>()
  public coolingThresholdChanged: Subject<number> = new Subject<number>()
  public targetStateValidValues: number[] = []
  public CoolingThresholdTemperature: CharacteristicType | undefined
  public HeatingThresholdTemperature: CharacteristicType | undefined
  public targetCoolingTemp!: number
  public targetHeatingTemp!: number
  public autoTemp!: [number, number]
  public serviceFan: any
  public targetRotationSpeed: any
  public targetRotationSpeedChanged: Subject<number> = new Subject<number>()

  protected setupComponent() {
    // Each limit is sent on its own, and only when the user moved it. The other one holds a value the accessory
    // reported, which the slider has rounded to its steps.
    this.createDebouncedSubscription(this.heatingThresholdChanged, (temperature) => {
      void this.service.getCharacteristic?.('HeatingThresholdTemperature')?.setValue?.(temperature)
    })

    this.createDebouncedSubscription(this.coolingThresholdChanged, (temperature) => {
      void this.service.getCharacteristic?.('CoolingThresholdTemperature')?.setValue?.(temperature)
    })

    this.createDebouncedSubscription(this.targetRotationSpeedChanged, (speed) => {
      if (this.serviceFan) {
        void this.serviceFan.getCharacteristic('RotationSpeed').setValue(speed)
      }
    })

    this.targetState = numberValue(this.service.values, 'Active')
    this.targetMode = numberValue(this.service.values, 'TargetHeaterCoolerState')
    this.CoolingThresholdTemperature = this.service.getCharacteristic?.('CoolingThresholdTemperature')
    this.HeatingThresholdTemperature = this.service.getCharacteristic?.('HeatingThresholdTemperature')
    this.targetStateValidValues = numberList(this.service.getCharacteristic?.('TargetHeaterCoolerState')?.validValues)

    // Derive type from valid target states: heat-only, cool-only, or dual
    if (this.targetStateValidValues.includes(1) && !this.targetStateValidValues.includes(2)) {
      this.type = 'heater'
    } else if (this.targetStateValidValues.includes(2) && !this.targetStateValidValues.includes(1)) {
      this.type = 'cooler'
    }

    this.loadTargetTemperature()

    // Check for a linked Fan/Fanv2 service (combined from same physical device)
    if (this.service.linkedServices) {
      this.serviceFan = Object.values(this.service.linkedServices).find((s: any) => s.type === 'Fan' || s.type === 'Fanv2')
    }

    if (this.serviceFan) {
      this.loadRotationSpeed()
    }

    this.applyAllGradients()
  }

  protected handleAccessoryUpdate() {
    this.targetState = numberValue(this.service.values, 'Active')
    this.targetMode = numberValue(this.service.values, 'TargetHeaterCoolerState')
    this.targetCoolingTemp = this.service.getCharacteristic?.('CoolingThresholdTemperature')?.value as number
    this.targetHeatingTemp = this.service.getCharacteristic?.('HeatingThresholdTemperature')?.value as number
    this.autoTemp = [this.targetHeatingTemp, this.targetCoolingTemp]

    if (this.targetRotationSpeed && this.serviceFan) {
      this.targetRotationSpeed.value = this.serviceFan.getCharacteristic('RotationSpeed')?.value
    }

    // Apply gradient when mode changes externally
    this.applyAllGradients()
  }

  public getStatusClass(): string {
    const values = this.service.values
    const isActive = values?.Active || values?.On
    const isCooling = (values?.CurrentHeaterCoolerState === 3 && values?.Active === 1)
      || (this.type === 'cooler' && isActive)
    const isHeating = (values?.CurrentHeaterCoolerState === 2 && values?.Active === 1)
      || (this.type === 'heater' && isActive)

    if (isCooling) {
      return 'status-color-cooling'
    }

    if (isHeating) {
      return 'status-color-heating'
    }

    return isActive ? 'status-color-active' : 'status-color-inactive'
  }

  public setTargetState(value: number, event: MouseEvent) {
    this.targetState = value
    void this.service.getCharacteristic?.('Active')?.setValue?.(this.targetState)
    this.loadTargetTemperature()
    this.applyAllGradients()

    this.blurTarget(event)
  }

  public setTargetMode(value: number, event: MouseEvent) {
    this.targetMode = value
    void this.service.getCharacteristic?.('TargetHeaterCoolerState')?.setValue?.(this.targetMode)
    this.loadTargetTemperature()

    this.blurTarget(event)

    // Apply gradient to the new slider after it's created
    this.applyAllGradients()
  }

  public onHeatingThresholdChange(temperature: number) {
    this.heatingThresholdChanged.next(temperature)
  }

  public onCoolingThresholdChange(temperature: number) {
    this.coolingThresholdChanged.next(temperature)
  }

  /** The slider with both limits: the lower handle is the heating limit, the upper one the cooling limit. */
  public onAutoTemperatureStateChange(move: SliderMove) {
    if (move.handle === 0) {
      this.onHeatingThresholdChange(move.value)
    } else {
      this.onCoolingThresholdChange(move.value)
    }
  }

  public onTargetRotationSpeedChange(speed: number) {
    this.targetRotationSpeedChanged.next(speed)
  }

  private loadRotationSpeed() {
    const RotationSpeed = this.serviceFan.getCharacteristic('RotationSpeed')
    if (RotationSpeed) {
      this.targetRotationSpeed = {
        value: RotationSpeed.value,
        min: RotationSpeed.minValue,
        max: RotationSpeed.maxValue,
        step: RotationSpeed.minStep,
        unit: RotationSpeed.unit,
      }
    }
  }

  private loadTargetTemperature() {
    this.targetCoolingTemp = this.service.getCharacteristic?.('CoolingThresholdTemperature')?.value as number
    this.targetHeatingTemp = this.service.getCharacteristic?.('HeatingThresholdTemperature')?.value as number
    this.autoTemp = [this.targetHeatingTemp, this.targetCoolingTemp]
  }

  private getFanSliderGradient(): string {
    if (!this.targetState) {
      // Off - grey
      return 'linear-gradient(to right, #c0c0c0, #7b7b7b)'
    }

    switch (this.targetMode) {
      case 2: // Cool
        return 'linear-gradient(to right, #add8e6, #416bdf)'
      case 1: // Heat
        return 'linear-gradient(to right, #ffb978, #e05a33)'
      case 0: // Auto
      default:
        return 'linear-gradient(to right, #90ee90, #2d8659)'
    }
  }

  private applyAllGradients() {
    this.applySliderGradient(
      'linear-gradient(to right, rgb(80, 80, 179), rgb(173, 216, 230), rgb(255, 185, 120), rgb(139, 90, 60))',
      '.temp-slider .noUi-target',
    )
    if (this.serviceFan) {
      this.applySliderGradient(this.getFanSliderGradient(), '.fan-slider .noUi-target')
    }
  }
}
