import { TestBed } from '@angular/core/testing'
import { TranslateService } from '@ngx-translate/core'
import { beforeEach, describe, expect, it } from 'vitest'

import { HttpErrorService } from '@/app/core/utilities/http-error.service'
import { provideTestTranslate } from '@/testing/providers'

describe('HttpErrorService', () => {
  let service: HttpErrorService

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideTestTranslate(),
      ],
    })
    service = TestBed.inject(HttpErrorService)
  })

  it('shows the message the server sent', () => {
    expect(service.toToastMessage({
      error: { message: 'Username already taken' },
    })).toBe('Username already taken')
  })

  it('shows its own text, with the host name in it, when the server refused the host name of the request', () => {
    TestBed.inject(TranslateService).setTranslation('en', { 'login.host_refused': 'Nicht unter {{host}}' })

    // The message of the server is English only, and it is all that the user has on the page
    expect(service.toToastMessage({
      status: 403,
      error: {
        message: 'The UI cannot be used without a login at the host name "home.example.com".',
        refusedHost: 'home.example.com',
      },
    })).toBe('Nicht unter home.example.com')
  })

  it.each([
    ['empty', ''],
    [
      'not a text',
      { name: 'home.example.com' },
    ],
  ])('keeps to the message of the server when the refused host name is %s', (_case, refusedHost) => {
    expect(service.toToastMessage({
      error: { message: 'Forbidden here', refusedHost },
    })).toBe('Forbidden here')
  })

  it.each([
    [
      'a blank server message',
      {
        error: { message: '   ' },
      },
    ],
    [
      'a non-string server message',
      {
        error: {
          message: { detail: 'nope' },
        },
      },
    ],
    [
      'no error body',
      { status: 500 },
    ],
    [
      'a locally thrown error',
      new Error('LevelControl cluster not found'),
    ],
    ['null', null],
    ['undefined', undefined],
  ])('falls back to the generic message for %s', (_case, err) => {
    // Nothing is loaded in tests, so translate returns the key itself - which
    // is the point: the assertion pins the key, not the English wording
    expect(service.toToastMessage(err)).toBe('toast.api_error_generic')
  })
})
