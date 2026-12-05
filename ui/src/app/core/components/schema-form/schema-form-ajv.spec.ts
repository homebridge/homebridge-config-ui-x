import type { ComponentFixture } from '@angular/core/testing'

import { importProvidersFrom } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { Bootstrap5FrameworkModule } from '@ng-formworks/bootstrap5'
import { afterEach, describe, expect, it } from 'vitest'

import { SchemaFormComponent } from '@/app/core/components/schema-form/schema-form.component'
import { makeSettings } from '@/testing'
import { provideFakes, provideTestTranslate } from '@/testing/providers'

const RE_UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/**
 * Integration tests covering Homebridge's custom Ajv keywords (`uniqueItemProperties`
 * and `dynamicDefaults`) alongside custom `form.ajvOptions` (such as `$data: true`)
 * in the real `@ng-formworks/core` + Bootstrap 5 schema renderer (#3181).
 */
describe('schemaFormComponent Ajv options', () => {
  let fixture: ComponentFixture<SchemaFormComponent>
  let validity: boolean[]

  async function flushValidation() {
    await new Promise(resolve => setTimeout(resolve, 150))
    fixture.detectChanges()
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
    fixture = TestBed.createComponent(SchemaFormComponent)
    fixture.componentInstance.isValid.subscribe(value => validity.push(value))
    fixture.componentRef.setInput('configSchema', configSchema)
    fixture.componentRef.setInput('data', data)
    fixture.detectChanges()
    await flushValidation()
    return data
  }

  function uniqueAccessoriesSchema(form?: Record<string, unknown>): Record<string, unknown> {
    const schema = {
      type: 'object',
      properties: {
        accessories: {
          type: 'array',
          uniqueItemProperties: ['accessoryID'],
          items: {
            type: 'object',
            required: ['accessoryID'],
            properties: {
              accessoryID: {
                type: 'string',
              },
            },
          },
        },
      },
    }

    if (form) {
      return {
        schema,
        form,
      }
    }

    return { schema }
  }

  function dataRangeSchema(ajvOptions?: Record<string, unknown>): Record<string, unknown> {
    const schema = {
      type: 'object',
      required: ['min', 'max'],
      properties: {
        min: {
          type: 'integer',
          exclusiveMaximum: {
            $data: '1/max',
          },
        },
        max: {
          type: 'integer',
        },
      },
    }

    if (ajvOptions) {
      return {
        schema,
        form: {
          ajvOptions,
        },
      }
    }

    return { schema }
  }

  afterEach(() => {
    fixture?.destroy()
  })

  describe('uniqueItemProperties keyword', () => {
    it('rejects duplicate item properties with default Ajv options', async () => {
      await render(uniqueAccessoriesSchema(), {
        accessories: [
          { accessoryID: 'accessory-1' },
          { accessoryID: 'accessory-1' },
        ],
      })

      expect(validity.at(-1)).toBe(false)
    })

    it('still rejects duplicate item properties when custom form.ajvOptions are supplied', async () => {
      await render(
        uniqueAccessoriesSchema({
          ajvOptions: {
            allErrors: true,
            strict: false,
            $data: true,
          },
        }),
        {
          accessories: [
            { accessoryID: 'accessory-1' },
            { accessoryID: 'accessory-1' },
          ],
        },
      )

      expect(validity.at(-1)).toBe(false)
    })

    it('accepts unique item properties when custom form.ajvOptions are supplied', async () => {
      await render(
        uniqueAccessoriesSchema({
          ajvOptions: {
            allErrors: true,
            strict: false,
            $data: true,
          },
        }),
        {
          accessories: [
            { accessoryID: 'accessory-1' },
            { accessoryID: 'accessory-2' },
          ],
        },
      )

      expect(validity.at(-1)).toBe(true)
    })

    it('preserves default strict: false when only partial form.ajvOptions are supplied', async () => {
      await render(
        {
          ...uniqueAccessoriesSchema({
            ajvOptions: {
              $data: true,
            },
          }),
          uiSchema: {
            accessories: {
              'ui:title': 'Accessories',
            },
          },
        },
        {
          accessories: [
            { accessoryID: 'accessory-1' },
            { accessoryID: 'accessory-1' },
          ],
        },
      )

      expect(validity.at(-1)).toBe(false)
    })
  })

  describe('$data cross-property validation', () => {
    it('accepts values satisfying the $data constraint', async () => {
      await render(
        dataRangeSchema({ allErrors: true, strict: false, $data: true }),
        { min: 1, max: 2 },
      )

      expect(validity.at(-1)).toBe(true)
    })

    it('rejects equal boundary values violating exclusiveMaximum $data', async () => {
      await render(
        dataRangeSchema({ allErrors: true, strict: false, $data: true }),
        { min: 2, max: 2 },
      )

      expect(validity.at(-1)).toBe(false)
    })

    it('rejects greater values violating exclusiveMaximum $data', async () => {
      await render(
        dataRangeSchema({ allErrors: true, strict: false, $data: true }),
        { min: 3, max: 2 },
      )

      expect(validity.at(-1)).toBe(false)
    })
  })

  describe('dynamicDefaults keyword with custom form.ajvOptions', () => {
    it('generates uuid defaults on initial render and new array items when $data is enabled', async () => {
      const data = await render(
        {
          schema: {
            type: 'object',
            required: ['id', 'min', 'max'],
            properties: {
              id: { type: 'string' },
              min: {
                type: 'integer',
                exclusiveMaximum: {
                  $data: '1/max',
                },
              },
              max: { type: 'integer' },
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                  },
                  dynamicDefaults: {
                    id: 'uuid',
                  },
                },
              },
            },
            dynamicDefaults: {
              id: 'uuid',
            },
          },
          form: {
            ajvOptions: {
              $data: true,
            },
          },
        },
        {
          min: 1,
          max: 2,
          items: [{}],
        },
      )

      expect(data.id).toMatch(RE_UUID_V4)
      expect((data.items as Array<{ id?: string }>)[0]?.id).toMatch(RE_UUID_V4)
      expect(validity.at(-1)).toBe(true)

      const addButton = fixture.nativeElement.querySelector('add-reference-widget button') as HTMLButtonElement | null

      expect(addButton).not.toBeNull()

      addButton?.click()
      await flushValidation()

      const items = data.items as Array<{ id?: string }>

      expect(items).toHaveLength(2)
      expect(items[1]?.id).toMatch(RE_UUID_V4)
      expect(items[1]?.id).not.toBe(items[0]?.id)
    })
  })

  describe('switching from custom to default Ajv options', () => {
    it('resets back to the default Ajv validator without failing', async () => {
      await render(
        dataRangeSchema({ $data: true }),
        { min: 1, max: 2 },
      )

      expect(validity.at(-1)).toBe(true)

      fixture.componentRef.setInput('configSchema', uniqueAccessoriesSchema())
      fixture.componentRef.setInput('data', {
        accessories: [
          { accessoryID: 'accessory-1' },
          { accessoryID: 'accessory-1' },
        ],
      })
      fixture.detectChanges()
      await flushValidation()

      expect(validity.at(-1)).toBe(false)
    })
  })
})
