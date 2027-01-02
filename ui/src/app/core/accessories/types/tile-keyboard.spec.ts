/// <reference types="vite/client" />

import type { ServiceTypeX } from '@/app/core/accessories/accessories.interfaces'

import { TestBed } from '@angular/core/testing'
import { describe, expect, it, vi } from 'vitest'

import { AccessoriesService as AccessoriesServiceToken } from '@/app/core/accessories/accessories.service'
import { SwitchComponent } from '@/app/core/accessories/types/hap/switch/switch.component'
import { characteristic, hapService, makeSettings, modalServiceSpy, toastrStub } from '@/testing'
import { provideFakes, provideTestTranslate } from '@/testing/providers'

/**
 * The keys of an accessory tile.
 *
 * The long-click directive on a tile already turns an Enter key into a tap (`shortClick`), when the key is let
 * go. A tile that also handles Enter itself runs the tap twice: once as the key goes down and once as it comes
 * up. The state of the accessory can arrive from the server in between, and the second tap then undoes the first:
 * the light goes on and straight off again.
 */
describe('the keys of an accessory tile', () => {
  function createSwitch(service: ServiceTypeX) {
    TestBed.resetTestingModule()
    TestBed.configureTestingModule({
      providers: [
        provideTestTranslate(),
        provideFakes({
          modal: modalServiceSpy(),
          settings: makeSettings(),
          toastr: toastrStub(),
        }),
        {
          provide: AccessoriesServiceToken,
          useValue: {
            accessoryData: {
              subscribe: vi.fn(),
            },
          },
        },
      ],
    })
    const fixture = TestBed.createComponent(SwitchComponent)
    fixture.componentRef.setInput('service', service)
    fixture.componentRef.setInput('readyForControl', true)
    fixture.detectChanges()
    return fixture.nativeElement.querySelector('.accessory-box') as HTMLElement
  }

  /** Press a key and let it go */
  function press(tile: HTMLElement, key: string, code = key): void {
    tile.dispatchEvent(new KeyboardEvent('keydown', { key, code, bubbles: true }))
    tile.dispatchEvent(new KeyboardEvent('keyup', { key, code, bubbles: true }))
  }

  it.each([
    ['Enter', 'Enter', 'Enter'],
    ['Space', ' ', 'Space'],
  ])('taps the switch once for one press of %s', (_name, key, code) => {
    const service = hapService({
      characteristics: [
        characteristic('On', false),
      ],
    })
    const tile = createSwitch(service)

    press(tile, key, code)

    const setValue = vi.mocked(service.serviceCharacteristics[0].setValue!)
    expect(setValue.mock.calls).toEqual([
      [true],
    ])
  })

  it('has no tile that handles Enter itself as well as through the long-click directive', () => {
    // The directive is on every element with (shortClick) or (longClick), and sends Enter as a shortClick
    const templates = import.meta.glob<string>('./**/*.component.html', { query: '?raw', import: 'default', eager: true })
    // An opening tag, whose attribute values may hold a `>` (as in `pos > 0`)
    const openingTag = /<[a-z][^<>"]*(?:"[^"]*"[^<>"]*)*>/gi
    const doubled = Object.entries(templates)
      .filter(([, html]) => (html.match(openingTag) ?? []).some((tag) => {
        const tap = /\(shortClick\)="([^"]*)"/.exec(tag)?.[1]
        return tap !== undefined && tap === /\(keydown\.enter\)="([^"]*)"/.exec(tag)?.[1]
      }))
      .map(([path]) => path)

    expect(Object.keys(templates).length).toBeGreaterThan(40)
    expect(doubled).toEqual([])
  })
})
