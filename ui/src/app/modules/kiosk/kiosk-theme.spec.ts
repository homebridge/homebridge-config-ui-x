/// <reference types="vite/client" />
import { compileString } from 'sass'
import { afterEach, describe, expect, it } from 'vitest'

/**
 * The app's dark mode is a class on <body>, not Bootstrap's colour mode, so
 * Bootstrap's --bs-body-bg stays light. The kiosk page took its colours from
 * that variable, so in dark mode its settings panel stayed white. This reads
 * the real style file and checks the colours in both modes.
 */
const sources = import.meta.glob<string>(
  ['/src/app/modules/kiosk/kiosk.component.scss'],
  { query: '?raw', import: 'default', eager: true },
)

function render(darkMode: boolean) {
  // Angular turns :host-context(.dark-mode) into "inside an element with .dark-mode"
  const css = compileString(sources['/src/app/modules/kiosk/kiosk.component.scss']).css.replaceAll(':host-context(.dark-mode)', '.dark-mode')
  const style = document.createElement('style')
  style.textContent = css
  document.head.appendChild(style)
  document.body.className = darkMode ? 'dark-mode' : ''
  document.body.innerHTML = `
    <div class="kiosk">
      <div class="kiosk-tile"></div>
      <div class="kiosk-tile kiosk-tile-on"></div>
      <div class="kiosk-panel"></div>
    </div>`
  const background = (selector: string) => getComputedStyle(document.querySelector(selector)!).backgroundColor
  return {
    page: background('.kiosk'),
    tile: background('.kiosk-tile:not(.kiosk-tile-on)'),
    tileOn: background('.kiosk-tile-on'),
    panel: background('.kiosk-panel'),
  }
}

describe('kiosk page colours', () => {
  afterEach(() => {
    document.head.querySelectorAll('style').forEach(style => style.remove())
    document.body.className = ''
    document.body.innerHTML = ''
  })

  it('uses the app\'s dark colours in dark mode', () => {
    expect(render(true)).toEqual({
      page: 'rgb(0, 0, 0)',
      tile: 'rgb(43, 43, 43)',
      tileOn: 'rgb(255, 255, 255)',
      panel: 'rgb(36, 36, 36)',
    })
  })

  it('uses the app\'s light colours in light mode', () => {
    expect(render(false)).toEqual({
      page: 'rgb(244, 244, 244)',
      tile: 'rgb(224, 224, 224)',
      tileOn: 'rgb(255, 255, 255)',
      panel: 'rgb(255, 255, 255)',
    })
  })
})
