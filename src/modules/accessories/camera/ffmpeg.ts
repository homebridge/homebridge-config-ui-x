import type { Buffer } from 'node:buffer'
/**
 * Optional ffmpeg support for the camera live view: AAC-ELD audio to Opus, and HEVC video to H.264.
 *
 * Ported from homebridge-alexa (https://github.com/NorthernMan54/homebridge-alexa, src/lib/camera/transcoder.js),
 * by the same author, and used with the owner's permission.
 *
 * ffmpeg is never required: `ffmpeg-for-homebridge` is used when a camera plugin installed it, else `ffmpeg` on the
 * PATH. Without either, the live view is H.264 video alone. Every ffmpeg child is killed when its converter stops.
 *
 *   audio: bridge --RTP AAC-ELD--> ffmpeg (decode, libopus encode) --RTP Opus--> local socket --> onRtp
 *   video: bridge --RTP HEVC----> ffmpeg (decode, H.264 encode)    --RTP H.264--> local socket --> onRtp
 */
import type { ChildProcess, spawn as nodeSpawn } from 'node:child_process'
import type dgram from 'node:dgram'

import { execFile, spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import path from 'node:path'
import process from 'node:process'

import { bindSocket } from './udp.js'

export type Spawn = typeof nodeSpawn

export interface FfmpegInfo {
  path: string
  /** libopus can encode */
  opus: boolean
  /** The decoder to use for AAC-ELD: libfdk_aac when built in, else AudioToolbox (macOS), else none: ffmpeg's native aac decoder can not open AAC-ELD */
  aacDecoder?: 'libfdk_aac' | 'aac_at'
  /** The H.264 encoders this build lists */
  h264Encoders: string[]
}

export interface VideoEncoder {
  name: string
  hardware: boolean
  /** Input options for hardware decoding */
  decode: string[]
  /** Options that follow -c:v */
  args: string[]
}

/** Resolves with the ffmpeg to use, or null when none is usable */
export type FfmpegProvider = () => Promise<FfmpegInfo | null>

/** The AudioSpecificConfig of the AAC-ELD 16 kHz mono stream every HAP camera and controller shares */
const AAC_ELD_16K_CONFIG = 'F8F0212C00BC00'
const OPUS_PAYLOAD_TYPE = 111
const PROBE_TIMEOUT = 5000
const H264_ENCODERS = [
  'h264_videotoolbox',
  'h264_qsv',
  'h264_v4l2m2m',
  'libx264',
]

const LIBX264: VideoEncoder = {
  name: 'libx264',
  hardware: false,
  decode: [],
  args: [
    '-preset',
    'ultrafast',
    '-tune',
    'zerolatency',
    '-profile:v',
    'baseline',
  ],
}

/**
 * The names an `ffmpeg -encoders` or `-decoders` listing offers: "A....D libopus   libopus Opus (codec opus)".
 */
export function parseCodecList(output: string): Set<string> {
  const names = new Set<string>()
  for (const line of output.split(/\r?\n/)) {
    const match = line.match(/^\s*[VAS][.\w]{5}\s+(\S+)/)
    if (match && match[1] !== '=') { // "V..... = Video" in the legend is not a codec
      names.add(match[1])
    }
  }
  return names
}

export function parseCapabilities(binary: string, encoders: string, decoders: string): FfmpegInfo {
  const encoderNames = parseCodecList(encoders)
  const decoderNames = parseCodecList(decoders)
  return {
    path: binary,
    opus: encoderNames.has('libopus'),
    aacDecoder: decoderNames.has('libfdk_aac')
      ? 'libfdk_aac'
      : (decoderNames.has('aac_at')
          ? 'aac_at'
          : undefined),
    h264Encoders: H264_ENCODERS.filter(name => encoderNames.has(name)),
  }
}

/** Audio can be converted: AAC-ELD decoded and Opus encoded */
export function canConvertAudio(info: FfmpegInfo | null | undefined): boolean {
  return Boolean(info?.opus && info.aacDecoder)
}

/** HEVC can be converted: there is an H.264 encoder (the decoder is ffmpeg's own) */
export function canConvertVideo(info: FfmpegInfo | null | undefined): boolean {
  return Boolean(info && info.h264Encoders.length > 0)
}

function run(binary: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(binary, args, { encoding: 'utf8', timeout: PROBE_TIMEOUT, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
      if (error) {
        reject(error)
      } else {
        resolve(stdout)
      }
    })
  })
}

/**
 * The ffmpeg-for-homebridge binary a camera plugin installed, if any. Resolved from where Homebridge runs,
 * as camera plugins do, since it is installed beside the plugins and not beside this one.
 */
