import type { ComponentFixture } from '@angular/core/testing'

import { importProvidersFrom } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { Bootstrap5FrameworkModule } from '@ng-formworks/bootstrap5'
import { describe, expect, it } from 'vitest'

import { SchemaFormComponent } from '@/app/core/components/schema-form/schema-form.component'
import { makeSettings } from '@/testing'
import { provideFakes, provideTestTranslate } from '@/testing/providers'

/**
 * The description of a list or of a group in the settings of a plugin. The form library draws it as plain text of
 * normal size. Our patch of the library (`ui/patches/@ng-formworks+core+*`) gives it the two classes that the help
 * text of a field has, so a new version of the library cannot lose them unseen.
 */
describe('schemaFormComponent descriptions of lists and groups', () => {
  let fixture: ComponentFixture<SchemaFormComponent>

  async function render(properties: Record<string, unknown>, data: Record<string, unknown>, layout: unknown[]) {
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
    fixture = TestBed.createComponent(SchemaFormComponent)
    fixture.componentRef.setInput('configSchema', {
      schema: { type: 'object', properties },
      layout,
    })
    fixture.componentRef.setInput('data', data)
    fixture.detectChanges()
    await new Promise(resolve => setTimeout(resolve, 120))
    fixture.detectChanges()
  }

  const all = (selector: string): HTMLElement[] => [
    ...fixture.nativeElement.querySelectorAll(selector),
  ]

  it('shows the description of a list and of a group small and grey, like the help text of a field', async () => {
    await render(
      {
        rooms: {
          type: 'array',
          title: 'Rooms',
          description: 'All the rooms.',
          items: { type: 'string' },
        },
        account: {
          type: 'object',
          title: 'Account',
          description: 'Your account.',
          properties: {
            user: { type: 'string' },
          },
        },
      },
      {
        rooms: ['Hall'],
      },
      [
        'rooms',
        {
          key: 'account',
          type: 'fieldset',
          items: ['account.user'],
        },
        {
          type: 'fieldset',
          title: 'More',
          description: 'More settings.',
          items: [],
        },
      ],
    )

    for (const description of ['All the rooms.', 'Your account.', 'More settings.']) {
      const shown = all('.help-block').filter(x => x.textContent.trim() === description)
      expect(shown).toHaveLength(1)
      expect([...shown[0].classList]).toEqual(expect.arrayContaining(['grey-text', 'small']))
    }
  })
})
