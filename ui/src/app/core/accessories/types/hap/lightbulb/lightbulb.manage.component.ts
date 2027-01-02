import type {
  ColorTemperatureControlConfig,
  SimpleValueControlConfig,
  SliderControlConfig,
} from '@/app/core/accessories/accessories.interfaces'
import type { Signal } from '@angular/core'

import { ChangeDetectionStrategy, Component, inject, InjectionToken } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { TranslatePipe } from '@ngx-translate/core'
import { NouisliderComponent } from 'ng2-nouislider'
import { Subject } from 'rxjs'

import { BaseManageComponent } from '@/app/core/accessories/types/base-manage.component'
import { SliderUserMoveDirective } from '@/app/core/accessories/types/slider-user-move.directive'
import { ConvertMiredPipe } from '@/app/core/pipes/convert-mired.pipe'
import { ColourService } from '@/app/core/utilities/colour.service'

/**
 * Injection token for lightbulb-specific modal data (optional)
 */
export const LIGHTBULB_ADAPTIVE_LIGHTING = new InjectionToken<Signal<boolean> | undefined>(
  'LightbulbAdaptiveLighting',
  {
    factory: () => undefined,
  },
)

@Component({
  selector: 'app-lightbulb-manage',
  imports: [
    FormsModule,
    NouisliderComponent,
    SliderUserMoveDirective,
    TranslatePipe,
    ConvertMiredPipe,
  ],
  standalone: true,
  templateUrl: './lightbulb.manage.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LightbulbManageComponent extends BaseManageComponent {
  private $colour = inject(ColourService)

  // Inject lightbulb-specific data (optional — accessories without
  // adaptive lighting don't provide the token, so the signal can be
  // undefined; template calls must use `?.()` to stay safe).
  public adaptiveLightingSignal = inject(LIGHTBULB_ADAPTIVE_LIGHTING)
  public hasAdaptiveLighting = !!this.adaptiveLightingSignal

  // A power press made after a brightness change wins over that change, even
  // though the brightness is only sent once the slider settles
  private powerRevision = 0
  private brightnessPowerRevision = 0
  // While a brightness change waits to be sent, the light's own reports must not
  // drag the slider back to the old value
  private brightnessPending = false

  public targetMode!: boolean
  public targetBrightness!: SliderControlConfig
  public targetBrightnessChanged: Subject<number> = new Subject<number>()
  public targetHue!: SimpleValueControlConfig
  public targetHueChanged: Subject<number> = new Subject<number>()
  public targetSaturation!: SimpleValueControlConfig
  public targetSaturationChanged: Subject<number> = new Subject<number>()
  public targetColorTemperature!: ColorTemperatureControlConfig
  public targetColorTemperatureChanged: Subject<number> = new Subject<number>()

  protected setupComponent() {
    this.createDebouncedSubscription(this.targetBrightnessChanged, (value) => {
      this.brightnessPending = false
      void this.service.getCharacteristic?.('Brightness')?.setValue?.(value)

      // A later explicit power choice takes precedence over a queued slider change.
      if (this.brightnessPowerRevision !== this.powerRevision) {
        return
      }

      // Turn the bulb on or off when brightness is adjusted
      if (value && !this.service.values.On) {
        this.targetMode = true
        void this.service.getCharacteristic?.('On')?.setValue?.(this.targetMode)
      } else if (!value && this.service.values.On) {
        this.targetMode = false
        void this.service.getCharacteristic?.('On')?.setValue?.(this.targetMode)
      }
    })

    this.createDebouncedSubscription(this.targetHueChanged, (value) => {
      void this.service.getCharacteristic?.('Hue')?.setValue?.(value)
    })

    this.createDebouncedSubscription(this.targetSaturationChanged, (value) => {
      void this.service.getCharacteristic?.('Saturation')?.setValue?.(value)
    })

    this.createDebouncedSubscription(this.targetColorTemperatureChanged, (miredValue) => {
      void this.service.getCharacteristic?.('ColorTemperature')?.setValue?.(miredValue)
    })

    this.targetMode = !!this.service.values.On
    this.loadTargetBrightness()
    this.loadTargetHue()
    this.loadTargetSaturation()
    this.loadTargetColorTemperature()
  }

  protected handleAccessoryUpdate() {
    this.targetMode = !!this.service.values.On
    if (this.targetBrightness && !this.brightnessPending) {
      this.targetBrightness.value = this.service.getCharacteristic?.('Brightness')?.value as number
    }
    if (this.targetHue) {
      this.targetHue.value = this.service.getCharacteristic?.('Hue')?.value as number
    }
    if (this.targetSaturation) {
      this.targetSaturation.value = this.service.getCharacteristic?.('Saturation')?.value as number
    }
    if (this.targetColorTemperature) {
      const colorTempValue = this.service.getCharacteristic?.('ColorTemperature')?.value as number
      this.targetColorTemperature.value = this.$colour.miredToKelvin(colorTempValue)
      this.targetColorTemperature.mired = colorTempValue
    }
  }

  public setTargetMode(value: boolean, event: MouseEvent) {
    this.powerRevision++
    this.targetMode = value
    void this.service.getCharacteristic?.('On')?.setValue?.(this.targetMode)

    // Set the brightness to max if on 0% when turned on
    if (this.targetMode && this.targetBrightness && !this.targetBrightness.value) {
      this.targetBrightness.value = this.service.getCharacteristic?.('Brightness')?.maxValue as number
      // A value the window sets by itself does not count as a move of the slider, so it is sent from here
      this.onBrightnessStateChange(this.targetBrightness.value)
    }

    this.blurTarget(event)
  }

  public onBrightnessStateChange(brightness: number) {
    this.brightnessPending = true
    this.brightnessPowerRevision = this.powerRevision
    this.targetBrightnessChanged.next(brightness)
  }

  public onHueStateChange(hue: number) {
    this.targetHueChanged.next(hue)
  }

  public onSaturationStateChange(saturation: number) {
    this.targetSaturationChanged.next(saturation)
  }

  public onColorTemperatureStateChange(kelvin: number) {
    this.targetColorTemperatureChanged.next(this.$colour.kelvinToMired(kelvin))
  }

  /**
   * The text next to the colour temperature slider, while the slider moves. It sends nothing: a value the
   * accessory reports moves the slider too.
   */
  protected showColorTemperature() {
    this.targetColorTemperature.mired = this.$colour.kelvinToMired(this.targetColorTemperature.value)
  }

  private loadTargetBrightness() {
    const TargetBrightness = this.service.getCharacteristic?.('Brightness')
    if (TargetBrightness) {
      this.targetBrightness = {
        value: TargetBrightness.value as number,
        min: TargetBrightness.minValue,
        max: TargetBrightness.maxValue,
        step: TargetBrightness.minStep,
      }
      this.applySliderGradient('linear-gradient(to right, #242424, #ffd6aa)', '.brightness-slider .noUi-target')
    }
  }

  private loadTargetHue() {
    const Hue = this.service.getCharacteristic?.('Hue')
    if (Hue) {
      this.targetHue = {
        value: Hue.value as number,
      }

      this.applySliderGradient(`linear-gradient(to right,
        hsl(0, 100%, 50%),
        hsl(60, 100%, 50%),
        hsl(120, 100%, 50%),
        hsl(180, 100%, 50%),
        hsl(240, 100%, 50%),
        hsl(300, 100%, 50%),
        hsl(360, 100%, 50%))`, '.hue-slider .noUi-target')
    }
  }

  private loadTargetSaturation() {
    const Saturation = this.service.getCharacteristic?.('Saturation')
    if (Saturation) {
      this.targetSaturation = {
        value: Saturation.value as number,
      }

      this.applySaturationGradient()
    }
  }

  private loadTargetColorTemperature() {
    const TargetColorTemperature = this.service.getCharacteristic?.('ColorTemperature')
    if (TargetColorTemperature) {
      // Here, the min and max are switched because mired and kelvin are inversely related
      this.targetColorTemperature = {
        value: this.$colour.miredToKelvin(TargetColorTemperature.value as number),
        mired: TargetColorTemperature.value as number,
        min: this.$colour.miredToKelvin(TargetColorTemperature.maxValue as number),
        max: this.$colour.miredToKelvin(TargetColorTemperature.minValue as number),
        step: TargetColorTemperature.minStep,
      }

      const minHsl = this.$colour.kelvinToHsl(this.targetColorTemperature.min!)
      const maxHsl = this.$colour.kelvinToHsl(this.targetColorTemperature.max!)
      this.applySliderGradient(`linear-gradient(to right, ${minHsl}, ${maxHsl})`, '.color-temp-slider .noUi-target')
    }
  }

  /** The colours of the saturation slider follow the hue slider, while that one moves. It sends nothing. */
  protected applySaturationGradient() {
    const hue = this.targetHue?.value || 0
    // White at zero saturation, not grey - matching how the tile paints the bulb
    this.applySliderGradient(`linear-gradient(to right,
      ${this.$colour.hueSaturationToHsl(hue, 0)},
      ${this.$colour.hueSaturationToHsl(hue, 100)})`, '.saturation-slider .noUi-target')
  }
}
