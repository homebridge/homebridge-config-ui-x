import type { CameraStreamState } from '@/app/core/accessories/camera-stream.service'

import {
  afterNextRender,
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  Injector,
  input,
  signal,
  viewChild,
} from '@angular/core'
import { TranslatePipe } from '@ngx-translate/core'
import { isStandalonePWA } from 'is-standalone-pwa'

import { CameraStreamService } from '@/app/core/accessories/camera-stream.service'
import { SettingsService } from '@/app/core/ui/settings.service'

/**
 * The live video at the top of a camera's control window, played over WebRTC. The stream
 * belongs to this view, so it stops when the window closes.
 */
@Component({
  selector: 'app-camera-live-view',
  imports: [
    TranslatePipe,
  ],
  standalone: true,
  templateUrl: './camera-live-view.component.html',
  styleUrl: './camera-live-view.component.scss',
  providers: [CameraStreamService],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CameraLiveViewComponent implements AfterViewInit {
  private stream = inject(CameraStreamService)
  private $settings = inject(SettingsService)

  private injector = inject(Injector)

  private readonly video = viewChild<ElementRef<HTMLVideoElement>>('video')
  private readonly closeButton = viewChild<ElementRef<HTMLButtonElement>>('closeButton')

  /** Whether the video fills the page, the full screen of an iPhone home screen web app */
  public readonly filled = signal(false)

  /** The camera's unique id, which the stream is asked for */
  public readonly uniqueId = input.required<string>()

  public readonly state = this.stream.state
  public readonly audio = this.stream.audio
  public readonly transcoded = this.stream.transcoded
  public readonly direct = this.stream.direct
  public readonly details = this.stream.details

  /** Video starts muted so that it can autoplay; the user turns the sound on */
  public readonly unmuted = signal(false)

  /** The translation key and parameters for the status line */
  public readonly status = computed<{ key: string, params: Record<string, string> }>(() => statusLine(this.state()))

  public readonly supported = computed(() => this.state().status !== 'unsupported')

  public ngAfterViewInit(): void {
    const video = this.video()
    if (video) {
      // The template's muted attribute does not set the property, so the sound would play until the user turned it off
      video.nativeElement.muted = true
      this.stream.debug = !!this.$settings.env.accessoryControl?.debug
      void this.stream.start(this.uniqueId(), video.nativeElement)
    }
  }

  /** Turn the camera's sound on or off */
  public toggleSound(): void {
    const unmuted = !this.unmuted()
    this.unmuted.set(unmuted)
    const video = this.video()
    if (video) {
      video.nativeElement.muted = !unmuted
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
    default:
      return { key: 'accessories.live_view.connecting', params: {} }
  }
}
