/// <reference types="vite/client" />
import { compileString } from 'sass'
import { afterEach, describe, expect, it } from 'vitest'

import { BaseManageComponent } from '@/app/core/accessories/types/base-manage.component'
import { CameraManageComponent } from '@/app/core/accessories/types/hap/camera/camera.manage.component'
import { MatterThermostatManageComponent } from '@/app/core/accessories/types/matter/thermostat/thermostat.manage.component'

/**
 * An accessory's control window should end at its own padding. Many controls in
 * these windows show only for some accessories, so which element comes last
 * changes: a camera's window can end with its type, its live view, its motion
 * text or its mute buttons. A bottom margin on whichever one ends up last added
 * a gap under the content. One shared rule removes it, for every control window.
 * The test browser does no layout, so this reads the rule from the style file.
 */
const styles = import.meta.glob<string>('/src/scss/components/accessories.scss', {
  query: '?raw',
  import: 'default',
  eager: true,
})

const windowSources = import.meta.glob<string>('./**/*.manage.component.ts', {
  query: '?raw',
  import: 'default',
  eager: true,
})

/** The classes Angular puts on a component's own element */
function hostClasses(component: unknown): unknown[] {
  return (component as { ɵcmp: { hostAttrs?: unknown[] } }).ɵcmp.hostAttrs ?? []
}

function bottomMargin(el: Element, rules: CSSRuleList): { value: string, priority: string }[] {
  const found: { value: string, priority: string }[] = []
  for (const rule of Array.from(rules)) {
    if (rule instanceof CSSStyleRule && rule.style.getPropertyValue('margin-bottom') && el.matches(rule.selectorText)) {
      found.push({
        value: rule.style.getPropertyValue('margin-bottom'),
        priority: rule.style.getPropertyPriority('margin-bottom'),
      })
    }
  }
  return found
}

describe('the space under an accessory control window', () => {
  let style: HTMLStyleElement

  afterEach(() => {
    style?.remove()
    document.body.innerHTML = ''
  })

  it('has no bottom margin on whichever element comes last', () => {
    style = document.createElement('style')
    style.textContent = compileString(styles['/src/scss/components/accessories.scss']).css
    document.head.appendChild(style)
    document.body.innerHTML = `
      <app-camera-manage class="accessory-manage">
        <div class="modal-content">
          <div class="modal-body"><p class="mb-4" id="type"></p><app-camera-live-view class="d-block mb-4" id="last"></app-camera-live-view></div>
        </div>
      </app-camera-manage>
      <app-other-window>
        <div class="modal-content">
          <div class="modal-body"><p class="mb-4" id="elsewhere"></p></div>
        </div>
      </app-other-window>`
    const rules = style.sheet!.cssRules

    // Beats the !important on Bootstrap's own margin classes, such as mb-4
    expect(bottomMargin(document.getElementById('last')!, rules)).toEqual([
      { value: '0px', priority: 'important' },
    ])
    // The elements above it keep their spacing
    expect(bottomMargin(document.getElementById('type')!, rules)).toEqual([])
    // Other windows in the UI are left as they are
    expect(bottomMargin(document.getElementById('elsewhere')!, rules)).toEqual([])
  })

  it('applies to every hap and matter control window', () => {
    // The class comes from the shared base, so each window must be built on it
    const sources = Object.entries(windowSources)
    expect(sources.length).toBe(29)
    const notOnBase = sources
      .filter(([, source]) => !/class \w+ManageComponent extends BaseManageComponent\b/.test(source))
      .map(([path]) => path)
    expect(notOnBase).toEqual([])

    expect(hostClasses(BaseManageComponent)).toContain('accessory-manage')
    expect(hostClasses(CameraManageComponent)).toContain('accessory-manage')
    expect(hostClasses(MatterThermostatManageComponent)).toContain('accessory-manage')
  })
})
