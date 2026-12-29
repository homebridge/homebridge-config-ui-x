import type { Plugin } from '@/app/core/plugins/manage-plugins.interfaces'
import type { Type } from '@angular/core'
import type { ComponentFixture } from '@angular/core/testing'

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
    return render(component, data).componentInstance
  }

  function render<T>(component: Type<T>, data: Array<{ provide: any, useValue: any }> = []): ComponentFixture<T> {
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
    return fixture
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
    const certified = { version: '2.4.1', checked: '2026-12-20', open: [] }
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
          version: '2.5.0',
          checked: '2026-12-25',
          open: ['loads', 'schema-valid'],
          reviewed: '2021-02-14',
          forkOf: 'homebridge-original',
          forkNote: 'Adds fans',
        },
      })).toEqual({
        latest_version: 'v2.5.0 (2026-12-24)',
        last_check: 'v2.5.0 (2026-12-25)',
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

    it('says what the shield means', async () => {
      const said = async (checks?: Plugin['checks']) => (await show({ checks }))
        .match(/plugins\.checks\.\w+(?:_message|_first|_author)/)?.[0]
        .replace('plugins.checks.', '')

      expect(await said(certified)).toBe('passed_message')
      expect(await said({
        open: ['first-check'],
        wait: ['first-check'],
      })).toBe('awaiting_first')
      expect(await said({
        ...certified,
        open: ['licence'],
        list: { open: 'fix' },
      })).toBe('awaiting_author')
      expect(await said({
        ...certified,
        open: ['code-review'],
        wait: ['code-review'],
        list: { review: 'wait' },
      })).toBe('waiting_message')
      expect(await said()).toBe('unknown_message')
      // From before there were certified plugins, and not in the program any more
      expect(await said({ reviewed: '2021-02-14' })).toBe('unknown_message')
    })

    it('says when there is a newer version than the one that was checked', async () => {
      const newer = async (latestVersion: string, checks: object) =>
        (await show({ latestVersion, checks })).includes('plugins.checks.newer_message')
      const checks = { ...certified, version: '1.9.0' }

      expect(await newer('1.10.0', checks)).toBe(true)
      expect(await newer('1.10.0', {
        ...checks,
        open: ['loads'],
      })).toBe(true)
      expect(await newer('1.9.0', checks)).toBe(false)
      expect(await newer('1.8.0', checks)).toBe(false)
      expect(await newer('1.10.0-beta.1', checks)).toBe(false)
      expect(await newer('1.10.0', {
        ...checks,
        open: ['on-hold'],
        hold: 'It can delete accessories',
      })).toBe(false)
      expect(await newer('1.10.0', {
        open: ['first-check'],
      })).toBe(false)
    })

    it('shows the co-maintained logo only for a co-maintained plugin', async () => {
      for (const isHbScoped of [true, false]) {
        const page = document.createElement('div')
        await show({ isHbScoped }, page)
        expect(page.querySelectorAll('.row-logo')).toHaveLength(isHbScoped ? 1 : 0)
      }
    })

    it('gives the reason of a hold, and what the author has to change', async () => {
      const text = await show({
        checks: {
          ...certified,
          hold: 'It can delete accessories',
          open: ['not-archived', 'on-hold'],
          wait: ['on-hold'],
          list: { current: 'fix' },
        },
      })

      expect(text).toContain('It can delete accessories')
      expect(text.match(/checks\.held/g)).toHaveLength(1)
      expect(text).toContain('plugins.checks.line_current')
      expect(text).not.toContain('plugins.info.last_check')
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

    // Most packages name only one of the two, and semver throws on a range that is not there.
    // An error while the window opens leaves it blank, with no way to see why the update stopped.
    it.each([
      [
        'homebridge, which names no homebridge version',
        {
          name: 'homebridge',
          displayName: 'Homebridge',
          updateEngines: { node: '^22.20.0 || ^24 || ^26' },
        },
        { isValidNode: false, isValidHb: true },
        'plugins.compat.hb_node_too_low',
        { node: '22.20.0', hb: undefined },
      ],
      [
        'the ui when it names only a node version',
        {
          name: 'homebridge-config-ui-x',
          displayName: 'Homebridge UI',
          updateEngines: { node: '^22.20.0' },
        },
        { isValidNode: false, isValidHb: true },
        'plugins.compat.hb_node_too_low',
        { node: '22.20.0', hb: undefined },
      ],
      [
        'a plugin that names only a node version',
        {
          updateEngines: { node: '>=24.0.0' },
        },
        { isValidNode: false, isValidHb: true },
        'plugins.compat.node_too_low',
        { node: '24.0.0', hb: undefined },
      ],
      [
        'a plugin that names only a homebridge version',
        {
          updateEngines: { homebridge: '^2.0.0' },
        },
        { isValidNode: true, isValidHb: false },
        'plugins.compat.hb_too_low',
        { node: undefined, hb: '2.0.0' },
      ],
    ])('shows the reason and a close button for %s', (_name, overrides, result, message, versions) => {
      const fixture = render(PluginCompatibilityComponent, [
        {
          provide: PLUGIN_COMPATIBILITY_MODAL_DATA,
          useValue: {
            plugin: makePlugin(overrides),
            action: 'update',
            ...result,
          },
        },
      ])
      const modal = fixture.componentInstance
      const element: HTMLElement = fixture.nativeElement

      expect(element.querySelector('.modal-body')!.textContent).toContain(message)
      expect(element.querySelector('.modal-footer')!.textContent).toContain('form.button_close')
      expect(modal.nodeMinVersion?.version).toBe(versions.node)
      expect(modal.hbMinVersion?.version).toBe(versions.hb)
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
