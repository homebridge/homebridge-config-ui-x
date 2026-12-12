import type { ComponentFixture } from '@angular/core/testing'

import { importProvidersFrom } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { Bootstrap5FrameworkModule } from '@ng-formworks/bootstrap5'
import { describe, expect, it } from 'vitest'

import { SchemaFormComponent } from '@/app/core/components/schema-form/schema-form.component'
import { makeSettings } from '@/testing'
import { provideFakes, provideTestTranslate } from '@/testing/providers'

/**
 * An empty list in a plugin's settings form, in the real `@ng-formworks/core` +
 * Bootstrap 5 renderer (#3194).
 *
 * ng-formworks used to draw one blank starter item in an empty list. That item
 * was never really blank: its tick boxes wrote `false` and its schema defaults
 * filled in, so it was saved into the config as a junk entry and failed the
 * item's required fields.
 */
describe('schemaFormComponent empty lists', () => {
  let fixture: ComponentFixture<SchemaFormComponent>
  let validity: boolean[]
  let emitted: any[]

  const schema = {
    type: 'object',
    required: ['name'],
    properties: {
      name: { type: 'string', default: 'Radio' },
      radios: {
        type: 'array',
        items: {
          type: 'object',
          required: ['name', 'radioUrl'],
          properties: {
            name: { type: 'string' },
            radioUrl: { type: 'string' },
            onSwitch: { type: 'boolean' },
          },
        },
      },
      ports: {
        type: 'array',
        items: {
          type: 'object',
          required: ['name'],
          properties: {
            name: { type: 'string' },
            port: { type: 'number', default: 7654 },
          },
        },
      },
    },
  }

  async function render(configSchema: Record<string, unknown>, data: Record<string, unknown>) {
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

    validity = []
    emitted = []
    fixture = TestBed.createComponent(SchemaFormComponent)
    fixture.componentInstance.isValid.subscribe(value => validity.push(value))
    fixture.componentInstance.dataChange.subscribe(value => emitted.push(structuredClone(value)))
    fixture.componentRef.setInput('configSchema', configSchema)
    fixture.componentRef.setInput('data', data)
    fixture.detectChanges()
    await new Promise(resolve => setTimeout(resolve, 150))
    fixture.detectChanges()
  }

  it('saves no junk item and stays valid when the lists are missing', async () => {
    await render({ schema }, { name: 'Radio' })

    expect(emitted.at(-1)).toEqual({ name: 'Radio' })
    expect(validity.at(-1)).toBe(true)
  })

  it('saves no junk item and stays valid when the lists are saved empty', async () => {
    await render({ schema }, { name: 'Radio', radios: [], ports: [] })

    expect(emitted.at(-1).radios ?? []).toEqual([])
    expect(emitted.at(-1).ports ?? []).toEqual([])
    expect(validity.at(-1)).toBe(true)
  })

  it('shows an add button for an empty list, which adds one item', async () => {
    await render({ schema }, { name: 'Radio' })

    const addButtons = () => [
      ...fixture.nativeElement.querySelectorAll('button'),
    ]
      .filter((button: HTMLButtonElement) => /add/i.test(button.textContent ?? ''))
    expect(addButtons()).toHaveLength(2)

    addButtons()[1].click()
    fixture.detectChanges()
    await new Promise(resolve => setTimeout(resolve, 150))

    expect(emitted.at(-1).ports).toEqual([
      { port: 7654 },
    ])
  })

  it('still shows the items a list already has', async () => {
    await render({ schema }, {
      name: 'Radio',
      radios: [
        { name: 'One', radioUrl: 'http://one' },
      ],
    })

    expect(emitted.at(-1).radios).toEqual([
      { name: 'One', radioUrl: 'http://one', onSwitch: false },
    ])
    expect(validity.at(-1)).toBe(true)
  })

  it('still starts a list with minItems at that many items', async () => {
    const required = structuredClone(schema)
    ;(required.properties.ports as any).minItems = 1

    await render({ schema: required }, { name: 'Radio' })

    expect(emitted.at(-1).ports).toEqual([
      { port: 7654 },
    ])
  })
})
