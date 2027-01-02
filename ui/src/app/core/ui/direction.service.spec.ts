import { TestBed } from '@angular/core/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DirectionService, RTL_STYLES_MARK } from '@/app/core/ui/direction.service'

/**
 * Laying the page out from right to left, for Hebrew.
 *
 * ⚠️ **The two copies of the styles must never apply together, and the page must never be without one.** The
 * mirrored copy swaps every left and right of the normal one. With both on, half of each rule is undone and the
 * page is neither. With the normal one switched off before the mirrored one has arrived, the page is bare.
 *
 * ⚠️ **A left-to-right page must be exactly the page it always was**: the normal styles, and no `dir` attribute
 * at all. Every other language depends on that.
 */
describe('directionService', () => {
  let service: DirectionService
  let main: HTMLLinkElement
  let consoleError: ReturnType<typeof vi.spyOn>

  /** The `<link>` of the main styles, as the build writes it into index.html. */
  function addMainStyles(href = 'styles-T2SZEQ47.css'): HTMLLinkElement {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.setAttribute('href', href)
    document.head.appendChild(link)
    return link
  }

  function mirrored(): HTMLLinkElement | null {
    return document.head.querySelector<HTMLLinkElement>(`link[${RTL_STYLES_MARK}]`)
  }

  /** jsdom fetches no style files, so say by hand that the file arrived (or did not). */
  function arrive(link: HTMLLinkElement, how: 'load' | 'error' = 'load'): void {
    link.dispatchEvent(new Event(how))
  }

  beforeEach(() => {
    TestBed.resetTestingModule()
    TestBed.configureTestingModule({})
    service = TestBed.inject(DirectionService)
    main = addMainStyles()
    consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    document.head.querySelectorAll('link[rel="stylesheet"]').forEach(link => link.remove())
    document.documentElement.removeAttribute('dir')
    consoleError.mockRestore()
  })

  describe('turning the page right to left', () => {
    it('fetches the mirrored copy from next to the main styles', () => {
      service.set(true)

      // Relative to the main file, not to the page: the UI may be served from a sub-path, and the page may be
      // any route deep
      expect(mirrored()!.href).toBe(new URL('styles.rtl.css', main.href).href)
    })

    it('finds it next to the main styles of a UI behind a path', () => {
      main.remove()
      main = addMainStyles('/homebridge/styles-ABC123.css')

      service.set(true)

      expect(new URL(mirrored()!.href).pathname).toBe('/homebridge/styles.rtl.css')
    })

    it('puts it directly after the main styles', () => {
      // The styles of the components are added below, and must keep winning over the global ones
      const later = addMainStyles('other.css')

      service.set(true)

      expect(main.nextElementSibling).toBe(mirrored())
      expect(mirrored()!.nextElementSibling).toBe(later)
    })

    it('leaves the page as it is until the mirrored copy has arrived', () => {
      service.set(true)

      expect(main.disabled).toBeFalsy()
      expect(document.documentElement.hasAttribute('dir')).toBe(false)
      expect(service.rtl()).toBe(false)
    })

    it('swaps the styles and turns the page once it has arrived', () => {
      service.set(true)
      arrive(mirrored()!)

      expect(main.disabled).toBe(true)
      expect(document.documentElement.dir).toBe('rtl')
      expect(service.rtl()).toBe(true)
    })

    it('fetches it once, however often the language is set', () => {
      service.set(true)
      service.set(true)

      expect(document.head.querySelectorAll(`link[${RTL_STYLES_MARK}]`)).toHaveLength(1)
    })

    it('sends the same credentials as for the main styles', () => {
      // Behind a login proxy the file is refused without them
      main.crossOrigin = 'use-credentials'

      service.set(true)

      expect(mirrored()!.crossOrigin).toBe('use-credentials')
    })

    it('finds the main styles of the dev server too', () => {
      main.remove()
      main = addMainStyles('styles.css')

      service.set(true)

      expect(mirrored()).not.toBeNull()
    })

    it('does not take another style file for the main one', () => {
      main.remove()
      addMainStyles('mystyles-ABC123.css')
      addMainStyles('styles.rtl.css')

      service.set(true)

      expect(mirrored()).toBeNull()
    })
  })

  describe('when the mirrored copy cannot be used', () => {
    it('stays left to right when the file does not load', () => {
      // Hebrew text with left-to-right margins is still the page as it was. A page with no styles is not
      service.set(true)
      arrive(mirrored()!, 'error')

      expect(mirrored()).toBeNull()
      expect(main.disabled).toBeFalsy()
      expect(document.documentElement.hasAttribute('dir')).toBe(false)
      expect(service.rtl()).toBe(false)
    })

    it('tries again the next time the language is set', () => {
      service.set(true)
      arrive(mirrored()!, 'error')

      service.set(true)
      arrive(mirrored()!)

      expect(document.documentElement.dir).toBe('rtl')
    })

    it('stays left to right when there are no main styles to mirror', () => {
      main.remove()

      service.set(true)

      expect(mirrored()).toBeNull()
      expect(document.documentElement.hasAttribute('dir')).toBe(false)
    })
  })

  describe('turning the page back', () => {
    it('puts back the page of every left-to-right language', () => {
      service.set(true)
      arrive(mirrored()!)

      service.set(false)

      expect(main.disabled).toBe(false)
      expect(mirrored()).toBeNull()
      // No `dir="ltr"` either: the page had none before
      expect(document.documentElement.hasAttribute('dir')).toBe(false)
      expect(service.rtl()).toBe(false)
    })

    it('ignores a mirrored copy that arrives after the language changed back', () => {
      service.set(true)
      const late = mirrored()!
      service.set(false)

      arrive(late)

      expect(main.disabled).toBeFalsy()
      expect(document.documentElement.hasAttribute('dir')).toBe(false)
      expect(service.rtl()).toBe(false)
    })

    it('changes nothing on a page that was never turned', () => {
      service.set(false)

      expect(main.disabled).toBeFalsy()
      expect(document.head.querySelectorAll('link[rel="stylesheet"]')).toHaveLength(1)
      expect(document.documentElement.hasAttribute('dir')).toBe(false)
    })
  })
})
