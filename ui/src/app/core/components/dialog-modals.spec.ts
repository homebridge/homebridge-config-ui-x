import type { Plugin } from '@/app/core/plugins/manage-plugins.interfaces'
import type { Type } from '@angular/core'

import { TestBed } from '@angular/core/testing'
import { provideRouter, Router } from '@angular/router'
import { describe, expect, it, vi } from 'vitest'

import { ConfirmComponent } from '@/app/core/components/confirm/confirm.component'
import { InformationComponent } from '@/app/core/components/information/information.component'
import { RestartHomebridgeComponent } from '@/app/core/components/restart-homebridge/restart-homebridge.component'
import {
  CONFIRM_MODAL_DATA,
  DISABLE_PLUGIN_MODAL_DATA,
  INFORMATION_MODAL_DATA,
  PLUGIN_COMPATIBILITY_MODAL_DATA,
  PLUGIN_MODAL_DATA,
} from '@/app/core/modal-data-tokens'
import { DisablePluginComponent } from '@/app/core/plugins/disable-plugin/disable-plugin.component'
import { DonateComponent } from '@/app/core/plugins/donate/donate.component'
import { PluginCompatibilityComponent } from '@/app/core/plugins/plugin-compatibility/plugin-compatibility.component'
import { PluginInfoComponent } from '@/app/core/plugins/plugin-info/plugin-info.component'
import { activeModalStub, fakeApi, makeAuth, makePlugin, makeSettings, toastrStub } from '@/testing'
import { provideFakes, provideTestTranslate } from '@/testing/providers'

/**
 * The plain dialogs. Individually they do almost nothing, but between them they
 * are opened from dozens of places, and every caller branches on whether the
 * dialog resolved or rejected: `close()` means the user agreed, a dismissal
 * means they backed out. Getting that the wrong way round turns a cancel into
 * a confirmation.
 */
