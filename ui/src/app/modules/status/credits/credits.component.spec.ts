/// <reference types="vite/client" />
import { TestBed } from '@angular/core/testing'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { TranslateService } from '@ngx-translate/core'
import { describe, expect, it } from 'vitest'

import { CreditsComponent } from '@/app/modules/status/credits/credits.component'
import { activeModalStub } from '@/testing'
import { provideTestTranslate } from '@/testing/providers'

const english = import.meta.glob<string>('/src/i18n/en.json', { query: '?raw', import: 'default', eager: true })

describe('the credits window', () => {
  function render(overrides: Record<string, string> = {}): HTMLElement {
    TestBed.configureTestingModule({
      imports: [CreditsComponent],
      providers: [
        provideTestTranslate(),
        {
          provide: NgbActiveModal,
          useValue: activeModalStub(),
        },
      ],
    })
    const translate = TestBed.inject(TranslateService)
    translate.setTranslation('en', {
      ...JSON.parse(english['/src/i18n/en.json']),
      ...overrides,
    })
    translate.use('en')
    const fixture = TestBed.createComponent(CreditsComponent)
    fixture.detectChanges()
    return fixture.nativeElement
  }

  it('reads its sentences from the user\'s language, keeping the names and links', () => {
    const page = render({
      'status.credits.ui_created': 'Ursprünglich erstellt von {{ link }}.',
      'status.credits.all_contributors': 'allen Mitwirkenden',
    })

    expect(page.textContent).toContain('Ursprünglich erstellt von oznu.')
    const contributors = Array.from(page.querySelectorAll('a')).filter(a => a.textContent === 'allen Mitwirkenden')
    expect(contributors.map(a => a.getAttribute('href'))).toEqual([
      'https://github.com/homebridge/homebridge/graphs/contributors',
      'https://github.com/homebridge/homebridge-config-ui-x/graphs/contributors',
    ])
  })

  it('shows every sentence in full in english, with its links', () => {
    const page = render()

    expect(page.textContent).toContain('Homebridge was originally created by Nick Farina.')
    expect(page.textContent).toContain('The original HomeKit API work was done by Khaos Tian in his HAP-NodeJS project.')
    expect(page.textContent).toContain('The hb-service utility was created by oznu.')
    // No placeholder or key is left showing
    expect(page.textContent).not.toMatch(/\{\{|status\.credits\./)
    const link = Array.from(page.querySelectorAll('a')).find(a => a.textContent === 'Nick Farina')!
    expect(link.getAttribute('href')).toBe('https://twitter.com/nfarina')
    expect(link.getAttribute('target')).toBe('_blank')
  })
})
