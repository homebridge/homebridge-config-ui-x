/**
 * The media bridge turns a camera's SRTP stream into a WebRTC session for a browser.
 *
 *   camera --SRTP H.264--> UDP socket --decrypt--> werift track --DTLS-SRTP--> browser
 *
 * Ported from homebridge-alexa (https://github.com/NorthernMan54/homebridge-alexa, src/lib/camera/bridge.js),
 * by the same author, and used with the owner's permission.
 *
 * H.264 passes through untouched. With ffmpeg (see ffmpeg.ts) the camera's AAC-ELD audio is converted to Opus on a
 * second track, and a camera that sends only HEVC is converted to H.264. Without ffmpeg the view is H.264 video alone.
 * Keyframes are requested from the camera (RTCP PLI and FIR) at the start and when the browser asks.
 */
import type { Buffer } from 'node:buffer'
import type dgram from 'node:dgram'

import type { FfmpegProvider, Spawn } from './ffmpeg.js'
import type { AudioCodecName, CameraEndpoint, StreamTarget, VideoCodecName, VideoParameters } from './hap-stream.js'
import type { MediaStreamTrack, RTCPeerConnection, SrtcpSession, SrtpSession, Werift } from './werift-types.js'

import crypto from 'node:crypto'

import { CameraError } from './errors.js'
import { AacEldToOpus, canConvertAudio, canConvertVideo, ffmpegVersion, findFfmpeg, HevcToH264 } from './ffmpeg.js'
import { H264ParamSetFixer, startsKeyframe } from './h264-param-sets.js'
import { OpusForwarder } from './opus.js'
import { bindSocket, growReceiveBuffer, localAddressFor } from './udp.js'

/** ICE gathering budget: host candidates arrive within milliseconds, a stuck interface must not hold the answer */
const GATHER_TIMEOUT = 2500
/** HAP cameras end a stream they get no RTCP for */
const RTCP_INTERVAL = 1000
/** At most one keyframe request to the camera in this time */
export const KEYFRAME_GAP = 2000
/** Video stopped this long: the camera, its Homebridge or the network has gone */
export const MEDIA_TIMEOUT = 10_000
/** At most one warning for packets that fail SRTP, in this time */
const DECRYPT_WARN_GAP = 10_000
/** At most this many video packets are held before the browser connects (a few seconds of video) */
const MAX_HELD_PACKETS = 2000

const DEFAULT_VIDEO: VideoParameters = {
  width: 1280,
  height: 720,
  fps: 30,
  bitrate: 1500,
  mtu: 1200,
}

/** What the bridge needs of the HAP side of a stream; HapCameraStream is one */
export interface CameraStreamLike {
  host: string
  name: string
  audioCodecs: () => Promise<Array<{ codec: AudioCodecName, sampleRates: number[] }>>
  setup: (target: StreamTarget) => Promise<CameraEndpoint>
  start: (parameters?: VideoParameters) => Promise<void>
  /** The video codecs the camera offers; absent or empty is taken as H.264 */
  videoCodecs?: () => Promise<VideoCodecName[]>
  /** True when the camera sends under the key it answered and takes our RTCP under ours (an iOS 27 camera) */
  encryptsWithOwnKey?: boolean
  /** The SSRC to send our RTCP from, when the camera was told one */
  videoSsrcOurs?: number
  /** The payload type the camera sends its video under, when the camera chooses it; read after videoCodecs() */
  videoPayloadType?: number
}

export type ConnectionState = 'new' | 'connecting' | 'connected' | 'disconnected' | 'failed' | 'closed' | 'stalled'

/** What a view carried, for the log line at its end */
export interface BridgeStats {
  videoPackets: number
  videoBytes: number
  audioPackets: number
  decryptFailures: number
  keyframeRequests: number
}

