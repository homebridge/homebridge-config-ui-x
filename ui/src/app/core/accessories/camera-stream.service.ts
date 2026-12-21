import type { DirectTier } from '@/app/core/accessories/camera-direct'
import type { FrameHead } from '@/app/core/accessories/camera-frames'

import { inject, Injectable, InjectionToken, Injector, OnDestroy, runInInjectionContext, signal } from '@angular/core'
import { firstValueFrom } from 'rxjs'

import { browserOffer, canPlayDirect, offerTiers, readTierLimit, rememberFailedTier, TIER_LIMIT_MS, tierKey, underLimit } from '@/app/core/accessories/camera-direct'
import { decodableCodecs, FramesPlayer, framesSupported, readLivePath } from '@/app/core/accessories/camera-frames'
import { IoNamespace, WsService } from '@/app/core/communication/ws.service'

/** How long to wait for ICE gathering before sending the offer anyway */
const ICE_GATHERING_TIMEOUT_MS = 3000

/** How long a view straight from the camera has to show its first picture before a smaller tier, then the relay, is tried */
const DIRECT_FIRST_PICTURE_MS = 6000

/**
 * How long a view of frames has to show its first picture before the relay is tried: the camera has started by then,
 * and the server has asked it for a keyframe
 */
const FRAMES_FIRST_PICTURE_MS = 8000

/**
 * How far, in microseconds of media, the frames of a view move on between two of the browser's notes to the server of
 * how far it has got. Sent as frames arrive, not on a timer, which a browser slows down in a hidden tab.
 */
const FRAMES_ACK_US = 250_000

/** Frames kept that arrive before the server's answer names their session */
const MAX_EARLY_FRAMES = 120

/** How often the debug details are read from the connection */
const DEBUG_INTERVAL_MS = 2000

/** How often, while debug is on, the connection's numbers are written to the console */
const DEBUG_LOG_EVERY = 5

export type CameraStreamState
  = | { status: 'idle' }
    | { status: 'connecting' }
    | { status: 'live' }
    | { status: 'ended', reason: string }
    | { status: 'error', message: string }
    | { status: 'unsupported' }

/** Whether this browser can play a live view at all */
export function cameraStreamSupported(): boolean {
  return typeof RTCPeerConnection !== 'undefined'
}

/**
 * Makes a new stream for each start of a live view: a stream runs once, and once stopped it
 * stays stopped, so a start still connecting can never reach the stream that follows it.
 */
export const CAMERA_STREAM_FACTORY = new InjectionToken<() => CameraStreamService>('CAMERA_STREAM_FACTORY', {
  providedIn: 'root',
  factory: () => {
    const injector = inject(Injector)
    return () => runInInjectionContext(injector, () => new CameraStreamService())
  },
})

/**
 * Plays one live WebRTC view of a camera in a video element. The server answers the offer
 * from its own camera stream; no ICE servers are used, so this works on the local network.
 *
 * Make one instance per start, with CAMERA_STREAM_FACTORY. The stream is stopped by stop(),
 * when the server ends it, and when the page is hidden.
 */
@Injectable({ providedIn: 'root' })
export class CameraStreamService implements OnDestroy {
  private $ws = inject(WsService)

  public readonly state = signal<CameraStreamState>({ status: 'connecting' })

  /** Whether the camera sends audio; set once the server answers the start request */
  public readonly audio = signal(false)

  /** Whether the server converts the camera's HEVC video, so it is not passed through */
  public readonly transcoded = signal(false)

  /** The size of the tier playing, when the view comes straight from the camera */
  public readonly direct = signal<DirectTier | undefined>(undefined)

  /** Whether the view comes as frames over the page's own connection, decoded in this browser */
  public readonly framed = signal(false)

  /** One line of stream details (codec, frame rate, bitrate, loss, tiers), kept only while debug is on */
  public readonly details = signal<string | undefined>(undefined)

