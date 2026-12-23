import { NO_ERRORS_SCHEMA } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { describe, expect, it } from 'vitest'

import { OutletComponent } from '@/app/core/accessories/types/hap/outlet/outlet.component'
import { OnOffPlugInUnitComponent } from '@/app/core/accessories/types/matter/on-off-plug-in-unit/on-off-plug-in-unit.component'
import { outletDesignFor } from '@/app/core/accessories/types/outlet-holes/outlet-design'
import { hapService, makeSettings, matterService } from '@/testing'
import { provideFakes, provideTestTranslate } from '@/testing/providers'

describe('the outlet designs', () => {
  it.each([
    ['en-GB', 'uk'],
    ['en-IE', 'uk'],
    ['ga-IE', 'uk'],
    ['en-AU', 'australia'],
    ['en-NZ', 'australia'],
    ['en-US', 'us'],
    ['fr-CA', 'us'],
    ['es-MX', 'us'],
    ['ja-JP', 'japan'],
    ['de-DE', 'europe'],
    ['fr-FR', 'europe'],
    ['en-IN', 'india'],
    ['en-ZA', 'india'],
    ['pt-BR', 'brazil'],
    ['de-CH', 'brazil'],
    ['zh-Hans-CN', 'australia'],
  ])('uses the country in %s (%s)', (lang, design) => {
    expect(outletDesignFor(lang)).toBe(design)
  })

  it.each([
    ['en', 'us'],
    ['de', 'europe'],
    ['ja', 'japan'],
  ])('uses the main country of %s, which names no country (%s)', (lang, design) => {
    expect(outletDesignFor(lang)).toBe(design)
  })

  it.each([
    ['a region that is not a country', 'es-419'],
    ['a country with no design', 'en-AQ'],
    ['a language that is not valid', 'not_a_language'],
    ['an empty language', ''],
    ['no language', undefined],
  ])('falls back to the generic design for %s', (_name, lang) => {
    expect(outletDesignFor(lang)).toBe('generic')
  })
})

describe('the outlet tiles', () => {
  function holesIn(type: any, service: unknown, browserLang: string): Element | null {
    TestBed.configureTestingModule({
      imports: [type],
      providers: [
        provideTestTranslate(),
        provideFakes({
          settings: makeSettings({ browserLang }),
        }),
      ],
    })

    // jsdom has no innerText, which the matter tile binds to
    TestBed.overrideComponent(type, {
      add: {
        schemas: [NO_ERRORS_SCHEMA],
      },
    })

    const fixture = TestBed.createComponent(type)
    fixture.componentRef.setInput('service', service)
    fixture.detectChanges()
    return fixture.nativeElement.querySelector('svg > g[data-design]')
  }

  const tiles: [string, any, () => unknown][] = [
    [
      'homekit',
      OutletComponent,
      () => hapService({ type: 'Outlet' }),
    ],
    [
      'matter',
      OnOffPlugInUnitComponent,
      () => matterService(),
    ],
  ]

  describe.each(tiles)('%s', (_name, type, service) => {
    it.each([
      ['en-GB', 'uk', 3],
      ['en-AU', 'australia', 3],
      ['en-US', 'us', 3],
      ['ja-JP', 'japan', 2],
      ['de-DE', 'europe', 4],
      ['en-IN', 'india', 3],
      ['pt-BR', 'brazil', 3],
      ['es-419', 'generic', 3],
    ])('draws the holes for %s', (lang, design, shapes) => {
      const holes = holesIn(type, service(), lang)

      expect(holes?.getAttribute('data-design')).toBe(design)
      expect(holes?.children).toHaveLength(shapes)
      // Anything outside the svg namespace is in the page but never drawn
      expect([...holes!.children].every(shape => shape instanceof SVGElement)).toBe(true)
    })
  })
})
