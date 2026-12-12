import type { CameraStreamState } from '@/app/core/accessories/camera-stream.service'

import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core'
import { TranslatePipe } from '@ngx-translate/core'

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
  providers: [CameraStreamService],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CameraLiveViewComponent implements AfterViewInit {
  private stream = inject(CameraStreamService)
  private $settings = inject(SettingsService)

  private readonly video = viewChild<ElementRef<HTMLVideoElement>>('video')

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

  /** Whether the browser can show the video full screen (the standard API, or iOS's own player) */
  public canFullscreen(): boolean {
    const proto = (typeof HTMLVideoElement === 'undefined'
      ? undefined
      : HTMLVideoElement.prototype) as any
    return !!proto && (typeof proto.requestFullscreen === 'function' || typeof proto.webkitEnterFullscreen === 'function')
  }

  /** Show the video full screen */
  public fullscreen(): void {
    const video = this.video()?.nativeElement as any
    if (!video) {
      return
    }
    if (typeof video.requestFullscreen === 'function') {
      void video.requestFullscreen()
    } else if (typeof video.webkitEnterFullscreen === 'function') {
      video.webkitEnterFullscreen()
    }
  }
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
