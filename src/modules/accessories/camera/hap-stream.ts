/**
 * Starts and stops a HomeKit camera's RTP stream, acting as the HAP controller.
 *
 * Ported from homebridge-alexa (https://github.com/NorthernMan54/homebridge-alexa, src/lib/camera/hapStream.js),
 * by the same author, and used with the owner's permission.
 *
 * Every request for one stream goes over a single persistent HTTP connection: HAP-NodeJS ties a stream session to
 * the connection that set it up, and the Setup Endpoints answer has to be read back on it. hap-client opens a
 * connection per request and has no write that answers with the value, so this is a small client of its own. It
 * authenticates the way hap-client does: the Homebridge PIN as the Authorization header, in insecure mode.
 *
 * A camera needs an audio configuration in every Start, so the audio codecs it offers are read and one is named;
 * the media bridge decides whether the audio is used.
 */
import { Buffer } from 'node:buffer'
import crypto from 'node:crypto'
import http from 'node:http'

import { CameraError } from './errors.js'
import * as tlv from './tlv.js'

const REQUEST_TIMEOUT = 5000
const HAP_STATUS: Record<string, string> = {
  '-70401': 'insufficient privileges',
  '-70402': 'service communication failure',
  '-70403': 'resource busy',
  '-70404': 'read only',
  '-70405': 'write only',
  '-70406': 'notification not supported',
  '-70407': 'out of resources',
  '-70408': 'operation timed out',
  '-70409': 'resource does not exist',
  '-70410': 'invalid value',
  '-70411': 'insufficient authorization',
}
const SETUP_STATUS: Record<number, string> = { 0: 'success', 1: 'busy', 2: 'error' }
const REFUSED = 'the camera\'s Homebridge refused the request: its PIN doesn\'t match, or it isn\'t running in insecure mode (-I)'

export const HAP_REFUSED = REFUSED
export const SRTP_AES_CM_128_HMAC_SHA1_80 = 0
export const COMMAND = { END: 0, START: 1 } as const
const AUDIO_CODEC: Record<number, AudioCodecName> = { 2: 'aac-eld', 3: 'opus' }
const AUDIO_CODEC_TYPE: Record<AudioCodecName, number> = { 'aac-eld': 2, 'opus': 3 }
const SAMPLE_RATE: Record<number, number> = { 0: 8, 1: 16, 2: 24 } // kHz
const SAMPLE_RATE_TYPE: Record<number, number> = { 8: 0, 16: 1, 24: 2 }

export type AudioCodecName = 'opus' | 'aac-eld'
export type VideoCodecName = 'h264' | 'h265'
const VIDEO_CODEC: Record<number, VideoCodecName> = { 0: 'h264', 1: 'h265' }
const VIDEO_CODEC_TYPE: Record<VideoCodecName, number> = { h264: 0, h265: 1 }

/** The characteristic ids of a camera's stream management service */
export interface CameraIids {
  aid: number
  setup: number
  selected: number
  active?: number
  audio?: number
  /** Supported Video Stream Configuration */
  video?: number
}

export interface HapCameraStreamOptions {
  host: string
  port: number
  /** The Authorization header value: the PIN of the bridge */
  pin: string
  camera: CameraIids
  name?: string
}

export interface StreamTarget {
  /** IPv4 address the camera sends to */
  address: string
  videoPort: number
  audioPort: number
  /** 16 bytes */
  srtpKey: Buffer
  /** 14 bytes */
  srtpSalt: Buffer
}

export interface CameraEndpoint {
  address: string
  videoPort: number
  audioPort: number
  ssrc: number
  audioSsrc: number
  srtpKey: Buffer
  srtpSalt: Buffer
  audioSrtpKey: Buffer
  audioSrtpSalt: Buffer
}

export interface VideoParameters {
  /** The codec the camera sends; H.264 when not named */
  codec?: VideoCodecName
  width?: number
  height?: number
  fps?: number
  /** kbps */
  bitrate?: number
  mtu?: number
  payloadType?: number
  profile?: number
  level?: number
  audio?: { codec: AudioCodecName, sampleRate: number, payloadType?: number, bitrate?: number }
}

