import { ComponentFixture, TestBed } from '@angular/core/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AptPackageModalComponent } from '@/app/modules/status/widgets/update-info-widget/apt-package-modal/apt-package-modal.component'
import { AptPackageService } from '@/app/modules/status/widgets/update-info-widget/apt-package.service'
import { AptPackageDetails } from '@/app/modules/status/widgets/widgets.interfaces'
import { activeModalStub, fakeApi, toastrStub } from '@/testing'
import { provideFakes, provideTestTranslate } from '@/testing/providers'

describe('AptPackageModalComponent', () => {
  let activeModal: ReturnType<typeof activeModalStub>
  let api: ReturnType<typeof fakeApi>
  let toastr: ReturnType<typeof toastrStub>
  let aptPackage: AptPackageService
  let element: HTMLElement
  let detectChanges: () => void
  let fixture: ComponentFixture<AptPackageModalComponent>

  function create(details: Partial<AptPackageDetails> = {}): AptPackageModalComponent {
    TestBed.configureTestingModule({
      providers: [
        ...provideFakes({ api, activeModal, toastr }),
        ...provideTestTranslate(),
      ],
    })
    aptPackage = TestBed.inject(AptPackageService)
    aptPackage.load({
      currentVersion: '2.0.31',
      latestVersion: '2.0.31',
      latestReleaseBody: '',
      updateAvailable: false,
      channel: 'stable',
      channelVersions: {
        stable: '2.0.31',
        beta: '2.0.32-beta.20261226',
        alpha: '2.0.32-alpha.20261223',
        legacy: '2.0.32-legacy.20261221',
      },
      canSetChannel: true,
      canStartJobs: true,
      ...details,
    })
    return open()
  }

  /** Opens the window (again), as the widget does. */
  function open(): AptPackageModalComponent {
    fixture = TestBed.createComponent(AptPackageModalComponent)
    element = fixture.nativeElement
    detectChanges = () => fixture.detectChanges()
    detectChanges()
    return fixture.componentInstance
  }

  const text = (selector: string) => [
    ...element.querySelectorAll(selector),
  ].map(item => item.textContent!.replace(/\s+/g, ' ').trim())
  const channelInputs = () => [
    ...element.querySelectorAll<HTMLInputElement>('.list-group input[type="radio"]'),
  ]
  const clickRow = (name: string) => {
    [
      ...element.querySelectorAll<HTMLElement>('.list-group label'),
    ].find(row => row.textContent!.includes(name))!.click()
    detectChanges()
  }

  beforeEach(() => {
    activeModal = activeModalStub()
    api = fakeApi()
    toastr = toastrStub()
  })

  it('shows the installed version, the channels, and a link to read more', () => {
    create()

    expect(text('.modal-body h5')).toEqual(['v2.0.31'])
    expect(text('[aria-current="true"]')).toEqual([
      expect.stringMatching(/^Stable v2\.0\.31/),
    ])
    expect(text('.modal-body')[0]).toContain('Beta v2.0.32-beta.20261226')
    expect(text('.modal-footer .btn-primary')).toEqual(['form.button_more_info'])
    expect(element.querySelector('markdown')).toBeNull()
  })

  it('shows what changes with an update, and closes as confirmed to start it', () => {
    create({ currentVersion: '2.0.30', updateAvailable: true, latestReleaseBody: 'what changed' })

    expect(text('.modal-body h5')).toEqual(['v2.0.30 \u2192 v2.0.31'])
    expect(text('.modal-body')[0]).toContain('status.widget.info.apt_update_message')
    expect(element.querySelector('markdown')).not.toBeNull()
    expect(text('.modal-footer .btn-primary')).toEqual(['plugins.button_update'])

    element.querySelector<HTMLButtonElement>('.modal-footer .btn-primary')!.click()

    expect(activeModal.close).toHaveBeenCalledTimes(1)
    expect(activeModal.dismiss).not.toHaveBeenCalled()
  })

  it('does not start an update when it is closed', () => {
    create({ updateAvailable: true })

    element.querySelector<HTMLButtonElement>('.modal-footer .btn-elegant')!.click()

    expect(activeModal.dismiss).toHaveBeenCalled()
    expect(activeModal.close).not.toHaveBeenCalled()
  })

  // This is how it is after a change from beta. apt sorts alpha before beta
  it.each([
    ['stable', 'Stable'],
    ['alpha', 'Alpha'],
  ] as const)('says why there is no update from %s when it is older', (channel, name) => {
    create({ currentVersion: '2.0.32-beta.20261226', channel })

    expect(text('[aria-current="true"]')).toEqual([
      expect.stringMatching(new RegExp(`^${name}.*apt_channel_older`)),
    ])
    expect(text('.list-group .orange-text')).toHaveLength(1)
  })

  it('has legacy for its own users only', () => {
    // It has Homebridge 1.x, but apt would install it over any other channel
    expect(create().channels().map(channel => channel.id)).toEqual(['stable', 'beta', 'alpha'])

    TestBed.resetTestingModule()
    expect(create({ channel: 'legacy' }).channels().filter(channel => channel.isSelected).map(channel => channel.id)).toEqual(['legacy'])
  })

  it('only shows the channels when they are not set in the usual file', () => {
    create({ canSetChannel: false })

    expect(channelInputs().map(input => input.disabled)).toEqual([true, true, true])
    expect(text('[aria-current="true"]')).toHaveLength(1)
  })

  it('has the commands for the other channels when the system does not allow the change from here', () => {
    create({ canSetChannel: false, canStartJobs: false })

    // In the box of the channels, because it is about them
    expect(text('.list-group > li').at(-1)).toContain('status.widget.info.apt_channel_manual')
    expect(text('.list-group code')).toEqual([
      'sudo systemctl start homebridge-package-channel@beta',
      'sudo systemctl start homebridge-package-channel@alpha',
    ])
    expect(element.querySelectorAll('.modal-body app-copy-button')).toHaveLength(2)
    expect(channelInputs().every(input => input.disabled)).toBe(true)

    TestBed.resetTestingModule()
    create()
    expect(text('.modal-body code')).toEqual([])
  })

  it('still lists the channels when their versions could not be loaded', () => {
    create({ latestVersion: null, channelVersions: {} })

    expect(text('[aria-current="true"]')).toEqual(['Stable status.widget.info.apt_stable_desc'])
  })

  describe('changing the channel', () => {
    const URL = '/platform-tools/linux/apt-package-channel'
    const DETAILS_URL = '/platform-tools/linux/apt-package'
    const selected = () => channelInputs().filter(input => input.checked).map(input => input.closest('label')!.textContent!.trim().split(/\s/)[0])
    const updateButton = () => element.querySelector<HTMLButtonElement>('button.btn-primary')
    const settle = async (time = 500) => {
      await vi.advanceTimersByTimeAsync(time)
      detectChanges()
    }
    const details = (channel: AptPackageDetails['channel'], latestVersion: string) => ({
      currentVersion: '2.0.31',
      latestVersion,
      latestReleaseBody: '',
      updateAvailable: latestVersion !== '2.0.31',
      channel,
      channelVersions: {},
      canSetChannel: true,
      canStartJobs: true,
    })
    /** An answer that comes when the test says so. */
    const later = () => {
      const answer = Promise.withResolvers<AptPackageDetails>()
      api.respond('put', URL, () => answer.promise)
      return answer
    }

    beforeEach(() => {
      vi.useFakeTimers()
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('happens on a click on the row, and then the update for it is there', async () => {
      const changed = details('beta', '2.0.32-beta.20261226')
      api.respond('put', URL, changed)
      create()
      expect(selected()).toEqual(['Stable'])
      expect(text('.modal-footer .btn-primary')).toEqual(['form.button_more_info'])

      clickRow('Beta')
      expect(selected()).toEqual(['Beta'])
      expect(text('[aria-current="true"]')).toEqual([
        expect.stringMatching(/^Beta/),
      ])
      await settle()

      expect(api.callsTo('put', URL).map(call => call.body)).toEqual([
        { channel: 'beta' },
      ])
      expect(aptPackage.aptPackage()).toEqual(changed)
      expect(toastr.success).toHaveBeenCalledTimes(1)
      // Nothing is installed yet: that is a choice of its own
      expect(activeModal.close).not.toHaveBeenCalled()
      expect(text('.modal-footer .btn-primary')).toEqual(['plugins.button_update'])
      expect(updateButton()!.disabled).toBe(false)
    })

    it('does not offer the update of the old channel in the meantime', async () => {
      create({ currentVersion: '2.0.30', updateAvailable: true })
      api.respond('put', URL, details('beta', '2.0.32-beta.20261226'))
      expect(updateButton()!.disabled).toBe(false)

      clickRow('Beta')
      expect(updateButton()!.disabled).toBe(true)

      await settle()
      expect(updateButton()!.disabled).toBe(false)
    })

    it('goes back to the channel in use when it fails, and can be tried again', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      create()
      api.fail('put', URL, {
        error: { message: 'no' },
      })
      api.respond('get', DETAILS_URL, details('stable', '2.0.31'))

      clickRow('Beta')
      await settle()

      expect(toastr.error).toHaveBeenCalledWith('no', 'toast.title_error')
      expect(toastr.success).not.toHaveBeenCalled()
      expect(selected()).toEqual(['Stable'])
      expect(text('[aria-current="true"]')).toEqual([
        expect.stringMatching(/^Stable/),
      ])

      api.respond('put', URL, details('beta', '2.0.32-beta.20261226'))
      await settle()
      clickRow('Beta')
      await settle()
      expect(selected()).toEqual(['Beta'])
    })

    it('only sends the last of some quick clicks', async () => {
      create()
      api.respond('put', URL, details('alpha', '2.0.32-alpha.20261223'))

      clickRow('Beta')
      await settle(200)
      clickRow('Alpha')
      await settle()

      expect(api.callsTo('put', URL).map(call => call.body)).toEqual([
        { channel: 'alpha' },
      ])
    })

    it('sends nothing when the user goes back at once', async () => {
      create()

      clickRow('Beta')
      await settle(200)
      clickRow('Stable')
      await settle()

      expect(api.calls).toEqual([])
    })

    it('is still saved when the window is closed right after the click', async () => {
      create()
      const changed = details('beta', '2.0.32-beta.20261226')
      api.respond('put', URL, changed)

      clickRow('Beta')
      fixture.destroy()
      await vi.advanceTimersByTimeAsync(500)

      expect(aptPackage.aptPackage()).toEqual(changed)
    })

    // Else the update could come from the channel that the user just left
    it('has no update to start until the last change is saved, also when the user goes back', async () => {
      create({ currentVersion: '2.0.30', updateAvailable: true })
      const beta = later()
      clickRow('Beta')
      await settle()

      clickRow('Stable')
      expect(selected()).toEqual(['Stable'])
      expect(updateButton()!.disabled).toBe(true)

      const stable = later()
      beta.resolve(details('beta', '2.0.32-beta.20261226'))
      await settle()
      expect(selected()).toEqual(['Stable'])
      expect(updateButton()!.disabled).toBe(true)

      stable.resolve({
        ...details('stable', '2.0.32'),
        updateAvailable: true,
      })
      await settle()
      expect(api.callsTo('put', URL).map(call => call.body)).toEqual([
        { channel: 'beta' },
        { channel: 'stable' },
      ])
      expect(updateButton()!.disabled).toBe(false)
    })

    it('shows a change that is still going on when the window is opened again', async () => {
      create({ currentVersion: '2.0.30', updateAvailable: true })
      const beta = later()
      clickRow('Beta')
      await settle()
      fixture.destroy()
      open()

      expect(selected()).toEqual(['Beta'])
      expect(updateButton()!.disabled).toBe(true)

      // The widget loads its details again, from before the change
      aptPackage.load({
        ...details('stable', '2.0.31'),
        updateAvailable: true,
      })
      detectChanges()
      expect(selected()).toEqual(['Beta'])

      beta.resolve(details('beta', '2.0.32-beta.20261226'))
      await settle()
      expect(selected()).toEqual(['Beta'])
      expect(text('.modal-body h5')[0]).toContain('v2.0.32-beta.20261226')
      expect(updateButton()!.disabled).toBe(false)
    })

    it('shows the new channel when the change was made although the request failed', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      create({ currentVersion: '2.0.30', updateAvailable: true })
      api.fail('put', URL, new Error('lost'))
      api.respond('get', DETAILS_URL, details('beta', '2.0.32-beta.20261226'))

      clickRow('Beta')
      await settle()

      expect(selected()).toEqual(['Beta'])
      expect(toastr.success).toHaveBeenCalledTimes(1)
      expect(toastr.error).not.toHaveBeenCalled()
      expect(text('.modal-body h5')[0]).toContain('v2.0.32-beta.20261226')
    })

    it('has no update to start while it is not known which channel is in use', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {})
      create({ currentVersion: '2.0.30', updateAvailable: true })
      api.fail('put', URL, new Error('lost'))
      api.fail('get', DETAILS_URL, new Error('lost'))

      clickRow('Beta')
      await settle()
      expect(selected()).toEqual(['Stable'])
      expect(toastr.error).toHaveBeenCalledTimes(1)
      expect(updateButton()!.disabled).toBe(true)

      aptPackage.load(details('beta', '2.0.32-beta.20261226'))
      detectChanges()
      expect(selected()).toEqual(['Beta'])
      expect(updateButton()!.disabled).toBe(false)
    })

    it('stays open when a later check fails', () => {
      create()

      aptPackage.load(null)
      detectChanges()

      expect(text('.modal-body h5')).toEqual(['v2.0.31'])
    })

    it('says to a legacy user, before the click, that there is no way back', () => {
      create({ channel: 'legacy', currentVersion: '2.0.32-legacy.20261221' })

      expect(text('.list-group > li').at(-1)).toBe('status.widget.info.apt_channel_from_legacy')
    })
  })
})
