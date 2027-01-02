/// <reference types="vite/client" />

import type { ServiceTypeX } from '@/app/core/accessories/accessories.interfaces'
import type { TileKind } from '@/app/core/accessories/types/tile-box.component'
import type { ComponentFixture } from '@angular/core/testing'

import { Component, signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AccessoriesService } from '@/app/core/accessories/accessories.service'
import { AccessoryTileComponent } from '@/app/core/accessories/accessory-tile/accessory-tile.component'
import { TileBoxComponent } from '@/app/core/accessories/types/tile-box.component'
import { LongClickDirective } from '@/app/core/directives/long-click.directive'
import { characteristic, fakeApi, hapService, makeSettings, matterService, modalServiceSpy, toastrStub } from '@/testing'
import { provideFakes, provideTestTranslate } from '@/testing/providers'

/**
 * What every accessory tile is to a screen reader and to the keyboard.
 *
 * A screen reader is a program that reads the page aloud. It needs three things from a tile: what it is (a switch,
 * a button, or only a value), its name, and its state. The shared tile box gives all three, in one place.
 *
 * ⚠️ The second block goes through **every type of accessory that the page can draw**, read from the template that
 * picks the tile. A new tile is in it from the day the page can draw it, and fails until it uses the box and is in
 * the list below.
 */

/**
 * What each tile is, by the name of its element. A tile that is not in this list fails, so the choice is made once,
 * here, and on purpose.
 */
const KINDS: Record<string, TileKind> = {
  // A tap turns it on or off
  'app-air-purifier': 'switch',
  'app-doorbell': 'switch',
  'app-fan': 'switch',
  'app-heater-cooler': 'switch',
  'app-humidifier-dehumidifier': 'switch',
  'app-lightbulb': 'switch',
  'app-microphone': 'switch',
  'app-outlet': 'switch',
  'app-robot-vacuum': 'switch',
  'app-speaker': 'switch',
  'app-switch': 'switch',
  'app-television': 'switch',
  'app-valve': 'switch',
  'app-washing-machine': 'switch',
  'app-color-temperature-light': 'switch',
  'app-dimmable-light': 'switch',
  'app-extended-color-light': 'switch',
  'app-matter-fan': 'switch',
  'app-on-off-light': 'switch',
  'app-on-off-light-switch': 'switch',
  'app-on-off-plug-in-unit': 'switch',
  'app-matter-pump': 'switch',
  'app-robotic-vacuum-cleaner': 'switch',
  'app-matter-water-valve': 'switch',

  // A tap acts, but there are more states than on and off (jammed, opening, 40% open), so the name says the state
  'app-door': 'button',
  'app-garage-door-opener': 'button',
  'app-lock-mechanism': 'button',
  'app-window': 'button',
  'app-window-covering': 'button',
  'app-matter-door-lock': 'button',
  'app-matter-window-covering': 'button',

  // A tap opens a dialog with the controls
  'app-camera': 'dialog',
  'app-filter-maintenance': 'dialog',
  'app-security-system': 'dialog',
  'app-thermostat': 'dialog',
  'app-matter-thermostat': 'dialog',

  // It only shows a value. (The two air quality tiles open a dialog when the sensor has more readings to show.)
  'app-access-code': 'info',
  'app-air-quality-sensor': 'info',
  'app-battery': 'info',
  'app-carbon-dioxide-sensor': 'info',
  'app-carbon-monoxide-sensor': 'info',
  'app-contact-sensor': 'info',
  'app-humidity-sensor': 'info',
  'app-irrigation-system': 'info',
  'app-leak-sensor': 'info',
  'app-light-sensor': 'info',
  'app-motion-sensor': 'info',
  'app-occupancy-sensor': 'info',
  'app-smoke-sensor': 'info',
  'app-stateless-programmable-switch': 'info',
  'app-temperature-sensor': 'info',
  'app-unknown': 'info',
  'app-matter-air-quality-sensor': 'info',
  'app-matter-contact-sensor': 'info',
  'app-matter-generic-switch': 'info',
  'app-matter-humidity-sensor': 'info',
  'app-matter-light-sensor': 'info',
  'app-matter-occupancy-sensor': 'info',
  'app-matter-smoke-co-alarm': 'info',
  'app-matter-temperature-sensor': 'info',
  'app-matter-unknown': 'info',
  'app-matter-water-leak-detector': 'info',
}