export interface CameraBridge {
  /** Build the SDP answer to the browser's offer, with every ICE candidate: nothing is trickled */
  answer: (offerSdp: string) => Promise<string>
  /** The WebRTC connection's state, and 'stalled' when the camera's video stops */
  onConnectionState: (listener: (state: ConnectionState) => void) => void
  /** Whether the camera's audio is on the stream; known once the answer is built */
  readonly audio?: boolean
  /** Whether the camera's video is converted (HEVC to H.264); known once the answer is built */
  readonly transcoded?: boolean
  /** The step the view is at, named in the log when it fails */
  readonly step?: string
  /** Counts for the log, read when the view ends */
  readonly stats?: BridgeStats
  /** Release the media resources. The session manager stops the HAP stream itself. */
  close: () => Promise<void>
}

export interface CameraBridgeOptions {
  sessionId: string
  stream: CameraStreamLike
  mediaTimeout?: number
  /** Whether this machine can convert HEVC cameras to H.264; absent is allowed */
  hevcAllowed?: boolean
  /** Finds ffmpeg; replaceable for tests */
  ffmpeg?: FfmpegProvider
  spawn?: Spawn
  debug?: (message: string) => void
  /** Reported when ffmpeg fails to start or stops unexpectedly */
  warn?: (message: string) => void
}

/** Whether an RTP packet carries an H.264 IDR slice, a keyframe: a single NAL unit, a STAP-A aggregate or an FU-A fragment */
function isH264Keyframe(rtp: Buffer): boolean {
  if (rtp.length < 13) {
    return false
  }
  let offset = 12 + 4 * (rtp[0] & 0x0F)
  if (rtp[0] & 0x10) {
    if (rtp.length < offset + 4) {
      return false
    }
    offset += 4 + 4 * rtp.readUInt16BE(offset + 2)
  }
  if (offset >= rtp.length) {
    return false
  }
  const type = rtp[offset] & 0x1F
  if (type === 5) {
    return true
  }
  if (type === 28) {
    return offset + 1 < rtp.length && (rtp[offset + 1] & 0x80) !== 0 && (rtp[offset + 1] & 0x1F) === 5
  }
  if (type === 24) {
    for (let pos = offset + 1; pos + 2 < rtp.length; pos += 2 + rtp.readUInt16BE(pos)) {
      if ((rtp[pos + 2] & 0x1F) === 5) {
        return true
      }
    }
  }
  return false
}

const WERIFT = 'werift' // not a literal in `import()`: see werift-types.ts

let werift: Promise<Werift> | undefined
function loadWerift(): Promise<Werift> {
  werift ??= import(WERIFT) as Promise<Werift>
  return werift
}

export class WebRTCBridge implements CameraBridge {
  private readonly stateListeners: Array<(state: ConnectionState) => void> = []
  private readonly mediaTimeout: number
  private lib!: Werift
  private pc?: RTCPeerConnection
  private track?: MediaStreamTrack
  private audioTrack?: MediaStreamTrack
  private socket?: dgram.Socket
  private camera?: CameraEndpoint
  private srtp?: SrtpSession
  private srtcp?: SrtcpSession
  private audioSrtp?: SrtpSession
  private audioConverter?: AacEldToOpus
  private videoConverter?: HevcToH264
  private ffmpegInfo: Awaited<ReturnType<FfmpegProvider>> = null
  private convertAudio = false
  private opusForwarder?: OpusForwarder
  private audioLogged = false
  private audioForwarded = false
  private strayLogged = false
  private convertVideo = false
  private lastKeyframeRequest = 0
  private firSequence = 0
  private rtcpSsrc = 0
  private rtcpTimer?: ReturnType<typeof setTimeout>
  private watchdog?: ReturnType<typeof setTimeout>
  private lastVideoAt = 0
  private lastSequence?: number
  private readonly h264Fix = new H264ParamSetFixer()
  private paramSetsLogged = false
  // Video from the latest keyframe on, held until the browser is connected: packets sent before then are lost,
  // and the camera may not send another keyframe when asked
  private connected = false
  private held: Buffer[] = []
  private closed = false
  private audioConfig: { codec: AudioCodecName, sampleRate: number } = { codec: 'opus', sampleRate: 16 }
  private readonly video: VideoParameters = { ...DEFAULT_VIDEO }
  private readonly startedAt = Date.now()
  private videoSeen = false
  private keyframeSeen = false
  private audioSeen = false
  private decryptWarnedAt = 0
  private readonly counts: BridgeStats = {
    videoPackets: 0,
    videoBytes: 0,
    audioPackets: 0,
    decryptFailures: 0,
    keyframeRequests: 0,
  }

