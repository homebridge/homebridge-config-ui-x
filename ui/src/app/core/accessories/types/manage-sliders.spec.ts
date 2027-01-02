import type { ServiceTypeX } from '@/app/core/accessories/accessories.interfaces'
import type { AccessoriesService } from '@/app/core/accessories/accessories.service'
import type { MatterServiceFixture } from '@/testing'
import type { Type } from '@angular/core'
import type { ComponentFixture } from '@angular/core/testing'
import type { CharacteristicType } from '@homebridge/hap-client'

import { NO_ERRORS_SCHEMA } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { Subject } from 'rxjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ACCESSORY_MANAGE_MODAL_DATA } from '@/app/core/accessories/types/base-manage.component'
import { AirPurifierManageComponent } from '@/app/core/accessories/types/hap/air-purifier/air-purifier.manage.component'
import { DoorManageComponent } from '@/app/core/accessories/types/hap/door/door.manage.component'
import { DoorbellManageComponent } from '@/app/core/accessories/types/hap/doorbell/doorbell.manage.component'
import { FanManageComponent } from '@/app/core/accessories/types/hap/fan/fan.manage.component'
import { HeaterCoolerManageComponent } from '@/app/core/accessories/types/hap/heater-cooler/heater-cooler.manage.component'
import { HumidifierDehumidifierManageComponent } from '@/app/core/accessories/types/hap/humidifier-dehumidifier/humidifier-dehumidifier.manage.component'
import { LightbulbManageComponent } from '@/app/core/accessories/types/hap/lightbulb/lightbulb.manage.component'
import { LockMechanismManageComponent } from '@/app/core/accessories/types/hap/lock-mechanism/lock-mechanism.manage.component'
import { MicrophoneManageComponent } from '@/app/core/accessories/types/hap/microphone/microphone.manage.component'
import { SpeakerManageComponent } from '@/app/core/accessories/types/hap/speaker/speaker.manage.component'
import { ThermostatManageComponent } from '@/app/core/accessories/types/hap/thermostat/thermostat.manage.component'
import { ValveManageComponent } from '@/app/core/accessories/types/hap/valve/valve.manage.component'
import { WindowCoveringManageComponent } from '@/app/core/accessories/types/hap/window-covering/window-covering.manage.component'
import { WindowManageComponent } from '@/app/core/accessories/types/hap/window/window.manage.component'
import { ColorTemperatureLightManageComponent } from '@/app/core/accessories/types/matter/color-temperature-light/color-temperature-light.manage.component'
import { DimmableLightManageComponent } from '@/app/core/accessories/types/matter/dimmable-light/dimmable-light.manage.component'
import { ExtendedColorLightManageComponent } from '@/app/core/accessories/types/matter/extended-color-light/extended-color-light.manage.component'
import { MatterFanManageComponent } from '@/app/core/accessories/types/matter/fan/fan.manage.component'
import { MatterThermostatManageComponent } from '@/app/core/accessories/types/matter/thermostat/thermostat.manage.component'
import { WindowCoveringManageComponent as MatterWindowCoveringManageComponent } from '@/app/core/accessories/types/matter/window-covering/window-covering.manage.component'
import { activeModalStub, characteristic, hapService, makeSettings, matterService, toastrStub } from '@/testing'
import { provideFakes, provideTestTranslate } from '@/testing/providers'

/**
 * The sliders of every accessory window, with the real slider.
 *
 * ⚠️ **Only a move by the user may send a command.** An accessory reports new
 * values while its window is open: a light that fades, a blind that runs, a
 * thermostat changed on the wall. The slider shows such a value. It used to come
 * back out of the slider as a model change, and the window sent it to the
 * accessory as a new command, so a light that faded from 20% to 80% got "40%"
 * on the way and stopped there.
 *
 * ⚠️ **A command keeps the value the user picked.** A value that is reported
 * while the command waits out its delay used to replace it.
 *
 * ⚠️ **A slider with two handles sends only the handle that was moved.** The
 * other handle holds a reported value, which the slider has rounded to its own
 * steps.
 *
 * The user is an arrow key here, because jsdom has no layout to drag across. A
 * drag, a tap and a touch are checked in a real browser.
 */
