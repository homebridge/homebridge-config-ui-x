/**
 * Starts and stops a stream from a camera in the iOS 27 form, through its Camera Multi-Tier RTP Stream Management
 * service (8031): Setup Endpoints as for the classic form, then RTP Streaming Control picks a tier and starts or
 * ends it. The camera sends under its own SRTP key and takes our RTCP under ours.
 *
 * Ported from homebridge-alexa (https://github.com/NorthernMan54/homebridge-alexa, src/lib/camera/tierStream.js),
 * by the same author, and used with the owner's permission.
 *
 * hap-client does not know the iOS 27 services, so it never lists 8031. The ids it needs are read here from the
 * bridge's own accessory list, on the same connection the stream uses.
 *
 * HAP-NodeJS 2.4 serves this service only to paired connections, unless it carries the change that also accepts a
 * connection that passed the insecure-mode PIN check. A bridge without it refuses the stream.
 */
import type { AudioCodecName, CameraIids, HapCameraStreamOptions, VideoCodecName, VideoParameters } from './hap-stream.js'

import { Buffer } from 'node:buffer'
import crypto from 'node:crypto'

import { CameraError } from './errors.js'
import { HapCameraStream } from './hap-stream.js'
import * as tlv from './tlv.js'

const COMMAND = { END: 1, START: 2 } as const
const VIDEO_CODEC: Record<number, VideoCodecName> = { 1: 'h264', 2: 'h265' }
const AUDIO_CODEC: Record<number, AudioCodecName> = { 2: 'aac-eld', 3: 'opus' }
const SAMPLE_RATE: Record<number, number> = { 1: 16, 2: 24, 3: 32, 4: 48 } // kHz
const CONTROL_STATUS: Record<number, string> = {
  0: 'success',
  1: 'unknown session',
  2: 'no such stream',
  3: 'busy',
  4: 'error',
}

/** Camera Multi-Tier RTP Stream Management, and the characteristics a stream needs from it */
const TIER_SERVICE = '8031'
const TIER_CHARACTERISTIC: Record<string, keyof TierIids> = {
  118: 'setup', // Setup Endpoints
  8045: 'control', // RTP Streaming Control
  8043: 'videoTiers', // Supported Video Stream Tiers
  8044: 'audioTiers', // Supported Audio Stream Tiers
  8041: 'active', // Streaming Enabled
}

/** The ids of a camera's Camera Multi-Tier RTP Stream Management service */
export interface TierCameraIids {
  aid: number
  form: 'tiers'
}

interface TierIids {
  setup: number
  control: number
  videoTiers: number
  audioTiers: number
  active?: number
}

export interface VideoTier {
  id: number
  width: number
  height: number
  bitrate?: number
  fps?: number
}

interface AudioTier {
  id: number
  sampleRate?: number
}

interface Tiers {
  video: { codec?: number, payloadType?: number, tiers: VideoTier[] }
  audio: { codec?: number, payloadType?: number, tiers: AudioTier[] }
}

interface HapAccessories {
  accessories?: Array<{
    aid: number
    services: Array<{ type: string, iid: number, characteristics: Array<{ type: string, iid: number }> }>
  }>
}

/** A HAP type in its short form: 00008031-0000-1000-8000-0026BB765291 and 8031 both give 8031 */
function shortType(type: string): string {
  return type.split('-')[0].replace(/^0+/, '').toUpperCase()
}

/**
 * The tier closest to the size asked for, without going over it; the smallest when every tier is larger.
 * @param tiers
 * @param width
 * @param height
 */
export function chooseTier(tiers: VideoTier[], width: number, height: number): VideoTier {
  const fitting = tiers.filter(t => t.width <= width && t.height <= height)
  const area = (t: VideoTier) => t.width * t.height
  return fitting.length
    ? fitting.reduce((best, t) => (area(t) > area(best)
        ? t
        : best))
    : tiers.reduce((best, t) => (area(t) < area(best)
        ? t
        : best))
}

/**
 * Supported Video or Audio Stream Tiers: codec (1), payload type (2), then one tier per repeated entry 3.
 * @param value
 * @param readTier
 */
export function decodeTiers<T>(value: string, readTier: (fields: Record<number, Buffer>) => T): { codec?: number, payloadType?: number, tiers: T[] } {
  const entries = tlv.decodeList(Buffer.from(value, 'base64'))
  const field = (type: number) => entries.find(([t]) => t === type)?.[1]
  return {
    codec: field(1)?.[0],
    payloadType: field(2)?.[0],
    tiers: entries.filter(([type]) => type === 3).map(([, entry]) => readTier(tlv.decode(entry))),
  }
}

export function readVideoTier(t: Record<number, Buffer>): VideoTier {
  return {
    id: t[1].readUInt32LE(),
    bitrate: t[3]?.readUInt32LE(),
    width: t[4].readUInt16LE(),
    height: t[5].readUInt16LE(),
    fps: t[6]?.[0],
  }
}

function readAudioTier(t: Record<number, Buffer>): AudioTier {
  return {
    id: t[1].readUInt32LE(),
    sampleRate: t[3] && SAMPLE_RATE[t[3][0]],
  }
}

export class TierCameraStream extends HapCameraStream {
  public override readonly encryptsWithOwnKey = true
  public readonly audioSsrcOurs: number
  /** The tier the stream runs at, once started */
  public tier?: VideoTier
  private iids?: Promise<TierIids>
  private tiers?: Promise<Tiers>

