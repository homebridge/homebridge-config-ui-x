import type { Plugin } from '@/app/core/plugins/manage-plugins.interfaces'

import { TestBed } from '@angular/core/testing'
import { describe, expect, it } from 'vitest'

import { PLUGIN_MODAL_DATA } from '@/app/core/modal-data-tokens'
import { PluginInfoComponent } from '@/app/core/plugins/plugin-info/plugin-info.component'
import { activeModalStub, fakeApi, makeAuth, makePlugin } from '@/testing'
import { provideFakes, provideTestTranslate } from '@/testing/providers'

/**
 * The checks that are still open are right under the shield. The table is only for facts.
 */
describe('pluginInfoComponent', () => {
  function open(checks: Plugin['checks'], plugin: Partial<Plugin> = {}): HTMLElement {
    TestBed.configureTestingModule({
      providers: [
        provideTestTranslate(),
        provideFakes({
          activeModal: activeModalStub(),
          api: fakeApi(),
          auth: makeAuth(),
        }),
        {
          provide: PLUGIN_MODAL_DATA,
          useValue: {
            plugin: makePlugin({
              checks,
              publicPackage: false,
              weeklyDownloads: 1,
              ...plugin,
            }),
          },
        },
      ],
    })
    const fixture = TestBed.createComponent(PluginInfoComponent)
    fixture.detectChanges()
    return fixture.nativeElement
  }

  /** The lines that can be seen. The others are in the page too, so that they can slide open */
  const visibleLines = (element: HTMLElement) =>
    Array.from(element.querySelectorAll<HTMLElement>('.check-line:not(.check-line-hidden)'))
  const lineTexts = (element: HTMLElement) =>
    visibleLines(element).map(x => x.querySelector('.check-line-text')!.textContent!.trim().split(/\s+/))
  const toggle = (element: HTMLElement) => element.querySelector<HTMLButtonElement>('.check-lines-toggle')!
  function click(element: HTMLElement): void {
    toggle(element).click()
    TestBed.tick()
  }

  it('shows only the open checks at first, above the table', () => {
    const element = open({
      version: '1.0.0',
      open: ['installs', 'recent-version', 'code-review'],
      wait: ['code-review'],
      list: { install: 'fix', current: 'fix', review: 'wait' },
    })

    expect(lineTexts(element)).toEqual([
      ['plugins.checks.line_install', 'plugins.checks.state_fix'],
      ['plugins.checks.line_current', 'plugins.checks.state_fix'],
      ['plugins.checks.line_review', 'plugins.checks.state_wait'],
    ])
    expect(element.textContent).toContain('plugins.checks.awaiting_author')
    expect(element.querySelector('.plugin-info-rows')!.textContent).not.toContain('plugins.checks.')
  })

  it('shows and hides the passed checks from the first row, in the order of the official list', () => {
    const element = open({
      version: '1.0.0',
      checked: '2026-12-29',
      open: ['homebridge-version', 'code-review'],
      wait: ['code-review'],
      list: { versions: 'fix', review: 'wait' },
    })
    expect(element.querySelector('#plugin-check-lines li')!.contains(toggle(element))).toBe(true)
    expect(toggle(element).textContent).toContain('plugins.checks.show_passed')
    expect(toggle(element).getAttribute('aria-expanded')).toBe('false')
    expect(visibleLines(element)).toHaveLength(2)

    click(element)

    expect(toggle(element).textContent).toContain('plugins.checks.hide_passed')
    expect(toggle(element).getAttribute('aria-expanded')).toBe('true')
    const lines = visibleLines(element)
    const withPoint = lines.filter(x => x.querySelector('.fa-ellipsis'))
    expect(lines).toHaveLength(10)
    expect(withPoint.map(x => lines.indexOf(x))).toEqual([1, 9])
    expect(withPoint.map(x => x.querySelector('small')!.textContent)).toEqual(['plugins.checks.state_fix', 'plugins.checks.state_wait'])
    expect(withPoint[0].textContent).toContain('plugins.checks.line_versions')
    expect(withPoint[1].textContent).toContain('plugins.checks.line_review')
    expect(lines.filter(x => x.querySelector('.fa-check'))).toHaveLength(8)
    // For screen readers. A line that is fine does not say that the whole plugin is certified
    expect(lines[0].textContent).toContain('plugins.checks.state_passed')

    click(element)

    expect(toggle(element).textContent).toContain('plugins.checks.show_passed')
    expect(visibleLines(element)).toHaveLength(2)
  })

  it('keeps the hidden checks away from the keyboard and screen readers', () => {
    const element = open({
      version: '1.0.0',
      open: ['code-review'],
      list: { review: 'wait' },
    })
    const inert = () => element.querySelectorAll('.check-line[inert]').length
    expect(inert()).toBe(9)

    click(element)

    expect(inert()).toBe(0)
  })

  it('shows no line for a certified plugin until the passed checks are asked for', () => {
    const element = open({ version: '1.0.0', open: [] })
    expect(lineTexts(element)).toEqual([])

    click(element)

    expect(lineTexts(element)).toHaveLength(10)
  })

  it('has no row for the passed checks when there are none', () => {
    const lines = [
      'install',
      'versions',
      'start',
      'crash',
      'settings',
      'safe',
      'open',
      'details',
      'current',
      'review',
    ]
    const element = open({
      version: '1.0.0',
      open: ['installs'],
      list: Object.fromEntries(lines.map(x => [x, 'fix'])),
    })

    expect(toggle(element)).toBeNull()
    expect(lineTexts(element)).toHaveLength(10)
  })

  it('has no list for a plugin that was never checked', () => {
    expect(open({
      open: ['first-check'],
      wait: ['first-check'],
    }).querySelector('.check-lines-toggle')).toBeNull()
  })

  it('says that the checks are not for a private package', () => {
    const element = open(undefined, { private: true, author: undefined })

    expect(element.textContent).toContain('plugins.checks.local_message')
    expect(element.textContent).not.toContain('plugins.checks.unknown')
    expect(element.textContent).not.toContain('@')
    expect(lineTexts(element)).toEqual([])
  })

  it('shows the reason of the hold for a plugin on hold', () => {
    const element = open({
      hold: 'It does not work any more.',
      version: '1.0.0',
      open: ['on-hold'],
      wait: ['on-hold'],
    })

    expect(element.textContent).toContain('It does not work any more.')
    expect(element.textContent).toContain('plugins.checks.held')
    expect(lineTexts(element)).toEqual([])
  })
})
