import type { ConfigSaveResponse } from '@/app/core/plugins/manage-plugins.interfaces'
import type { ComponentFixture } from '@angular/core/testing'

import { importProvidersFrom } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { Bootstrap5FrameworkModule } from '@ng-formworks/bootstrap5'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { PLUGIN_MODAL_DATA } from '@/app/core/modal-data-tokens'
import { ManagePluginsService } from '@/app/core/plugins/manage-plugins.service'
import { PluginConfigComponent } from '@/app/core/plugins/plugin-config/plugin-config.component'
import { ChildBridgesService } from '@/app/core/utilities/child-bridges.service'
import { activeModalStub, fakeApi, makePlugin, makeSettings, toastrStub } from '@/testing'
import { provideFakes, provideTestTranslate } from '@/testing/providers'

/**
 * Save on a plugin's settings, pressed straight after typing.
 *
 * Unlike the rows in `config-modals.spec.ts`, these draw the window with its
 * real forms in it. ng-formworks waits for a pause in the typing before it
 * reports an edit, and only then is the edit in the config block that Save
 * posts. Save has to ask the forms first, and that is only visible with the
 * real wait in place.
 */
describe('pluginConfigComponent', () => {
  let fixture: ComponentFixture<PluginConfigComponent>
  /** The config each save posted, copied as it was posted because a form goes on writing to the same blocks. */
  let saves: any[]
  let childBridges: { afterPluginSave: ReturnType<typeof vi.fn> }

  /**
   * Draw the window over a plugin's config, and let the reports its forms make as they are drawn go by.
   * @param config - the config blocks already saved for the plugin
   * @param singular - whether the plugin takes a single block, which is drawn with no panels
   * @param answer - what the server says of a restart as it answers the save
   */
  async function open(config: any[], singular: boolean, answer: Partial<ConfigSaveResponse> = {}) {
    saves = []
    childBridges = {
      afterPluginSave: vi.fn(),
    }
    const api = fakeApi()
      .respond('get', '/config-editor/plugin/homebridge-test', config)
      .respond('post', /^\/config-editor\/plugin\//, (call: { body?: any }) => {
        saves.push(structuredClone(call.body))
        return { config: call.body, affectedBridges: [], ...answer }
      })

    TestBed.resetTestingModule()
    TestBed.configureTestingModule({
      imports: [PluginConfigComponent],
      providers: [
        provideTestTranslate(),
        provideFakes({
          api,
          settings: makeSettings(),
          toastr: toastrStub(),
          activeModal: activeModalStub(),
        }),
        {
          provide: ChildBridgesService,
          useValue: childBridges,
        },
        {
          provide: ManagePluginsService,
          useValue: {
            bridgeSettings: vi.fn(),
          },
        },
        {
          provide: PLUGIN_MODAL_DATA,
          useValue: {
            plugin: makePlugin(),
            schema: {
              pluginAlias: 'TestPlatform',
              pluginType: 'platform',
              singular,
              strictValidation: false,
              schema: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                },
              },
            },
          },
        },
        importProvidersFrom(Bootstrap5FrameworkModule),
      ],
    })

    fixture = TestBed.createComponent(PluginConfigComponent)
    fixture.detectChanges()
    await vi.advanceTimersByTimeAsync(500)
  }

  /** The name field of each form in the window, in the order the forms are drawn. */
  function fields() {
    return [
      ...fixture.nativeElement.querySelectorAll('app-schema-form input'),
    ] as HTMLInputElement[]
  }

  /** Type into a field the way a browser reports it. */
  function type(field: HTMLInputElement, value: string) {
    field.value = value
    field.dispatchEvent(new Event('input', { bubbles: true }))
  }

  /** The names in the config blocks, which is what a save would post at this moment. */
  function names() {
    return fixture.componentInstance.pluginConfig().map(block => block.config.name)
  }

  async function pressSave() {
    fixture.nativeElement.querySelector('.modal-footer .btn-primary').click()
    await vi.advanceTimersByTimeAsync(0)
  }

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    fixture?.destroy()
    vi.useRealTimers()
  })

  it('saves an edit that the form of a single block has yet to report', async () => {
    await open([
      { name: 'Kitchen' },
    ], true)

    type(fields()[0], 'Hallway')
    // One millisecond short of the wait's end.
    await vi.advanceTimersByTimeAsync(49)
    expect(names()).toEqual(['Kitchen'])
    await pressSave()

    expect(saves).toEqual([
      [
        { name: 'Hallway' },
      ],
    ])
  })

  it('asks the form of every block, the ones in a closed panel among them', async () => {
    await open([
      { name: 'Kitchen' },
      { name: 'Garage' },
      { name: 'Attic' },
    ], false)

    // Only the first panel is open. A panel can be closed again inside the wait.
    type(fields()[0], 'Hallway')
    type(fields()[2], 'Cellar')
    expect(names()).toEqual(['Kitchen', 'Garage', 'Attic'])
    await pressSave()

    expect(saves).toEqual([
      [
        { name: 'Hallway' },
        { name: 'Garage' },
        { name: 'Cellar' },
      ],
    ])
  })

  it('hands on the answer to a save that needs no restart', async () => {
    await open([
      { name: 'Kitchen' },
    ], true, { restartRequired: false })

    await pressSave()

    expect(childBridges.afterPluginSave).toHaveBeenCalledExactlyOnceWith({
      config: [
        { name: 'Kitchen' },
      ],
      affectedBridges: [],
      restartRequired: false,
    })
  })
})