describe('dialog modals', () => {
  let activeModal: ReturnType<typeof activeModalStub>
  let api = fakeApi()

  function open<T>(component: Type<T>, data: Array<{ provide: any, useValue: any }> = []): T {
    TestBed.resetTestingModule()
    activeModal = activeModalStub()
    api = fakeApi().respond('get', '/plugins/lookup/homebridge-test/downloads', { downloads: 2818 })

    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideTestTranslate(),
        provideFakes({
          api,
          auth: makeAuth({
            user: { admin: true },
          }),
          settings: makeSettings(),
          toastr: toastrStub(),
          activeModal,
        }),
        ...data,
      ],
    })

    const fixture = TestBed.createComponent(component)
    fixture.detectChanges()
    return fixture.componentInstance
  }

  const plugin: Plugin = makePlugin()

  /**
   * The dialogs that only ever back out, and the data each one needs.
   * Every one of these is a read-only panel: there is nothing to agree to.
   */
  const dismissOnly: Array<[string, Type<any>, Array<{ provide: any, useValue: any }>]> = [
    [
      'InformationComponent',
      InformationComponent,
      [
        {
          provide: INFORMATION_MODAL_DATA,
          useValue: { title: 'Heads up', message: 'Something happened' },
        },
      ],
    ],
    [
      'PluginInfoComponent',
      PluginInfoComponent,
      [
        {
          provide: PLUGIN_MODAL_DATA,
          useValue: { plugin },
        },
      ],
    ],
    [
      'DonateComponent',
      DonateComponent,
      [
        {
          provide: PLUGIN_MODAL_DATA,
          useValue: {
            plugin: makePlugin({
              funding: [
                { type: 'github', url: 'https://github.com/sponsors/test' },
              ],
            }),
          },
        },
      ],
    ],
  ]

  describe.each(dismissOnly)('%s', (_name, component, data) => {
    it('reports a dismissal when the user closes it', () => {
      const modal = open(component, data)

      modal.dismissModal()

      expect(activeModal.dismiss).toHaveBeenCalledWith('Dismiss')
      expect(activeModal.close).not.toHaveBeenCalled()
    })
  })

  describe('PluginInfoComponent for an unmaintained plugin', () => {
    it.each([
      [true, 1],
      [false, 0],
    ])('says it needs a new maintainer only when it does (%s)', (isUnmaintained, expected) => {
      open(PluginInfoComponent, [
        {
          provide: PLUGIN_MODAL_DATA,
          useValue: {
            plugin: makePlugin({ isUnmaintained }),
          },
        },
      ])
      const fixture = TestBed.createComponent(PluginInfoComponent)
      fixture.detectChanges()

      expect(fixture.nativeElement.querySelectorAll('.unmaintained-subtitle')).toHaveLength(expected)
    })
  })

  describe('PluginInfoComponent', () => {
    async function show(plugin: Partial<Plugin>, page?: HTMLElement): Promise<string> {
      open(PluginInfoComponent, [
        {
          provide: PLUGIN_MODAL_DATA,
          useValue: {
            plugin: makePlugin(plugin),
          },
        },
      ])
      const fixture = TestBed.createComponent(PluginInfoComponent)
      fixture.detectChanges()
      await fixture.whenStable()
      fixture.detectChanges()
      page?.append(fixture.nativeElement)
      return fixture.nativeElement.textContent
    }
    const passed = { version: '2.4.1', date: '2026-12-20' }
    /** The table as shown: label, and what is next to it */
    async function rows(plugin: Partial<Plugin>): Promise<Record<string, string>> {
      const page = document.createElement('div')
      await show(plugin, page)
      return Object.fromEntries([
        ...page.querySelectorAll('.plugin-info-rows li'),
      ].map(({ children: [label, value] }) => [
        label.textContent.trim().replace('plugins.info.', ''),
        [...value.children].map(x => x.textContent.trim()).join(' | '),
      ]))
    }

    it('shows what is known in a table, and leaves out the rest', async () => {
      expect(await rows({
        latestVersion: '2.5.0',
        lastUpdated: '2026-12-24T12:00:00.000Z',
        isHbScoped: true,
        stars: 0,
        totalDownloads: 1572483,
        checks: {
          last: {
            version: '2.5.0',
            date: '2026-12-25',
            ok: false,
            why: ['schema-valid', 'loads'],
          },
          passed,
          reviewed: '2021-02-14',
          forkOf: 'homebridge-original',
          forkNote: 'Adds fans',
        },
      })).toEqual({
        latest_version: 'v2.5.0 (2026-12-24)',
        last_check: 'v2.5.0 (2026-12-25)',
        problem: 'plugins.checks.why_settings | plugins.checks.why_start',
        last_passed: 'v2.4.1 (2026-12-20)',
        reviewed: '2021-02-14',
        care: 'plugins.info.care_team',
        fork_of: 'homebridge-original | Adds fans',
        stars: '0',
        downloads_week: '2,818',
        downloads_total: '1,572,483',
      })
      expect(Object.keys(await rows({ latestVersion: undefined, isUnmaintained: true, publicPackage: false }))).toEqual([])
    })

    it('uses the downloads of a search result, without asking for them again', async () => {
      expect(await rows({ weeklyDownloads: 12 })).toMatchObject({ downloads_week: '12' })
      expect(api.callsTo('get')).toHaveLength(0)
    })

    it('says what a pass means', async () => {
      const text = await show({
        checks: {
          last: { ...passed, ok: true },
          reviewed: '2021-02-14',
        },
      })

      expect(text).toContain('plugins.checks.passed_message')
      expect(text).toContain('plugins.info.last_check')
    })

    it('shows the co-maintained logo only for a co-maintained plugin', async () => {
      for (const isHbScoped of [true, false]) {
        const page = document.createElement('div')
        await show({ isHbScoped }, page)
        expect(page.querySelectorAll('.row-logo')).toHaveLength(isHbScoped ? 1 : 0)
      }
    })

    it('shows the warning in the shield, and then does not recommend the plugin', async () => {
      const page = document.createElement('div')
      const text = await show({
        checks: {
          last: { ...passed, ok: true },
          warnings: ['security', 'old'],
        },
      }, page)

      expect(page.querySelector('.check-shield.orange-text .fa-exclamation')).not.toBeNull()
      expect(page.querySelector('.fa-triangle-exclamation')).toBeNull()
      expect(text).toContain('plugins.checks.passed')
      expect(text).toContain('plugins.checks.warning_security')
      expect(text).toContain('plugins.checks.warning_old')
      expect(text).not.toContain('plugins.checks.passed_message')
    })

    it('says what is wrong, each reason once, and that an earlier version passed', async () => {
      const text = await show({
        checks: {
          last: {
            version: '2.5.0',
            date: '2026-12-24',
            ok: false,
            why: [
              'loads',
              'starts-with-settings',
              'transport-keywords',
              'a-new-check',
            ],
          },
          passed,
        },
      })

      expect(text.match(/why_start/g)).toHaveLength(1)
      expect(text).toContain('plugins.checks.why_transport')
      expect(text).toContain('plugins.checks.why_other')
      expect(text).toContain('plugins.info.last_check')
      expect(text).toContain('plugins.info.last_passed')
      expect(text).not.toContain('plugins.checks.passed_message')
    })

    it('gives only the reason of a hold, and not twice', async () => {
      const text = await show({
        checks: {
          hold: 'It can delete accessories',
          last: { ...passed, ok: false },
          warnings: ['held', 'archived'],
        },
      })

      expect(text).toContain('It can delete accessories')
      expect(text.match(/warning_held/g)).toHaveLength(1)
      expect(text).toContain('plugins.checks.warning_archived')
      expect(text).not.toContain('plugins.info.last_check')
    })

    it('knows a plugin that waits for a person from one that was never checked', async () => {
      expect(await show({
        checks: { last: passed },
      })).toContain('plugins.checks.waiting_message')
      expect(await show({})).toContain('plugins.checks.unknown_message')
    })

    it('says who looks after it, and what it was made from', async () => {
      expect(await show({ isHbScoped: true })).toContain('plugins.info.care_team')

      const text = await show({
        checks: { forkOf: 'homebridge-original', forkNote: 'Adds <b>fans</b>' },
      })
      expect(text).toContain('plugins.info.care_author')
      expect(text).toContain('plugins.info.fork_of')
      // The author wrote this, so it is only text
      expect(text).toContain('Adds <b>fans</b>')
    })

    it('shows the downloads, but does not ask npm about a private plugin', async () => {
      expect(await show({})).toContain('plugins.info.downloads_week')
      expect(await show({ publicPackage: false })).not.toContain('plugins.info.downloads_week')
      expect(api.callsTo('get')).toHaveLength(0)
    })
  })

  describe('ConfirmComponent', () => {
    const data = [
      {
        provide: CONFIRM_MODAL_DATA,
        useValue: { title: 'Are you sure?', message: 'This cannot be undone', confirmButtonLabel: 'Yes' },
      },
    ]

    it('resolves when the user agrees', () => {
      const modal = open(ConfirmComponent, data)

      modal.closeModal()

      expect(activeModal.close).toHaveBeenCalled()
      expect(activeModal.dismiss).not.toHaveBeenCalled()
    })

    it('rejects when the user backs out', () => {
      const modal = open(ConfirmComponent, data)

      modal.dismissModal()

      expect(activeModal.dismiss).toHaveBeenCalledWith('Dismiss')
      expect(activeModal.close).not.toHaveBeenCalled()
    })

    it('shows the words the caller asked for', () => {
      const modal = open(ConfirmComponent, data)

      expect(modal.title).toBe('Are you sure?')
      expect(modal.message).toBe('This cannot be undone')
      expect(modal.confirmButtonLabel).toBe('Yes')
    })
  })

  describe('RestartHomebridgeComponent', () => {
    it('sends the user to the restart page and closes', () => {
      const modal = open(RestartHomebridgeComponent)
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true)

      modal.onRestartHomebridgeClick()

      expect(navigate).toHaveBeenCalledWith(['/restart'])
      expect(activeModal.close).toHaveBeenCalled()
    })

    it('leaves homebridge alone when the user declines', () => {
      const modal = open(RestartHomebridgeComponent)
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true)

      modal.dismissModal()

      // Declining must not restart anything - the caller decides what to do
      expect(navigate).not.toHaveBeenCalled()
      expect(activeModal.dismiss).toHaveBeenCalledWith('Dismiss')
    })
  })

  describe('PluginCompatibilityComponent', () => {
    const data = [
      {
        provide: PLUGIN_COMPATIBILITY_MODAL_DATA,
        useValue: {
          plugin: makePlugin({
            updateEngines: { node: '>=22', homebridge: '>=2.0.0' },
          } as any),
          action: 'update',
        },
      },
    ]

    it('resolves with a yes when the user carries on anyway', () => {
      const modal = open(PluginCompatibilityComponent, data)

      modal.closeModal()

      // The caller reads this value to decide whether to proceed, so an empty
      // close would read as "do not continue"
      expect(activeModal.close).toHaveBeenCalledWith(true)
    })

    it('rejects when the user thinks better of it', () => {
      const modal = open(PluginCompatibilityComponent, data)

      modal.dismissModal()

      expect(activeModal.dismiss).toHaveBeenCalledWith('Dismiss')
    })
  })

  describe('DisablePluginComponent', () => {
    const data = [
      {
        provide: DISABLE_PLUGIN_MODAL_DATA,
        useValue: { plugin },
      },
    ]

    it('resolves when the user agrees to disable', () => {
      const modal = open(DisablePluginComponent, data)

      modal.closeModal()

      expect(activeModal.close).toHaveBeenCalled()
    })

    it('rejects when the user backs out', () => {
      const modal = open(DisablePluginComponent, data)

      modal.dismissModal()

      expect(activeModal.dismiss).toHaveBeenCalledWith('Dismiss')
    })
  })

  describe('DonateComponent', () => {
    it.each([
      [
        'a list of links',
        ['https://paypal.me/test'],
        [
          { type: 'other', url: 'https://paypal.me/test' },
        ],
      ],
      [
        'a list of typed entries',
        [
          { type: 'github', url: 'https://github.com/sponsors/test' },
        ],
        [
          { type: 'github', url: 'https://github.com/sponsors/test' },
        ],
      ],
      [
        'a single link',
        'https://paypal.me/test',
        [
          { type: 'other', url: 'https://paypal.me/test' },
        ],
      ],
      [
        'a single typed entry',
        { type: 'kofi', url: 'https://ko-fi.com/test' },
        [
          { type: 'kofi', url: 'https://ko-fi.com/test' },
        ],
      ],
    ])('understands funding given as %s', (_case, funding, expected) => {
      // Plugin authors declare this four different ways in package.json
      const modal = open(DonateComponent, [
        {
          provide: PLUGIN_MODAL_DATA,
          useValue: {
            plugin: makePlugin({ funding } as any),
          },
        },
      ])

      expect(modal.fundingOptions()).toEqual(expected)
    })

    it('closes itself when there is nothing to show', () => {
      open(DonateComponent, [
        {
          provide: PLUGIN_MODAL_DATA,
          useValue: {
            plugin: makePlugin({ funding: undefined } as any),
          },
        },
      ])

      expect(activeModal.close).toHaveBeenCalled()
    })

    it('credits the original author of the ui itself', () => {
      const modal = open(DonateComponent, [
        {
          provide: PLUGIN_MODAL_DATA,
          useValue: {
            plugin: makePlugin({ name: 'homebridge-config-ui-x', author: 'homebridge', funding: 'https://paypal.me/oznu' } as any),
          },
        },
      ])

      expect(modal.authorName()).toBe('oznu')
    })
  })
})
