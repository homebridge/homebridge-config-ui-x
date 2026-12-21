import type { CameraStreamService, CameraStreamState } from '@/app/core/accessories/camera-stream.service'

import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  OnDestroy,
  OnInit,
  signal,
  untracked,
  viewChild,
} from '@angular/core'
import { NgbTooltip } from '@ng-bootstrap/ng-bootstrap/tooltip'
import { TranslatePipe } from '@ngx-translate/core'
import { isStandalonePWA } from 'is-standalone-pwa'

import { framesSupported, readLivePath, writeLivePath } from '@/app/core/accessories/camera-frames'
import { CAMERA_STREAM_FACTORY, cameraStreamSupported } from '@/app/core/accessories/camera-stream.service'
import { ApiService } from '@/app/core/communication/api.service'
import { SettingsService } from '@/app/core/ui/settings.service'

/**
 * The live video at the top of a camera's control window, played over WebRTC, or as frames decoded in the browser
 * where the page can (a secure page, with WebCodecs) and the user has not chosen WebRTC. It plays only
 * once the user taps the snapshot, and a tap on the video stops it. Until then, and after it
 * stops, the camera's latest snapshot is shown in its place. The stream belongs to this view, so it also stops
 * when the window closes.
 */
@Component({
  selector: 'app-camera-live-view',
  imports: [
    NgbTooltip,
    TranslatePipe,
  ],
  standalone: true,
  templateUrl: './camera-live-view.component.html',
  styleUrl: './camera-live-view.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CameraLiveViewComponent implements OnInit, OnDestroy {
  private newStream = inject(CAMERA_STREAM_FACTORY)
  private $api = inject(ApiService)
  private $settings = inject(SettingsService)
  private destroyed = false

  private injector = inject(Injector)

  private readonly video = viewChild<ElementRef<HTMLVideoElement>>('video')
  private readonly closeButton = viewChild<ElementRef<HTMLButtonElement>>('closeButton')

  /** Whether the video fills the page, the full screen of an iPhone home screen web app */
  public readonly filled = signal(false)

  /** The camera's unique id, which the stream is asked for */
  public readonly uniqueId = input.required<string>()

  /**
   * The stream playing now, or the one the camera or server last ended; stopping clears it. Each
   * start makes a new one, so a stream that was stopped while still connecting can not take over the next.
   */
  private readonly stream = signal<CameraStreamService | undefined>(undefined)

  public readonly state = computed<CameraStreamState>(() => this.stream()?.state()
    ?? (cameraStreamSupported()
      ? { status: 'idle' }
      : { status: 'unsupported' }))

  public readonly audio = computed(() => !!this.stream()?.audio())
  public readonly transcoded = computed(() => !!this.stream()?.transcoded())
  public readonly direct = computed(() => this.stream()?.direct())
  public readonly framed = computed(() => !!this.stream()?.framed())

  /** Whether this page can play frames, so the choice of WebRTC instead means something */
  public readonly framesOffered = framesSupported()

  /** Whether the user chose WebRTC on this browser, over frames */
  public readonly webrtcChosen = signal(readLivePath() === 'webrtc')
  public readonly details = computed(() => this.stream()?.details())

  /** Video starts muted so that it can autoplay; the user turns the sound on */
  public readonly unmuted = signal(false)

  /** The translation key and parameters for the status line */
  public readonly status = computed<{ key: string, params: Record<string, string> }>(() => statusLine(this.state()))

  public readonly supported = computed(() => this.state().status !== 'unsupported')

  /** Whether the video is connecting or playing, so a tap on it stops it rather than starts it */
  public readonly playing = computed(() => ['connecting', 'live'].includes(this.state().status))

  /** The camera's latest snapshot as an object URL, shown while no video plays, or null while there is none */
  public readonly snapshotUrl = signal<string | null>(null)

  public constructor() {
    // When the camera or the server ends the video, a fresh snapshot replaces it
    effect(() => {
      const status = this.state().status
      if (status === 'ended' || status === 'error') {
        untracked(() => void this.loadSnapshot())
      }
    })
  }

  public ngOnInit(): void {
    void this.loadSnapshot()
  }

  /** Start the live video in the player */
  public start(): void {
    const video = this.video()?.nativeElement
    if (!video || this.playing()) {
      return
    }
    // The template's muted attribute does not set the property, so the sound would play until the user turned it off
    video.muted = true
    this.unmuted.set(false)
    const stream = this.newStream()
    stream.debug = !!this.$settings.env.accessoryControl?.debug
    this.stream.set(stream)
    void stream.start(this.uniqueId(), video)
  }

  /**
   * Stop the live video, and clear the player. A fresh snapshot is shown in its place, not the
   * last frame, which would look like the camera was still live.
   */
  public stop(): void {
    const stream = this.stream()
    this.stream.set(undefined)
    this.filled.set(false)
    void stream?.stop()
    const video = this.video()?.nativeElement
    if (video) {
      video.srcObject = null
    }
    void this.loadSnapshot()
  }

  public ngOnDestroy(): void {
    this.destroyed = true
    void this.stream()?.stop()
    this.replaceSnapshot(null)
  }

  /** Ask for the camera's latest snapshot. With none (204) or a failure, the last one stays */
  private async loadSnapshot(): Promise<void> {
    try {
      const blob = await this.$api.get<Blob>(`/accessories/${encodeURIComponent(this.uniqueId())}/snapshot`, { responseType: 'blob' })
      if (!this.destroyed && blob && blob.size > 0) {
        this.replaceSnapshot(URL.createObjectURL(blob))
      }
    } catch {
      // Keep the last snapshot, or the camera icon if there has never been one
    }
  }

  /** Show a new snapshot, and release the one it replaces */
  private replaceSnapshot(url: string | null): void {
    const previous = this.snapshotUrl()
    if (previous) {
      URL.revokeObjectURL(previous)
    }
    this.snapshotUrl.set(url)
  }

  /** Turn the camera's sound on or off */
  public toggleSound(): void {
    const unmuted = !this.unmuted()
    this.unmuted.set(unmuted)
    const video = this.video()
    if (video) {
      video.nativeElement.muted = !unmuted
    }
    if (unmuted) {
      // Within this tap, the only time a browser lets sound start
      this.stream()?.soundOn()
    }
  }

  /** Play over WebRTC on this browser from now on, or go back to frames where the page can; a playing view restarts */
  public toggleWebrtc(): void {
    const chosen = !this.webrtcChosen()
    this.webrtcChosen.set(chosen)
    writeLivePath(chosen
      ? 'webrtc'
      : 'auto')
    if (this.playing()) {
      this.stop()
      this.start()
    }
  }

  /** Whether the browser can show the video full screen (the standard API, iOS's own player, or the page filled) */
  public canFullscreen(): boolean {
    const proto = videoPrototype()
    return !!proto && (typeof proto.requestFullscreen === 'function' || typeof proto.webkitEnterFullscreen === 'function' || fillsInPage())
  }

  /** Show the video full screen */
  public fullscreen(): void {
    const video = this.video()?.nativeElement as any
    if (!video) {
      return
    }
    if (fillsInPage()) {
      this.fill()
    } else if (typeof video.requestFullscreen === 'function') {
      // Refused when the page may not go full screen, such as in a frame that does not allow it
      Promise.resolve(video.requestFullscreen()).catch(() => this.fill())
    } else if (typeof video.webkitEnterFullscreen === 'function') {
      video.webkitEnterFullscreen()
    } else {
      this.fill()
    }
  }

  /** Close the video that fills the page */
  public closeFilled(): void {
    this.filled.set(false)
  }

  /** Escape closes the video that fills the page, and stops there, so the camera window stays open */
  public onEscape(event: Event): void {
    if (this.filled()) {
      event.stopPropagation()
      this.closeFilled()
    }
  }

  /** The video fills the page, with a Close button, for a browser that will not show it full screen */
  private fill(): void {
    this.filled.set(true)
    // On the Close button, so the keyboard can close it and Escape closes this, not the window
    afterNextRender(() => this.closeButton()?.nativeElement.focus(), { injector: this.injector })
  }
}

function videoPrototype(): any {
  return typeof HTMLVideoElement === 'undefined'
    ? undefined
    : HTMLVideoElement.prototype
}

/**
 * Whether full screen means filling the page: an iPhone web app opened from the home screen.
 * Safari on an iPhone has only its own video player for full screen, and in a home screen
 * web app that player does not open. With no Safari bars around the page, filling it looks
 * the same. An iPad has the standard full screen, so it keeps that.
 */
function fillsInPage(): boolean {
  const proto = videoPrototype()
  if (!proto || typeof proto.requestFullscreen === 'function') {
    return false
  }
  return Boolean(isStandalonePWA())
}

function statusLine(state: CameraStreamState): { key: string, params: Record<string, string> } {
  switch (state.status) {
    case 'live':
      return { key: 'accessories.live_view.live', params: {} }
    case 'ended':
      return {
        key: 'accessories.live_view.ended',
        params: { reason: state.reason },
      }
    case 'error':
      return {
        key: 'accessories.live_view.error',
        params: { message: state.message },
      }
    case 'unsupported':
      return { key: 'accessories.live_view.unsupported', params: {} }
    case 'idle':
      return { key: 'accessories.live_view.idle', params: {} }
    default:
      return { key: 'accessories.live_view.connecting', params: {} }
  }
}