export function resolveBundledFfmpeg(): string | undefined {
  const roots = [
    import.meta.url,
    path.join(process.cwd(), 'noop.js'),
    process.argv[1],
    process.env.UIX_CUSTOM_PLUGIN_PATH && path.join(process.env.UIX_CUSTOM_PLUGIN_PATH, 'noop.js'),
    process.env.UIX_STORAGE_PATH && path.join(process.env.UIX_STORAGE_PATH, 'noop.js'),
  ].filter((root): root is string => Boolean(root))
  for (const root of roots) {
    try {
      const found = createRequire(root)('ffmpeg-for-homebridge')
      if (typeof found === 'string' && found) {
        return found
      }
    } catch { /* not installed here */ }
  }
  return undefined
}

/** Probe one candidate binary. Resolves null when it does not run or lacks what the live view needs. */
export async function probeFfmpeg(binary: string, runner: typeof run = run): Promise<FfmpegInfo | null> {
  try {
    const [encoders, decoders] = await Promise.all([
      runner(binary, ['-hide_banner', '-encoders']),
      runner(binary, ['-hide_banner', '-decoders']),
    ])
    const info = parseCapabilities(binary, encoders, decoders)
    return canConvertAudio(info) || canConvertVideo(info)
      ? info
      : null
  } catch {
    return null
  }
}

let cached: Promise<FfmpegInfo | null> | undefined
let videoEncoder: Promise<VideoEncoder> | undefined

/** The ffmpeg to use, found and probed once. */
export function findFfmpeg(): Promise<FfmpegInfo | null> {
  cached ??= (async () => {
    for (const candidate of [
      resolveBundledFfmpeg(),
      'ffmpeg',
    ]) {
      if (candidate) {
        const info = await probeFfmpeg(candidate)
        if (info) {
          return info
        }
      }
    }
    return null
  })()
  return cached
}

/** The version ffmpeg says it is, for the log. Undefined when it does not say. */
export async function ffmpegVersion(binary: string): Promise<string | undefined> {
  try {
    return /ffmpeg version (\S+)/.exec(await run(binary, ['-version']))?.[1]
  } catch {
    return undefined
  }
}

/** For tests */
export function resetFfmpegCache(): void {
  cached = undefined
  videoEncoder = undefined
}

export function videoEncoderCandidates(platform = process.platform, arch = process.arch): VideoEncoder[] {
  const candidates: VideoEncoder[] = []
  if (platform === 'darwin') {
    candidates.push({
      name: 'h264_videotoolbox',
      hardware: true,
      decode: ['-hwaccel', 'videotoolbox'],
      args: [
        '-realtime',
        '1',
        '-profile:v',
        'baseline',
      ],
    })
  } else if (platform === 'linux' && arch === 'x64') {
    candidates.push({
      name: 'h264_qsv',
      hardware: true,
      decode: [],
      args: [
        '-preset',
        'veryfast',
        '-profile:v',
        'baseline',
      ],
    })
  } else if (platform === 'linux' && (arch === 'arm64' || arch === 'arm')) {
    candidates.push({
      name: 'h264_v4l2m2m',
      hardware: true,
      decode: [],
      args: [],
    })
  }
  return candidates.concat(LIBX264)
}

/**
 * The first listed encoder that encodes a few test frames, probed once: an encoder can be listed and still fail
 * without its hardware. libx264 is taken without a test, as the one every build has when it lists it.
 */
export function findVideoEncoder(info: FfmpegInfo, spawnFn: Spawn = spawn): Promise<VideoEncoder> {
  videoEncoder ??= (async () => {
    for (const candidate of videoEncoderCandidates()) {
      if (!info.h264Encoders.includes(candidate.name)) {
        continue
      }
      if (!candidate.hardware) {
        return candidate
      }
      const works = await new Promise<boolean>((resolve) => {
        const probe = spawnFn(info.path, [
          '-hide_banner',
          '-loglevel',
          'error',
          '-f',
          'lavfi',
          '-i',
          'testsrc=size=320x240:rate=10',
          '-frames:v',
          '5',
          '-pix_fmt',
          'yuv420p',
          '-c:v',
          candidate.name,
          ...candidate.args,
          '-f',
          'null',
          '-',
        ], { stdio: 'ignore' })
        const timer = setTimeout(() => probe.kill('SIGKILL'), PROBE_TIMEOUT)
        probe.on('error', () => {
          clearTimeout(timer)
          resolve(false)
        })
        probe.on('exit', (code) => {
          clearTimeout(timer)
          resolve(code === 0)
        })
      })
      if (works) {
        return candidate
      }
    }
    return LIBX264
  })()
  return videoEncoder
}

const isRtcp = (msg: Buffer): boolean => msg.length > 1 && msg[1] >= 192 && msg[1] <= 223