  constructor(options: Omit<HapCameraStreamOptions, 'camera'> & { camera: TierCameraIids }) {
    // Setup Endpoints is the one classic characteristic used: its id is filled in once the bridge's list is read
    super({
      ...options,
      camera: { aid: options.camera.aid, setup: 0, selected: 0 },
    })
    this.videoSsrcOurs = crypto.randomBytes(4).readUInt32LE()
    this.audioSsrcOurs = (this.videoSsrcOurs + 1) >>> 0
  }

  /** The ids of the camera's first multi-tier stream service, from the bridge's accessory list */
  private findIids(): Promise<TierIids> {
    this.iids ??= this.request<HapAccessories>('GET', '/accessories').then((list) => {
      const accessory = list?.accessories?.find(a => a.aid === this.camera.aid)
      const service = accessory?.services
        .filter(s => shortType(s.type) === TIER_SERVICE)
        .sort((a, b) => a.iid - b.iid)[0]
      const found: Partial<TierIids> = {}
      for (const c of service?.characteristics ?? []) {
        const key = TIER_CHARACTERISTIC[shortType(c.type)]
        if (key) {
          found[key] = c.iid
        }
      }
      if (!found.setup || !found.control || !found.videoTiers || !found.audioTiers) {
        throw new CameraError('ENDPOINT_UNREACHABLE', 'This camera does not offer a live stream', `no Camera Multi-Tier RTP Stream Management service on accessory ${this.camera.aid}`)
      }
      // The base class sets up the stream through these
      ;(this.camera as CameraIids).setup = found.setup
      ;(this.camera as CameraIids).active = found.active
      return found as TierIids
    })
    return this.iids
  }

  private readTiers(): Promise<Tiers> {
    this.tiers ??= this.findIids().then(async (iids) => {
      const video = decodeTiers(await this.read(iids.videoTiers), readVideoTier)
      const audio = decodeTiers(await this.read(iids.audioTiers), readAudioTier)
      if (!video.tiers.length) {
        throw new CameraError('ENDPOINT_UNREACHABLE', 'This camera offers no stream', 'Supported Video Stream Tiers lists no tier')
      }
      this.videoPayloadType = video.payloadType
      return { video, audio }
    })
    return this.tiers
  }

  /** The camera's audio, from its audio tiers */
  public override async audioCodecs(): Promise<Array<{ codec: AudioCodecName, sampleRates: number[] }>> {
    const { audio } = await this.readTiers()
    const codec = AUDIO_CODEC[audio.codec ?? 3]
    if (!codec || !audio.tiers.length) {
      return []
    }
    return [
      {
        codec,
        sampleRates: audio.tiers.map(t => t.sampleRate).filter((r): r is number => Boolean(r)),
      },
    ]
  }

  /** The camera's video codec, from its video tiers */
  public override async videoCodecs(): Promise<VideoCodecName[]> {
    const { video } = await this.readTiers()
    const codec = VIDEO_CODEC[video.codec ?? 0]
    return codec
      ? [codec]
      : []
  }

  public override async setup(target: Parameters<HapCameraStream['setup']>[0]) {
    await this.findIids()
    return super.setup(target)
  }

  /**
   * Start the tier closest to the size asked for, with the camera's first audio tier.
   * @param parameters
   */
  public override async start(parameters: VideoParameters = {}): Promise<void> {
    const { video, audio } = await this.readTiers()
    const tier = chooseTier(video.tiers, parameters.width ?? 1280, parameters.height ?? 720)
    this.tier = tier
    const pairs: Array<number | Buffer> = [
      3,
      tlv.u32(tier.id),
      4,
      tlv.u32(this.videoSsrcOurs!),
    ]
    if (audio.tiers.length) {
      pairs.push(5, tlv.u32(audio.tiers[0].id), 6, tlv.u32(this.audioSsrcOurs))
    }
    const status = await this.control(COMMAND.START, ...pairs)
    if (status !== 0) {
      throw new CameraError(
        status === 3
          ? 'ENDPOINT_BUSY'
          : 'ENDPOINT_UNREACHABLE',
        status === 3
          ? 'The camera is busy and can not start another stream'
          : 'The camera did not start the stream',
        `RTP Streaming Control answered status ${status ?? 'missing'} (${CONTROL_STATUS[status as number] ?? 'unknown'}), tier ${JSON.stringify(tier)}`,
      )
    }
    this.started = true
  }

  protected override async endStream(): Promise<void> {
    await this.control(COMMAND.END)
  }

  /**
   * RTP Streaming Control answers in its write response, so the write asks for the value back.
   * @param command
   * @param pairs
   */
  private async control(command: number, ...pairs: Array<number | Buffer>): Promise<number | undefined> {
    const { control } = await this.findIids()
    const value = tlv.encode(1, this.sessionId, 2, command, ...pairs).toString('base64')
    const response = await this.request('PUT', '/characteristics', {
      characteristics: [
        {
          aid: this.camera.aid,
          iid: control,
          value,
          r: true,
        },
      ],
    })
    const answer = response?.characteristics?.[0]
    if (!answer || answer.value === undefined) {
      throw new CameraError('ENDPOINT_UNREACHABLE', 'The camera did not answer the stream request', `RTP Streaming Control returned ${answer
        ? `HAP status ${answer.status}`
        : 'no answer'}`)
    }
    return tlv.decode(Buffer.from(answer.value, 'base64'))[2]?.[0]
  }
}
