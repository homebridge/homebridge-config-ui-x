import type { CameraStreamState } from '@/app/core/accessories/camera-stream.service'
import type { ComponentFixture } from '@angular/core/testing'

import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { NgbActiveModal } from '@ng-bootstrap/ng-bootstrap/modal'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CameraStreamService } from '@/app/core/accessories/camera-stream.service'
import { CAMERA_LIVE_VIEW_DATA, CameraLiveViewComponent } from '@/app/core/accessories/types/hap/camera/camera-live-view.component'
import { provideTestTranslate } from '@/testing/providers'

describe('CameraLiveViewComponent', () => {
  let fixture: ComponentFixture<CameraLiveViewComponent>
  let state: ReturnType<typeof signal<CameraStreamState>>
  let audio: ReturnType<typeof signal<boolean>>
  let transcoded: ReturnType<typeof signal<boolean>>
  let stream: { state: typeof state, audio: typeof audio, transcoded: typeof transcoded, start: ReturnType<typeof vi.fn>, stop: ReturnType<typeof vi.fn> }
  let activeModal: { dismiss: ReturnType<typeof vi.fn> }

  beforeEach(() => {
    state = signal<CameraStreamState>({ status: 'connecting' })
    audio = signal(false)
    transcoded = signal(false)
    stream = {
      state,
      audio,
      transcoded,
      start: vi.fn(async () => {}),
      stop: vi.fn(async () => {}),
    }
    activeModal = {
      dismiss: vi.fn(),
    }

    TestBed.configureTestingModule({
      imports: [CameraLiveViewComponent],
      providers: [
        provideTestTranslate(),
        {
          provide: CAMERA_LIVE_VIEW_DATA,
          useValue: { uniqueId: 'camera-1', name: 'Front Door' },
        },
        { provide: NgbActiveModal, useValue: activeModal },
      ],
    })
    TestBed.overrideComponent(CameraLiveViewComponent, {
      set: {
        providers: [
          { provide: CameraStreamService, useValue: stream },
        ],
      },
    })

    fixture = TestBed.createComponent(CameraLiveViewComponent)
    fixture.detectChanges()
  })

  afterEach(() => {
    fixture.destroy()
  })

  function statusText(): string {
    return (fixture.nativeElement.querySelector('[role="status"]') as HTMLElement).textContent.trim()
  }

  it('starts the stream in its video element with the camera name as title', () => {
    const video = fixture.nativeElement.querySelector('video') as HTMLVideoElement

    expect(stream.start).toHaveBeenCalledWith('camera-1', video)
    expect(video.hasAttribute('autoplay')).toBe(true)
    expect(video.hasAttribute('playsinline')).toBe(true)
    expect(video.hasAttribute('muted')).toBe(true)
    expect(fixture.nativeElement.querySelector('.modal-title').textContent.trim()).toBe('Front Door')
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
    return fixture.nativeElement.querySelector('.modal-footer button[aria-pressed]')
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

  it('closes the window from the Close button and the header', () => {
    const buttons = fixture.nativeElement.querySelectorAll('button')
    Array.from<HTMLButtonElement>(buttons).forEach(button => button.click())

    expect(activeModal.dismiss).toHaveBeenCalledTimes(buttons.length)
  })
})
