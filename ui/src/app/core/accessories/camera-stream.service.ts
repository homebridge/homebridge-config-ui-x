import type { DirectTier } from '@/app/core/accessories/camera-direct'

import { inject, Injectable, InjectionToken, Injector, OnDestroy, runInInjectionContext, signal } from '@angular/core'
import { firstValueFrom } from 'rxjs'

import { browserOffer, canPlayDirect, offerHearsViewer, offerTiers, readTierLimit, rememberFailedTier, TIER_LIMIT_MS, tierKey, underLimit } from '@/app/core/accessories/camera-direct'
import { IoNamespace, WsService } from '@/app/core/communication/ws.service'

/** How long to wait for ICE gathering before sending the offer anyway */
const ICE_GATHERING_TIMEOUT_MS = 3000

/** How long a view straight from the camera has to show its first picture before a smaller tier, then the relay, is tried */
const DIRECT_FIRST_PICTURE_MS = 6000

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

/** Why the microphone could not be used: the page is not secure (HTTPS or localhost), the browser or user refused it, there is none, or it did not start */
export type TalkProblem = 'insecure' | 'refused' | 'missing' | 'failed'

/** The reason in an error of getUserMedia. Safari says OverconstrainedError when there is no microphone */
function talkProblemOf(error: unknown): TalkProblem {
  switch ((error as { name?: string } | undefined)?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'refused'
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'missing'
    default:
      return 'failed'
  }
}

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

  /** Whether the camera takes the user's voice; set once the view is live */
  public readonly talkback = signal(false)

  /** Whether the user's microphone is on and going to the camera */
  public readonly talking = signal(false)

  /** Why the microphone could not be turned on, until it is tried again */
  public readonly talkProblem = signal<TalkProblem | undefined>(undefined)

  /** The size of the tier playing, when the view comes straight from the camera */
  public readonly direct = signal<DirectTier | undefined>(undefined)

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
  private sessionId?: string
  private stopped = false
  /** Sends the user's voice; it carries nothing until the microphone is turned on */
  private voice?: RTCRtpSender
  private microphone?: MediaStream
  /** Counts the tries to turn the microphone on or off, so a slow permission prompt can not turn it on after the user gave up */
  private talkTry = 0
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

    // An iOS 27 camera can stream to this browser itself; any other camera, or a failure, uses the relay
    if (canPlayDirect() && await this.startDirect(uniqueId, video)) {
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

        const hears = !!offer.talkback && offerHearsViewer(offer.offer)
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
          } else if (hears && transceiver.receiver.track.kind === 'audio') {
            transceiver.direction = 'sendrecv'
            this.voice = transceiver.sender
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
          this.talkback.set(hears && !!this.voice)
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
        // The camera has no direct stream, or its bridge can not leave SFrame off: use the relay
        this.log(`no direct stream (${this.errorMessage(error)}), using the relay`)
        attempt = 3
      }
      this.sendStop()
      this.voice = undefined
      pc?.close()
      if (this.pc === pc) {
        this.pc = undefined
      }
      video.srcObject = null
    }
    return false
  }

  /** While debug is on, read the connection's numbers into one line of details */
  private watchDetails(): void {
    if (!this.debug || this.debugTimer) {
      return
    }
    this.debugTimer = setInterval(() => void this.readDetails(), DEBUG_INTERVAL_MS)
  }

  private async readDetails(): Promise<void> {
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
    // Nothing is sent until the microphone is turned on; a camera that can not be talked to answers that it only sends
    this.voice = pc.addTransceiver('audio', { direction: 'sendrecv' })?.sender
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
      this.talkback.set(!!response.talkback && !!this.voice)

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

  /** Turn the user's microphone on or off. The browser asks for permission the first time */
  public async toggleTalk(): Promise<void> {
    if (this.talking()) {
      this.stopTalking()
      return
    }
    const voice = this.voice
    if (this.stopped || !this.talkback() || !voice) {
      return
    }
    this.talkProblem.set(undefined)
    // Browsers have no microphone for a page opened over plain HTTP
    if (!navigator.mediaDevices?.getUserMedia) {
      this.talkProblem.set('insecure')
      return
    }
    const attempt = ++this.talkTry
    let microphone: MediaStream | undefined
    try {
      microphone = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
      const track = microphone.getAudioTracks()[0]
      if (this.stopped || attempt !== this.talkTry || !track) {
        microphone.getTracks().forEach(t => t.stop())
        return
      }
      this.microphone = microphone
      // Unplugged, or its permission withdrawn
      track.onended = () => this.stopTalking()
      await voice.replaceTrack(track)
      if (this.microphone === microphone) {
        this.talking.set(true)
      }
    } catch (error) {
      microphone?.getTracks().forEach(t => t.stop())
      if (attempt === this.talkTry && !this.stopped) {
        this.stopTalking()
        this.talkProblem.set(talkProblemOf(error))
      }
      this.log(`the microphone could not be used (${this.errorMessage(error)})`)
    }
  }

  /** Turn the microphone off, and let the browser release it */
  private stopTalking(): void {
    this.talkTry++
    this.talking.set(false)
    this.microphone?.getTracks().forEach((track) => {
      track.onended = null
      track.stop()
    })
    this.microphone = undefined
    void this.voice?.replaceTrack(null).catch(() => {})
  }

  /** Stop the stream: tell the server to stop it, and close the connection */
  public async stop(): Promise<void> {
    if (this.stopped) {
      return
    }
    this.stopped = true
    this.stopTalking()
    this.unwatch()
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
    this.stopTalking()
    this.unwatch()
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
