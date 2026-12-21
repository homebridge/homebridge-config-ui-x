import { vi } from 'vitest'

/**
 * Stand-ins for what a live view of frames uses from the browser: WebCodecs, a canvas played as a stream, and Web
 * Audio. jsdom has none of them. `stubWebCodecs()` puts them in place for one test; vi.unstubAllGlobals() and the
 * returned `restore` take them away.
 */

export class FakeVideoDecoder {
  static instances: FakeVideoDecoder[] = []
  /** The codec strings this browser decodes */
  static supported = new Set<string>(['avc1.42e01f'])

  static async isConfigSupported(config: { codec: string }) {
    return {
      supported: FakeVideoDecoder.supported.has(config.codec),
      config,
    }
  }

  public state: 'unconfigured' | 'configured' | 'closed' = 'unconfigured'
  public decodeQueueSize = 0
  public config?: { codec: string, optimizeForLatency?: boolean }
  public readonly chunks: FakeChunk[] = []

  constructor(public readonly init: { output: (frame: any) => void, error: (error: Error) => void }) {
    FakeVideoDecoder.instances.push(this)
  }

  configure(config: { codec: string }) {
    this.config = config
    this.state = 'configured'
  }

  decode(chunk: FakeChunk) {
    this.chunks.push(chunk)
  }

  close() {
    this.state = 'closed'
  }

  /** The decoder puts out a picture of this size */
  show(width = 1280, height = 720) {
    const frame = {
      displayWidth: width,
      displayHeight: height,
      close: vi.fn(),
    }
    this.init.output(frame)
    return frame
  }

  static get last(): FakeVideoDecoder {
    return FakeVideoDecoder.instances[FakeVideoDecoder.instances.length - 1]
  }
}

export class FakeChunk {
  constructor(public readonly init: { type: string, timestamp: number, data: Uint8Array }) {}
}

export class FakeAudioDecoder {
  static instances: FakeAudioDecoder[] = []
  public state = 'unconfigured'
  public config?: unknown
  public readonly chunks: FakeChunk[] = []

  constructor(public readonly init: { output: (data: any) => void, error: (error: Error) => void }) {
    FakeAudioDecoder.instances.push(this)
  }

  configure(config: unknown) {
    this.config = config
    this.state = 'configured'
  }

  decode(chunk: FakeChunk) {
    this.chunks.push(chunk)
  }

  close() {
    this.state = 'closed'
  }
}

export class FakeMediaStream {
  public readonly tracks: Array<{ kind: string, stop: () => void }>

  constructor(tracks: Array<{ kind: string, stop: () => void }> = []) {
    this.tracks = [...tracks]
  }

  getTracks() {
    return this.tracks
  }

  getVideoTracks() {
    return this.tracks.filter(t => t.kind === 'video')
  }

  getAudioTracks() {
    return this.tracks.filter(t => t.kind === 'audio')
  }

  addTrack(track: { kind: string, stop: () => void }) {
    this.tracks.push(track)
  }
}

export class FakeAudioContext {
  static instances: FakeAudioContext[] = []
  public state: 'suspended' | 'running' | 'closed' = 'suspended'
  public currentTime = 0
  public readonly started: Array<{ at: number, duration: number }> = []
  public readonly resume = vi.fn(async () => {
    this.state = 'running'
  })

  public readonly close = vi.fn(async () => {
    this.state = 'closed'
  })

  constructor() {
    FakeAudioContext.instances.push(this)
  }

  createMediaStreamDestination() {
    return {
      stream: new FakeMediaStream([
        {
          kind: 'audio',
          stop: vi.fn(),
        },
      ]),
    }
  }

  createBuffer(channels: number, frames: number, rate: number) {
    return {
      duration: frames / rate,
      numberOfChannels: channels,
      copyToChannel: vi.fn(),
    }
  }

  createBufferSource() {
    const source: any = {
      connect: vi.fn(),
      start: vi.fn((at: number) => this.started.push({ at, duration: source.buffer.duration })),
    }
    return source
  }
}

/** The drawing surface of every canvas, and the stream a canvas plays as */
export interface FakeCanvas {
  draw: ReturnType<typeof vi.fn>
  restore: () => void
}

/** Put WebCodecs, a playable canvas and Web Audio in place, on a secure page */
export function stubWebCodecs(): FakeCanvas {
  FakeVideoDecoder.instances = []
  FakeVideoDecoder.supported = new Set(['avc1.42e01f'])
  FakeAudioDecoder.instances = []
  FakeAudioContext.instances = []
  vi.stubGlobal('isSecureContext', true)
  vi.stubGlobal('VideoDecoder', FakeVideoDecoder)
  vi.stubGlobal('EncodedVideoChunk', FakeChunk)
  vi.stubGlobal('AudioDecoder', FakeAudioDecoder)
  vi.stubGlobal('EncodedAudioChunk', FakeChunk)
  vi.stubGlobal('MediaStream', FakeMediaStream)
  vi.stubGlobal('AudioContext', FakeAudioContext)
  const draw = vi.fn()
  const proto = HTMLCanvasElement.prototype as any
  const getContext = proto.getContext
  proto.getContext = () => ({ drawImage: draw })
  proto.captureStream = () => new FakeMediaStream([
    {
      kind: 'video',
      stop: vi.fn(),
    },
  ])
  return {
    draw,
    restore: () => {
      proto.getContext = getContext
      delete proto.captureStream
    },
  }
}
