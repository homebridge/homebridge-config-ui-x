/**
 * A live view sent as whole frames over the page's own socket, decoded here with WebCodecs. It needs no WebRTC
 * connection, so it plays wherever the page loads: through a reverse proxy, or from outside the local network. The
 * camera's video comes as it is, H.264 or H.265, and its sound as Opus.
 *
 * The pictures are drawn on a canvas whose stream plays in the view's video element, and the sound goes into the same
 * stream, so the element's full screen, sound and size work as they do for WebRTC.
 */

/** A frame's details, as the server sends them ahead of its bytes */
export interface FrameHead {
  sessionId: string
  kind: 'video' | 'audio'
  /** A video keyframe; always true for audio */
  key: boolean
  /** Microseconds of media since the view started */
  timestamp: number
  /** The codec string, on every video keyframe (`avc1.…` or `hvc1.…`) */
  codec?: string
}

/** The video codecs the server can send, by the name it knows them by */
export type FramesCodec = 'h264' | 'h265'

/** A codec string of each, to ask the browser whether it decodes the codec at all */
const PROBES: Record<FramesCodec, string> = {
  h264: 'avc1.42e01f',
  h265: 'hvc1.1.6.L93.B0',
}

/** The camera's sound, as the server sends it */
const OPUS = { codec: 'opus', sampleRate: 48000, numberOfChannels: 1 }

/** Frames queued in the decoder past which the rest, up to the next keyframe, are left out */
const MAX_DECODE_QUEUE = 10

/** Decoder errors in a row, with no picture between them, after which the view fails */
const MAX_ERRORS = 3

/** How far ahead of the clock sound is played, and the most it may get ahead before some is left out */
const SOUND_LEAD_S = 0.1
const SOUND_MAX_AHEAD_S = 0.5

const LIVE_PATH_KEY = 'uix-camera-live-path'

/** How this browser plays live views: frames where it can (auto), or always WebRTC */
export type LivePath = 'auto' | 'webrtc'

/** The live path chosen on this browser; a browser without storage has the default */
export function readLivePath(): LivePath {
  try {
    return localStorage.getItem(LIVE_PATH_KEY) === 'webrtc'
      ? 'webrtc'
      : 'auto'
  } catch {
    return 'auto'
  }
}

/** Keep the live path chosen on this browser */
export function writeLivePath(path: LivePath): void {
  try {
    if (path === 'webrtc') {
      localStorage.setItem(LIVE_PATH_KEY, 'webrtc')
    } else {
      localStorage.removeItem(LIVE_PATH_KEY)
    }
  } catch { /* the choice lasts for this view only */ }
}

/**
 * Whether this page can play a view of frames: WebCodecs, which a browser lends only to a secure page (HTTPS, or
 * localhost), and a canvas it can play as a stream.
 */
export function framesSupported(): boolean {
  return typeof isSecureContext !== 'undefined' && isSecureContext
    && typeof VideoDecoder !== 'undefined'
    && typeof EncodedVideoChunk !== 'undefined'
    && typeof MediaStream !== 'undefined'
    && typeof HTMLCanvasElement !== 'undefined'
    && typeof HTMLCanvasElement.prototype.captureStream === 'function'
}

/** The video codecs this browser decodes */
export async function decodableCodecs(): Promise<FramesCodec[]> {
  const codecs: FramesCodec[] = []
  for (const codec of Object.keys(PROBES) as FramesCodec[]) {
    const answer = await VideoDecoder.isConfigSupported({ codec: PROBES[codec] }).catch(() => undefined)
    if (answer?.supported) {
      codecs.push(codec)
    }
  }
  return codecs
}

export interface FramesPlayerEvents {
  /** The decoder lost its place: the server should send the frames again from the camera's next keyframe */
  keyframeNeeded: () => void
  /** The video can not be decoded here */
  failed: (message: string) => void
}

/** What a view of frames has shown, for the debug line */
export interface FramesPlayerStats {
  codec?: string
  width: number
  height: number
  received: number
  decoded: number
  /** Frames left out while waiting for a keyframe */
  skipped: number
  bytes: number
  errors: number
}

/**
 * Plays a view's frames in a video element. Pictures are decoded from a keyframe on, and the frames after a decoder
 * error, or while the decoder is behind, are left out up to the next keyframe, which the server is asked for.
 */
export class FramesPlayer {
  public readonly stats: FramesPlayerStats = {
    width: 0,
    height: 0,
    received: 0,
    decoded: 0,
    skipped: 0,
    bytes: 0,
    errors: 0,
  }

  private readonly canvas = document.createElement('canvas')
  private readonly context2d = this.canvas.getContext('2d')
  private readonly stream: MediaStream
  private decoder?: VideoDecoder
  private configured?: string
  private waitForKey = true
  private errorsInRow = 0
  private failed = false
  private closed = false
  private sound?: AudioContext
  private soundOut?: MediaStreamAudioDestinationNode
  private soundDecoder?: AudioDecoder
  private soundAt = 0

  /**
   * @param video - the element to play in
   * @param audio - whether the view has sound
   * @param events - what the player needs from the view
   */
  public constructor(private readonly video: HTMLVideoElement, audio: boolean, private readonly events: FramesPlayerEvents) {
    this.stream = new MediaStream(this.canvas.captureStream().getVideoTracks())
    if (audio) {
      this.openSound()
    }
    video.srcObject = this.stream
    video.play().catch(() => {})
  }