export interface HapCharacteristicsResponse {
  characteristics?: Array<{ aid: number, iid: number, value?: any, status?: number }>
}

export function hapStatusError(status: number, characteristic: string): Error {
  const raw = `HAP status ${status} (${HAP_STATUS[String(status)] || 'unknown'}) on ${characteristic}`
  return Number(status) === -70401
    ? new CameraError('ENDPOINT_UNREACHABLE', REFUSED, raw)
    : new Error(raw)
}

export class HapCameraStream {
  public readonly host: string
  public readonly camera: CameraIids
  public readonly name: string
  public readonly sessionId = crypto.randomBytes(16)
  public ssrc = 0
  public audioSsrc = 0
  private readonly port: number
  private readonly pin: string
  private readonly agent = new http.Agent({ keepAlive: true, maxSockets: 1 })
  protected started = false
  /**
   * Whether the camera sends its media under the key it answers Setup Endpoints with, and takes our RTCP under ours.
   * A classic camera is the other way round; an iOS 27 camera does this.
   */
  public readonly encryptsWithOwnKey: boolean = false
  /** The SSRC our RTCP is sent from, when the camera was told it; otherwise the bridge picks one */
  public videoSsrcOurs?: number
  /** The RTP payload type the camera sends its video under, when the camera chooses it */
  public videoPayloadType?: number

  constructor(options: HapCameraStreamOptions) {
    this.host = options.host
    this.port = options.port
    this.pin = options.pin
    this.camera = options.camera
    this.name = options.name ?? 'Camera'
  }