export interface ConverterOptions {
  spawn?: Spawn
  debug?: (message: string) => void
  /** Reported when ffmpeg fails to start or stops unexpectedly */
  warn?: (message: string) => void
}

/** What both converters share: a loopback socket for ffmpeg's RTP output and one ffmpeg child */
abstract class Converter {
  public process?: ChildProcess
  protected output?: dgram.Socket
  protected stopped = false
  protected readonly spawnFn: Spawn
  protected readonly debug: (message: string) => void
  protected readonly warn: (message: string) => void

  constructor(options: ConverterOptions = {}) {
    this.spawnFn = options.spawn ?? spawn
    this.debug = options.debug ?? (() => {})
    this.warn = options.warn ?? this.debug
  }

  /** Bind a loopback socket, closing it at once when the converter was stopped meanwhile */
  protected async bind(): Promise<dgram.Socket> {
    const socket = await bindSocket('127.0.0.1')
    if (this.stopped) {
      socket.close()
      throw new Error('converter stopped')
    }
    return socket
  }

  protected launch(label: string, binary: string, args: string[], sdp: string): ChildProcess {
    const child = this.spawnFn(binary, args, {
      stdio: ['pipe', 'ignore', 'pipe'],
    })
    this.process = child
    const tail: string[] = []
    child.stderr?.on('data', (data: Buffer) => {
      const text = data.toString().trim()
      this.debug(`ffmpeg ${label}: ${text}`)
      tail.push(...text.split(/\r?\n/))
      tail.splice(0, Math.max(0, tail.length - 5))
    })
    child.on('error', err => this.warn(`ffmpeg ${label} failed to start: ${err.message}`))
    child.on('exit', (code, signal) => {
      if (!this.stopped && child === this.process) {
        this.warn(`ffmpeg ${label} stopped unexpectedly (${code ?? signal})${tail.length
          ? `: ${tail.join(' | ')}`
          : ''}`)
      }
    })
    // ffmpeg may exit before it reads the SDP: an unhandled stdin error would crash the process
    child.stdin?.on('error', () => {})
    child.stdin?.end(sdp)
    return child
  }

  public stop(): void {
    this.stopped = true
    this.process?.kill('SIGKILL')
    this.process = undefined
    this.output?.close()
    this.output = undefined
  }
}

export function audioSdp(port: number, payloadType: number): string {
  return [
    'v=0',
    'o=- 0 0 IN IP4 127.0.0.1',
    's=HAP camera audio',
    'c=IN IP4 127.0.0.1',
    't=0 0',
    `m=audio ${port} RTP/AVP ${payloadType}`,
    `a=rtpmap:${payloadType} MPEG4-GENERIC/16000/1`,
    `a=fmtp:${payloadType} profile-level-id=1;mode=AAC-hbr;sizelength=13;indexlength=3;indexdeltalength=3; config=${AAC_ELD_16K_CONFIG}`,
    '',
  ].join('\n')
}

/** Converts the camera's AAC-ELD (16 kHz, mono) audio to Opus. The bridge decrypts and feeds plain RTP with write(). */
export class AacEldToOpus extends Converter {
  private inPort = 0
  private input?: dgram.Socket

  public async prepare(): Promise<void> {
    this.output = await this.bind()
    this.input = await this.bind().catch((e) => {
      this.output?.close()
      throw e
    })
    // The input socket only sends to ffmpeg's port; the port to listen on is chosen here, free by construction
    const listener = await this.bind()
    this.inPort = listener.address().port
    listener.close()
  }

  public start(info: FfmpegInfo, onRtp: (packet: Buffer) => void, payloadType = 110): void {
    const output = this.output
    if (!output || this.stopped) {
      return
    }
    const outPort = output.address().port
    output.on('message', (msg) => {
      if (!isRtcp(msg)) {
        onRtp(msg)
      }
    })
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-nostats',
      '-protocol_whitelist',
      'pipe,udp,rtp',
      '-fflags',
      'nobuffer',
      '-flags',
      'low_delay',
      '-probesize',
      '32',
      '-analyzeduration',
      '0',
      ...(info.aacDecoder
        ? ['-c:a', info.aacDecoder]
        : []),
      '-f',
      'sdp',
      '-i',
      'pipe:0',
      '-map',
      '0:a',
      '-c:a',
      'libopus',
      '-application',
      'lowdelay',
      '-frame_duration',
      '20',
      '-ar',
      '48000',
      '-ac',
      '1',
      '-b:a',
      '32k',
      '-payload_type',
      String(OPUS_PAYLOAD_TYPE),
      '-f',
      'rtp',
      `rtp://127.0.0.1:${outPort}?rtcpport=${outPort}&pkt_size=1200`,
    ]
    this.debug(`starting audio converter ${info.path} (${info.aacDecoder}) ${this.inPort} -> ${outPort}`)
    this.launch('audio', info.path, args, audioSdp(this.inPort, payloadType))
  }

  /** One plain AAC-ELD RTP packet from the camera */
  public write(packet: Buffer): void {
    if (this.input && !this.stopped) {
      this.input.send(packet, this.inPort, '127.0.0.1')
    }
  }

  public override stop(): void {
    super.stop()
    this.input?.close()
    this.input = undefined
  }
}