/** The name of the accessory in every tile of this spec */
const NAME = 'Hallway'

/** An opening tag, whose attribute values may hold a `>` (as in `pos > 0`) */
const OPENING_TAG = /<[a-z][^<>"]*(?:"[^"]*"[^<>"]*)*>/gi

/** What a screen reader finds in an element: its text, without the parts that are hidden from it */
function heard(element: Element): string {
  const texts: string[] = []
  const read = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      texts.push(node.textContent ?? '')
    } else if (node instanceof Element && node.getAttribute('aria-hidden') !== 'true') {
      node.childNodes.forEach(read)
    }
  }
  read(element)
  return texts.join(' ').replace(/\s+/g, ' ').trim()
}

/** Press a key and let it go. Returns whether the page was stopped from acting on the key itself (as in scrolling). */
function press(tile: HTMLElement, key: string, code = key): boolean {
  const down = new KeyboardEvent('keydown', {
    key,
    code,
    bubbles: true,
    cancelable: true,
  })
  tile.dispatchEvent(down)
  tile.dispatchEvent(new KeyboardEvent('keyup', {
    key,
    code,
    bubbles: true,
    cancelable: true,
  }))
  return down.defaultPrevented
}

describe('the shared box of an accessory tile', () => {
  @Component({
    selector: 'app-tile-box-host',
    imports: [TileBoxComponent, LongClickDirective],
    templateUrl: './tile-box.spec.html',
  })
  class HostComponent {
    public readonly kind = signal<TileKind>('switch')
    public readonly on = signal(false)
    public readonly type = signal('Lightbulb')
    public readonly state = signal<string | null | undefined>(undefined)
    public readonly name = signal('Kitchen')
    public readonly shown = signal('Off')
    public readonly taps = signal(0)
  }

  let fixture: ComponentFixture<HostComponent>
  let host: HostComponent
  let box: HTMLElement

  /** Draw the tile again after a change, as Angular does in the app */
  function draw(): void {
    fixture.detectChanges()
  }

  beforeEach(() => {
    TestBed.resetTestingModule()
    TestBed.configureTestingModule({
      imports: [HostComponent],
    })
    fixture = TestBed.createComponent(HostComponent)
    host = fixture.componentInstance
    fixture.detectChanges()
    box = fixture.nativeElement.querySelector('.accessory-box')
  })

  it('names a switch with the name, the type and the state that the tile shows', () => {
    expect(box.getAttribute('role')).toBe('switch')
    expect(box.getAttribute('tabindex')).toBe('0')
    expect(box.getAttribute('aria-checked')).toBe('false')
    expect(box.getAttribute('aria-label')).toBe('Kitchen, Lightbulb, Off')
    expect(box.hasAttribute('aria-haspopup')).toBe(false)
  })

  it('follows the tile when what it shows changes', () => {
    host.on.set(true)
    host.shown.set('50%')
    draw()

    expect(box.getAttribute('aria-checked')).toBe('true')
    expect(box.getAttribute('aria-label')).toBe('Kitchen, Lightbulb, 50%')
  })

  it('says the new line aloud when the state changes, and says each thing once', () => {
    const status = box.querySelector('[role="status"]')!
    expect(status.getAttribute('aria-live')).toBe('polite')
    expect(status.textContent).toBe('Kitchen, Lightbulb, Off')

    host.shown.set('On')
    draw()

    expect(status.textContent).toBe('Kitchen, Lightbulb, On')
    expect(heard(box)).toBe('Kitchen, Lightbulb, On')
  })

  it('is a button with no on or off for a tile with more states', () => {
    host.kind.set('button')
    host.type.set('Lock')
    host.shown.set('Jammed')
    draw()

    expect(box.getAttribute('role')).toBe('button')
    expect(box.hasAttribute('aria-checked')).toBe(false)
    expect(box.hasAttribute('aria-haspopup')).toBe(false)
    expect(box.getAttribute('aria-label')).toBe('Kitchen, Lock, Jammed')
  })

  it('says that a tap opens a dialog', () => {
    host.kind.set('dialog')
    draw()

    expect(box.getAttribute('role')).toBe('button')
    expect(box.getAttribute('aria-haspopup')).toBe('dialog')
  })

  it('is not a control when the tile only shows a value', () => {
    host.kind.set('info')
    host.type.set('Temperature Sensor')
    host.shown.set('21°C')
    draw()

    // Nothing to press, so the keyboard does not stop on it
    expect(box.hasAttribute('role')).toBe(false)
    expect(box.hasAttribute('tabindex')).toBe(false)
    expect(box.hasAttribute('aria-label')).toBe(false)
    expect(box.hasAttribute('aria-checked')).toBe(false)
    // But the value is still there to be read
    expect(heard(box)).toBe('Kitchen, Temperature Sensor, 21°C')
  })

  it('leaves the type out of a name that already holds it', () => {
    host.name.set('Kitchen lightbulb')
    draw()

    expect(box.getAttribute('aria-label')).toBe('Kitchen lightbulb, Off')
  })

  it('leaves out a state that only repeats the type', () => {
    // A tile with no state to show puts its type on the second line
    host.shown.set('Lightbulb')
    draw()

    expect(box.getAttribute('aria-label')).toBe('Kitchen, Lightbulb')
  })

  it('uses the state that the tile gives in place of the one it shows', () => {
    host.shown.set('04:59')
    host.state.set('Running')
    draw()

    expect(box.getAttribute('aria-label')).toBe('Kitchen, Lightbulb, Running')

    // An empty text is "no state", not "read it from the tile"
    host.state.set('')
    draw()

    expect(box.getAttribute('aria-label')).toBe('Kitchen, Lightbulb')
  })

  it('says the text of a label without its dots', () => {
    host.shown.set('Opening...')
    draw()
    expect(box.getAttribute('aria-label')).toBe('Kitchen, Lightbulb, Opening')

    host.shown.set('On · 12W')
    draw()
    expect(box.getAttribute('aria-label')).toBe('Kitchen, Lightbulb, On, 12W')
  })

  it('has a name when the accessory has none', () => {
    host.name.set('')
    draw()

    expect(box.getAttribute('aria-label')).toBe('Lightbulb, Off')
  })

  it.each([
    ['Space', ' ', 'Space'],
    ['Enter', 'Enter', 'Enter'],
  ])('taps once for one press of %s', (_name, key, code) => {
    press(box, key, code)

    expect(host.taps()).toBe(1)
  })

  it('does not let Space scroll the page', () => {
    expect(press(box, ' ', 'Space')).toBe(true)
  })

  it('taps once while Space is held down', () => {
    box.dispatchEvent(new KeyboardEvent('keydown', {
      key: ' ',
      code: 'Space',
      bubbles: true,
      cancelable: true,
    }))
    box.dispatchEvent(new KeyboardEvent('keydown', {
      key: ' ',
      code: 'Space',
      bubbles: true,
      cancelable: true,
      repeat: true,
    }))
    box.dispatchEvent(new KeyboardEvent('keydown', {
      key: ' ',
      code: 'Space',
      bubbles: true,
      cancelable: true,
      repeat: true,
    }))

    // A held key repeats, which would turn a light on, off and on again
    expect(host.taps()).toBe(1)
  })
})

describe('every accessory tile', () => {
  const templates = import.meta.glob<string>('./{hap,matter}/*/*.component.html', { query: '?raw', import: 'default', eager: true })
  const [wrapper] = Object.values(import.meta.glob<string>('../accessory-tile/accessory-tile.component.html', { query: '?raw', import: 'default', eager: true }))

  /** `./hap/lightbulb/lightbulb.component.html` is the tile `hap/lightbulb`. A dialog or a part of a tile is not a tile. */
  function tileId(path: string): string | undefined {
    const [id, folder, file] = /^\.\/((?:hap|matter)\/([^/]+))\/([^/]+)\.component\.html$/.exec(path)?.slice(1) ?? []
    return file !== undefined && file === folder
      ? id
      : undefined
  }

  /**
   * Every type of accessory that the page can draw, read from the template that picks the tile: the Matter types
   * come first in it, then the HAP types. `Other` stands for a type with no tile of its own.
   */
  const hapStart = wrapper.indexOf('@switch (service().customType || service().type || service().deviceType)')
  const cases = [
    ...Array.from(wrapper.slice(0, hapStart).matchAll(/@case \('(\w+)'\)/g), match => ({ protocol: 'matter', type: match[1] })),
    { protocol: 'matter', type: 'Other' },
    ...Array.from(wrapper.slice(hapStart).matchAll(/@case \('(\w+)'\)/g), match => ({ protocol: 'hap', type: match[1] })),
    { protocol: 'hap', type: 'Other' },
  ]

  let fixture: ComponentFixture<AccessoryTileComponent> | undefined

  /** Draw the tile of one type, for an accessory called "Hallway", on a bridge that is ready for control */
  function create(protocol: string, type: string): { box: HTMLElement, tag: string, tile: { onClick?: () => void, onLongClick?: () => void } } {
    const service: ServiceTypeX = protocol === 'matter'
      ? matterService({ serviceName: NAME, deviceType: type })
      : hapService({
          serviceName: NAME,
          type,
          characteristics: [
            characteristic('On', false),
          ],
        })

    TestBed.resetTestingModule()
    TestBed.configureTestingModule({
      imports: [AccessoryTileComponent],
      providers: [
        provideTestTranslate(),
        provideFakes({
          api: fakeApi(),
          modal: modalServiceSpy(),
          settings: makeSettings(),
          toastr: toastrStub(),
        }),
        {
          provide: AccessoriesService,
          useValue: {
            hapReadyForControl: true,
            matterReadyForControl: true,
            showAccessoryInformation: vi.fn(),
            lowBatteryIds: signal(new Set<string>()),
            accessoryData: {
              subscribe: vi.fn(),
            },
          },
        },
      ],
    })
    fixture = TestBed.createComponent(AccessoryTileComponent)
    fixture.componentRef.setInput('service', service)
    fixture.detectChanges()

    const box = fixture.nativeElement.querySelector('.accessory-box') as HTMLElement
    const host = box.parentElement!
    return {
      box,
      tag: host.tagName.toLowerCase(),
      tile: fixture.debugElement.query(element => element.nativeElement === host).componentInstance,
    }
  }

  beforeEach(() => {
    // jsdom has no innerText, which some tiles bind to: Angular refuses a property that the element does not have
    Object.defineProperty(HTMLElement.prototype, 'innerText', {
      configurable: true,
      get(this: HTMLElement) {
        return this.textContent
      },
      set(this: HTMLElement, text: string) {
        this.textContent = text
      },
    })
    // The camera tile waits to be on screen before it loads a picture
    vi.stubGlobal('IntersectionObserver', class {
      observe() {}
      disconnect() {}
    })
  })

  afterEach(() => {
    fixture?.destroy()
    fixture = undefined
    vi.unstubAllGlobals()
    Reflect.deleteProperty(HTMLElement.prototype, 'innerText')
  })

  it('finds every type that the page can draw, and each tile is in the list of what it is', () => {
    expect(cases.length).toBeGreaterThan(70)

    const drawn = new Set(cases.map(({ protocol, type }) => create(protocol, type).tag))
    expect([...drawn].sort()).toEqual(Object.keys(KINDS).sort())

    // No tile file is left out: each one is drawn for at least one type
    expect(Object.keys(templates).filter(path => tileId(path) !== undefined)).toHaveLength(drawn.size)
  })

  it('leaves its role, name and state to the shared box', () => {
    // A tile with its own copy of one of these can say something else than the box does
    const own = /\s(?:role|tabindex|aria-label|aria-checked|aria-haspopup|\[attr\.(?:role|tabindex|aria-[a-z]+)\])=/
    const wrong = Object.entries(templates)
      .filter(([path]) => tileId(path) !== undefined)
      .filter(([, html]) => {
        const boxes = (html.match(OPENING_TAG) ?? []).filter(tag => /class="accessory-box[ "]/.test(tag))
        return boxes.length !== 1 || !/\sappTileBox\s/.test(boxes[0]) || own.test(boxes[0])
      })
      .map(([path]) => tileId(path))

    expect(wrong).toEqual([])
  })

  describe.each(cases)('the tile of a $protocol $type', ({ protocol, type }) => {
    it('has a name that starts with the name of the accessory, and says it once', () => {
      const { box } = create(protocol, type)
      const line = box.querySelector('[role="status"]')?.textContent ?? ''

      // The name, then at least the type: "Hallway, Lightbulb"
      const parts = line.split(', ')
      expect(parts[0]).toBe(NAME)
      expect(parts.length).toBeGreaterThan(1)
      expect(parts.every(part => part.trim() !== '')).toBe(true)
      expect(new Set(parts).size).toBe(parts.length)

      // All else in the tile is hidden from a screen reader, or it would read the name and the state twice
      expect(heard(box)).toBe(line)
    })

    it('is the kind of control that fits it', () => {
      const { box, tag } = create(protocol, type)
      const kind = KINDS[tag]
      const line = box.querySelector('[role="status"]')?.textContent ?? ''

      expect(kind).toBeDefined()
      expect({
        'role': box.getAttribute('role'),
        'tabindex': box.getAttribute('tabindex'),
        'aria-label': box.getAttribute('aria-label'),
        'aria-checked': box.getAttribute('aria-checked'),
        'aria-haspopup': box.getAttribute('aria-haspopup'),
      }).toEqual(kind === 'info'
        // Nothing to press, so it is not a control and the keyboard does not stop on it
        ? {
            'role': null,
            'tabindex': null,
            'aria-label': null,
            'aria-checked': null,
            'aria-haspopup': null,
          }
        : {
            'role': kind === 'switch'
              ? 'switch'
              : 'button',
            'tabindex': '0',
            'aria-label': line,
            'aria-checked': kind === 'switch'
              ? 'false'
              : null,
            'aria-haspopup': kind === 'dialog'
              ? 'dialog'
              : null,
          })
    })

    it.each([
      ['Space', ' ', 'Space'],
      ['Enter', 'Enter', 'Enter'],
    ])('acts once for one press of %s, when it is a control', (_name, key, code) => {
      const { box, tag, tile } = create(protocol, type)
      const control = KINDS[tag] !== 'info'
      const taps = (['onClick', 'onLongClick'] as const)
        .filter(name => typeof tile[name] === 'function')
        .map(name => vi.spyOn(tile as Required<typeof tile>, name).mockImplementation(() => {}))

      const stopped = press(box, key, code)

      expect(taps.reduce((count, tap) => count + tap.mock.calls.length, 0)).toBe(control ? 1 : 0)
      // Space must not scroll the page as well. (A tile that is not a control cannot have the focus, so no key reaches it.)
      expect(stopped || !control || key !== ' ').toBe(true)
    })
  })
})
