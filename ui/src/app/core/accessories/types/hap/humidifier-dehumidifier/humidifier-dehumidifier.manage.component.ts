import type { SliderMove } from '@/app/core/accessories/types/slider-user-move.directive'
import type { CharacteristicType } from '@homebridge/hap-client'

import { ChangeDetectionStrategy, Component } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { TranslatePipe } from '@ngx-translate/core'
import { NouisliderComponent } from 'ng2-nouislider'
import { Subject } from 'rxjs'

import { BaseManageComponent } from '@/app/core/accessories/types/base-manage.component'
import { numberList, numberValue } from '@/app/core/accessories/types/hap/hap-values'
import { SliderUserMoveDirective } from '@/app/core/accessories/types/slider-user-move.directive'

@Component({
  selector: 'app-humidifier-dehumidifier-manage',
  imports: [
    FormsModule,
    NouisliderComponent,
    SliderUserMoveDirective,
    TranslatePipe,
  ],
  standalone: true,
  templateUrl: './humidifier-dehumidifier.manage.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HumidifierDehumidifierManageComponent extends BaseManageComponent {
  public type: 'humidifier' | 'dehumidifier' | undefined

  public targetState: number | undefined
  public targetMode: number | undefined
  public humidifierThresholdChanged: Subject<number> = new Subject<number>()
  public dehumidifierThresholdChanged: Subject<number> = new Subject<number>()
  public targetStateValidValues: number[] = []
  public RelativeHumidityDehumidifierThreshold: CharacteristicType | undefined
  public RelativeHumidityHumidifierThreshold: CharacteristicType | undefined
  public targetDehumidifierHumidity!: number
  public targetHumidifierHumidity!: number
  public autoHumidity!: [number, number]
  public serviceFan: any
  public targetRotationSpeed: any
  public targetRotationSpeedChanged: Subject<number> = new Subject<number>()

  protected setupComponent() {
    // Each limit is sent on its own, and only when the user moved it. The other one holds a value the accessory
    // reported, which the slider has rounded to its steps.
    this.createDebouncedSubscription(this.humidifierThresholdChanged, (humidity) => {
      void this.service.getCharacteristic?.('RelativeHumidityHumidifierThreshold')?.setValue?.(humidity)
    })

    this.createDebouncedSubscription(this.dehumidifierThresholdChanged, (humidity) => {
      void this.service.getCharacteristic?.('RelativeHumidityDehumidifierThreshold')?.setValue?.(humidity)
    })

    this.createDebouncedSubscription(this.targetRotationSpeedChanged, (speed) => {
      if (this.serviceFan) {
        void this.serviceFan.getCharacteristic('RotationSpeed').setValue(speed)
      }
    })

    this.targetState = numberValue(this.service.values, 'Active')
    this.targetMode = numberValue(this.service.values, 'TargetHumidifierDehumidifierState')
    this.RelativeHumidityDehumidifierThreshold = this.service.getCharacteristic?.('RelativeHumidityDehumidifierThreshold')
    this.RelativeHumidityHumidifierThreshold = this.service.getCharacteristic?.('RelativeHumidityHumidifierThreshold')
    this.targetStateValidValues = numberList(this.service.getCharacteristic?.('TargetHumidifierDehumidifierState')?.validValues)

    // Derive type from valid target states: humidify-only, dehumidify-only, or dual
    if (this.targetStateValidValues.includes(1) && !this.targetStateValidValues.includes(2)) {
      this.type = 'humidifier'
    } else if (this.targetStateValidValues.includes(2) && !this.targetStateValidValues.includes(1)) {
      this.type = 'dehumidifier'
    }

    this.loadTargetHumidity()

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
    this.targetMode = numberValue(this.service.values, 'TargetHumidifierDehumidifierState')
    this.targetDehumidifierHumidity = this.service.getCharacteristic?.('RelativeHumidityDehumidifierThreshold')?.value as number
    this.targetHumidifierHumidity = this.service.getCharacteristic?.('RelativeHumidityHumidifierThreshold')?.value as number
    this.autoHumidity = [this.targetHumidifierHumidity, this.targetDehumidifierHumidity]

    if (this.targetRotationSpeed && this.serviceFan) {
      this.targetRotationSpeed.value = this.serviceFan.getCharacteristic('RotationSpeed')?.value
    }

    // Apply gradient when mode changes externally
    this.applyAllGradients()
  }

  public getStatusClass(): string {
    const values = this.service.values
    const isActive = values?.Active || values?.On
    const isHumidifying = (values?.CurrentHumidifierDehumidifierState === 2 && values?.Active === 1)
      || (this.type === 'humidifier' && isActive)
    const isDehumidifying = (values?.CurrentHumidifierDehumidifierState === 3 && values?.Active === 1)
      || (this.type === 'dehumidifier' && isActive)

    if (isHumidifying) {
      return 'status-color-cooling'
    }

    if (isDehumidifying) {
      return 'status-color-heating'
    }

    return isActive ? 'status-color-active' : 'status-color-inactive'
  }

  private loadTargetHumidity() {
    this.targetDehumidifierHumidity = this.service.getCharacteristic?.('RelativeHumidityDehumidifierThreshold')?.value as number
    this.targetHumidifierHumidity = this.service.getCharacteristic?.('RelativeHumidityHumidifierThreshold')?.value as number
    this.autoHumidity = [this.targetHumidifierHumidity, this.targetDehumidifierHumidity]
  }

  public setTargetState(value: number, event: MouseEvent) {
    this.targetState = value
    void this.service.getCharacteristic?.('Active')?.setValue?.(this.targetState)
    this.loadTargetHumidity()
    this.applyAllGradients()

    this.blurTarget(event)
  }

  public setTargetMode(value: number, event: MouseEvent) {
    this.targetMode = value
    void this.service.getCharacteristic?.('TargetHumidifierDehumidifierState')?.setValue?.(this.targetMode)
    this.loadTargetHumidity()

    this.blurTarget(event)

    // Apply gradient to the new slider after it's created
    this.applyAllGradients()
  }

  public onHumidifierThresholdChange(humidity: number) {
    this.humidifierThresholdChanged.next(humidity)
  }

  public onDehumidifierThresholdChange(humidity: number) {
    this.dehumidifierThresholdChanged.next(humidity)
  }

  /** The slider with both limits: the lower handle is the humidifier limit, the upper one the dehumidifier limit. */
  public onAutoHumidityStateChange(move: SliderMove) {
    if (move.handle === 0) {
      this.onHumidifierThresholdChange(move.value)
    } else {
      this.onDehumidifierThresholdChange(move.value)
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

  private getFanSliderGradient(): string {
    if (!this.targetState) {
      // Off - grey
      return 'linear-gradient(to right, #c0c0c0, #7b7b7b)'
    }

    switch (this.targetMode) {
      case 1: // Humidify
        return 'linear-gradient(to right, #add8e6, #416bdf)'
      case 2: // Dehumidify
        return 'linear-gradient(to right, #ffb978, #e05a33)'
      case 0: // Auto
      default:
        return 'linear-gradient(to right, #90ee90, #2d8659)'
    }
  }

  private applyAllGradients() {
    this.applySliderGradient(
      'linear-gradient(to left, rgb(80, 80, 179), rgb(173, 216, 230), rgb(255, 185, 120), rgb(139, 90, 60))',
      '.humidity-slider .noUi-target',
    )
    if (this.serviceFan) {
      this.applySliderGradient(this.getFanSliderGradient(), '.fan-slider .noUi-target')
    }
  }
}