  public audio = false
  public transcoded = false
  public step = 'starting'

  constructor(private readonly options: CameraBridgeOptions) {
    this.mediaTimeout = options.mediaTimeout ?? MEDIA_TIMEOUT
  }

  public get stats(): BridgeStats {
    return { ...this.counts }
  }

  /** Milliseconds since the view started, for the log */
  private elapsed(): string {
    return `+${Date.now() - this.startedAt} ms`
  }

  public onConnectionState(listener: (state: ConnectionState) => void): void {
    this.stateListeners.push(listener)
  }

  private emitState(state: ConnectionState): void {
    this.stateListeners.forEach(listener => listener(state))
  }

  /**
   * A session can end while its answer is still being built (the viewer leaves, the answer times out).
   * Every step after an await checks, so nothing is started for a session that is gone.
   */
  private checkOpen(): void {
    if (this.closed) {
      throw new CameraError('ENDPOINT_UNREACHABLE', 'Camera session ended')
    }
  }

  private createPeer(): void {
    const { RTCPeerConnection, RTCRtpCodecParameters, MediaStreamTrack } = this.lib
    this.pc = new RTCPeerConnection({
      iceServers: [], // the browser is expected to be reachable: host candidates only
      iceUseDefaultStunServer: false,
      iceUseIpv6: false,
      iceUseLinkLocalAddress: false,
      bundlePolicy: 'max-bundle',
      codecs: {
        video: [
          new RTCRtpCodecParameters({
            mimeType: 'video/H264',
            clockRate: 90000,
            rtcpFeedback: [
              { type: 'nack' },
              { type: 'nack', parameter: 'pli' },
              { type: 'ccm', parameter: 'fir' },
              { type: 'goog-remb' },
            ],
            parameters: 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f',
          }),
        ],
        // Opus is what the converted camera audio is sent as; it is listed so an offer with an audio m-line answers
        audio: [
          new RTCRtpCodecParameters({ mimeType: 'audio/opus', clockRate: 48000, channels: 2 }),
        ],
      },
    })
    this.track = new MediaStreamTrack({ kind: 'video' })
    this.audioTrack = new MediaStreamTrack({ kind: 'audio' })
    this.pc.connectionStateChange.subscribe((state) => {
      this.options.debug?.(`connection ${this.options.sessionId} ${state}`)
      this.emitState(state as ConnectionState)
      if (state === 'connected' && !this.connected) {
        this.connected = true
        this.flushHeld()
      }
    })
  }