  /** A frame from the server */
  public push(head: FrameHead, data: ArrayBuffer | Uint8Array): void {
    if (this.closed || this.failed) {
      return
    }
    const bytes = data instanceof Uint8Array
      ? data
      : new Uint8Array(data)
    if (head.kind === 'audio') {
      this.decodeSound(head, bytes)
      return
    }
    this.stats.received++
    this.stats.bytes += bytes.byteLength
    try {
      this.decodeVideo(head, bytes)
    } catch (error) {
      this.onError(error)
    }
  }

  /**
   * Let the sound play: a browser starts sound only in a tap, so the one that turns the sound on calls this.
   */
  public soundOn(): void {
    void this.sound?.resume().catch(() => {})
  }

  public close(): void {
    if (this.closed) {
      return
    }
    this.closed = true
    this.closeDecoder()
    if (this.soundDecoder?.state !== 'closed') {
      this.soundDecoder?.close()
    }
    void this.sound?.close().catch(() => {})
    this.stream.getTracks().forEach(track => track.stop())
    if (this.video.srcObject === this.stream) {
      this.video.srcObject = null
    }
  }

  private decodeVideo(head: FrameHead, data: Uint8Array): void {
    const decoder = this.decoder
    if (decoder && decoder.decodeQueueSize > MAX_DECODE_QUEUE && !this.waitForKey) {
      // The decoder can not keep up: start again from a keyframe rather than fall further behind
      this.waitForKey = true
      this.events.keyframeNeeded()
    }
    if (this.waitForKey && !head.key) {
      this.stats.skipped++
      return
    }
    if (head.key && head.codec && (head.codec !== this.configured || !decoder || decoder.state !== 'configured')) {
      this.openDecoder(head.codec)
    }
    if (!this.decoder || this.decoder.state !== 'configured') {
      this.stats.skipped++
      return
    }
    this.waitForKey = false
    this.decoder.decode(new EncodedVideoChunk({
      type: head.key
        ? 'key'
        : 'delta',
      timestamp: head.timestamp,
      data,
    }))
  }

  /** A decoder for the codec string; Annex B, so it needs no description */
  private openDecoder(codec: string): void {
    this.closeDecoder()
    const decoder = new VideoDecoder({
      output: frame => this.draw(frame),
      error: error => this.onError(error),
    })
    decoder.configure({ codec, optimizeForLatency: true })
    this.decoder = decoder
    this.configured = codec
    this.stats.codec = codec
  }

  private closeDecoder(): void {
    if (this.decoder && this.decoder.state !== 'closed') {
      this.decoder.close()
    }
    this.decoder = undefined
    this.configured = undefined
  }

  private draw(frame: VideoFrame): void {
    try {
      if (this.closed || !this.context2d) {
        return
      }
      const width = frame.displayWidth
      const height = frame.displayHeight
      if (this.canvas.width !== width || this.canvas.height !== height) {
        this.canvas.width = width
        this.canvas.height = height
      }
      this.context2d.drawImage(frame, 0, 0, width, height)
      this.stats.width = width
      this.stats.height = height
      this.stats.decoded++
      this.errorsInRow = 0
    } finally {
      frame.close()
    }
  }

  /** The decoder failed: start again from a keyframe, or give up after a few in a row with no picture */
  private onError(error: unknown): void {
    if (this.closed || this.failed) {
      return
    }
    this.stats.errors++
    this.closeDecoder()
    this.waitForKey = true
    if (++this.errorsInRow >= MAX_ERRORS) {
      this.failed = true
      this.events.failed(error instanceof Error
        ? error.message
        : String(error))
      return
    }
    this.events.keyframeNeeded()
  }

  /** The sound: Opus decoded here, played through Web Audio into the video element's stream */
  private openSound(): void {
    if (typeof AudioDecoder === 'undefined' || typeof AudioContext === 'undefined') {
      return
    }
    try {
      const sound = new AudioContext({ latencyHint: 'interactive' })
      const out = sound.createMediaStreamDestination()
      out.stream.getAudioTracks().forEach(track => this.stream.addTrack(track))
      const decoder = new AudioDecoder({
        output: data => this.play(data),
        // A view whose sound fails is a silent view
        error: () => {},
      })
      decoder.configure(OPUS)
      this.sound = sound
      this.soundOut = out
      this.soundDecoder = decoder
    } catch { /* no sound */ }
  }

  private decodeSound(head: FrameHead, data: Uint8Array): void {
    if (this.soundDecoder?.state !== 'configured') {
      return
    }
    try {
      this.soundDecoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: head.timestamp, data }))
    } catch { /* this piece is left out */ }
  }

  private play(data: AudioData): void {
    try {
      const sound = this.sound
      const out = this.soundOut
      if (!sound || !out || sound.state !== 'running' || this.closed) {
        return
      }
      const now = sound.currentTime
      if (this.soundAt < now) {
        // The sound ran dry: start again a little ahead of the clock
        this.soundAt = now + SOUND_LEAD_S
      } else if (this.soundAt > now + SOUND_MAX_AHEAD_S) {
        // Too far ahead, after a burst: leave this piece out so the sound keeps up with the picture
        return
      }
      const buffer = sound.createBuffer(data.numberOfChannels, data.numberOfFrames, data.sampleRate)
      for (let channel = 0; channel < data.numberOfChannels; channel++) {
        const samples = new Float32Array(data.numberOfFrames)
        data.copyTo(samples, { planeIndex: channel, format: 'f32-planar' })
        buffer.copyToChannel(samples, channel)
      }
      const source = sound.createBufferSource()
      source.buffer = buffer
      source.connect(out)
      source.start(this.soundAt)
      this.soundAt += buffer.duration
    } catch { /* this piece is left out */ } finally {
      data.close()
    }
  }
}