export interface HevcStartOptions {
  /** The camera's HEVC payload type */
  payloadType: number
  /** H.264 bitrate, kbps */
  bitrate: number
  /** Frame rate, for a keyframe every second */
  fps: number
  onRtp: (packet: Buffer) => void
}

/** Converts the camera's HEVC video to H.264. The bridge decrypts and feeds plain RTP with write(). */
export class HevcToH264 extends Converter {
  private input?: dgram.Socket
  private inPort = 0
  private encoder?: VideoEncoder
  private options?: HevcStartOptions
  private produced = 0

  constructor(private readonly info: FfmpegInfo, options: ConverterOptions = {}) {
    super(options)
  }

  /** True once ffmpeg has produced a packet */
  public get producing(): boolean {
    return this.produced > 0
  }

  public async prepare(): Promise<VideoEncoder> {
    this.encoder = await findVideoEncoder(this.info, this.spawnFn)
    if (this.stopped) {
      throw new Error('converter stopped')
    }
    this.output = await this.bind()
    this.input = await this.bind().catch((e) => {
      this.output?.close()
      throw e
    })
    const listener = await this.bind()
    this.inPort = listener.address().port
    listener.close()
    return this.encoder
  }

  public start(options: HevcStartOptions): void {
    const output = this.output
    if (!output || this.stopped) {
      return
    }
    this.options = options
    output.on('message', (msg) => {
      if (!isRtcp(msg)) {
        this.produced++
        options.onRtp(msg)
      }
    })
    this.spawnConverter()
  }

  private spawnConverter(): void {
    const options = this.options
    const output = this.output
    if (!options || !output || this.stopped) {
      return
    }
    const { payloadType, bitrate, fps } = options
    const encoder = this.encoder ?? LIBX264
    const outPort = output.address().port
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      '-nostats',
      '-protocol_whitelist',
      'pipe,udp,rtp',
      '-fflags',
      'nobuffer',
      '-flags',
      'low_delay',
      ...encoder.decode,
      '-f',
      'sdp',
      '-i',
      'pipe:0',
      '-map',
      '0:v',
      '-an',
      '-pix_fmt',
      'yuv420p',
      '-c:v',
      encoder.name,
      ...encoder.args,
      '-g',
      String(fps),
      '-bf',
      '0',
      '-b:v',
      `${bitrate}k`,
      '-maxrate',
      `${bitrate}k`,
      '-bufsize',
      `${bitrate}k`,
      '-payload_type',
      '96',
      '-f',
      'rtp',
      `rtp://127.0.0.1:${outPort}?rtcpport=${outPort}&pkt_size=1200`,
    ]
    const sdp = [
      'v=0',
      'o=- 0 0 IN IP4 127.0.0.1',
      's=HAP camera video',
      'c=IN IP4 127.0.0.1',
      't=0 0',
      `m=video ${this.inPort} RTP/AVP ${payloadType}`,
      `a=rtpmap:${payloadType} H265/90000`,
      '',
    ].join('\n')
    this.debug(`starting video converter ${this.info.path} (${encoder.name}) ${this.inPort} -> ${outPort} ${bitrate}k`)
    const started = Date.now()
    const child = this.launch('video', this.info.path, args, sdp)
    child.on('exit', (code, signal) => {
      if (this.stopped || child !== this.process) {
        return
      }
      // A hardware encoder that dies before producing anything falls back to libx264, here and for later views
      if (encoder.hardware && this.produced === 0 && Date.now() - started < 10_000) {
        this.debug(`${encoder.name} failed, using libx264`)
        videoEncoder = Promise.resolve(LIBX264)
        this.encoder = LIBX264
        this.spawnConverter()
        return
      }
      this.debug(`video converter stopped unexpectedly (${code ?? signal})`)
    })
  }

  /** One plain HEVC RTP packet from the camera */
  public write(packet: Buffer): void {
    if (this.input && !this.stopped) {
      this.input.send(packet, this.inPort, '127.0.0.1')
    }
  }

  public override stop(): void {
    super.stop()
    this.input?.close()
    this.input = undefined
  }
}
