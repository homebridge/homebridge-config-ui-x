import { inject, Injectable, OnDestroy, signal } from '@angular/core'
import { firstValueFrom } from 'rxjs'

import { IoNamespace, WsService } from '@/app/core/communication/ws.service'

/** How long to wait for ICE gathering before sending the offer anyway */
const ICE_GATHERING_TIMEOUT_MS = 3000

export type CameraStreamState
  = | { status: 'connecting' }
    | { status: 'live' }
    | { status: 'ended', reason: string }
    | { status: 'error', message: string }
    | { status: 'unsupported' }

/**
 * Plays one live WebRTC view of a camera in a video element. The server answers the offer
 * from its own camera stream; no ICE servers are used, so this works on the local network.
 *
 * Provide one instance per live view. The stream is stopped by stop(), when the server ends
 * it, when the page is hidden, and when the owning component is destroyed.
 */
@Injectable({ providedIn: 'root' })
export class CameraStreamService implements OnDestroy {
  private $ws = inject(WsService)

  public readonly state = signal<CameraStreamState>({ status: 'connecting' })

  /** Whether the camera sends audio; set once the server answers the start request */
  public readonly audio = signal(false)

  /** Whether the server converts the camera's HEVC video, so it is not passed through */
  public readonly transcoded = signal(false)

  private io?: IoNamespace
  private pc?: RTCPeerConnection
  private sessionId?: string
  private stopped = false
  private onEnded?: (payload: { sessionId?: string, reason?: string }) => void
  private onPageHide = (): void => {
    void this.stop()
  }

  /**
   * Start the live view of a camera and play it in the video element.
   * @param uniqueId - the camera's unique id
   * @param video - the element to play the stream in
   */
  public async start(uniqueId: string, video: HTMLVideoElement): Promise<void> {
    if (typeof RTCPeerConnection === 'undefined') {
      this.state.set({ status: 'unsupported' })
      return
    }

    const pc = new RTCPeerConnection({ iceServers: [] })
    this.pc = pc
    pc.addTransceiver('video', { direction: 'recvonly' })
    pc.addTransceiver('audio', { direction: 'recvonly' })
    pc.ontrack = (event) => {
      video.srcObject = event.streams[0] ?? null
    }

    window.addEventListener('pagehide', this.onPageHide)

    try {
      await pc.setLocalDescription(await pc.createOffer())
      await this.waitForIceGathering(pc)
      if (this.stopped) {
        return
      }

      const io = this.$ws.connectToNamespace('accessories')
      this.io = io
      this.onEnded = (payload) => {
        if (payload?.sessionId && payload.sessionId === this.sessionId) {
          this.end({ status: 'ended', reason: payload.reason ?? '' })
        }
      }
      io.socket.on('camera-ended', this.onEnded)

      const response = await firstValueFrom(io.request('camera-start', {
        uniqueId,
        offer: pc.localDescription?.sdp ?? '',
      }))
      this.sessionId = response.sessionId
      this.audio.set(!!response.audio)
      this.transcoded.set(!!response.transcoded)

      if (this.stopped) {
        this.sendStop()
        return
      }

      // The server sends the answer as plain SDP
      await pc.setRemoteDescription({ type: 'answer', sdp: response.answer })
      this.state.set({ status: 'live' })
    } catch (error) {
      if (!this.stopped) {
        this.end({
          status: 'error',
          message: this.errorMessage(error),
        })
      }
    }
  }

  /** Stop the stream: tell the server to stop it, and close the connection */
  public async stop(): Promise<void> {
    if (this.stopped) {
      return
    }
    this.stopped = true
    window.removeEventListener('pagehide', this.onPageHide)
    if (this.onEnded) {
      this.io?.socket.off('camera-ended', this.onEnded)
      this.onEnded = undefined
    }
    this.sendStop()
    this.pc?.close()
    this.pc = undefined
  }

  public ngOnDestroy(): void {
    void this.stop()
  }

  /** The server ended the stream, or the connection failed: keep the reason and release the connection */
  private end(state: CameraStreamState): void {
    this.state.set(state)
    this.pc?.close()
    this.pc = undefined
    window.removeEventListener('pagehide', this.onPageHide)
    if (this.onEnded) {
      this.io?.socket.off('camera-ended', this.onEnded)
      this.onEnded = undefined
    }
    this.stopped = true
    this.sessionId = undefined
  }

  private sendStop(): void {
    const sessionId = this.sessionId
    this.sessionId = undefined
    if (sessionId && this.io) {
      this.io.request('camera-stop', { sessionId }).subscribe({
        error: () => {},
      })
    }
  }

  /** Resolve once ICE gathering is complete, or after a short cap */
  private waitForIceGathering(pc: RTCPeerConnection): Promise<void> {
    if (pc.iceGatheringState === 'complete') {
      return Promise.resolve()
    }

    return new Promise((resolve) => {
      const onChange = () => {
        if (pc.iceGatheringState === 'complete') {
          pc.removeEventListener('icegatheringstatechange', onChange)
          resolve()
        }
      }
      pc.addEventListener('icegatheringstatechange', onChange)
      setTimeout(() => {
        pc.removeEventListener('icegatheringstatechange', onChange)
        resolve()
      }, ICE_GATHERING_TIMEOUT_MS)
    })
  }

  /** The server's refusal, as it says it: a plain message, or one inside the socket's error payload */
  private errorMessage(error: any): string {
    const candidates = [
      error,
      error?.error,
      error?.message,
      error?.error?.message,
      error?.error?.error,
    ]
    const message = candidates.find((value): value is string => typeof value === 'string' && value.trim() !== '')
    return message ?? 'Unknown error'
  }
}
