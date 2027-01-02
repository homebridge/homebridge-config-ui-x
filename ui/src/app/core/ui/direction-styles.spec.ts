/// <reference types="vite/client" />
import rtlcss from 'rtlcss'
import { compileString } from 'sass'
import { describe, expect, it } from 'vitest'

/**
 * What must not turn around with the page, in a right-to-left language (Hebrew).
 *
 * The build makes a copy of the global styles in which RTLCSS swaps every left and right. These tests run the same
 * tool on the style files, so they show what a Hebrew page really gets.
 *
 * ⚠️ **A log, a terminal, JSON, a path or a command is left to right in every language.** Laid out from the right,
 * `/var/lib/homebridge` is shown as `var/lib/homebridge/` and `-D` as `D-`.
 *
 * ⚠️ **A name that somebody typed has the direction of its own language**, whatever the page is in. The templates
 * say so with `dir="auto"`. A left-to-right page must not change by it, so there the styles keep the fixed
 * direction, and only the right-to-left copy lets it go.
 */

// ⚠️ A style file loads as empty text in a spec unless it is in `css.include` of `ui/vitest-base.config.ts`
const sources = import.meta.glob<string>('/src/scss/{base/rtl,base/checkbox,components/accessories,components/markdown}.scss', {
  query: '?raw',
  import: 'default',
  eager: true,
})

const templates = import.meta.glob<string>('/src/app/**/*.html', {
  query: '?raw',
  import: 'default',
  eager: true,
})

/**
 * A global style file as a left-to-right page and as a right-to-left page get it. RTLCSS is the tool that
 * `ui/rtl-styles.postcss.cjs` runs in the build.
 */
function bothWays(file: string): { ltr: string, rtl: string } {
  const css = compileString(sources[`/src/scss/${file}`]).css
  // An empty file would pass every "is not set" check below without looking at anything
  expect(css.length).toBeGreaterThan(100)
  return {
    ltr: css,
    rtl: rtlcss.process(css),
  }
}

/**
 * What a style file says for one property of one selector, over all its rules; the last one wins. The style
 * compiler writes plain rules without nesting, so they are read here as text.
 */
function value(css: string, selector: string, property: string): string {
  let found = ''
  for (const [, selectors, block] of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selectors.split(',').map(part => part.trim()).includes(selector)) {
      continue
    }
    for (const declaration of block.split(';')) {
      const colon = declaration.indexOf(':')
      if (colon !== -1 && declaration.slice(0, colon).trim() === property) {
        found = declaration.slice(colon + 1).trim()
      }
    }
  }
  return found
}

describe('the styles of a right-to-left page', () => {
  describe('what stays left to right', () => {
    it.each([
      '.xterm',
      '.log-view-scroller',
      'ngx-monaco-editor',
      'ngx-monaco-diff-editor',
      'pre',
      'code',
      '.font-monospace',
    ])('keeps %s left to right', (selector) => {
      const { rtl } = bothWays('base/rtl.scss')

      expect(value(rtl, selector, 'direction')).toBe('ltr')
    })

    it.each([
      '.xterm',
      '.log-view-scroller',
      'ngx-monaco-editor',
      'pre',
    ])('keeps the lines of %s starting at the left', (selector) => {
      // ⚠️ This file is part of the mirrored copy, and the tool would turn this "left" into "right" like any other
      const { rtl } = bothWays('base/rtl.scss')

      expect(value(rtl, selector, 'text-align')).toBe('left')
    })

    it('keeps the tick of a check box a tick', () => {
      // The tick is two sides of a box, turned 45 degrees. With the sides swapped and the turn the other way round
      // it is a mirrored tick, which no language uses
      const { ltr, rtl } = bothWays('base/checkbox.scss')
      const tick = '.hb-uix-switch .hb-uix-slider:after'

      for (const property of ['left', 'border-width', 'transform']) {
        expect(value(rtl, tick, property)).toBe(value(ltr, tick, property))
      }
      expect(value(ltr, tick, 'transform')).toBe('rotate(45deg)')
    })
  })

  describe('text with a direction of its own', () => {
    it('lets the name of an accessory follow its own language, in a right-to-left page only', () => {
      const { ltr, rtl } = bothWays('components/accessories.scss')

      // As it always was, whatever `dir="auto"` finds in the name
      expect(value(ltr, '.accessory-label', 'direction')).toBe('ltr')
      expect(value(rtl, '.accessory-label', 'direction')).toBe('')
    })

    it('lets text from a plugin follow its own language, in a right-to-left page only', () => {
      const { ltr, rtl } = bothWays('components/markdown.scss')

      expect(value(ltr, '.plugin-md', 'direction')).toBe('ltr')
      expect(value(ltr, '.plugin-md', 'text-align')).toBe('left')
      expect(value(rtl, '.plugin-md', 'direction')).toBe('')
    })

    it('marks the name on every accessory tile', () => {
      const names = Object.entries(templates)
        .filter(([path]) => path.includes('/core/accessories/types/'))
        .flatMap(([path, html]) => (html.match(/<div class="accessory-label mt-auto"[^>]*>/g) ?? []).map(tag => ({ path, tag })))

      // Every kind of tile has one
      expect(names.length).toBeGreaterThan(50)
      expect(names.filter(({ tag }) => !tag.includes('dir="auto"')).map(({ path }) => path)).toEqual([])
    })

    it('marks every text that comes from a plugin or from release notes', () => {
      const blocks = Object.entries(templates)
        .flatMap(([path, html]) => (html.match(/<markdown\b[^>]*>/g) ?? []).map(tag => ({ path, tag })))

      expect(blocks.length).toBeGreaterThan(5)
      expect(blocks.filter(({ tag }) => !tag.includes('dir="auto"')).map(({ path }) => path)).toEqual([])
    })

    it('keeps the name of a package left to right on its card', () => {
      // "@scope/name" in a right-to-left line is shown as "scope/name@"
      const card = templates['/src/app/modules/plugins/plugin-card/plugin-card.component.html']

      expect(card).toMatch(/<span class="grey-text" dir="ltr" aria-hidden="true">\{\{ plugin\(\)\.name \}\}<\/span>/)
    })
  })
})