  public async answer(offerSdp: string): Promise<string> {
    this.lib = await loadWerift()
    this.checkOpen()
    this.createPeer()
    const pc = this.pc as RTCPeerConnection
    await pc.setRemoteDescription({ type: 'offer', sdp: offerSdp })
    this.checkOpen()
    const transceivers = pc.getTransceivers()
    const video = transceivers.find(t => t.kind === 'video')
    if (!video) {
      throw new CameraError('INVALID_DIRECTIVE', 'The offer has no video')
    }
    video.setDirection('sendonly')
    await video.sender.replaceTrack(this.track as MediaStreamTrack)
    video.sender.onPictureLossIndication.subscribe(() => this.requestKeyframe())
    video.sender.onFullIntraRequest.subscribe(() => this.requestKeyframe())
    const audioTransceiver = transceivers.find(t => t.kind === 'audio')

    // HAP needs an audio codec the camera offers in every Start, even when the audio is not used
    this.step = 'camera codecs'
    const { stream } = this.options
    const codecs: Awaited<ReturnType<CameraStreamLike['audioCodecs']>> = await stream.audioCodecs().catch(() => [])
    this.checkOpen()
    const videoCodecs: VideoCodecName[] = await (stream.videoCodecs?.() ?? Promise.resolve([])).catch(() => [])
    this.checkOpen()
    if (stream.videoPayloadType !== undefined) {
      this.video.payloadType = stream.videoPayloadType
    }
    // A camera that offers H.264 streams that; HEVC is only for a camera that has nothing else
    const hevc = videoCodecs.includes('h265') && !videoCodecs.includes('h264')
    if (hevc && this.options.hevcAllowed === false) {
      throw new CameraError('ENDPOINT_UNREACHABLE', 'This camera sends HEVC video, which this machine is too small to convert', 'HEVC conversion is not allowed on this machine')
    }
    const aacEld = codecs.some(c => c.codec === 'aac-eld')
    const opus = codecs.some(c => c.codec === 'opus')
    const needFfmpeg = hevc || Boolean(audioTransceiver && aacEld && !opus)
    if (needFfmpeg) {
      this.ffmpegInfo = await (this.options.ffmpeg ?? findFfmpeg)().catch(() => null)
      this.checkOpen()
    }
    if (hevc) {
      if (!canConvertVideo(this.ffmpegInfo)) {
        throw new CameraError('ENDPOINT_UNREACHABLE', 'This camera sends HEVC video, which needs ffmpeg with an H.264 encoder', 'no ffmpeg with an H.264 encoder found')
      }
      this.convertVideo = true
      this.video.codec = 'h265'
    }
    // Opus goes straight through; AAC-ELD is converted, and only when the camera has no Opus
    const passthrough = Boolean(audioTransceiver && opus)
    this.convertAudio = Boolean(audioTransceiver && !opus && aacEld && canConvertAudio(this.ffmpegInfo))
    const audioActive = passthrough || this.convertAudio
    if (audioActive && audioTransceiver) {
      audioTransceiver.setDirection('sendonly')
      await audioTransceiver.sender.replaceTrack(this.audioTrack as MediaStreamTrack)
      this.checkOpen()
    }
    transceivers.filter(t => t.kind !== 'video' && !(audioActive && t === audioTransceiver)).forEach(t => t.setDirection('inactive'))
    this.audioConfig = this.convertAudio
      ? { codec: 'aac-eld', sampleRate: 16 }
      : this.chooseAudio(codecs)
    if (passthrough && audioTransceiver) {
      const negotiated = audioTransceiver.codecs?.find(c => c.mimeType?.toLowerCase() === 'audio/opus')?.payloadType
        ?? audioTransceiver.sender.codec?.payloadType
        ?? 111
      this.opusForwarder = new OpusForwarder(this.audioConfig.sampleRate, negotiated)
      this.options.debug?.(`negotiated Opus payload type ${negotiated}`)
    }
    this.logAudioDecision({
      codecs,
      hasAudio: Boolean(audioTransceiver),
      passthrough,
    })
    const ffmpegLabel = this.ffmpegInfo
      ? `${this.ffmpegInfo.path} ${await ffmpegVersion(this.ffmpegInfo.path) ?? 'version unknown'}`
      : 'not used'
    this.options.debug?.(`starting: video ${this.convertVideo ? 'HEVC from the camera, converted to H.264' : 'H.264'} ${this.video.width}x${this.video.height} ${this.video.fps} fps ${this.video.bitrate} kbps; transcoding ${this.convertVideo ? 'yes' : 'no'}; ffmpeg ${ffmpegLabel}`)

    // Start the camera while ICE gathers, so video is flowing when the browser connects.
    const [, answer] = await Promise.all([
      this.startCamera(),
      pc.createAnswer(),
    ])
    this.checkOpen()
    this.step = 'browser answer'
    await this.withGatherCap(pc.setLocalDescription(answer))
    this.checkOpen()
    const sdp = pc.localDescription?.sdp
    this.audio = this.convertAudio || Boolean(this.opusForwarder)
    this.transcoded = this.convertVideo
    if (!sdp) {
      throw new CameraError('ENDPOINT_UNREACHABLE', 'Could not gather network candidates for the video connection')
    }
    return sdp
  }

