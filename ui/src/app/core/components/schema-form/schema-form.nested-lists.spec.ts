import type { ComponentFixture } from '@angular/core/testing'

import { importProvidersFrom } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'
import { Bootstrap5FrameworkModule } from '@ng-formworks/bootstrap5'
import { JsonSchemaFormComponent } from '@ng-formworks/core'
import { describe, expect, it } from 'vitest'

import { SchemaFormComponent } from '@/app/core/components/schema-form/schema-form.component'
import { makeSettings } from '@/testing'
import { provideFakes, provideTestTranslate } from '@/testing/providers'

/**
 * A list inside a list in the settings of a plugin, such as the buttons of each TV.
 *
 * Until 5.31 a plugin could ask for a repair of such lists with `"fixArrays": true` in its schema. The repair was our
 * own code from 2023, for a fault the form library had then: it changed the layout that the library had built. The
 * library lays these lists out right by itself now, so the code is gone and the key does nothing. Five plugins still
 * set it (Denon TV, Enphase Envoy, LG webOS TV, Melcloud Control, Tasmota Control); their forms were the same in a
 * browser with and without the code.
 */
describe('schemaFormComponent lists inside lists', () => {
  let fixture: ComponentFixture<SchemaFormComponent>
  let emitted: any

  const settle = async () => {
    await new Promise(resolve => setTimeout(resolve, 120))
    fixture.detectChanges()
  }

  // Two TVs as Denon TV and LG webOS TV lay them out: a tab for each TV, and in it the list of its buttons
  const properties = {
    devices: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', title: 'Name' },
          buttons: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                label: { type: 'string', title: 'Label' },
              },
            },
          },
        },
      },
    },
  }
  const layout = [
    {
      key: 'devices',
      type: 'tabarray',
      title: '{{ value.name }}',
      items: [
        'devices[].name',
        {
          key: 'devices[].buttons',
          type: 'array',
          items: ['devices[].buttons[].label'],
        },
      ],
    },
  ]
  const data = () => ({
    devices: [
      {
        name: 'Hall',
        buttons: [
          { label: 'Mute' },
          { label: 'Louder' },
          { label: 'Quieter' },
        ],
      },
      {
        name: 'Attic',
        buttons: [
          { label: 'Power' },
        ],
      },
    ],
  })

  async function render(schemaKeys: Record<string, unknown> = {}) {
    TestBed.resetTestingModule()
    TestBed.configureTestingModule({
      imports: [SchemaFormComponent],
      providers: [
        provideTestTranslate(),
        provideFakes({
          settings: makeSettings(),
        }),
        importProvidersFrom(Bootstrap5FrameworkModule),
      ],
    })
    emitted = undefined
    fixture = TestBed.createComponent(SchemaFormComponent)
    fixture.componentInstance.dataChange.subscribe(value => emitted = structuredClone(value))
    fixture.componentRef.setInput('configSchema', {
      ...schemaKeys,
      schema: { type: 'object', properties },
      layout,
    })
    fixture.componentRef.setInput('data', data())
    fixture.detectChanges()
    await settle()
  }

  const values = () => [
    ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLInputElement>('input[type="text"]'),
  ].map(input => input.value)

  it.each([
    ['sets no key for it', {}],
    [
      'sets the old key "fixArrays"',
      { fixArrays: true },
    ],
  ])('shows every item of a list inside a list, for a plugin that %s', async (_case, schemaKeys) => {
    await render(schemaKeys)

    expect(values()).toEqual([
      'Hall',
      'Mute',
      'Louder',
      'Quieter',
      'Attic',
      'Power',
    ])
  })

  it('keeps every item when a field is changed', async () => {
    await render({ fixArrays: true })
    const power = [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLInputElement>('input[type="text"]'),
    ].at(-1)!

    power.value = 'Standby'
    power.dispatchEvent(new Event('input'))
    await settle()

    expect(emitted).toEqual({
      devices: [
        {
          name: 'Hall',
          buttons: [
            { label: 'Mute' },
            { label: 'Louder' },
            { label: 'Quieter' },
          ],
        },
        {
          name: 'Attic',
          buttons: [
            { label: 'Standby' },
          ],
        },
      ],
    })
  })

  it('leaves the layout to the library, also for a plugin that sets the old key', async () => {
    await render({ fixArrays: true })
    const form = fixture.debugElement.query(By.directive(JsonSchemaFormComponent)).componentInstance as JsonSchemaFormComponent

    // Our old code put a function of its own in place of the one that builds the layout
    expect(Object.hasOwn(form.jsf, 'buildLayout')).toBe(false)
  })
})