  protected request<T = HapCharacteristicsResponse>(method: string, path: string, body?: unknown): Promise<T | null> {
    return new Promise((resolve, reject) => {
      const req = http.request({
        host: this.host,
        port: this.port,
        method,
        path,
        agent: this.agent,
        timeout: REQUEST_TIMEOUT,
        headers: { 'Content-Type': 'application/json', 'Authorization': this.pin },
      }, (res) => {
        let data = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => {
          data += chunk
        })
        res.on('end', () => {
          const status = res.statusCode ?? 0
          if (status === 401 || status === 470) {
            reject(new CameraError('ENDPOINT_UNREACHABLE', REFUSED, `HAP ${method} ${path} returned HTTP ${status}`))
          } else if (status >= 300 && status !== 207) {
            reject(new Error(`HAP ${method} ${path} returned HTTP ${status}`))
          } else {
            try {
              resolve(data
                ? JSON.parse(data)
                : null)
            } catch (e) {
              reject(e)
            }
          }
        })
        res.on('error', reject)
      })
      req.on('timeout', () => req.destroy(new Error(`HAP ${method} ${path} timed out`)))
      req.on('error', reject)
      if (body) {
        req.write(JSON.stringify(body))
      }
      req.end()
    })
  }

  protected async write(iid: number, value: string): Promise<void> {
    const response = await this.request('PUT', '/characteristics', {
      characteristics: [
        { aid: this.camera.aid, iid, value },
      ],
    })
    const failed = response?.characteristics?.find(c => c.status)
    if (failed) {
      throw hapStatusError(failed.status as number, `${this.camera.aid}.${iid}`)
    }
  }

  protected async read(iid: number): Promise<any> {
    const response = await this.request('GET', `/characteristics?id=${this.camera.aid}.${iid}`)
    const characteristic = response?.characteristics?.[0]
    if (!characteristic) {
      throw new Error(`HAP returned no value for ${this.camera.aid}.${iid}`)
    }
    if (characteristic.status) {
      throw hapStatusError(characteristic.status, `${this.camera.aid}.${iid}`)
    }
    return characteristic.value
  }

  /**
   * The audio codecs the camera offers, from Supported Audio Stream Configuration.
   * An empty list when the camera does not say.
   */
  public async audioCodecs(): Promise<Array<{ codec: AudioCodecName, sampleRates: number[] }>> {
    if (!this.camera.audio) {
      return []
    }
    const config = Buffer.from(await this.read(this.camera.audio), 'base64')
    const codecs: Array<{ codec: AudioCodecName, sampleRates: number[] }> = []
    for (const [type, value] of tlv.decodeList(config)) {
      if (type !== 1) {
        continue
      }
      const entry = tlv.decode(value)
      const codec = entry[1] && AUDIO_CODEC[entry[1][0]]
      if (!codec) {
        continue
      }
      const sampleRates: number[] = []
      for (const [paramType, param] of tlv.decodeList(entry[2] || Buffer.alloc(0))) {
        if (paramType === 3 && SAMPLE_RATE[param[0]]) {
          sampleRates.push(SAMPLE_RATE[param[0]])
        }
      }
      const existing = codecs.find(c => c.codec === codec)
      if (existing) {
        existing.sampleRates = [
          ...new Set(existing.sampleRates.concat(sampleRates)),
        ]
      } else {
        codecs.push({ codec, sampleRates })
      }
    }
    return codecs
  }

  /**
   * The video codecs the camera offers, from Supported Video Stream Configuration.
   * An empty list when the camera does not say.
   */
  public async videoCodecs(): Promise<VideoCodecName[]> {
    if (!this.camera.video) {
      return []
    }
    const config = Buffer.from(await this.read(this.camera.video), 'base64')
    const codecs: VideoCodecName[] = []
    for (const [type, value] of tlv.decodeList(config)) {
      if (type !== 1) {
        continue
      }
      const codec = VIDEO_CODEC[tlv.decode(value)[1]?.[0] as number]
      if (codec && !codecs.includes(codec)) {
        codecs.push(codec)
      }
    }
    return codecs
  }

  /**
   * Tell the camera where to send its stream and with which SRTP key.
   * Resolves with the camera's address, ports, SSRCs and the SRTP key and salt it sends with.
   */
  public async setup({ address, videoPort, audioPort, srtpKey, srtpSalt }: StreamTarget): Promise<CameraEndpoint> {
    // Active can't be written without admin rights, which an insecure connection doesn't have.
    // It's off only when the user turned the camera's streaming off in the Home app.
    if (this.camera.active && Number(await this.read(this.camera.active)) === 0) {
      throw new CameraError('ENDPOINT_UNREACHABLE', 'streaming is turned off for this camera in the Home app', `Active = 0 on ${this.camera.aid}.${this.camera.active}`)
    }
    const srtp = tlv.encode(1, SRTP_AES_CM_128_HMAC_SHA1_80, 2, srtpKey, 3, srtpSalt)
    const request = tlv.encode(
      1,
      this.sessionId,
      3,
      tlv.encode(1, 0, 2, address, 3, tlv.u16(videoPort), 4, tlv.u16(audioPort)),
      4,
      srtp,
      5,
      srtp,
    )
    await this.write(this.camera.setup, request.toString('base64'))
    return this.parseSetupResponse(Buffer.from(await this.read(this.camera.setup), 'base64'))
  }

  /**
   * Read what the camera answered to Setup Endpoints.
   */
  public parseSetupResponse(response: Buffer): CameraEndpoint {
    const answer = tlv.decode(response)
    const status = answer[2] ? answer[2][0] : undefined
    if (status !== 0) {
      const raw = `Setup Endpoints answered status ${status === undefined
        ? 'missing'
        : `${status} (${SETUP_STATUS[status] || 'unknown'})`}`
      throw status === 1
        ? new CameraError('ENDPOINT_BUSY', 'the camera is already streaming to as many viewers as it can', raw)
        : new CameraError('ENDPOINT_UNREACHABLE', 'the camera\'s Homebridge didn\'t set up a stream', raw)
    }
    if (!answer[1] || !answer[1].equals(this.sessionId)) {
      throw new CameraError('ENDPOINT_UNREACHABLE', 'the camera answered another controller\'s stream setup', `Setup Endpoints answered for session ${answer[1]
        ? answer[1].toString('hex')
        : 'missing'}, expected ${this.sessionId.toString('hex')}`)
    }
    if (!answer[3] || !answer[4] || !answer[6]) {
      throw new CameraError('ENDPOINT_UNREACHABLE', 'the camera\'s answer to the stream setup was incomplete', 'Setup Endpoints answer lacks the accessory address, video SRTP parameters or SSRC')
    }
    const accessory = tlv.decode(answer[3])
    const video = tlv.decode(answer[4])
    const audio = answer[5]
      ? tlv.decode(answer[5])
      : video
    if (!accessory[2] || !accessory[3] || !video[2] || !video[3]) {
      throw new CameraError('ENDPOINT_UNREACHABLE', 'the camera\'s answer to the stream setup was incomplete', 'Setup Endpoints answer lacks an address, port or SRTP key')
    }
    this.ssrc = answer[6].readUInt32LE()
    this.audioSsrc = answer[7]
      ? answer[7].readUInt32LE()
      : this.ssrc + 1
    return {
      address: accessory[2].toString(),
      videoPort: accessory[3].readUInt16LE(),
      audioPort: accessory[4]
        ? accessory[4].readUInt16LE()
        : accessory[3].readUInt16LE(),
      ssrc: this.ssrc,
      audioSsrc: this.audioSsrc,
      srtpKey: video[2],
      srtpSalt: video[3],
      audioSrtpKey: audio[2] ?? video[2],
      audioSrtpSalt: audio[3] ?? video[3],
    }
  }

  /**
   * The Selected RTP Stream Configuration TLV that starts H.264 (or H.265) video. The audio parameters name a codec the
   * camera offers: HAP wants one in every Start.
   */
  public buildStartRequest({ codec = 'h264', width = 1280, height = 720, fps = 30, bitrate = 1500, mtu = 1378, payloadType = 99, profile = 0, level = 0, audio = {
    codec: 'opus',
    sampleRate: 16,
    payloadType: 110,
    bitrate: 24,
  } }: VideoParameters = {}): Buffer {
    const videoParameters = tlv.encode(
      1,
      VIDEO_CODEC_TYPE[codec],
      2,
      tlv.encode(1, profile, 2, level, 3, 0), // profile, level, non-interleaved packetization
      3,
      tlv.encode(1, tlv.u16(width), 2, tlv.u16(height), 3, fps),
      4,
      tlv.encode(1, payloadType, 2, tlv.u32(this.ssrc), 3, tlv.u16(bitrate), 4, tlv.f32(0.5), 5, tlv.u16(mtu)),
    )
    const audioParameters = tlv.encode(
      1,
      AUDIO_CODEC_TYPE[audio.codec],
      2,
      tlv.encode(1, 1, 2, 0, 3, SAMPLE_RATE_TYPE[audio.sampleRate], 4, 20), // mono, variable bitrate, sample rate, 20 ms
      3,
      tlv.encode(1, audio.payloadType || 110, 2, tlv.u32(this.audioSsrc), 3, tlv.u16(audio.bitrate || 24), 4, tlv.f32(5), 6, 13),
      4,
      0,
    )
    return this.selectedConfiguration(COMMAND.START, videoParameters, audioParameters)
  }

  public async start(parameters: VideoParameters = {}): Promise<void> {
    await this.write(this.camera.selected, this.buildStartRequest(parameters).toString('base64'))
    this.started = true
  }

  /** Tell the camera to end the stream */
  protected async endStream(): Promise<void> {
    await this.write(this.camera.selected, this.selectedConfiguration(COMMAND.END).toString('base64'))
  }

  private selectedConfiguration(command: number, videoParameters?: Buffer, audioParameters?: Buffer): Buffer {
    const pairs: Array<number | Buffer> = [
      1,
      tlv.encode(1, this.sessionId, 2, command),
    ]
    if (videoParameters) {
      pairs.push(2, videoParameters)
    }
    if (audioParameters) {
      pairs.push(3, audioParameters)
    }
    return tlv.encode(...pairs)
  }

  /**
   * End the stream, if started, and close the connection.
   */
  public async stop(): Promise<void> {
    try {
      if (this.started) {
        this.started = false
        await this.endStream()
      }
    } finally {
      this.agent.destroy()
    }
  }
}