  private logAudioDecision({ codecs, hasAudio, passthrough }: { codecs: Array<{ codec: AudioCodecName, sampleRates: number[] }>, hasAudio: boolean, passthrough: boolean }): void {
    if (this.audioLogged) {
      return
    }
    this.audioLogged = true
    const offered = codecs.length
      ? codecs.map(c => `${c.codec} ${c.sampleRates.join('/') || '?'} kHz`).join(', ')
      : 'none listed'
    const aacEld = codecs.some(c => c.codec === 'aac-eld')
    const ffmpeg = this.ffmpegInfo
      ? (canConvertAudio(this.ffmpegInfo)
          ? 'yes'
          : 'no (needs libopus and an AAC-ELD decoder: libfdk_aac, or aac_at on macOS)')
      : (passthrough
          ? 'not needed'
          : (aacEld ? 'no (ffmpeg not found)' : 'not needed'))
    let path: string
    if (passthrough) {
      path = `opus-passthrough at ${this.audioConfig.sampleRate} kHz`
    } else if (this.convertAudio) {
      path = 'aac-eld-ffmpeg'
    } else if (!hasAudio) {
      path = 'none (the browser offer has no audio)'
    } else if (!codecs.length) {
      path = 'none (the camera lists no audio codecs)'
    } else {
      path = 'none (the camera offers only AAC-ELD and ffmpeg cannot convert it)'
    }
    this.options.debug?.(`audio: camera offers ${offered}; browser offer has audio: ${hasAudio ? 'yes' : 'no'}; ffmpeg AAC-ELD to Opus: ${ffmpeg}; path: ${path}`)
  }

  private chooseAudio(codecs: Array<{ codec: AudioCodecName, sampleRates: number[] }>): { codec: AudioCodecName, sampleRate: number } {
    const chosen = codecs.find(c => c.codec === 'opus') ?? codecs[0] ?? { codec: 'opus' as const, sampleRates: [] }
    return {
      codec: chosen.codec,
      // AAC-ELD is only ever the 16 kHz configuration all HAP cameras share
      sampleRate: chosen.codec === 'aac-eld'
        ? 16
        : (Math.max(...chosen.sampleRates.filter(r => r <= 24), 0) || 16),
    }
  }

