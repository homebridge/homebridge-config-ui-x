import type { CameraStreamState } from '@/app/core/accessories/camera-stream.service'
import type { FakeApi } from '@/testing/fakes/api.fake'
import type { ComponentFixture } from '@angular/core/testing'

import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CAMERA_STREAM_FACTORY } from '@/app/core/accessories/camera-stream.service'
import { CameraLiveViewComponent } from '@/app/core/accessories/types/hap/camera/camera-live-view.component'
import { SettingsService } from '@/app/core/ui/settings.service'
import { fakeApi } from '@/testing/fakes/api.fake'
import { provideFakes, provideTestTranslate } from '@/testing/providers'

const SNAPSHOT_URL = '/accessories/camera-1/snapshot'

/** A stand-in for one stream, with signals the test can move along */
function makeStream() {
  return {
    debug: false,
    state: signal<CameraStreamState>({ status: 'connecting' }),
    audio: signal(false),
    transcoded: signal(false),
    direct: signal<{ mid: string, width: number, height: number } | undefined>(undefined),
    details: signal<string | undefined>(undefined),
    framed: signal(false),
    start: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    soundOn: vi.fn(),
  }
}

describe('CameraLiveViewComponent', () => {
  let fixture: ComponentFixture<CameraLiveViewComponent>
  let api: FakeApi
  let streams: ReturnType<typeof makeStream>[]
  let stream: ReturnType<typeof makeStream>
  let state: ReturnType<typeof makeStream>['state']
  let audio: ReturnType<typeof makeStream>['audio']
  let transcoded: ReturnType<typeof makeStream>['transcoded']
  let direct: ReturnType<typeof makeStream>['direct']
  let details: ReturnType<typeof makeStream>['details']
  let settingsEnv: { accessoryControl?: { debug?: boolean } }
  let newStream: ReturnType<typeof vi.fn>
  let objectUrls: number
  let revoked: string[]
  const createObjectURL = URL.createObjectURL
  const revokeObjectURL = URL.revokeObjectURL

  beforeEach(() => {
    streams = []
    stream = makeStream()
    ;({ state, audio, transcoded, direct, details } = stream)
    // The first stream is the one the tests drive; each further Start gets a new one
    newStream = vi.fn(() => {
      const next = streams.length === 0
        ? stream
        : makeStream()
      streams.push(next)
      return next
    })
    settingsEnv = {}
    api = fakeApi()
    api.respond('get', SNAPSHOT_URL, () => new Blob(['jpeg'], { type: 'image/jpeg' }))
    objectUrls = 0
    revoked = []
    URL.createObjectURL = vi.fn(() => `blob:snapshot-${++objectUrls}`)
    URL.revokeObjectURL = vi.fn((url: string) => {
      revoked.push(url)
    })
    vi.stubGlobal('RTCPeerConnection', class {})

    TestBed.configureTestingModule({
      imports: [CameraLiveViewComponent],
      providers: [
        provideTestTranslate(),
        provideFakes({ api }),
        {
          provide: SettingsService,
          useValue: { env: settingsEnv },
        },
        { provide: CAMERA_STREAM_FACTORY, useValue: newStream },
      ],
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
    URL.createObjectURL = createObjectURL
    URL.revokeObjectURL = revokeObjectURL
    vi.unstubAllGlobals()
  })

  /** Let the snapshot request answer, then update the page */
  async function settle() {
    await new Promise(resolve => setTimeout(resolve))
    fixture.detectChanges()
  }

  function statusText(): string {
    return (fixture.nativeElement.querySelector('[role="status"]') as HTMLElement).textContent.trim()
  }

  function video(): HTMLVideoElement {
    return fixture.nativeElement.querySelector('video')
  }

  function poster(): HTMLElement | null {
    return fixture.nativeElement.querySelector('.camera-live-poster')
  }

  /** A button by its name, which the icon-only buttons carry for screen readers */
  function button(key: string): HTMLButtonElement | undefined {
    return Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('button'))
      .find(b => b.getAttribute('aria-label') === key)
  }

  function stopButton(): HTMLButtonElement | null {
    return fixture.nativeElement.querySelector('.camera-live-stop')
  }

  /** Tap the snapshot, as the user does to see the video */
  function pressStart() {
    poster()!.click()
    fixture.detectChanges()
  }

  /** Tap the playing video, as the user does to stop it */
  function pressStop() {
    stopButton()!.click()
    fixture.detectChanges()
  }

  it('does not start the video when the window opens', () => {
    expect(newStream).not.toHaveBeenCalled()
    expect(statusText()).toBe('accessories.live_view.idle')
    // The snapshot is the start button, named for screen readers
    expect(button('accessories.live_view.start')).toBe(poster())
    expect(poster()!.tagName).toBe('BUTTON')
    expect(stopButton()).toBeNull()
    expect(video().classList).toContain('d-none')
  })

  it('starts the stream for the camera in its video element from a tap on the snapshot', () => {
    pressStart()

    expect(stream.start).toHaveBeenCalledWith('camera-1', video())
    expect(video().classList).not.toContain('d-none')
    expect(video().hasAttribute('autoplay')).toBe(true)
    expect(video().hasAttribute('playsinline')).toBe(true)
    expect(video().hasAttribute('muted')).toBe(true)
    expect(statusText()).toBe('accessories.live_view.connecting')
    // A tap on the video now stops it: the stop button covers the video
    expect(button('accessories.live_view.start')).toBeUndefined()
    expect(button('accessories.live_view.stop')).toBe(stopButton())
    expect(stopButton()!.parentElement!.querySelector('video')).toBe(video())
  })

  it('has no separate start or stop button below the video', () => {
    expect(fixture.nativeElement.querySelectorAll('.btn .fa-play, .btn .fa-stop')).toHaveLength(0)
    pressStart()
    expect(fixture.nativeElement.querySelectorAll('.btn .fa-play, .btn .fa-stop')).toHaveLength(0)
  })

  it('shows the latest snapshot in the video\'s place until it is tapped', async () => {
    await settle()

    expect(api.callsTo('get', SNAPSHOT_URL)[0].options).toEqual({ responseType: 'blob' })
    expect(poster()!.querySelector('img')!.getAttribute('src')).toBe('blob:snapshot-1')

    pressStart()
    expect(poster()).toBeNull()
  })

  it('shows the camera icon in the video\'s place when the camera has no snapshot', async () => {
    fixture.destroy()
    api.respond('get', SNAPSHOT_URL, () => new Blob([]))
    createFixture()
    await settle()

    expect(poster()!.querySelector('img')).toBeNull()
    expect(poster()!.querySelector('.fa-video')).not.toBeNull()
  })

  it('stops the stream from a tap on the video, clears the player and shows a fresh snapshot', async () => {
    await settle()
    pressStart()
    state.set({ status: 'live' })
    fixture.detectChanges()
    video().srcObject = {} as MediaStream

    pressStop()
    await settle()

    expect(stream.stop).toHaveBeenCalledTimes(1)
    expect(video().srcObject).toBeNull()
    expect(video().classList).toContain('d-none')
    expect(statusText()).toBe('accessories.live_view.idle')
    expect(stopButton()).toBeNull()
    expect(button('accessories.live_view.start')).toBe(poster())
    // Not the last frame, which would look live
    expect(api.callsTo('get', SNAPSHOT_URL)).toHaveLength(2)
    expect(poster()!.querySelector('img')!.getAttribute('src')).toBe('blob:snapshot-2')
    expect(revoked).toEqual(['blob:snapshot-1'])
  })

  it('makes a new stream for each start, so a stopped one can not reach the next', () => {
    pressStart()
    pressStop()
    pressStart()

    expect(newStream).toHaveBeenCalledTimes(2)
    expect(streams[0].stop).toHaveBeenCalledTimes(1)
    expect(streams[1].start).toHaveBeenCalledWith('camera-1', video())
    expect(streams[1].stop).not.toHaveBeenCalled()
  })

  it('shows a fresh snapshot to tap again when the camera ends the video', async () => {
    pressStart()
    await settle()
    state.set({ status: 'ended', reason: 'Camera went offline' })
    fixture.detectChanges()
    await settle()

    expect(api.callsTo('get', SNAPSHOT_URL)).toHaveLength(2)
    expect(poster()).not.toBeNull()
    expect(stopButton()).toBeNull()
  })

  it('stops the stream and releases the snapshot when the window closes', async () => {
    await settle()
    pressStart()

    fixture.destroy()

    expect(stream.stop).toHaveBeenCalledTimes(1)
    expect(revoked).toEqual(['blob:snapshot-1'])
  })

  it('moves through the status lines', () => {
    pressStart()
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

  it('shows the unsupported message without a video element or a snapshot to tap', () => {
    fixture.destroy()
    vi.stubGlobal('RTCPeerConnection', undefined)
    createFixture()

    expect(fixture.nativeElement.querySelector('video')).toBeNull()
    expect(poster()).toBeNull()
    expect(statusText()).toBe('accessories.live_view.unsupported')
  })

  it('shows the unsupported message when the stream finds it can not play', () => {
    pressStart()
    state.set({ status: 'unsupported' })
    fixture.detectChanges()

    expect(fixture.nativeElement.querySelector('video')).toBeNull()
    expect(statusText()).toBe('accessories.live_view.unsupported')
  })

  function soundButton(): HTMLButtonElement | null {
    return fixture.nativeElement.querySelector('button[aria-pressed]')
  }

  it('greys out the sound button while no video plays, or the camera sends no sound', () => {
    expect(soundButton()!.disabled).toBe(true)

    pressStart()
    expect(soundButton()!.disabled).toBe(true)

    audio.set(true)
    fixture.detectChanges()
    expect(soundButton()!.disabled).toBe(false)

    pressStop()
    expect(soundButton()!.disabled).toBe(true)
  })

  it('shows only icons in the sound and full screen buttons, named for screen readers', () => {
    fixture.destroy()
    const proto = HTMLVideoElement.prototype as any
    proto.requestFullscreen = vi.fn()
    createFixture()
    pressStart()

    for (const key of ['accessories.live_view.sound', 'accessories.live_view.fullscreen']) {
      const found = button(key)!
      expect(found.textContent.trim()).toBe('')
      expect(found.querySelector('i.fas')).not.toBeNull()
    }
    delete proto.requestFullscreen
  })

  it('unmutes the video from the sound button and reports it as pressed', () => {
    pressStart()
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
    pressStart()
    expect(fixture.nativeElement.textContent).not.toContain('accessories.live_view.transcoded')

    transcoded.set(true)
    fixture.detectChanges()
    expect(fixture.nativeElement.textContent).toContain('accessories.live_view.transcoded')
  })

  it('turns the sound of the stream on within the tap that unmutes it', () => {
    pressStart()
    audio.set(true)
    fixture.detectChanges()
    soundButton()!.click()
    expect(stream.soundOn).toHaveBeenCalledTimes(1)
    soundButton()!.click()
    expect(stream.soundOn).toHaveBeenCalledTimes(1)
  })

  it('notes a view decoded in this browser only when it plays one', () => {
    pressStart()
    expect(fixture.nativeElement.textContent).not.toContain('accessories.live_view.webcodecs')

    stream.framed.set(true)
    fixture.detectChanges()
    expect(fixture.nativeElement.textContent).toContain('accessories.live_view.webcodecs')
  })

  describe('the choice of WebRTC', () => {
    /** A page that can decode frames: secure, with WebCodecs and a canvas it can play as a stream */
    function canPlayFrames() {
      vi.stubGlobal('isSecureContext', true)
      vi.stubGlobal('VideoDecoder', class {})
      vi.stubGlobal('EncodedVideoChunk', class {})
      vi.stubGlobal('MediaStream', class {})
      HTMLCanvasElement.prototype.captureStream = vi.fn() as any
      fixture.destroy()
      createFixture()
    }

    afterEach(() => {
      delete (HTMLCanvasElement.prototype as any).captureStream
      localStorage.removeItem('uix-camera-live-path')
    })

    it('is not offered where the page can not decode frames, as it would change nothing', () => {
      expect(button('accessories.live_view.use_webrtc')).toBeUndefined()
    })

    it('is kept on this browser, and restarts a playing view with it', () => {
      canPlayFrames()
      const choice = button('accessories.live_view.use_webrtc')!
      expect(choice.getAttribute('aria-pressed')).toBe('false')

      choice.click()
      fixture.detectChanges()
      expect(localStorage.getItem('uix-camera-live-path')).toBe('webrtc')
      expect(choice.getAttribute('aria-pressed')).toBe('true')
      // Nothing played, so nothing started
      expect(newStream).not.toHaveBeenCalled()

      pressStart()
      expect(streams).toHaveLength(1)
      choice.click()
      fixture.detectChanges()
      expect(localStorage.getItem('uix-camera-live-path')).toBeNull()
      expect(streams[0].stop).toHaveBeenCalled()
      expect(streams).toHaveLength(2)
      expect(streams[1].start).toHaveBeenCalledWith('camera-1', video())
    })
  })

  it('notes a view straight from the camera only when it plays one', () => {
    pressStart()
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
    pressStart()

    expect(debugAtStart).toBe(true)
  })

  it('shows the details line only when there are details', () => {
    pressStart()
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
    // Greyed out until the video plays
    expect(button('accessories.live_view.fullscreen')!.disabled).toBe(true)
    pressStart()
    const player = video() as any
    fixture.componentInstance.fullscreen()
    expect(player.requestFullscreen).toHaveBeenCalledTimes(1)

    button('accessories.live_view.fullscreen')!.click()
    expect(player.requestFullscreen).toHaveBeenCalledTimes(2)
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
      pressStart()
      return fixture.nativeElement.querySelector('video')
    }

    function fullscreenButton(): HTMLButtonElement {
      return button('accessories.live_view.fullscreen')!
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
      // A tap on the filled video does not stop it; Close is the way out
      expect(stopButton()).toBeNull()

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
