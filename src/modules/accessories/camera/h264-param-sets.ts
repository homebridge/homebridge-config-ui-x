import { Buffer } from 'node:buffer'

const NAL_IDR = 5
const NAL_SPS = 7
const NAL_PPS = 8
const NAL_STAP_A = 24
const NAL_FU_A = 28

function mod16(n: number): number {
  return ((n % 65536) + 65536) % 65536
}

/** Finds the RTP payload, skipping the CSRC list, header extension and padding. Undefined when the packet is not RTP or has no payload. */
function rtpPayloadBounds(packet: Buffer): { start: number, end: number } | undefined {
  if (packet.length < 12 || (packet[0] >> 6) !== 2) {
    return undefined
  }
  let start = 12 + 4 * (packet[0] & 0x0F)
  if (packet[0] & 0x10) {
    if (packet.length < start + 4) {
      return undefined
    }
    start += 4 + 4 * packet.readUInt16BE(start + 2)
  }
  let end = packet.length
  if (packet[0] & 0x20) {
    const pad = packet[packet.length - 1]
    if (pad === 0) {
      return undefined
    }
    end -= pad
  }
  return start < end
    ? { start, end }
    : undefined
}

/** Splits a STAP-A payload (after the header byte) into its NAL units. Undefined when the sizes do not fit. */
function splitStapA(payload: Buffer): Buffer[] | undefined {
  const nals: Buffer[] = []
  let off = 1
  while (off < payload.length) {
    if (off + 2 > payload.length) {
      return undefined
    }
    const size = payload.readUInt16BE(off)
    off += 2
    if (size === 0 || off + size > payload.length) {
      return undefined
    }
    nals.push(payload.subarray(off, off + size))
    off += size
  }
  return nals.length ? nals : undefined
}

/**
 * Makes every H.264 IDR frame carry the SPS and PPS at its own RTP timestamp.
 * Cameras that send the parameter sets in their own packets (with a different timestamp) give the browser
 * a keyframe it cannot decode. SPS/PPS-only packets are remembered and dropped; the next IDR is preceded by a
 * STAP-A packet holding them. Sequence numbers are renumbered so the output stays contiguous.
 */
export class H264ParamSetFixer {
  private sps?: Buffer
  private pps?: Buffer
  private seqOffset = 0
  private injectedTimestamp?: number

  /** Returns the RTP packets to send for one input packet, in order. Never throws: a malformed packet is returned as it is. */
  process(packet: Buffer): Buffer[] {
    try {
      return this.handle(packet)
    } catch {
      return [packet]
    }
  }

  private handle(packet: Buffer): Buffer[] {
    const bounds = rtpPayloadBounds(packet)
    if (!bounds) {
      return [packet]
    }
    const payload = packet.subarray(bounds.start, bounds.end)
    const type = payload[0] & 0x1F

    if (type === NAL_SPS || type === NAL_PPS) {
      this.remember([payload])
      return this.drop()
    }
    if (type === NAL_IDR) {
      return this.keyframe(packet)
    }
    if (type === NAL_STAP_A) {
      const nals = splitStapA(payload)
      if (!nals) {
        return [
          this.renumber(packet),
        ]
      }
      const isParamSet = (n: Buffer): boolean => (n[0] & 0x1F) === NAL_SPS || (n[0] & 0x1F) === NAL_PPS
      const hasParams = nals.some(isParamSet)
      const hasIdr = nals.some(n => (n[0] & 0x1F) === NAL_IDR)
      if (hasParams) {
        this.remember(nals)
      }
      if (nals.every(isParamSet)) {
        return this.drop()
      }
      if (hasIdr && !hasParams) {
        return this.keyframe(packet)
      }
      return [
        this.renumber(packet),
      ]
    }
    if (type === NAL_FU_A && payload.length >= 2 && (payload[1] & 0x80) && (payload[1] & 0x1F) === NAL_IDR) {
      return this.keyframe(packet)
    }
    return [
      this.renumber(packet),
    ]
  }

  /** Keeps the latest SPS and PPS NAL units (copies, since the packet buffer may be reused) */
  private remember(nals: Buffer[]): void {
    for (const nal of nals) {
      const type = nal[0] & 0x1F
      if (type === NAL_SPS) {
        this.sps = Buffer.from(nal)
      } else if (type === NAL_PPS) {
        this.pps = Buffer.from(nal)
      }
    }
  }

  /** A dropped packet leaves a gap to close, so later packets move down by one */
  private drop(): Buffer[] {
    this.seqOffset -= 1
    return []
  }

  /** An IDR packet: preceded by a STAP-A with the SPS and PPS when both are known */
  private keyframe(packet: Buffer): Buffer[] {
    const { sps, pps } = this
    const timestamp = packet.readUInt32BE(4)
    // Once per frame: an IDR split into several slices gets the parameter sets before its first slice only
    if (!sps || !pps || timestamp === this.injectedTimestamp) {
      return [
        this.renumber(packet),
      ]
    }
    const body = Buffer.alloc(5 + sps.length + pps.length)
    body[0] = (sps[0] & 0x60) | NAL_STAP_A
    body.writeUInt16BE(sps.length, 1)
    sps.copy(body, 3)
    body.writeUInt16BE(pps.length, 3 + sps.length)
    pps.copy(body, 5 + sps.length)

    this.injectedTimestamp = timestamp
    this.seqOffset += 1
    const idr = this.renumber(packet)
    const header = Buffer.alloc(12)
    header[0] = packet[0] & 0xC0 // version only: no padding, extension or CSRCs
    header[1] = packet[1] & 0x7F // marker off
    header.writeUInt16BE(mod16(idr.readUInt16BE(2) - 1), 2) // just before the IDR's new number
    header.writeUInt32BE(packet.readUInt32BE(4), 4)
    header.writeUInt32BE(packet.readUInt32BE(8), 8)
    return [
      Buffer.concat([header, body]),
      idr,
    ]
  }

  /** A copy of the packet with its sequence number moved by the current offset */
  private renumber(packet: Buffer): Buffer {
    const out = Buffer.from(packet)
    out.writeUInt16BE(mod16(packet.readUInt16BE(2) + this.seqOffset), 2)
    return out
  }
}

/** Whether an H.264 RTP packet starts a keyframe: SPS, an IDR, or the first fragment of an IDR */
export function startsKeyframe(packet: Buffer): boolean {
  const bounds = rtpPayloadBounds(packet)
  if (!bounds) {
    return false
  }
  const payload = packet.subarray(bounds.start, bounds.end)
  const type = payload[0] & 0x1F
  if (type === NAL_SPS || type === NAL_IDR) {
    return true
  }
  if (type === NAL_STAP_A) {
    return (splitStapA(payload) ?? []).some(n => (n[0] & 0x1F) === NAL_SPS || (n[0] & 0x1F) === NAL_IDR)
  }
  return type === NAL_FU_A && payload.length >= 2 && (payload[1] & 0x80) !== 0 && (payload[1] & 0x1F) === NAL_IDR
}
