/**
 * Opus from a HAP camera to a WebRTC track, without ffmpeg.
 *
 * A camera sends Opus at its own sample rate (8, 16 or 24 kHz) and counts RTP timestamps in that rate; WebRTC counts
 * Opus in 48 kHz (RFC 7587). The payload is unchanged: only the RTP header is rewritten.
 */
import { Buffer } from 'node:buffer'

/** The payload type asked of the camera for its Opus; its comfort noise (13) is not forwarded */
export const CAMERA_OPUS_PAYLOAD_TYPE = 110
const RTP_CLOCK = 48000
const MIN_HEADER = 12

export class OpusForwarder {
  private first?: number
  private lastSequence?: number

  /**
   * @param sampleRate - the camera's sample rate in kHz
   * @param payloadType - the payload type the browser negotiated for Opus
   */
  constructor(private readonly sampleRate: number, private readonly payloadType: number) {}

  /**
   * Rewrite one plain RTP packet from the camera for the browser: payload type, and the timestamp in a 48 kHz clock
   * (modulo 2^32). Sequence numbers are the camera's, so they stay continuous and a lost packet stays visible.
   * Returns undefined for a packet that is not the camera's Opus (comfort noise, or too short).
   */
  public convert(plain: Buffer): Buffer | undefined {
    if (plain.length <= MIN_HEADER || (plain[1] & 0x7F) !== CAMERA_OPUS_PAYLOAD_TYPE) {
      return undefined
    }
    const timestamp = plain.readUInt32BE(4)
    this.first ??= timestamp
    const elapsed = ((timestamp - this.first) >>> 0) // wraps correctly across 2^32
    const rescaled = Math.round(elapsed * RTP_CLOCK / (this.sampleRate * 1000))
    const out = Buffer.from(plain)
    out[1] = (out[1] & 0x80) | (this.payloadType & 0x7F)
    out.writeUInt32BE((this.first + rescaled) >>> 0, 4)
    this.lastSequence = out.readUInt16BE(2)
    return out
  }

  public get sequence(): number | undefined {
    return this.lastSequence
  }
}
