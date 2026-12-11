/// <reference types="vite/client" />
import { compileString } from 'sass'
import { afterEach, describe, expect, it } from 'vitest'

/**
 * The widget title-bar toolbar (the update-all arrow, the logs search icons)
 * moves left only to make room for the widget settings icon, which shows only
 * while Manage Layout is on. The test browser ignores screen-size rules, so
 * this walks every rule in the real style file, screen-size rules included,
 * and checks none of them moves a toolbar that has no settings icon beside it.
 */
const source = Object.values(
  import.meta.glob<string>('/src/scss/components/widget-toolbar.scss', { query: '?raw', import: 'default', eager: true }),
)[0]

function rightOffsets(el: Element, rules: CSSRuleList, where = 'every screen size'): string[] {
  const found: string[] = []
  for (const rule of Array.from(rules)) {
    if (rule instanceof CSSMediaRule) {
      found.push(...rightOffsets(el, rule.cssRules, rule.media.mediaText))
    } else if (rule instanceof CSSStyleRule && rule.style.right && el.matches(rule.selectorText)) {
      found.push(`${where}: ${rule.style.right}`)
    }
  }
  return found
}

describe('widget toolbar position', () => {
  let style: HTMLStyleElement

  afterEach(() => {
    style?.remove()
    document.body.innerHTML = ''
  })

  function offsetsFor(className: string): string[] {
    style = document.createElement('style')
    style.textContent = compileString(source).css
    document.head.appendChild(style)
    const toolbar = document.createElement('div')
    toolbar.className = className
    document.body.appendChild(toolbar)
    return rightOffsets(toolbar, style.sheet!.cssRules)
  }

  it('keeps the toolbar at the right edge on every screen size when Manage Layout is off', () => {
    expect(offsetsFor('widget-toolbar')).toEqual(['every screen size: 2px'])
  })

  it('moves the toolbar left to make room for the settings icon when Manage Layout is on', () => {
    expect(offsetsFor('widget-toolbar with-gear')).toEqual(['every screen size: 2px', 'every screen size: 42px'])
  })
})