  private async withGatherCap(gathering: Promise<unknown>): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        gathering,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, GATHER_TIMEOUT)
        }),
      ])
    } finally {
      clearTimeout(timer)
    }
  }

  private async startCamera(): Promise<void> {
    const { SrtpSession, SrtcpSession } = this.lib
    const { stream } = this.options
    this.step = 'local address'
    const address = await localAddressFor(stream.host)
    this.checkOpen()
    const socket = await bindSocket(address)
    if (this.closed) {
      socket.close()
      this.checkOpen()
    }
    this.socket = socket
    growReceiveBuffer(socket)
    const key = crypto.randomBytes(16)
    const salt = crypto.randomBytes(14)
    const port = socket.address().port
    this.options.debug?.(`${this.elapsed()} setup: local RTP ${address}:${port}; asking ${stream.host} for the camera's endpoints`)
    this.step = 'camera setup'
    const camera = await stream.setup({
      address,
      videoPort: port,
      audioPort: port,
      srtpKey: key,
      srtpSalt: salt,
    })
    this.checkOpen()
    this.options.debug?.(`${this.elapsed()} setup endpoints answered: camera ${camera.address}:${camera.videoPort} (audio ${camera.audioPort}), ssrc ${camera.ssrc}, audio ssrc ${camera.audioSsrc}`)
    this.camera = camera
    await this.startConverters()

    // A classic camera encrypts with the key we sent, and takes our RTCP under the key it answered.
    // An iOS 27 camera is the other way round.
    const keysFor = (theirKey: Buffer, theirSalt: Buffer) => stream.encryptsWithOwnKey
      ? {
          localMasterKey: key,
          localMasterSalt: salt,
          remoteMasterKey: theirKey,
          remoteMasterSalt: theirSalt,
        }
      : {
          localMasterKey: theirKey,
          localMasterSalt: theirSalt,
          remoteMasterKey: key,
          remoteMasterSalt: salt,
        }
    const keys = keysFor(camera.srtpKey, camera.srtpSalt)
    const audioKeys = keysFor(camera.audioSrtpKey, camera.audioSrtpSalt)
    this.srtp = new SrtpSession({ keys, profile: 1 })
    this.srtcp = new SrtcpSession({ keys, profile: 1 })
    this.audioSrtp = new SrtpSession({ keys: audioKeys, profile: 1 })
    socket.on('message', msg => this.onCameraPacket(msg))
    socket.on('error', err => this.options.debug?.(`camera socket error ${err.message}`))

    this.rtcpSsrc = stream.videoSsrcOurs ?? crypto.randomBytes(4).readUInt32BE()
    this.step = 'camera start'
    await stream.start({ ...this.video, audio: this.audioConfig })
    this.checkOpen()
    this.options.debug?.(`${this.elapsed()} stream started on the camera`)
    this.step = 'media'
    this.rtcpTimer = setInterval(() => {
      this.sendReceiverReport()
      // The converter can not decode until a keyframe reaches it: ask again, within the rate limit, until it has output
      if (this.videoConverter && !this.videoConverter.producing) {
        this.requestKeyframe()
      }
    }, RTCP_INTERVAL)
    this.rtcpTimer.unref()
    this.requestKeyframe()
    this.lastVideoAt = Date.now()
    this.watchdog = setInterval(() => this.checkVideo(), Math.min(1000, this.mediaTimeout / 2))
    this.watchdog.unref()
  }

  /**
   * Start the ffmpeg converters this view needs, before the camera is started so they are ready for its first packet.
   * Each is assigned before it is prepared, so close() reaches it whatever it is doing.
   */
  private async startConverters(): Promise<void> {
    const info = this.ffmpegInfo
    const { spawn, debug, warn } = this.options
    if (!info) {
      return
    }
    if (this.convertVideo) {
      const converter = new HevcToH264(info, { spawn, debug, warn })
      this.videoConverter = converter
      await converter.prepare()
      this.checkOpen()
      converter.start({
        payloadType: this.video.payloadType ?? 99,
        bitrate: this.video.bitrate ?? 1500,
        fps: this.video.fps ?? 30,
        onRtp: (packet) => {
          this.noteVideo(packet)
          this.writeTrack(this.track, packet)
        },
      })
    }
    if (this.convertAudio) {
      const converter = new AacEldToOpus({ spawn, debug, warn })
      this.audioConverter = converter
      await converter.prepare()
      this.checkOpen()
      converter.start(info, (packet) => {
        this.noteAudio()
        this.writeTrack(this.audioTrack, packet)
      })
    }
  }

  private writeTrack(track: MediaStreamTrack | undefined, packet: Buffer): void {
    try {
      track?.writeRtp(this.lib.RtpPacket.deSerialize(packet))
    } catch { /* a track that is closing, or a packet that does not parse */ }
  }

  /**
   * Ask the camera for a keyframe (RTCP PLI, and FIR for cameras that only know that one), so the picture starts
   * at once and recovers when the browser lost it. At most one request in KEYFRAME_GAP.
   */
  private requestKeyframe(): void {
    const camera = this.camera
    if (this.closed || !this.socket || !this.srtcp || !camera) {
      return
    }
    const now = Date.now()
    if (now - this.lastKeyframeRequest < KEYFRAME_GAP) {
      return
    }
    this.lastKeyframeRequest = now
    this.counts.keyframeRequests++
    const { RtcpPayloadSpecificFeedback, PictureLossIndication, FullIntraRequest } = this.lib
    const pli = new RtcpPayloadSpecificFeedback({
      feedback: new PictureLossIndication({ senderSsrc: this.rtcpSsrc, mediaSsrc: camera.ssrc }),
    })
    const fir = new RtcpPayloadSpecificFeedback({
      feedback: new FullIntraRequest({
        senderSsrc: this.rtcpSsrc,
        mediaSsrc: camera.ssrc,
        fir: [
          { ssrc: camera.ssrc, sequenceNumber: this.firSequence++ & 0xFF },
        ],
      }),
    })
    for (const packet of [pli, fir]) {
      try {
        this.socket.send(this.srtcp.encrypt(packet.serialize()), camera.videoPort, camera.address)
      } catch (e) {
        this.options.debug?.(`keyframe request failed: ${(e as Error).message}`)
      }
    }
  }

  private onCameraPacket(msg: Buffer): void {
    const { RtpPacket, isRtcp } = this.lib
    const camera = this.camera
    if (!camera || !this.srtp || !this.track || this.closed) {
      return
    }
    try {
      if (isRtcp(msg)) {
        return // the camera's sender reports aren't needed: werift writes its own toward the browser
      }
      if (msg.length >= 12 && msg.readUInt32BE(8) === camera.audioSsrc) {
        if (this.audioSrtp && (this.audioConverter || this.opusForwarder)) {
          const plain = this.decryptWith(this.audioSrtp, msg, 'audio')
          if (!plain) {
            return
          }
          if (this.audioConverter) {
            if (!this.audioForwarded) {
              this.audioForwarded = true
              this.options.debug?.(`first audio RTP packet received from the camera and sent to ffmpeg (${plain.length} bytes)`)
            }
            this.audioConverter.write(plain)
          } else {
            const out = this.opusForwarder?.convert(plain)
            if (out) {
              if (!this.audioForwarded) {
                this.audioForwarded = true
                this.options.debug?.(`first audio RTP packet received and forwarded (ssrc ${camera.audioSsrc.toString(16)}, ${plain.length} bytes)`)
              }
              this.noteAudio()
              this.writeTrack(this.audioTrack, out)
            }
          }
        }
        return
      }
      if (msg.length >= 12 && msg.readUInt32BE(8) !== camera.ssrc && !this.strayLogged) {
        this.strayLogged = true
        this.options.debug?.(`${this.elapsed()} RTP from an unexpected SSRC ${msg.readUInt32BE(8).toString(16)} (video ${camera.ssrc.toString(16)}, audio ${camera.audioSsrc.toString(16)}), payload type ${msg[1] & 0x7F}; it is still played if it decrypts`)
      }
      const plain = this.decryptWith(this.srtp, msg, 'video')
      if (!plain) {
        return
      }
      this.lastSequence = plain.readUInt16BE(2)
      if (this.videoConverter) {
        this.videoConverter.write(plain) // the converter's output marks the video as alive
        return
      }
      const packets = this.video.codec !== 'h265'
        ? this.h264Fix.process(plain)
        : [plain]
      if (packets.length > 1 && !this.paramSetsLogged) {
        this.paramSetsLogged = true
        this.options.debug?.(`${this.elapsed()} the camera sends its SPS/PPS apart from the keyframe; they are now sent with each keyframe`)
      }
      for (const p of packets) {
        this.noteVideo(p)
        if (!this.connected) {
          this.hold(p)
          continue
        }
        this.track.writeRtp(RtpPacket.deSerialize(p))
      }
    } catch {
      // a packet that does not parse is dropped
    }
  }

  /** Decrypts a camera packet. A packet that fails SRTP authentication is dropped, and counted; one warning per 10 s. */
  private decryptWith(session: SrtpSession, msg: Buffer, kind: string): Buffer | undefined {
    try {
      return session.decrypt(msg)
    } catch (e) {
      this.counts.decryptFailures++
      const now = Date.now()
      if (now - this.decryptWarnedAt >= DECRYPT_WARN_GAP) {
        this.decryptWarnedAt = now
        this.options.warn?.(`${this.elapsed()} ${kind} packets fail SRTP decryption (${this.counts.decryptFailures} so far, dropped): ${(e as Error).message}`)
      }
      return undefined
    }
  }

  /** Counts a video packet going to the browser, and logs the first packet and the first keyframe */
  /** Keeps the video from the latest keyframe on, until the browser is connected */
  private hold(rtp: Buffer): void {
    if (startsKeyframe(rtp)) {
      this.held = []
    }
    if (this.held.length < MAX_HELD_PACKETS) {
      this.held.push(rtp)
    }
  }

  /** Sends the held video once the browser is connected */
  private flushHeld(): void {
    const held = this.held
    this.held = []
    if (held.length) {
      this.options.debug?.(`${this.elapsed()} sent ${held.length} video packets held from the last keyframe until the browser connected`)
    }
    for (const p of held) {
      try {
        this.track?.writeRtp(this.lib.RtpPacket.deSerialize(p))
      } catch {
        // a packet that does not parse is dropped
      }
    }
  }

  private noteVideo(rtp: Buffer): void {
    this.lastVideoAt = Date.now()
    this.counts.videoPackets++
    this.counts.videoBytes += rtp.length
    if (!this.videoSeen) {
      this.videoSeen = true
      this.options.debug?.(`${this.elapsed()} first video packet (${rtp.length} bytes)`)
    }
    if (!this.keyframeSeen && isH264Keyframe(rtp)) {
      this.keyframeSeen = true
      this.options.debug?.(`${this.elapsed()} first keyframe`)
    }
  }

  /** Counts an audio packet going to the browser, and logs the first one */
  private noteAudio(): void {
    this.counts.audioPackets++
    if (!this.audioSeen) {
      this.audioSeen = true
      this.options.debug?.(`${this.elapsed()} first audio packet to the browser (${this.convertAudio
        ? 'converted by ffmpeg'
        : 'Opus passthrough'})`)
    }
  }

  private sendReceiverReport(): void {
    const camera = this.camera
    if (!this.socket || !this.srtcp || !camera) {
      return
    }
    const { RtcpRrPacket, RtcpReceiverInfo } = this.lib
    const report = new RtcpRrPacket({
      ssrc: this.rtcpSsrc,
      reports: [
        new RtcpReceiverInfo({
          ssrc: camera.ssrc,
          fractionLost: 0,
          packetsLost: 0,
          highestSequence: this.lastSequence ?? 0,
          jitter: 0,
          lsr: 0,
          dlsr: 0,
        }),
      ],
    }).serialize()
    this.socket.send(this.srtcp.encrypt(report), camera.videoPort, camera.address)
  }

  /**
   * A camera that stops sending (its Homebridge shut down, its plugin crashed, the network dropped) would otherwise
   * leave the viewer with a frozen picture.
   */
  private checkVideo(): void {
    if (!this.closed && Date.now() - this.lastVideoAt >= this.mediaTimeout) {
      clearInterval(this.watchdog)
      this.emitState('stalled')
    }
  }

  public async close(): Promise<void> {
    this.closed = true
    clearInterval(this.rtcpTimer)
    clearInterval(this.watchdog)
    if (this.socket) {
      this.socket.close()
      this.socket = undefined
    }
    this.audioConverter?.stop()
    this.videoConverter?.stop()
    this.track?.stop()
    this.audioTrack?.stop()
    await this.pc?.close()
  }
}