  /** Log each step of the view to the console and keep its details; set before start() */
  public debug = false

  /** The tiers the camera offered, and those that showed no picture here, which are not tried again */
  private offeredTiers: DirectTier[] = []
  private readonly failedTiers = new Set<string>()
  private debugTimer?: ReturnType<typeof setInterval>
  private lastBytes?: { bytes: number, at: number }
  private debugTicks = 0

  private io?: IoNamespace
  private pc?: RTCPeerConnection
  private player?: FramesPlayer
  private onFrame?: (head: FrameHead, data: ArrayBuffer) => void
  private frameStats?: { decoded: number, bytes: number, at: number }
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
    if (!cameraStreamSupported()) {
      this.state.set({ status: 'unsupported' })
      return
    }

    window.addEventListener('pagehide', this.onPageHide)
    const io = this.$ws.connectToNamespace('accessories')
    this.io = io
    this.onEnded = (payload) => {
      if (payload?.sessionId && payload.sessionId === this.sessionId) {
        this.end({ status: 'ended', reason: payload.reason ?? '' })
      }
    }
    io.socket.on('camera-ended', this.onEnded)

    // An iOS 27 camera can stream to this browser itself; any other camera, or a failure, uses frames where this page
    // can decode them and the user has not chosen WebRTC, then the relay
    if (canPlayDirect() && await this.startDirect(uniqueId, video)) {
      return
    }
    if (!this.stopped && readLivePath() === 'auto' && framesSupported() && this.onWebSocket() && await this.startFrames(uniqueId, video)) {
      return
    }
    if (!this.stopped) {
      await this.startRelayed(uniqueId, video)
    }
  }

  /**
   * Play the camera straight from its own WebRTC offer: the highest tier first, then each smaller one
   * while no picture comes (a slow link, such as a VPN, can not carry the largest).
   * Resolves false when the relay should be used instead.
   */
  private async startDirect(uniqueId: string, video: HTMLVideoElement): Promise<boolean> {
    for (let attempt = 0; attempt < 3 && !this.stopped; attempt++) {
      let pc: RTCPeerConnection | undefined
      const started = performance.now()
      const ms = () => Math.round(performance.now() - started)
      try {
        const offer = await firstValueFrom(this.io!.request('camera-direct-offer', { uniqueId }))
        this.sessionId = offer.sessionId
        if (this.stopped) {
          this.sendStop()
          return true
        }
        this.offeredTiers = offerTiers(offer.offer)
        const limit = readTierLimit()
        const untried = this.offeredTiers.filter(t => !this.failedTiers.has(tierKey(t)))
        const tiers = underLimit(untried, limit)
        // The highest tier that has not failed here: the camera's lower tiers carry far less data, and look blocky at any size
        const tier = tiers[0]
        if (!tier) {
          this.log('no tier left to try')
          this.sendStop()
          return false
        }
        this.log(`offer ${offer.sessionId.slice(0, 8)} after ${ms()} ms; trying ${tierKey(tier)}`, {
          tiers: this.offeredTiers.map(t => ({
            mid: t.mid,
            size: tierKey(t),
            maxMbps: t.bitrate && t.bitrate / 1e6,
            maxFps: t.fps,
          })),
          audio: offer.offer.match(/^a=rtpmap:\d+ opus\S*/m)?.[0],
          candidates: (offer.offer.match(/^a=candidate:.*$/gm) ?? []).map((c: string) => c.split(' ').slice(2, 8).join(' ')),
          limit: limit && untried.length !== tiers.length
            ? `tiers at or above ${tierKey(limit)} failed on this connection ${Math.round((Date.now() - limit.at) / 1000)} s ago`
            : undefined,
        })

        pc = new RTCPeerConnection({ iceServers: [] })
        this.pc = pc
        const stream = new MediaStream()
        pc.ontrack = (event) => {
          // Safari announces the tracks of the tiers turned down too, so only the chosen tier's video is shown
          if (event.track.kind === 'audio' || event.transceiver?.mid === tier.mid) {
            stream.addTrack(event.track)
            video.srcObject = stream
            // iOS leaves a player paused when its stream is replaced
            video.play().catch(() => {})
          }
        }
        await pc.setRemoteDescription({
          type: 'offer',
          sdp: browserOffer(offer.offer),
        })
        for (const transceiver of pc.getTransceivers()) {
          if (transceiver.receiver.track.kind === 'video' && transceiver.mid !== tier.mid) {
            transceiver.stop()
          }
        }
        await pc.setLocalDescription(await pc.createAnswer())
        await this.waitForIceGathering(pc)
        await firstValueFrom(this.io!.request('camera-direct-answer', { sessionId: offer.sessionId, answer: pc.localDescription?.sdp ?? '' }))
        this.log(`answer taken after ${ms()} ms`, {
          candidates: (pc.localDescription?.sdp.match(/^a=candidate:.*$/gm) ?? []).map(c => c.split(' ').slice(2, 8).join(' ')),
        })

        if (await this.firstPicture(video, pc)) {
          if (this.stopped) {
            return true
          }
          pc.onconnectionstatechange = () => {
            if (pc?.connectionState === 'failed' && this.pc === pc) {
              this.sendStop()
              this.end({ status: 'ended', reason: 'the video connection was lost' })
            }
          }
          this.audio.set(/^m=audio /m.test(offer.offer))
          this.transcoded.set(false)
          this.direct.set(tier)
          this.state.set({ status: 'live' })
          this.log(`playing ${tierKey(tier)} straight from the camera, first picture after ${ms()} ms`, await this.snapshot(pc))
          // A new connection counts its bytes from zero
          this.lastBytes = undefined
          this.watchDetails()
          return true
        }
        // No picture: try the next smaller tier, if there is one
        this.log(`no picture at ${tierKey(tier)} after ${ms()} ms; not trying it again for ${TIER_LIMIT_MS / 60_000} minutes`, await this.snapshot(pc))
        this.failedTiers.add(tierKey(tier))
        rememberFailedTier(tier)
        if (tiers.length < 2) {
          attempt = 3
        }
      } catch (error) {
        // The camera has no direct stream, or its bridge can not leave SFrame off: use frames or the relay
        this.log(`no direct stream (${this.errorMessage(error)})`)
        attempt = 3
      }
      this.sendStop()
      pc?.close()
      if (this.pc === pc) {
        this.pc = undefined
      }
      video.srcObject = null
    }
    return false
  }

  /** Whether the socket runs over a WebSocket: frames over HTTP long polling would come late and in base64 */
  private onWebSocket(): boolean {
    try {
      return (this.io?.socket as any)?.io?.engine?.transport?.name === 'websocket'
    } catch {
      return false
    }
  }

  /**
   * Play the camera as whole frames sent over this page's socket, decoded here. Resolves false, with the view stopped
   * on the server, when the relay should be used instead: the camera's video is one this browser can not decode, or
   * no picture comes in time.
   */
  private async startFrames(uniqueId: string, video: HTMLVideoElement): Promise<boolean> {
    const decodes = await decodableCodecs()
    if (!decodes.length || this.stopped) {
      return false
    }
    const io = this.io!
    const started = performance.now()
    const ms = () => Math.round(performance.now() - started)
    // Frames can come before the answer that names their session: keep a few until it does
    let sessionId: string | undefined
    let acked: number | undefined
    const early: Array<[FrameHead, ArrayBuffer]> = []
    const onFrame = (head: FrameHead, data: ArrayBuffer): void => {
      if (!head || typeof head !== 'object') {
        return
      }
      if (sessionId === undefined) {
        if (early.length < MAX_EARLY_FRAMES) {
          early.push([head, data])
        }
        return
      }
      if (head.sessionId === sessionId) {
        this.player?.push(head, data)
        // Tell the server how far this page has got, so it sends no faster than the connection takes
        if (acked === undefined || head.timestamp - acked >= FRAMES_ACK_US) {
          acked = head.timestamp
          io.socket.emit('camera-frames-ack', { sessionId, timestamp: head.timestamp })
        }
      }
    }
    this.onFrame = onFrame
    io.socket.on('camera-frame', onFrame)
    let failed: string | undefined
    try {
      const response = await firstValueFrom(io.request('camera-frames-start', { uniqueId, decodes }))
      sessionId = response.sessionId as string
      this.sessionId = sessionId
      if (this.stopped) {
        this.sendStop()
        return true
      }
      this.log(`frames ${sessionId.slice(0, 8)} after ${ms()} ms`, { codec: response.codec, audio: !!response.audio, decodes })
      const id = sessionId
      this.player = new FramesPlayer(video, !!response.audio, {
        keyframeNeeded: () => {
          this.log('decoder needs a keyframe')
          io.socket.emit('camera-frames-keyframe', { sessionId: id })
        },
        failed: (message) => {
          failed = message
          if (this.state().status === 'live') {
            this.sendStop()
            this.end({ status: 'error', message: `This browser could not decode the camera's video (${message}).` })
          }
        },
      })
      for (const [head, data] of early.splice(0)) {
        onFrame(head, data)
      }

      if (await this.firstFramesPicture(video, () => failed !== undefined)) {
        if (this.stopped) {
          return true
        }
        this.audio.set(!!response.audio)
        this.transcoded.set(false)
        this.framed.set(true)
        this.state.set({ status: 'live' })
        this.log(`playing frames, first picture after ${ms()} ms`, { ...this.player?.stats })
        this.watchDetails()
        return true
      }
      this.log(`no picture from the frames after ${ms()} ms${failed
        ? ` (${failed})`
        : ''}, using the relay`, { ...this.player?.stats })
    } catch (error) {
      // The camera's video is one this browser can not decode, or the server can not send frames: use the relay
      this.log(`no frames (${this.errorMessage(error)}), using the relay`)
    }
    if (this.stopped) {
      return true
    }
    this.sendStop()
    this.closeFrames()
    video.srcObject = null
    return false
  }

  /** Resolve true once the player shows a picture, or the view is stopped; false when none comes in time or the decoder fails */
  private firstFramesPicture(video: HTMLVideoElement, failed: () => boolean): Promise<boolean> {
    return new Promise((resolve) => {
      const begun = Date.now()
      const poll = setInterval(() => {
        if (this.stopped || video.videoWidth > 0) {
          done(true)
        } else if (failed() || Date.now() - begun >= FRAMES_FIRST_PICTURE_MS) {
          done(false)
        }
      }, 100)
      function done(shown: boolean): void {
        clearInterval(poll)
        resolve(shown)
      }
    })
  }

  /** Release the frames: the player, and the socket listener */
  private closeFrames(): void {
    this.player?.close()
    this.player = undefined
    if (this.onFrame) {
      this.io?.socket.off('camera-frame', this.onFrame)
      this.onFrame = undefined
    }
  }

  /**
   * Let the sound play, from the tap that turns it on: the sound of a view of frames goes through Web Audio, which a
   * browser starts only in a tap
   */
  public soundOn(): void {
    this.player?.soundOn()
  }

  /** While debug is on, read the connection's numbers into one line of details */
  private watchDetails(): void {
    if (!this.debug || this.debugTimer) {
      return
    }
    this.debugTimer = setInterval(() => void this.readDetails(), DEBUG_INTERVAL_MS)
  }

  private async readDetails(): Promise<void> {
    if (this.player) {
      this.readFramesDetails(this.player)
      return
    }
    const stats = await this.pc?.getStats().catch(() => undefined)
    const tier = this.direct()
    if (!stats) {
      return
    }
    // A direct view names its tier; a relayed one says what the server does with the camera's video
    const path = tier
      ? 'webrtc direct'
      : this.transcoded()
        ? 'webrtc via ui (camera srtp, hevc → h264)'
        : 'webrtc via ui (camera srtp)'
    let line = path
    stats.forEach((report: any) => {
      if (report.type === 'inbound-rtp' && report.kind === 'video') {
        const codec = (stats.get(report.codecId) as any)?.mimeType?.replace('video/', '') ?? '?'
        const now = Date.now()
        const rate = this.lastBytes && report.bytesReceived >= this.lastBytes.bytes
          ? `${((report.bytesReceived - this.lastBytes.bytes) * 8 / (now - this.lastBytes.at) / 1000).toFixed(1)} Mbps`
          : '… Mbps'
        this.lastBytes = { bytes: report.bytesReceived, at: now }
        line = `${path} · ${report.frameWidth ?? '?'}×${report.frameHeight ?? '?'} · ${codec} · ${Math.round(report.framesPerSecond ?? 0)} fps · ${rate} · ${report.packetsLost ?? 0} lost`
      }
    })
    if (tier) {
      line += ` · tiers ${this.offeredTiers.map(tierKey).join(', ')}`
    }
    this.details.set(line)
    if (++this.debugTicks % DEBUG_LOG_EVERY === 0 && this.pc) {
      this.log('stats', await this.snapshot(this.pc))
    }
  }

  /** The details of a view of frames, from the player's own counts */
  private readFramesDetails(player: FramesPlayer): void {
    const stats = player.stats
    const now = Date.now()
    const last = this.frameStats
    const seconds = last && (now - last.at) / 1000
    const fps = last && seconds
      ? Math.round((stats.decoded - last.decoded) / seconds)
      : 0
    const rate = last && seconds && stats.bytes >= last.bytes
      ? `${((stats.bytes - last.bytes) * 8 / seconds / 1e6).toFixed(1)} Mbps`
      : '… Mbps'
    this.frameStats = { decoded: stats.decoded, bytes: stats.bytes, at: now }
    this.details.set(`webcodecs via ui (camera srtp) · ${stats.width || '?'}×${stats.height || '?'} · ${stats.codec ?? '?'} · ${fps} fps · ${rate} · ${stats.skipped} skipped · ${stats.errors} errors`)
    if (++this.debugTicks % DEBUG_LOG_EVERY === 0) {
      this.log('stats', { ...stats })
    }
  }

  /** A step of the view, with its numbers, in the console, while debug is on */
  private log(message: string, data?: unknown): void {
    if (this.debug) {
      // eslint-disable-next-line no-console
      console.debug(`[camera] ${message}`, ...(data === undefined
        ? []
        : [data]))
    }
  }

  /** The connection's numbers: the candidate pair it uses, round trip, the video's codec and counters, and the audio's */
  private async snapshot(pc: RTCPeerConnection): Promise<Record<string, unknown>> {
    // Only read when it will be shown, and never let it break a view
    if (!this.debug) {
      return {}
    }
    const stats = await Promise.resolve().then(() => pc.getStats()).catch(() => undefined)
    const out: Record<string, unknown> = { ice: pc.iceConnectionState, connection: pc.connectionState }
    stats?.forEach((r: any) => {
      if (r.type === 'candidate-pair' && (r.nominated || r.selected) && r.state === 'succeeded') {
        const local = stats.get(r.localCandidateId) as any
        const remote = stats.get(r.remoteCandidateId) as any
        out.pair = `${local?.address ?? '?'}:${local?.port} (${local?.candidateType}, ${local?.protocol}) -> ${remote?.address ?? '?'}:${remote?.port} (${remote?.candidateType})`
        out.rttMs = r.currentRoundTripTime === undefined
          ? undefined
          : Math.round(r.currentRoundTripTime * 1000)
        out.availableIncomingMbps = r.availableIncomingBitrate && +(r.availableIncomingBitrate / 1e6).toFixed(1)
      } else if (r.type === 'inbound-rtp') {
        const codec = stats.get(r.codecId) as any
        out[r.kind] = {
          codec: codec && `${codec.mimeType}/${codec.payloadType}${codec.sdpFmtpLine
            ? ` ${codec.sdpFmtpLine}`
            : ''}`,
          ssrc: r.ssrc,
          packets: r.packetsReceived,
          lost: r.packetsLost,
          jitterMs: r.jitter === undefined
            ? undefined
            : Math.round(r.jitter * 1000),
          bytes: r.bytesReceived,
          ...(r.kind === 'video'
            ? {
                size: r.frameWidth && `${r.frameWidth}×${r.frameHeight}`,
                fps: r.framesPerSecond,
                decoded: r.framesDecoded,
                dropped: r.framesDropped,
                keyframes: r.keyFramesDecoded,
                freezes: r.freezeCount,
                nacks: r.nackCount,
                plis: r.pliCount,
                decoder: r.decoderImplementation,
              }
            : {}),
        }
      }
    })
    return out
  }

  /** Resolve true once the player shows a picture, false when none comes in time or the connection fails */
  private firstPicture(video: HTMLVideoElement, pc: RTCPeerConnection): Promise<boolean> {
    return new Promise((resolve) => {
      const started = Date.now()
      const poll = setInterval(() => {
        if (Date.now() - started >= DIRECT_FIRST_PICTURE_MS) {
          done(false)
          return
        }
        if (this.stopped) {
          done(true)
        } else if (video.videoWidth > 0) {
          done(true)
        } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          done(false)
        }
      }, 100)
      function done(shown: boolean): void {
        clearInterval(poll)
        resolve(shown)
      }
    })
  }

  /** Play the camera through the server, which answers this browser's offer from its own stream of the camera */
  private async startRelayed(uniqueId: string, video: HTMLVideoElement): Promise<void> {
    const pc = new RTCPeerConnection({ iceServers: [] })
    this.pc = pc
    pc.addTransceiver('video', { direction: 'recvonly' })
    pc.addTransceiver('audio', { direction: 'recvonly' })
    pc.ontrack = (event) => {
      video.srcObject = event.streams[0] ?? null
    }

    try {
      await pc.setLocalDescription(await pc.createOffer())
      await this.waitForIceGathering(pc)
      if (this.stopped) {
        return
      }

      const started = performance.now()
      const response = await firstValueFrom(this.io!.request('camera-start', {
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
      this.log(`playing through the relay, answer after ${Math.round(performance.now() - started)} ms`, {
        audio: !!response.audio,
        transcoded: !!response.transcoded,
        ...await this.snapshot(pc),
      })
      this.lastBytes = undefined
      this.watchDetails()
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
    this.unwatch()
    window.removeEventListener('pagehide', this.onPageHide)
    if (this.onEnded) {
      this.io?.socket.off('camera-ended', this.onEnded)
      this.onEnded = undefined
    }
    this.sendStop()
    this.pc?.close()
    this.pc = undefined
    this.closeFrames()
  }

  public ngOnDestroy(): void {
    void this.stop()
  }

  /** The server ended the stream, or the connection failed: keep the reason and release the connection */
  private end(state: CameraStreamState): void {
    this.unwatch()
    this.state.set(state)
    this.pc?.close()
    this.pc = undefined
    this.closeFrames()
    window.removeEventListener('pagehide', this.onPageHide)
    if (this.onEnded) {
      this.io?.socket.off('camera-ended', this.onEnded)
      this.onEnded = undefined
    }
    this.stopped = true
    this.sessionId = undefined
  }

  private unwatch(): void {
    clearInterval(this.debugTimer)
    this.debugTimer = undefined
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
