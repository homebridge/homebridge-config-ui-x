import type { FakeApi } from '@/testing'

import { TestBed } from '@angular/core/testing'
import { beforeEach, describe, expect, it } from 'vitest'

import { SystemUpdatesModalComponent } from '@/app/modules/status/widgets/update-info-widget/system-updates-modal/system-updates-modal.component'
import { SystemUpdatesService } from '@/app/modules/status/widgets/update-info-widget/system-updates.service'
import { SystemUpdates } from '@/app/modules/status/widgets/widgets.interfaces'
import { activeModalStub, fakeApi, makeSettings } from '@/testing'
import { provideFakes, provideTestTranslate } from '@/testing/providers'

describe('SystemUpdatesModalComponent', () => {
  let api: FakeApi
  let element: HTMLElement
  let detectChanges: () => void

  const details: SystemUpdates = {
    updates: [
      {
        name: 'openssl',
        currentVersion: '3.5.1',
        latestVersion: '3.5.4',
        isSecurity: true,
      },
      {
        name: 'libc6',
        currentVersion: '2.41',
        latestVersion: '2.42',
        isSecurity: false,
      },
    ],
    securityMarks: 'some',
    listsDate: '2027-01-01T06:12:00Z',
    isOutdated: false,
    isChecking: false,
    hasCheckFailed: false,
    canCheck: true,
  }

  async function open(overrides: Partial<SystemUpdates> = {}, systemName = 'Raspberry Pi OS') {
    api.respond('get', '/platform-tools/linux/system-updates', {
      ...details,
      ...overrides,
    })
    TestBed.configureTestingModule({
      providers: [
        ...provideFakes({
          api,
          activeModal: activeModalStub(),
          settings: makeSettings({
            env: { canCheckSystemUpdates: true, systemName },
          }),
        }),
        ...provideTestTranslate(),
      ],
    })
    await TestBed.inject(SystemUpdatesService).load()
    const fixture = TestBed.createComponent(SystemUpdatesModalComponent)
    element = fixture.nativeElement
    detectChanges = () => fixture.detectChanges()
    detectChanges()
  }

  const text = () => element.querySelector('.modal-body')!.textContent!.replace(/\s+/g, ' ')
  const button = (label: string) => [
    ...element.querySelectorAll('button'),
  ].find(item => item.textContent!.includes(label))

  beforeEach(() => {
    api = fakeApi()
  })

  it('has no button that installs, but the command for it', async () => {
    await open()

    expect(text()).toContain('system_updates_many')
    expect(element.querySelector('code')!.textContent).toBe('sudo apt update && sudo apt upgrade')
    expect(button('plugins.button_update')).toBeUndefined()
  })

  it('shows the updates when asked', async () => {
    await open()
    expect(text()).not.toContain('openssl')

    button('system_show_list')!.click()
    detectChanges()

    const rows = [
      ...element.querySelectorAll('#system-updates-list li'),
    ].map(row => row.textContent!.replace(/\s+/g, ' ').trim())
    expect(rows).toEqual([
      'openssl status.widget.info.system_security_mark3.5.1 \u2192 3.5.4',
      'libc6 2.41 \u2192 2.42',
    ])
    expect(button('system_hide_list')!.getAttribute('aria-expanded')).toBe('true')
  })

  it.each([
    ['all', 'status.widget.info.system_security '],
    ['some', 'status.widget.info.system_security_some'],
    ['none', 'status.widget.info.system_security_none'],
  ] as const)('says what is known about security updates (%s)', async (securityMarks, expected) => {
    await open({ securityMarks })

    expect(`${text()} `).toContain(expected)
  })

  it('has no command and no list when nothing is waiting', async () => {
    await open({ updates: [] })

    expect(text()).toContain('status.homebridge.up_to_date')
    expect(text()).not.toContain('system_security')
    expect(element.querySelector('code')).toBeNull()
    expect(button('system_show_list')).toBeUndefined()
  })

  it('has the command but no button for a check on a system that does not allow it', async () => {
    await open({ updates: [], isOutdated: true, canCheck: false })

    expect(text()).toContain('accessories.control.unknown')
    expect(text()).toContain('system_lists_old')
    expect(element.querySelector('code')).not.toBeNull()
    expect(button('system_check_now')).toBeUndefined()
  })

  it('says that a list could not be loaded', async () => {
    await open({ hasCheckFailed: true })

    expect(text()).toContain('system_check_failed')
  })

  it('looks for updates now', async () => {
    await open()
    api.respond('put', '/platform-tools/linux/check-system-updates', { ...details, updates: null, isChecking: true })

    button('system_check_now')!.click()
    await TestBed.inject(SystemUpdatesService).load()
    detectChanges()

    expect(text()).toContain('status.homebridge.checking')
    expect(button('system_check_now')!.disabled).toBe(true)
    TestBed.inject(SystemUpdatesService).stop()
  })

  it.each([
    ['Raspberry Pi OS', 'fa-raspberry-pi'],
    ['Debian', 'fa-linux'],
  ])('has the icon of %s', async (systemName, icon) => {
    await open({}, systemName)

    expect(element.querySelector('.fab')!.classList).toContain(icon)
  })
})
