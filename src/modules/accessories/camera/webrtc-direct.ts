/**
 * A live view that the browser plays straight from an iOS 27 camera, through its Camera WebRTC Stream Management
 * service (8033). This side only carries the signalling over HAP: Solicit Offer, Provide Answer and Streaming Control
 * End. No media passes through it.
 *
 * It needs a bridge that leaves SFrame off when it is not asked for. HAP-NodeJS 2.4 always seals the media in
 * HomeKit's SFrame, which a browser can not open; a camera that answers with an SFrame key is ended at once and
 * reported as not supported, so the browser falls back to the relayed view.
 */
import type { HapConnectionOptions } from './hap-connection.js'

import { Buffer } from 'node:buffer'

import { CameraError } from './errors.js'
import { HapConnection } from './hap-connection.js'
import * as tlv from './tlv.js'

const SOLICIT_STATUS: Record<number, string> = { 0: 'success', 1: 'privacy mode', 2: 'error' }
const SESSION_STATUS: Record<number, string> = {
  0: 'success',
  1: 'unknown session',
  2: 'busy',
  3: 'error',
}
const COMMAND_END = 1

/** The characteristic ids of a camera's Camera WebRTC Stream Management service */
export interface WebRTCCameraIids {
  aid: number
  /** WebRTC Solicit Offer */
  solicit: number
  /** WebRTC Provide Answer */
  answer: number
  /** WebRTC Streaming Control */
  control: number
}

export class DirectWebRTCSession extends HapConnection {
  private readonly iids: WebRTCCameraIids
  /** The camera's session identifier, once it has offered */
  public session?: Buffer
  /** Set when the camera answered with an SFrame key: its bridge can not serve a browser */
  public sealed = false

  constructor(options: HapConnectionOptions & { webrtc: WebRTCCameraIids }) {
    super(options)
    this.iids = options.webrtc
  }

  /** Ask the camera for an offer without SFrame; resolves with the SDP offer */
  public async offer(): Promise<string> {
    const fields = await this.call(this.iids.solicit, Buffer.alloc(0), 'WebRTC Solicit Offer')
    const status = fields.get(4)?.[0]
    if (status !== 0) {
      throw new CameraError(status === 1
        ? 'ENDPOINT_BUSY'
        : 'ENDPOINT_UNREACHABLE', status === 1
        ? 'The camera is in privacy mode'
        : 'The camera did not offer a stream', `WebRTC Solicit Offer answered status ${status ?? 'missing'} (${SOLICIT_STATUS[status as number] ?? 'unknown'})`)
    }
    this.session = fields.get(1)
    const sdp = fields.get(2)?.toString('utf8')
    if (!this.session || !sdp) {
      throw new CameraError('ENDPOINT_UNREACHABLE', 'The camera did not offer a stream', 'WebRTC Solicit Offer answered without a session or an offer')
    }
    this.started = true
    if (fields.has(5)) {
      this.sealed = true
      throw new CameraError('ENDPOINT_UNREACHABLE', 'This camera seals its video for Apple devices only', 'the offer came with an SFrame key: the bridge needs a HAP-NodeJS that leaves SFrame off when it is not asked for')
    }
    return sdp
  }

  /**
   * Give the camera the browser's answer.
   * @param sdp
   */
  public async answer(sdp: string): Promise<void> {
    if (!this.session) {
      throw new CameraError('ENDPOINT_UNREACHABLE', 'The camera has not offered a stream')
    }
    const fields = await this.call(this.iids.answer, tlv.encode(1, this.session, 2, sdp), 'WebRTC Provide Answer')
    const status = fields.get(2)?.[0]
    if (status !== 0) {
      throw new CameraError(status === 2
        ? 'ENDPOINT_BUSY'
        : 'ENDPOINT_UNREACHABLE', status === 2
        ? 'The camera is busy and can not start another stream'
        : 'The camera did not take the answer', `WebRTC Provide Answer answered status ${status ?? 'missing'} (${SESSION_STATUS[status as number] ?? 'unknown'})`)
    }
  }

  protected override async endStream(): Promise<void> {
    if (this.session) {
      await this.call(this.iids.control, tlv.encode(1, this.session, 2, COMMAND_END), 'WebRTC Streaming Control')
    }
  }

  /** A write whose answer comes back in the write response, as a TLV8 */
  private async call(iid: number, value: Buffer, name: string): Promise<Map<number, Buffer>> {
    const response = await this.request('PUT', '/characteristics', {
      characteristics: [
        {
          aid: this.iids.aid,
          iid,
          value: value.toString('base64'),
          r: true,
        },
      ],
    })
    const answer = response?.characteristics?.[0]
    if (!answer || typeof answer.value !== 'string') {
      throw new CameraError('ENDPOINT_UNREACHABLE', 'The camera did not answer the stream request', `${name} returned ${answer
        ? `HAP status ${answer.status}`
        : 'no answer'}`)
    }
    return new Map(tlv.decodeList(Buffer.from(answer.value, 'base64')))
  }
}
