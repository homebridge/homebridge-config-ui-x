import type { CameraStreamState } from '@/app/core/accessories/camera-stream.service'
import type { ComponentFixture } from '@angular/core/testing'

import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CameraStreamService } from '@/app/core/accessories/camera-stream.service'
import { CameraLiveViewComponent } from '@/app/core/accessories/types/hap/camera/camera-live-view.component'
import { SettingsService } from '@/app/core/ui/settings.service'
import { provideTestTranslate } from '@/testing/providers'

describe('CameraLiveViewComponent', () => {
  let fixture: ComponentFixture<CameraLiveViewComponent>
  let state: ReturnType<typeof signal<CameraStreamState>>
  let audio: ReturnType<typeof signal<boolean>>
  let transcoded: ReturnType<typeof signal<boolean>>
  let direct: ReturnType<typeof signal<{ mid: string, width: number, height: number } | undefined>>
  let details: ReturnType<typeof signal<string | undefined>>
  let settingsEnv: { accessoryControl?: { debug?: boolean } }
  let stream: { details: typeof details, debug: boolean, state: typeof state, audio: typeof audio, transcoded: typeof transcoded, direct: typeof direct, start: ReturnType<typeof vi.fn>, stop: ReturnType<typeof vi.fn> }

  beforeEach(() => {
    state = signal<CameraStreamState>({ status: 'connecting' })
    audio = signal(false)
    transcoded = signal(false)
    direct = signal(undefined)
    details = signal<string | undefined>(undefined)
    settingsEnv = {}
    stream = {
      details,
      debug: false,
      state,
      audio,
      transcoded,
      direct,
      start: vi.fn(async () => {}),
      stop: vi.fn(async () => {}),
    }

    TestBed.configureTestingModule({
      imports: [CameraLiveViewComponent],
      providers: [
        provideTestTranslate(),
        {
          provide: SettingsService,
          useValue: { env: settingsEnv },
        },
      ],
    })
    TestBed.overrideComponent(CameraLiveViewComponent, {
      set: {
        providers: [
          { provide: CameraStreamService, useValue: stream },
        ],
      },
    })

    createFixture()
  })

  function createFixture() {
    fixture = TestBed.createComponent(CameraLiveViewComponent)
    fixture.componentRef.setInput('uniqueId', 'camera-1')
    fixture.detectChanges()
  }

  afterEach(() => {
    fixture.destroy()
  })

  function statusText(): string {
    return (fixture.nativeElement.querySelector('[role="status"]') as HTMLElement).textContent.trim()
  }

  it('starts the stream for the camera in its video element', () => {
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement

    expect(stream.start).toHaveBeenCalledWith('camera-1', video)
    expect(video.hasAttribute('autoplay')).toBe(true)
    expect(video.hasAttribute('playsinline')).toBe(true)
    expect(video.hasAttribute('muted')).toBe(true)
    expect(statusText()).toBe('accessories.live_view.connecting')
  })

  it('moves through the status lines', () => {
    state.set({ status: 'live' })
    fixture.detectChanges()
    expect(statusText()).toBe('accessories.live_view.live')

    state.set({ status: 'ended', reason: 'Camera went offline' })
    fixture.detectChanges()
    expect(statusText()).toBe('accessories.live_view.ended')
    expect(fixture.componentInstance.status()).toEqual({
      key: 'accessories.live_view.ended',
      params: { reason: 'Camera went offline' },
    })

    state.set({ status: 'error', message: 'Camera is busy' })
    fixture.detectChanges()
    expect(statusText()).toBe('accessories.live_view.error')
    expect(fixture.componentInstance.status().params).toEqual({ message: 'Camera is busy' })
  })

  it('shows the unsupported message without a video element', () => {
    state.set({ status: 'unsupported' })
    fixture.detectChanges()

    expect(fixture.nativeElement.querySelector('video')).toBeNull()
    expect(statusText()).toBe('accessories.live_view.unsupported')
  })

  function soundButton(): HTMLButtonElement | null {
    return fixture.nativeElement.querySelector('button[aria-pressed]')
  }

  it('shows no sound button when the camera has no audio', () => {
    expect(soundButton()).toBeNull()
  })

  it('unmutes the video from the sound button and reports it as pressed', () => {
    audio.set(true)
    fixture.detectChanges()
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement
    expect(soundButton()!.getAttribute('aria-pressed')).toBe('false')

    soundButton()!.click()
    fixture.detectChanges()
    expect(video.muted).toBe(false)
    expect(soundButton()!.getAttribute('aria-pressed')).toBe('true')
    expect(soundButton()!.querySelector('.fa-volume-high')).not.toBeNull()

    soundButton()!.click()
    fixture.detectChanges()
    expect(video.muted).toBe(true)
    expect(soundButton()!.getAttribute('aria-pressed')).toBe('false')
    expect(soundButton()!.querySelector('.fa-volume-xmark')).not.toBeNull()
  })

  it('notes that the video was converted only when the server transcoded it', () => {
    expect(fixture.nativeElement.textContent).not.toContain('accessories.live_view.transcoded')

    transcoded.set(true)
    fixture.detectChanges()
    expect(fixture.nativeElement.textContent).toContain('accessories.live_view.transcoded')
  })

  it('notes a view straight from the camera only when it plays one', () => {
    expect(fixture.nativeElement.textContent).not.toContain('accessories.live_view.direct')

    direct.set({ mid: '1', width: 1280, height: 720 })
    fixture.detectChanges()
    expect(fixture.nativeElement.textContent).toContain('accessories.live_view.direct')
  })

  it('sets the stream debug flag from the accessory control setting before it starts', () => {
    fixture.destroy()
    settingsEnv.accessoryControl = { debug: true }
    let debugAtStart: boolean | undefined
    stream.start.mockImplementation(async () => {
      debugAtStart = stream.debug
    })
    createFixture()

    expect(debugAtStart).toBe(true)
  })

  it('shows the details line only when there are details', () => {
    expect(fixture.nativeElement.querySelector('.font-monospace')).toBeNull()

    details.set('1280x720 30fps')
    fixture.detectChanges()
    expect(fixture.nativeElement.querySelector('.font-monospace').textContent.trim()).toBe('1280x720 30fps')
  })

  it('shows the video full screen from the Full screen button', () => {
    fixture.destroy()
    const proto = HTMLVideoElement.prototype as any
    proto.requestFullscreen = vi.fn()
    createFixture()
    const video = fixture.nativeElement.querySelector('video') as any
    fixture.componentInstance.fullscreen()
    expect(video.requestFullscreen).toHaveBeenCalledTimes(1)

    const button = Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('button'))
      .find(b => b.textContent.includes('accessories.live_view.fullscreen'))
    expect(button).toBeDefined()
    button!.click()
    expect(video.requestFullscreen).toHaveBeenCalledTimes(2)
    delete proto.requestFullscreen
  })

  describe('full screen on an iPhone', () => {
    let homeScreen: boolean

    /** An iPhone: no standard full screen, only Safari's own video player */
    function asIphone(options: { homeScreen: boolean }): any {
      fixture.destroy()
      homeScreen = options.homeScreen
      Object.defineProperty(navigator, 'standalone', {
        configurable: true,
        get: () => homeScreen,
      })
      const proto = HTMLVideoElement.prototype as any
      proto.webkitEnterFullscreen = vi.fn()
      createFixture()
      return fixture.nativeElement.querySelector('video')
    }

    function fullscreenButton(): HTMLButtonElement {
      return Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('button'))
        .find(b => b.textContent.includes('accessories.live_view.fullscreen'))!
    }

    function frame(): HTMLElement {
      return fixture.nativeElement.querySelector('.camera-live-frame')
    }

    afterEach(() => {
      delete (navigator as any).standalone
      delete (HTMLVideoElement.prototype as any).webkitEnterFullscreen
    })

    it('opens Safari\'s own video player in Safari', () => {
      const video = asIphone({ homeScreen: false })

      fullscreenButton().click()
      fixture.detectChanges()

      expect(video.webkitEnterFullscreen).toHaveBeenCalledTimes(1)
      expect(fixture.nativeElement.querySelector('.camera-live-filled')).toBeNull()
    })

    it('fills the page in a web app opened from the home screen, where Safari\'s player does not open', () => {
      const video = asIphone({ homeScreen: true })

      fullscreenButton().click()
      fixture.detectChanges()

      expect(video.webkitEnterFullscreen).not.toHaveBeenCalled()
      expect(frame().classList).toContain('camera-live-filled')
      // The same video element, so the stream plays on
      expect(frame().querySelector('video')).toBe(video)

      const close = frame().querySelector('.camera-live-close') as HTMLButtonElement
      expect(close.textContent).toContain('form.button_close')
      close.click()
      fixture.detectChanges()
      expect(frame().classList).not.toContain('camera-live-filled')
      expect(frame().querySelector('.camera-live-close')).toBeNull()
    })

    it('closes the filled page with Escape, without the key reaching the camera window', () => {
      asIphone({ homeScreen: true })
      fullscreenButton().click()
      fixture.detectChanges()

      const reachedWindow = vi.fn()
      fixture.nativeElement.addEventListener('keydown', reachedWindow)
      frame().querySelector('.camera-live-close')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      fixture.detectChanges()

      expect(frame().classList).not.toContain('camera-live-filled')
      expect(reachedWindow).not.toHaveBeenCalled()
    })
  })

  it('fills the page when the browser refuses to go full screen', async () => {
    fixture.destroy()
    const proto = HTMLVideoElement.prototype as any
    proto.requestFullscreen = vi.fn(async () => {
      throw new TypeError('not allowed')
    })
    createFixture()

    fixture.componentInstance.fullscreen()
    await Promise.resolve()
    await Promise.resolve()
    fixture.detectChanges()

    expect(fixture.nativeElement.querySelector('.camera-live-frame').classList).toContain('camera-live-filled')
    delete proto.requestFullscreen
  })
})
