/// <reference types="vite/client" />
import { compileString } from 'sass'
import { afterEach, describe, expect, it } from 'vitest'

/**
 * The menu button (three lines) in a tile's top right corner comes before the
 * tile itself in the page. A tile box that is positioned, as the camera tile is
 * for its snapshot, is drawn over an earlier button that has no z-index, which
 * hid the button on every camera tile. The test browser does no layout, so this
 * reads the layer order from the real style files instead.
 */
const sources = import.meta.glob<string>(
  ['/src/scss/components/accessories.scss', '/src/app/core/accessories/types/hap/camera/camera.component.scss'],
  { query: '?raw', import: 'default', eager: true },
)

function source(path: string): string {
  return sources[path]
}

function declared(el: Element, rules: CSSRuleList, property: string): string[] {
  const found: string[] = []
  for (const rule of Array.from(rules)) {
    if (rule instanceof CSSMediaRule) {
      found.push(...declared(el, rule.cssRules, property))
    } else if (rule instanceof CSSStyleRule && rule.style.getPropertyValue(property) && el.matches(rule.selectorText)) {
      found.push(rule.style.getPropertyValue(property))
    }
  }
  return found
}

describe('accessory tile menu button layer', () => {
  let style: HTMLStyleElement

  afterEach(() => {
    style?.remove()
    document.body.innerHTML = ''
  })

  it('is drawn above a camera tile without a snapshot', () => {
    style = document.createElement('style')
    style.textContent = [
      compileString(source('/src/scss/components/accessories.scss')).css,
      compileString(source('/src/app/core/accessories/types/hap/camera/camera.component.scss')).css,
    ].join('\n')
    document.head.appendChild(style)
    document.body.innerHTML = `
      <div class="accessory-item">
        <button class="manage-accessory-button"></button>
        <app-camera><div class="accessory-box"></div></app-camera>
      </div>`
    const rules = style.sheet!.cssRules
    const button = document.querySelector('.manage-accessory-button')!
    const box = document.querySelector('.accessory-box')!

    // The camera box is positioned, so it would cover an earlier, unlifted button
    expect(declared(box, rules, 'position')).toContain('relative')
    expect(declared(box, rules, 'z-index')).toEqual([])
    expect(declared(button, rules, 'z-index').map(Number).some(z => z > 0)).toBe(true)
  })

  it('looks the same on a camera tile with a snapshot as on any other tile', () => {
    style = document.createElement('style')
    style.textContent = compileString(source('/src/scss/components/accessories.scss')).css
    document.head.appendChild(style)
    document.body.innerHTML = `
      <div class="accessory-item" id="plain">
        <button class="manage-accessory-button accessory-low-battery-indicator"><i class="accessory-low-battery-icon"></i></button>
        <app-switch><div class="accessory-box"></div></app-switch>
      </div>
      <div class="accessory-item" id="snapshot">
        <button class="manage-accessory-button accessory-low-battery-indicator"><i class="accessory-low-battery-icon"></i></button>
        <app-camera><div class="accessory-box on-snapshot"></div></app-camera>
      </div>`
    const rules = style.sheet!.cssRules
    const properties = [
      'opacity',
      'background',
      'background-color',
      'border-radius',
      'color',
      'text-shadow',
      'z-index',
    ]
    const look = (tile: string) => properties.map(property => [
      declared(document.querySelector(`#${tile} button`)!, rules, property),
      declared(document.querySelector(`#${tile} i`)!, rules, property),
    ])

    // A camera-only rule here once drew the button on a dark circle, and its
    // white icon colour stopped the icons turning purple on hover
    expect(look('snapshot')).toEqual(look('plain'))
  })

  it('leaves each corner icon its full width, so a wide one does not reach the tile edge', () => {
    style = document.createElement('style')
    style.textContent = compileString(source('/src/scss/components/accessories.scss')).css
    document.head.appendChild(style)
    document.body.innerHTML = `
      <div class="accessory-item">
        <button class="manage-accessory-button accessory-low-battery-indicator">
          <span class="accessory-status-icons">
            <i class="fas fa-battery-quarter accessory-low-battery-icon"></i>
            <i class="fas fa-triangle-exclamation accessory-not-responding-icon"></i>
          </span>
          <i class="fas fa-bars accessory-status-hover-icon"></i>
        </button>
      </div>
      <div class="accessory-item">
        <button class="manage-accessory-button accessory-hidden-indicator">
          <i class="fas fa-eye-slash accessory-hidden-icon"></i>
          <i class="fas fa-bars accessory-hidden-hover-icon"></i>
        </button>
      </div>`
    const rules = style.sheet!.cssRules

    // Font Awesome draws each icon 1.25em wide. A 1em box let the battery and the
    // crossed-out eye spill to the right, so the battery touched a phone tile's edge
    const widths = Array.from(document.querySelectorAll('.manage-accessory-button i'))
      .map(icon => [
        icon.className,
        declared(icon, rules, 'width'),
      ])
    expect(widths).toEqual(widths.map(([name]) => [name, []]))
  })
})
