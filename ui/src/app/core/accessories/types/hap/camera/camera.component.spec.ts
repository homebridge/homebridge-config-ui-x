import type { ServiceTypeX } from '@/app/core/accessories/accessories.interfaces'
import type { FakeApi } from '@/testing/fakes/api.fake'
import type { ComponentFixture } from '@angular/core/testing'

import { TestBed } from '@angular/core/testing'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { Subject } from 'rxjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AccessoriesService } from '@/app/core/accessories/accessories.service'
import { CameraComponent } from '@/app/core/accessories/types/hap/camera/camera.component'
import { CameraManageComponent } from '@/app/core/accessories/types/hap/camera/camera.manage.component'
import { SettingsService } from '@/app/core/ui/settings.service'
import { fakeApi } from '@/testing/fakes/api.fake'
import { provideFakes, provideTestTranslate } from '@/testing/providers'

const CAMERA_URL = '/accessories/camera-1/snapshot'

describe('CameraComponent snapshot', () => {
  let api: FakeApi
  let fixture: ComponentFixture<CameraComponent>
  let intersect: (entries: { isIntersecting: boolean }[]) => void
  let objectUrls: number
  let revoked: string[]
  let settings: { env: Record<string, unknown>, envChanged: Subject<string> }

  beforeEach(() => {
    TestBed.resetTestingModule()
    vi.useFakeTimers()
    api = fakeApi()
    objectUrls = 0
    revoked = []
    settings = {
      env: {},
      envChanged: new Subject<string>(),
    }

    class FakeObserver {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        intersect = callback
      }

      observe() {}
      disconnect() {}
    }
    vi.stubGlobal('IntersectionObserver', FakeObserver)
    URL.createObjectURL = vi.fn(() => `blob:snapshot-${++objectUrls}`)
    URL.revokeObjectURL = vi.fn((url: string) => {
      revoked.push(url)
    })

    TestBed.configureTestingModule({
      imports: [CameraComponent],
      providers: [
        provideTestTranslate(),
        provideFakes({ api }),
        { provide: AccessoriesService, useValue: {} },
        {
          provide: SettingsService,
          useValue: settings,
        },
      ],
    })
  })

  afterEach(() => {
    fixture?.destroy()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  function render(): HTMLElement {
    fixture = TestBed.createComponent(CameraComponent)
    fixture.componentRef.setInput('service', {
      type: 'CameraRTPStreamManagement',
      uniqueId: 'camera-1',
      serviceName: 'Front Door',
      linkedServices: {},
    } as unknown as ServiceTypeX)
    fixture.detectChanges()
    return fixture.nativeElement as HTMLElement
  }

  async function flush() {
    await vi.advanceTimersByTimeAsync(0)
    fixture.detectChanges()
  }

  it('shows the snapshot as the background once it loads', async () => {
    api.respond('get', CAMERA_URL, new Blob(['jpeg'], { type: 'image/jpeg' }))
    const el = render()
    intersect([
      { isIntersecting: true },
    ])
    await flush()

    const img = el.querySelector('img.accessory-snapshot') as HTMLImageElement | null
    expect(img?.getAttribute('src')).toBe('blob:snapshot-1')
    expect(el.querySelector('.accessory-svg')).toBeNull()
    expect(api.callsTo('get', CAMERA_URL)[0].options).toEqual({ responseType: 'blob' })
  })

  it('keeps the icon when the snapshot fails', async () => {
    api.fail('get', CAMERA_URL, new Error('offline'))
    const el = render()
    intersect([
      { isIntersecting: true },
    ])
    await flush()

    expect(el.querySelector('img.accessory-snapshot')).toBeNull()
    expect(el.querySelector('.accessory-svg')).not.toBeNull()
  })

  it('revokes the previous object URL when a new snapshot arrives', async () => {
    api.respond('get', CAMERA_URL, () => new Blob(['jpeg']))
    render()
    intersect([
      { isIntersecting: true },
    ])
    await flush()
    await vi.advanceTimersByTimeAsync(15_000)

    expect(objectUrls).toBe(2)
    expect(revoked).toEqual(['blob:snapshot-1'])
  })

  it('drops the snapshot and stops refreshing when the option is turned off, and resumes when it is turned back on', async () => {
    api.respond('get', CAMERA_URL, new Blob(['jpeg']))
    const element = render()
    intersect([
      { isIntersecting: true },
    ])
    await flush()
    expect(element.querySelector('img.accessory-snapshot')).not.toBeNull()

    settings.env.accessoryCameras = false
    settings.envChanged.next('accessoryCameras')
    fixture.detectChanges()
    expect(element.querySelector('img.accessory-snapshot')).toBeNull()
    const callsWhenOff = api.callsTo('get', CAMERA_URL).length
    await vi.advanceTimersByTimeAsync(60_000)
    expect(api.callsTo('get', CAMERA_URL).length).toBe(callsWhenOff)

    settings.env.accessoryCameras = true
    settings.envChanged.next('accessoryCameras')
    await flush()
    expect(api.callsTo('get', CAMERA_URL).length).toBeGreaterThan(callsWhenOff)
    expect(element.querySelector('img.accessory-snapshot')).not.toBeNull()
  })

  it('stops refreshing while the tile is off screen', async () => {
    api.respond('get', CAMERA_URL, new Blob(['jpeg']))
    render()
    intersect([
      { isIntersecting: true },
    ])
    await flush()
    const callsOnScreen = api.callsTo('get', CAMERA_URL).length

    intersect([
      { isIntersecting: false },
    ])
    await vi.advanceTimersByTimeAsync(60_000)

    expect(api.callsTo('get', CAMERA_URL).length).toBe(callsOnScreen)
  })

  describe('refresh back-off', () => {
    /** Each request answers with what `outcome` returns: a Blob, or a rejection */
    let outcome: () => any

    beforeEach(() => {
      outcome = () => new Blob(['jpeg'])
      api.respond('get', CAMERA_URL, () => outcome())
    })

    it('keeps the last image when a refresh fails', async () => {
      render()
      intersect([
        { isIntersecting: true },
      ])
      await flush()
      expect(fixture.componentInstance.snapshotUrl()).toBe('blob:snapshot-1')

      outcome = () => Promise.reject(new Error('camera offline'))
      await vi.advanceTimersByTimeAsync(30_000)

      expect(fixture.componentInstance.snapshotUrl()).toBe('blob:snapshot-1')
      expect(revoked).toEqual([])
    })

    it('doubles the wait after a failed refresh, and resets to 15 seconds after a fast success', async () => {
      render()
      intersect([
        { isIntersecting: true },
      ])
      await flush()
      outcome = () => Promise.reject(new Error('camera offline'))
      await vi.advanceTimersByTimeAsync(15_000)
      expect(api.callsTo('get', CAMERA_URL)).toHaveLength(2)

      // The next wait is 30 seconds, not 15
      await vi.advanceTimersByTimeAsync(15_000)
      expect(api.callsTo('get', CAMERA_URL)).toHaveLength(2)
      await vi.advanceTimersByTimeAsync(15_000)
      expect(api.callsTo('get', CAMERA_URL)).toHaveLength(3)

      // The failure at 45 s doubled the wait to 60 s
      outcome = () => new Blob(['jpeg'])
      await vi.advanceTimersByTimeAsync(60_000)
      expect(api.callsTo('get', CAMERA_URL)).toHaveLength(4)
      await vi.advanceTimersByTimeAsync(15_000)
      expect(api.callsTo('get', CAMERA_URL)).toHaveLength(5)
    })

    it('waits for Retry-After after a busy (503) reply', async () => {
      render()
      intersect([
        { isIntersecting: true },
      ])
      await flush()
      outcome = () => Promise.reject(Object.assign(new Error('busy'), {
        status: 503,
        headers: {
          get: (name: string) => name === 'Retry-After'
            ? '45'
            : null,
        },
      }))
      await vi.advanceTimersByTimeAsync(15_000)
      expect(api.callsTo('get', CAMERA_URL)).toHaveLength(2)

      await vi.advanceTimersByTimeAsync(44_000)
      expect(api.callsTo('get', CAMERA_URL)).toHaveLength(2)
      await vi.advanceTimersByTimeAsync(1_000)
      expect(api.callsTo('get', CAMERA_URL)).toHaveLength(3)
    })

    it('shows the snapshot soon after a first reply with none (204)', async () => {
      outcome = () => null as unknown as Blob
      const el = render()
      intersect([
        { isIntersecting: true },
      ])
      await flush()
      expect(el.querySelector('img.accessory-snapshot')).toBeNull()
      expect(el.querySelector('.accessory-svg')).not.toBeNull()

      // The first request made the camera fetch one
      outcome = () => new Blob(['jpeg'])
      await vi.advanceTimersByTimeAsync(5_000)
      fixture.detectChanges()
      expect(el.querySelector('img.accessory-snapshot')).not.toBeNull()
    })

    it('doubles the wait for each 204 in a row, up to five minutes, and starts again after a snapshot', async () => {
      outcome = () => null as unknown as Blob
      render()
      intersect([
        { isIntersecting: true },
      ])
      await flush()

      let calls = 1
      for (const wait of [
        5_000,
        10_000,
        20_000,
        40_000,
        80_000,
        160_000,
        300_000,
        300_000,
      ]) {
        await vi.advanceTimersByTimeAsync(wait - 1)
        expect(api.callsTo('get', CAMERA_URL)).toHaveLength(calls)
        await vi.advanceTimersByTimeAsync(1)
        calls += 1
        expect(api.callsTo('get', CAMERA_URL)).toHaveLength(calls)
      }

      outcome = () => new Blob(['jpeg'])
      await vi.advanceTimersByTimeAsync(300_000)
      outcome = () => null as unknown as Blob
      await vi.advanceTimersByTimeAsync(15_000)
      calls = api.callsTo('get', CAMERA_URL).length
      await vi.advanceTimersByTimeAsync(5_000)
      expect(api.callsTo('get', CAMERA_URL)).toHaveLength(calls + 1)
    })
  })
})

describe('CameraComponent clicks', () => {
  let fixture: ComponentFixture<CameraComponent>
  let open: ReturnType<typeof vi.fn>

  beforeEach(() => {
    TestBed.resetTestingModule()
    vi.stubGlobal('IntersectionObserver', class {
      observe() {}
      disconnect() {}
    })
    TestBed.configureTestingModule({
      imports: [CameraComponent],
      providers: [
        provideTestTranslate(),
        provideFakes({
          api: fakeApi(),
        }),
        { provide: AccessoriesService, useValue: {} },
        {
          provide: SettingsService,
          useValue: {
            env: {},
            envChanged: new Subject<string>(),
          },
        },
      ],
    })
    open = vi.fn()
    TestBed.inject(NgbModal).open = open as any
    fixture = TestBed.createComponent(CameraComponent)
    fixture.componentRef.setInput('service', {
      type: 'CameraRTPStreamManagement',
      uniqueId: 'camera-1',
      serviceName: 'Front Door',
      linkedServices: {},
    } as unknown as ServiceTypeX)
    fixture.componentRef.setInput('readyForControl', true)
    fixture.detectChanges()
  })

  afterEach(() => {
    fixture.destroy()
    vi.unstubAllGlobals()
  })

  function click(el: HTMLElement) {
    el.dispatchEvent(new MouseEvent('mousedown', { button: 0, detail: 1 }))
    el.dispatchEvent(new MouseEvent('mouseup', { button: 0, detail: 1 }))
  }

  it('opens the control window, like the other tiles, when the tile body is clicked', () => {
    click(fixture.nativeElement.querySelector('.accessory-box'))

    expect(open).toHaveBeenCalledTimes(1)
    const [component, options] = open.mock.calls[0]
    expect(component).toBe(CameraManageComponent)
    expect(options).toMatchObject({ size: 'md', backdrop: 'static' })
  })

  it('opens the same window on a long press, so there is only one', () => {
    vi.useFakeTimers()
    const box = fixture.nativeElement.querySelector('.accessory-box') as HTMLElement
    box.dispatchEvent(new MouseEvent('mousedown', { button: 0, detail: 1 }))
    vi.advanceTimersByTime(1_000)
    box.dispatchEvent(new MouseEvent('mouseup', { button: 0, detail: 1 }))
    vi.useRealTimers()

    expect(open).toHaveBeenCalledTimes(1)
    expect(open.mock.calls[0][0]).toBe(CameraManageComponent)
  })

  it('opens the window even before characteristic control is ready', () => {
    fixture.componentRef.setInput('readyForControl', false)
    fixture.detectChanges()

    click(fixture.nativeElement.querySelector('.accessory-box'))

    expect(open).toHaveBeenCalled()
  })
})

describe('CameraComponent with camera views turned off', () => {
  let api: FakeApi
  let fixture: ComponentFixture<CameraComponent>
  let intersect: (entries: { isIntersecting: boolean }[]) => void
  let accessories: { showAccessoryInformation: ReturnType<typeof vi.fn> }
  let open: ReturnType<typeof vi.fn>

  beforeEach(() => {
    TestBed.resetTestingModule()
    vi.useFakeTimers()
    api = fakeApi()
    api.respond('get', CAMERA_URL, new Blob(['jpeg']))
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        intersect = callback
      }

      observe() {}
      disconnect() {}
    })
    accessories = {
      showAccessoryInformation: vi.fn(),
    }

    TestBed.configureTestingModule({
      imports: [CameraComponent],
      providers: [
        provideTestTranslate(),
        provideFakes({ api }),
        {
          provide: SettingsService,
          useValue: {
            env: { accessoryCameras: false },
            envChanged: new Subject<string>(),
          },
        },
        { provide: AccessoriesService, useValue: accessories },
      ],
    })
    open = vi.fn()
    TestBed.inject(NgbModal).open = open as any

    fixture = TestBed.createComponent(CameraComponent)
    fixture.componentRef.setInput('service', {
      type: 'CameraRTPStreamManagement',
      uniqueId: 'camera-1',
      serviceName: 'Front Door',
      linkedServices: {},
    } as unknown as ServiceTypeX)
    fixture.componentRef.setInput('readyForControl', true)
    fixture.detectChanges()
  })

  afterEach(() => {
    fixture?.destroy()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('never fetches a snapshot or refreshes, and keeps the icon', async () => {
    intersect([
      { isIntersecting: true },
    ])
    await vi.advanceTimersByTimeAsync(60_000)
    fixture.detectChanges()

    expect(api.callsTo('get', CAMERA_URL)).toHaveLength(0)
    expect(fixture.nativeElement.querySelector('img.accessory-snapshot')).toBeNull()
    expect(fixture.nativeElement.querySelector('.accessory-svg')).not.toBeNull()
  })

  it('still opens the control window when clicked, which then leaves out the live video', () => {
    const el = fixture.nativeElement.querySelector('.accessory-box') as HTMLElement
    el.dispatchEvent(new MouseEvent('mousedown', { button: 0, detail: 1 }))
    el.dispatchEvent(new MouseEvent('mouseup', { button: 0, detail: 1 }))

    expect(open.mock.calls[0][0]).toBe(CameraManageComponent)
    expect(accessories.showAccessoryInformation).not.toHaveBeenCalled()
  })
})