describe('the sliders of the accessory windows', () => {
  let fixture: ComponentFixture<unknown>
  let accessoryData: Subject<unknown>
  let services: ServiceTypeX[]

  /** Range of a characteristic: lowest value, highest value, step. */
  const range = (minValue: number, maxValue: number, minStep: number): Partial<CharacteristicType> => ({ minValue, maxValue, minStep })
  const percent = range(0, 100, 1)

  /**
   * A HAP accessory.
   * @param type - the service type
   * @param characteristics - what it has
   * @param linked - another service of the same accessory that the window also controls
   */
  function hap(type: string, characteristics: CharacteristicType[], linked?: ServiceTypeX) {
    return hapService({
      type,
      characteristics,
      overrides: linked
        ? {
            linkedServices: { 20: linked },
          }
        : {},
    })
  }

  /**
   * The same HAP accessory after it reported new values. A new object, as the accessories service makes one for
   * every report. The write spies stay the same ones, so a write after the report is still counted.
   * @param service - the accessory as it was
   * @param values - the values it now reports, by characteristic
   */
  function hapReport(service: ServiceTypeX, values: Record<string, number>) {
    return hapService({
      type: service.type,
      characteristics: service.serviceCharacteristics.map(char => ({
        ...char,
        value: char.type in values
          ? values[char.type]
          : char.value,
      })),
      overrides: { linkedServices: service.linkedServices },
    })
  }

  /**
   * The same Matter accessory after it reported new values.
   * @param service - the accessory as it was
   * @param clusters - the attributes it now reports, by cluster
   */
  function matterReport(service: ServiceTypeX, clusters: Record<string, Record<string, unknown>>) {
    const merged: Record<string, Record<string, unknown>> = {}
    for (const [name, attributes] of Object.entries(service.clusters as Record<string, Record<string, unknown>>)) {
      merged[name] = {
        ...attributes,
        ...clusters[name],
      }
    }
    return matterService({ deviceType: service.deviceType, clusters: merged })
  }

  /**
   * Everything that was sent to the accessory, in the order it was sent. A HAP write is `{ type, value }`, a Matter
   * write is `{ cluster, attributes }`.
   * @param first - the accessory the window was opened for
   * @param reported - the accessory after its report, when there was one
   */
  function sent(first: ServiceTypeX, reported?: ServiceTypeX) {
    if ('writes' in first) {
      return [
        ...(first as MatterServiceFixture).writes,
        ...((reported as MatterServiceFixture | undefined)?.writes ?? []),
      ]
    }
    return [
      first,
      ...Object.values(first.linkedServices ?? {}),
    ]
      .flatMap(service => service.serviceCharacteristics)
      .flatMap((char) => {
        const spy = vi.mocked(char.setValue!)
        return spy.mock.calls.map((call, index) => ({
          type: char.type,
          value: call[0],
          order: spy.mock.invocationCallOrder[index],
        }))
      })
      .sort((a, b) => a.order - b.order)
      .map(({ type, value }) => ({ type, value }))
  }

  /**
   * Open a window with its real sliders. The schema is only there for the title, which binds `innerText`, a
   * property jsdom does not have.
   * @param component - the window
   * @param service - the accessory it is opened for
   */
  async function open(component: Type<unknown>, service: ServiceTypeX) {
    TestBed.resetTestingModule()
    accessoryData = new Subject()
    services = [service]

    TestBed.configureTestingModule({
      imports: [component],
      providers: [
        provideTestTranslate(),
        provideFakes({
          toastr: toastrStub(),
          settings: makeSettings(),
        }),
        {
          provide: NgbActiveModal,
          useValue: activeModalStub(),
        },
        {
          provide: ACCESSORY_MANAGE_MODAL_DATA,
          useValue: {
            service,
            $accessories: {
              accessoryData,
              accessories: { services },
            } as unknown as AccessoriesService,
          },
        },
      ],
    })
    TestBed.overrideComponent(component, {
      add: {
        schemas: [NO_ERRORS_SCHEMA],
      },
    })

    fixture = TestBed.createComponent(component)
    fixture.detectChanges()
    // A slider is built when it gets its first value, one step after the first render
    await vi.advanceTimersByTimeAsync(1)
  }

  /**
   * The accessory reports new values.
   * @param updated - the accessory with its new values
   */
  async function report(updated: ServiceTypeX) {
    services[0] = updated
    accessoryData.next([updated])
    fixture.detectChanges()
    // The slider takes a new value in a timeout of its own
    await vi.advanceTimersByTimeAsync(1)
    fixture.detectChanges()
  }

  /**
   * One handle of one slider in the window.
   * @param slider - which slider, counted from the top of the window (the read-only ones count too)
   * @param handle - which handle of it
   */
  function handleOf(slider: number, handle = 0): HTMLElement {
    const element: HTMLElement = fixture.nativeElement.querySelectorAll('nouislider')[slider]
    return element.querySelectorAll<HTMLElement>('.noUi-handle')[handle]
  }

  /**
   * The user moves a handle one step with an arrow key.
   * @param slider - which slider
   * @param handle - which handle of it
   * @param key - the key
   */
  function press(slider: number, handle = 0, key = 'ArrowRight') {
    handleOf(slider, handle).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
  }

  /**
   * The user takes hold of a handle and drags it, without letting go. jsdom has no layout, so the slider is made
   * 100 wide: one pixel is one percent of its range.
   * @param slider - which slider
   * @param from - where the handle is, in percent of the range
   * @param to - where it is dragged to, one entry for each step of the drag
   */
  function drag(slider: number, from: number, to: number[]) {
    const element: HTMLElement = fixture.nativeElement.querySelectorAll('nouislider')[slider]
    element.querySelector<HTMLElement>('.noUi-base')!.getBoundingClientRect = () => ({
      left: 0,
      top: 0,
      width: 100,
      height: 10,
    }) as DOMRect

    handleOf(slider).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, buttons: 1, clientX: from }))
    for (const x of to) {
      document.documentElement.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, buttons: 1, clientX: x }))
    }
    fixture.detectChanges()
  }

  function letGo() {
    document.documentElement.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
  }

  /** The text of the headings in the window: each slider has its value in the heading above it. */
  const headings = () => Array.from(fixture.nativeElement.querySelectorAll('h6'), (heading: HTMLElement) => heading.textContent?.replace(/\s+/g, ' ').trim())

  /** The longest delay between a move and its command is 500ms. */
  const settle = () => vi.advanceTimersByTimeAsync(600)

  interface SliderCase {
    /** The name of the window. */
    window: string
    component: Type<unknown>
    /** The accessory when the window opens. */
    accessory: () => ServiceTypeX
    /** The same accessory after it reported a new value for its sliders. */
    reported: (first: ServiceTypeX) => ServiceTypeX
    /** The handle the user moves one step up: which slider, and which handle of it. */
    move: [slider: number, handle?: number]
    /** What that move must send, and nothing else. */
    sends: unknown[]
  }

  const speaker = () => hap('Speaker', [
    characteristic('Mute', false),
    characteristic('Volume', 50, percent),
  ])

  const opening = (type: string) => () => hap(type, [
    characteristic('CurrentPosition', 50, percent),
    characteristic('TargetPosition', 50, percent),
    characteristic('PositionState', 2),
  ])

  const cases: SliderCase[] = [
    {
      window: 'HAP air purifier',
      component: AirPurifierManageComponent,
      accessory: () => hap('AirPurifier', [
        characteristic('Active', 1),
        characteristic('TargetAirPurifierState', 1, {
          validValues: [0, 1],
        }),
        characteristic('RotationSpeed', 50, percent),
      ]),
      reported: first => hapReport(first, { RotationSpeed: 70 }),
      move: [0],
      sends: [
        { type: 'RotationSpeed', value: 51 },
      ],
    },
    {
      window: 'HAP door',
      component: DoorManageComponent,
      accessory: opening('Door'),
      reported: first => hapReport(first, { TargetPosition: 70 }),
      move: [0],
      sends: [
        { type: 'TargetPosition', value: 51 },
      ],
    },
    {
      window: 'HAP doorbell',
      component: DoorbellManageComponent,
      accessory: speaker,
      reported: first => hapReport(first, { Volume: 70 }),
      move: [0],
      sends: [
        { type: 'Volume', value: 51 },
      ],
    },
    {
      window: 'HAP fan',
      component: FanManageComponent,
      accessory: () => hap('Fan', [
        characteristic('On', true),
        characteristic('RotationSpeed', 50, { ...percent, unit: 'percentage' }),
      ]),
      reported: first => hapReport(first, { RotationSpeed: 70 }),
      move: [0],
      sends: [
        { type: 'RotationSpeed', value: 51 },
      ],
    },
    {
      window: 'HAP heater cooler',
      component: HeaterCoolerManageComponent,
      accessory: () => hap('HeaterCooler', [
        characteristic('Active', 1),
        characteristic('CurrentTemperature', 21),
        characteristic('TargetHeaterCoolerState', 0, {
          validValues: [0, 1, 2],
        }),
        characteristic('HeatingThresholdTemperature', 20, range(10, 30, 0.5)),
        characteristic('CoolingThresholdTemperature', 25, range(15, 35, 0.5)),
      ]),
      reported: first => hapReport(first, { HeatingThresholdTemperature: 21, CoolingThresholdTemperature: 26 }),
      // The lower handle of the slider with two
      move: [0, 0],
      sends: [
        { type: 'HeatingThresholdTemperature', value: 20.5 },
      ],
    },
    {
      window: 'HAP humidifier dehumidifier',
      component: HumidifierDehumidifierManageComponent,
      accessory: () => hap('HumidifierDehumidifier', [
        characteristic('Active', 1),
        characteristic('CurrentRelativeHumidity', 45),
        characteristic('TargetHumidifierDehumidifierState', 0, {
          validValues: [0, 1, 2],
        }),
        characteristic('RelativeHumidityHumidifierThreshold', 40, percent),
        characteristic('RelativeHumidityDehumidifierThreshold', 60, percent),
      ]),
      reported: first => hapReport(first, { RelativeHumidityHumidifierThreshold: 45, RelativeHumidityDehumidifierThreshold: 65 }),
      // The upper handle of the slider with two
      move: [0, 1],
      sends: [
        { type: 'RelativeHumidityDehumidifierThreshold', value: 61 },
      ],
    },
    {
      window: 'HAP light',
      component: LightbulbManageComponent,
      accessory: () => hap('Lightbulb', [
        characteristic('On', true),
        characteristic('Brightness', 50, percent),
        characteristic('Hue', 120, range(0, 360, 1)),
        characteristic('Saturation', 50, percent),
        characteristic('ColorTemperature', 250, range(140, 500, 1)),
      ]),
      reported: first => hapReport(first, {
        Brightness: 70,
        Hue: 200,
        Saturation: 80,
        ColorTemperature: 300,
      }),
      move: [0],
      sends: [
        { type: 'Brightness', value: 51 },
      ],
    },
    {
      window: 'HAP microphone',
      component: MicrophoneManageComponent,
      accessory: speaker,
      reported: first => hapReport(first, { Volume: 70 }),
      move: [0],
      sends: [
        { type: 'Volume', value: 51 },
      ],
    },
    {
      window: 'HAP speaker',
      component: SpeakerManageComponent,
      accessory: speaker,
      reported: first => hapReport(first, { Volume: 70 }),
      move: [0],
      sends: [
        { type: 'Volume', value: 51 },
      ],
    },
    {
      window: 'HAP thermostat',
      component: ThermostatManageComponent,
      accessory: () => hap('Thermostat', [
        characteristic('CurrentTemperature', 21),
        characteristic('CurrentHeatingCoolingState', 1),
        characteristic('TargetHeatingCoolingState', 3, {
          validValues: [0, 1, 2, 3],
        }),
        characteristic('TargetTemperature', 21, range(10, 38, 0.5)),
        characteristic('HeatingThresholdTemperature', 20, range(10, 25, 0.5)),
        characteristic('CoolingThresholdTemperature', 25, range(15, 35, 0.5)),
      ]),
      reported: first => hapReport(first, {
        TargetTemperature: 23,
        HeatingThresholdTemperature: 21,
        CoolingThresholdTemperature: 26,
      }),
      // The second slider has the two limits. Its lower handle is the heating limit
      move: [1, 0],
      sends: [
        { type: 'HeatingThresholdTemperature', value: 20.5 },
      ],
    },
    {
      window: 'HAP valve',
      component: ValveManageComponent,
      accessory: () => hap('Valve', [
        characteristic('Active', 1),
        characteristic('InUse', 1),
        characteristic('SetDuration', 600, range(0, 3600, 1)),
      ]),
      reported: first => hapReport(first, { SetDuration: 900 }),
      move: [0],
      // The slider of the valve moves in steps of 15 seconds
      sends: [
        { type: 'SetDuration', value: 615 },
      ],
    },
    {
      window: 'HAP window covering (tilt)',
      component: WindowCoveringManageComponent,
      accessory: () => hap('WindowCovering', [
        characteristic('CurrentPosition', 50, percent),
        characteristic('TargetPosition', 50, percent),
        characteristic('PositionState', 2),
        characteristic('CurrentHorizontalTiltAngle', 0, range(-90, 90, 1)),
        characteristic('TargetHorizontalTiltAngle', 0, range(-90, 90, 1)),
        characteristic('CurrentVerticalTiltAngle', 0, range(-90, 90, 1)),
        characteristic('TargetVerticalTiltAngle', 0, range(-90, 90, 1)),
      ]),
      reported: first => hapReport(first, { TargetHorizontalTiltAngle: 30, TargetVerticalTiltAngle: -30 }),
      // Sliders 0 and 1 are the position. Slider 2 is the horizontal tilt
      move: [2],
      sends: [
        { type: 'TargetHorizontalTiltAngle', value: 1 },
      ],
    },
    {
      window: 'HAP window',
      component: WindowManageComponent,
      accessory: opening('Window'),
      reported: first => hapReport(first, { TargetPosition: 70 }),
      move: [0],
      sends: [
        { type: 'TargetPosition', value: 51 },
      ],
    },
    {
      window: 'Matter colour temperature light',
      component: ColorTemperatureLightManageComponent,
      accessory: () => matterService({
        deviceType: 'ColorTemperatureLight',
        clusters: {
          onOff: { onOff: true },
          levelControl: { currentLevel: 100 },
          colorControl: { colorTemperatureMireds: 250 },
        },
      }),
      // 499 mired is 2004 Kelvin. The slider rounds that to 2000 Kelvin, which is 500 mired
      reported: first => matterReport(first, {
        levelControl: { currentLevel: 150 },
        colorControl: { colorTemperatureMireds: 499 },
      }),
      // The second slider is the colour temperature, in steps of 10 Kelvin: 4000 to 4010 Kelvin is 249 mired
      move: [1],
      sends: [
        {
          cluster: 'colorControl',
          attributes: { colorTemperatureMireds: 249 },
        },
      ],
    },
    {
      window: 'Matter dimmable light',
      component: DimmableLightManageComponent,
      accessory: () => matterService({
        deviceType: 'DimmableLight',
        clusters: {
          onOff: { onOff: true },
          levelControl: { currentLevel: 100 },
        },
      }),
      reported: first => matterReport(first, {
        levelControl: { currentLevel: 150 },
      }),
      move: [0],
      sends: [
        {
          cluster: 'levelControl',
          attributes: { currentLevel: 101 },
        },
      ],
    },
    {
      window: 'Matter colour light',
      component: ExtendedColorLightManageComponent,
      accessory: () => matterService({
        deviceType: 'ExtendedColorLight',
        clusters: {
          onOff: { onOff: true },
          levelControl: { currentLevel: 100 },
          colorControl: { colorTemperatureMireds: 250, currentHue: 100, currentSaturation: 200 },
        },
      }),
      reported: first => matterReport(first, {
        levelControl: { currentLevel: 150 },
        colorControl: { colorTemperatureMireds: 300, currentHue: 120, currentSaturation: 150 },
      }),
      // The third slider is the hue. Hue and saturation are written together: the hue the user picked, with the
      // saturation the light has
      move: [2],
      sends: [
        {
          cluster: 'colorControl',
          attributes: { currentHue: 101, currentSaturation: 150 },
        },
      ],
    },
    {
      window: 'Matter fan',
      component: MatterFanManageComponent,
      accessory: () => matterService({
        deviceType: 'Fan',
        clusters: {
          fanControl: { percentSetting: 50 },
        },
      }),
      reported: first => matterReport(first, {
        fanControl: { percentSetting: 70 },
      }),
      move: [0],
      sends: [
        {
          cluster: 'fanControl',
          attributes: { percentSetting: 51 },
        },
      ],
    },
    {
      window: 'Matter thermostat',
      component: MatterThermostatManageComponent,
      accessory: () => matterService({
        deviceType: 'Thermostat',
        clusters: {
          // Mode 1 is auto: one slider with the heating and the cooling limit
          thermostat: {
            systemMode: 1,
            localTemperature: 2100,
            occupiedHeatingSetpoint: 2000,
            occupiedCoolingSetpoint: 2500,
          },
        },
      }),
      reported: first => matterReport(first, {
        thermostat: { occupiedHeatingSetpoint: 2100, occupiedCoolingSetpoint: 2600 },
      }),
      move: [0, 0],
      sends: [
        {
          cluster: 'thermostat',
          attributes: { occupiedHeatingSetpoint: 2050 },
        },
      ],
    },
    {
      window: 'Matter window covering',
      component: MatterWindowCoveringManageComponent,
      accessory: () => matterService({
        deviceType: 'WindowCovering',
        clusters: {
          // Matter counts the other way round: 2000 is 80% open
          windowCovering: {
            currentPositionLiftPercent100ths: 2000,
            targetPositionLiftPercent100ths: 2000,
            currentPositionTiltPercent100ths: 6000,
            targetPositionTiltPercent100ths: 6000,
          },
        },
      }),
      reported: first => matterReport(first, {
        windowCovering: { currentPositionLiftPercent100ths: 5000, currentPositionTiltPercent100ths: 3000 },
      }),
      move: [0],
      sends: [
        {
          cluster: 'windowCovering',
          attributes: { targetPositionLiftPercent100ths: 1900 },
        },
      ],
    },
  ]

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  describe.each(cases)('$window', ({ component, accessory, reported, move, sends }) => {
    it('does not send a reported value back', async () => {
      const first = accessory()
      await open(component, first)

      const updated = reported(first)
      await report(updated)
      await settle()

      expect(sent(first, updated)).toEqual([])
    })

    it('sends the value the user picked, when a report comes in before the command', async () => {
      const first = accessory()
      await open(component, first)

      press(...move)
      const updated = reported(first)
      await report(updated)
      await settle()

      expect(sent(first, updated)).toEqual(sends)
    })
  })

  describe('HAP light', () => {
    const bulb = (values: { on?: boolean, brightness?: number } = {}) => hap('Lightbulb', [
      characteristic('On', values.on ?? true),
      characteristic('Brightness', values.brightness ?? 50, percent),
      characteristic('ColorTemperature', 250, range(140, 500, 1)),
    ])

    it('shows the value next to the slider during a drag, and sends one command when the user lets go', async () => {
      const service = bulb()
      await open(LightbulbManageComponent, service)

      drag(0, 50, [55, 62, 70])
      // Longer than the delay before a command, with the handle still held
      await settle()

      expect(headings()[0]).toContain('70%')
      expect(sent(service)).toEqual([])

      letGo()
      await settle()

      expect(sent(service)).toEqual([
        { type: 'Brightness', value: 70 },
      ])
    })

    it('shows the colour temperature next to the slider during a drag', async () => {
      const service = bulb()
      await open(LightbulbManageComponent, service)

      // The second slider is the colour temperature: 2000 to 7143 Kelvin, and it starts at 4000 Kelvin (250 mired).
      // Half way along is 4572 Kelvin. That is 219 mired, which the text shows as 4566K
      drag(1, 39, [50])

      expect(headings()[1]).toContain('4566K')
      expect(sent(service)).toEqual([])

      letGo()
      await settle()

      expect(sent(service)).toEqual([
        { type: 'ColorTemperature', value: 219 },
      ])
    })

    it('still sends full brightness when it is switched on at 0%', async () => {
      // The window moves the slider to 100% by itself here. That does not count as a move of the slider, so the
      // window sends it
      const service = bulb({ on: false, brightness: 0 })
      await open(LightbulbManageComponent, service)

      const on: HTMLElement = fixture.nativeElement.querySelectorAll('.btn-control')[1]
      on.click()
      fixture.detectChanges()
      await settle()

      expect(sent(service)).toEqual([
        { type: 'On', value: true },
        { type: 'Brightness', value: 100 },
        // The bulb has not reported that it is on yet, so the brightness change switches it on as well
        { type: 'On', value: true },
      ])
    })
  })

  describe('HAP thermostat', () => {
    it('does not send the limit the user left alone, which the slider has rounded', async () => {
      // A thermostat that counts in Fahrenheit: 76°F is 24.44°C, and the slider shows that as 24.5°C
      const service = hap('Thermostat', [
        characteristic('CurrentTemperature', 21),
        characteristic('TargetHeatingCoolingState', 3, {
          validValues: [0, 1, 2, 3],
        }),
        characteristic('HeatingThresholdTemperature', 20, range(10, 25, 0.5)),
        characteristic('CoolingThresholdTemperature', 24.44, range(15, 35, 0.5)),
      ])
      await open(ThermostatManageComponent, service)

      press(0, 0)
      await settle()

      expect(sent(service)).toEqual([
        { type: 'HeatingThresholdTemperature', value: 20.5 },
      ])
    })
  })

  /**
   * The auto-lock time of a lock is on another service of the accessory (LockManagement), and the window holds the
   * one it was opened with. So a report does not reach this slider. What it can get wrong is rounding: the slider
   * moves in steps of 10 seconds, and a lock set to 65 seconds is shown as 70.
   */
  describe('HAP lock mechanism', () => {
    const lock = (timeout: number) => hap('LockMechanism', [
      characteristic('LockCurrentState', 1),
      characteristic('LockTargetState', 1),
    ], hapService({
      type: 'LockManagement',
      characteristics: [
        characteristic('LockManagementAutoSecurityTimeout', timeout, range(0, 3600, 1)),
      ],
    }))

    it('does not send the rounded time when the user only takes hold of the handle', async () => {
      const service = lock(65)
      await open(LockMechanismManageComponent, service)

      // Press and let go, with no move in between
      handleOf(0).dispatchEvent(new MouseEvent('mousedown', { bubbles: true, buttons: 1 }))
      document.documentElement.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      await settle()

      expect(sent(service)).toEqual([])
    })

    it('sends the time the user picked', async () => {
      const service = lock(60)
      await open(LockMechanismManageComponent, service)

      press(0)
      await settle()

      expect(sent(service)).toEqual([
        { type: 'LockManagementAutoSecurityTimeout', value: 70 },
      ])
    })
  })
})
