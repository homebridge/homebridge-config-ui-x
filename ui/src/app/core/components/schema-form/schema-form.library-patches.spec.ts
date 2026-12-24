import type { ComponentFixture } from '@angular/core/testing'

import { CdkDropList } from '@angular/cdk/drag-drop'
import { importProvidersFrom } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'
import { Bootstrap5FrameworkModule } from '@ng-formworks/bootstrap5'
import { describe, expect, it } from 'vitest'

import { SchemaFormComponent } from '@/app/core/components/schema-form/schema-form.component'
import { makeSettings } from '@/testing'
import { provideFakes, provideTestTranslate } from '@/testing/providers'

const RE_SPACE = /\s+/g

/**
 * What our patches in `ui/patches/@ng-formworks+*` change in the real form, so
 * that a new version of the library cannot lose one of them unseen. The custom
 * ajv keywords have their own specs (schema-form-ajv, schema-form.dynamic-defaults).
 */
describe('schemaFormComponent library patches', () => {
  let fixture: ComponentFixture<SchemaFormComponent>
  let emitted: any
  let valid: boolean | undefined

  const settle = async () => {
    await new Promise(resolve => setTimeout(resolve, 120))
    fixture.detectChanges()
  }

  async function render(properties: Record<string, unknown>, data: Record<string, unknown>, layout?: unknown[], required: string[] = []) {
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
    valid = undefined
    fixture = TestBed.createComponent(SchemaFormComponent)
    fixture.componentInstance.dataChange.subscribe(value => emitted = structuredClone(value))
    fixture.componentInstance.isValid.subscribe(value => valid = value)
    fixture.componentRef.setInput('configSchema', {
      schema: { type: 'object', required, properties },
      layout,
    })
    fixture.componentRef.setInput('data', data)
    fixture.detectChanges()
    await settle()
  }

  const all = <T extends HTMLElement>(selector: string): T[] => [
    ...fixture.nativeElement.querySelectorAll(selector),
  ]
  const texts = (selector: string) => all(selector).map(x => x.textContent.replace(RE_SPACE, ' ').trim())

  describe('tick boxes', () => {
    it('draws a tick box in our own style', async () => {
      await render({
        on: { type: 'boolean', title: 'On' },
      }, { on: true })

      const label = all<HTMLInputElement>('input[type=checkbox]')[0].closest('label')!
      expect(label.classList).toContain('hb-uix-switch')
      expect(label.querySelectorAll('.hb-uix-slider.hb-uix-round')).toHaveLength(1)
    })

    it('draws each box of a multiple choice in our own style, with an id of its own', async () => {
      const days = {
        type: 'array',
        items: {
          type: 'string',
          enum: ['mon', 'tue'],
        },
      }
      await render({ days, others: days }, {
        days: ['mon'],
      })

      const boxes = all<HTMLInputElement>('input[type=checkbox]')
      expect(boxes).toHaveLength(4)
      for (const box of boxes) {
        const label = box.closest('label')!
        expect(label.classList).toContain('hb-uix-switch')
        expect(label.querySelectorAll('.hb-uix-slider.hb-uix-round')).toHaveLength(1)
        expect(label.htmlFor).toBe(box.id)
      }
      expect(new Set(boxes.map(box => box.id)).size).toBe(4)
    })

    it('reads an untouched tick box as false, so a condition on it works at once', async () => {
      await render(
        {
          pulse: { type: 'boolean' },
          state: { type: 'string', title: 'State' },
        },
        {},
        [
          'pulse',
          {
            key: 'state',
            condition: { functionBody: 'return model.pulse === false' },
          },
        ],
      )

      expect(emitted).toEqual({ pulse: false })
      expect(texts('label')).toContain('State')
    })
  })

  it('leaves every radio button visible, chosen or not', async () => {
    await render({
      colour: {
        type: 'string',
        enum: ['red', 'green', 'blue'],
      },
    }, { colour: 'green' }, [
      { key: 'colour', type: 'radios' },
    ])

    const buttons = all<HTMLInputElement>('input[type=radio]')
    expect(buttons).toHaveLength(3)
    // our tick box style hides the browser's own button
    expect(buttons.filter(button => button.closest('.hb-uix-switch'))).toEqual([])
  })

  describe('a list', () => {
    const list = {
      type: 'array',
      title: 'Rooms',
      description: 'All the rooms.',
      items: {
        type: 'object',
        properties: {
          room: { type: 'string', title: 'Room' },
        },
      },
    }

    it('has its title and its description once', async () => {
      await render({ list }, {
        list: [
          { room: 'Hall' },
        ],
      })

      expect(texts('.legend').filter(text => text === 'Rooms')).toHaveLength(1)
      expect(texts('.help-block').filter(text => text === 'All the rooms.')).toHaveLength(1)
    })

    it('has our classes, which the theme styles', async () => {
      await render({ list }, {
        list: [
          { room: 'Hall' },
        ],
      })

      expect(all('.list-group.list-group-hb')).toHaveLength(1)
      expect(all('.list-group-item.list-group-item-hb')).toHaveLength(1)
    })

    it('has an add button in the main colour, with the text the plugin chose', async () => {
      await render({ list }, { list: [] }, [
        {
          key: 'list',
          type: 'array',
          buttonText: 'One more room',
          items: ['list[].room'],
        },
      ])

      expect(texts('button.btn-primary')).toEqual(['One more room'])
    })
  })

  it('marks a required field with a star right after its name', async () => {
    await render({
      host: { type: 'string', title: 'Host' },
      port: { type: 'string', title: 'Port' },
    }, {}, undefined, ['host'])

    expect(all('label').map(label => label.textContent.trim())).toEqual(['Host*', 'Port'])
  })

  it('marks a required list with a star too', async () => {
    const list = {
      type: 'array',
      items: { type: 'string' },
    }
    await render({
      rooms: { ...list, title: 'Rooms' },
      doors: { ...list, title: 'Doors' },
    }, {}, undefined, ['rooms'])

    expect(texts('.legend')).toEqual(expect.arrayContaining(['Rooms*', 'Doors']))
  })

  it('shows the help text of a field small and grey', async () => {
    await render({
      host: { type: 'string', description: 'The address.' },
    }, {})

    const help = all('.help-block').find(x => x.textContent.includes('The address.'))!
    expect([...help.classList]).toEqual(expect.arrayContaining(['grey-text', 'small']))
  })

  it('shows the description of a group once', async () => {
    await render(
      {
        account: {
          type: 'object',
          title: 'Account',
          description: 'Your account.',
          properties: {
            user: { type: 'string' },
          },
        },
      },
      {},
      [
        {
          key: 'account',
          type: 'fieldset',
          items: ['account.user'],
        },
      ],
    )

    expect(texts('.help-block').filter(text => text === 'Your account.')).toHaveLength(1)
  })

  it('forgets the ajv options of one form when the next one is shown', async () => {
    await render({
      host: { type: 'string' },
    }, {})
    fixture.componentRef.setInput('configSchema', {
      schema: {
        type: 'object',
        properties: {
          host: { type: 'string' },
        },
      },
      form: {
        ajvOptions: { strict: true },
      },
    })
    fixture.componentRef.setInput('data', {})
    fixture.detectChanges()
    await settle()

    // 'hint' is no json schema word, which strict does not accept
    fixture.componentRef.setInput('configSchema', {
      schema: {
        type: 'object',
        dynamicDefaults: { id: 'uuid' },
        properties: {
          id: { type: 'string', hint: 'x' },
        },
      },
    })
    fixture.componentRef.setInput('data', {})
    fixture.detectChanges()
    await settle()

    expect(emitted.id).toHaveLength(36)
  })

  it('draws the arrow of a section that opens with our icon font', async () => {
    await render({
      host: { type: 'string' },
    }, {}, [
      {
        type: 'section',
        title: 'More',
        expandable: true,
        items: ['host'],
      },
    ])

    const styles = [
      ...document.querySelectorAll('style'),
    ].map(x => x.textContent).join('')
    expect(styles).toMatch(/\.expandable[^{]*>\s*legend[^{]*:before[^}]*Font Awesome 7 Free/)
  })

  it('puts the text of the add button on that button only, and not on every tab', async () => {
    await render(
      {
        tvs: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              tv: { type: 'string' },
            },
          },
        },
      },
      {
        tvs: [
          { tv: 'Hall' },
          { tv: 'Attic' },
        ],
      },
      [
        {
          key: 'tvs',
          type: 'tabarray',
          title: '{{ value.tv }}',
          buttonText: 'Add a TV',
          items: [
            {
              type: 'div',
              items: ['tvs[].tv'],
            },
          ],
        },
      ],
    )

    expect(texts('.nav-link')).toEqual(['Hall', 'Attic', 'Add a TV'])
  })

  it('draws a form with a pattern that is only valid without the unicode flag, and still checks it', async () => {
    const code = { type: 'string', pattern: '^[a-z]+\\-[0-9]+$' }

    await render({ code }, { code: 'ab-12' })
    expect(all('input')).toHaveLength(1)
    expect(all('input.ng-invalid')).toHaveLength(0)
    expect(valid).toBe(true)

    await render({ code }, { code: 'ab12' })
    expect(all('input.ng-invalid')).toHaveLength(1)
    expect(valid).toBe(false)
  })

  describe('a condition on the item of a list', () => {
    const items = [
      { kind: 'plain' },
      { kind: 'locked', code: 'first' },
      { kind: 'plain' },
      { kind: 'locked', code: 'second' },
    ]

    const renderLocks = (condition: string) => render(
      {
        locks: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              kind: { type: 'string' },
              code: { type: 'string', title: 'Code' },
            },
          },
        },
      },
      {
        locks: structuredClone(items),
      },
      [
        {
          key: 'locks',
          type: 'array',
          items: [
            {
              type: 'div',
              items: [
                'locks[].kind',
                {
                  key: 'locks[].code',
                  condition: { functionBody: condition },
                },
              ],
            },
          ],
        },
      ],
    )

    it('keeps the right values when an item before it is removed', async () => {
      await renderLocks('return model.locks[arrayIndices].kind === "locked"')
      all('button.btn-close')[0].click()
      fixture.detectChanges()
      await settle()

      expect(emitted.locks).toEqual(items.slice(1))
    })

    it('keeps the right values when an item is moved', async () => {
      await renderLocks('return model.locks[arrayIndices].kind === "locked"')
      // the one with an element for each item, and one for the add button
      const list = fixture.debugElement.queryAll(By.directive(CdkDropList))
        .find(x => x.nativeElement.children.length === items.length + 1)!
      list.triggerEventHandler('cdkDropListDropped', { previousIndex: 0, currentIndex: 1 })
      fixture.detectChanges()
      await settle()

      expect(emitted.locks).toEqual([items[1], items[0], items[2], items[3]])
    })

    it('also works when the plugin wrote a dot before the bracket', async () => {
      await renderLocks('return model.locks.[arrayIndices].kind === "locked"')

      expect(texts('label').filter(text => text === 'Code')).toHaveLength(2)
    })
  })
})
