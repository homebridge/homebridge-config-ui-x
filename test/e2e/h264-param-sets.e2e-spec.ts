import { Buffer } from 'node:buffer'

import { describe, expect, it } from 'vitest'

import { H264ParamSetFixer } from '../../src/modules/accessories/camera/h264-param-sets.js'

const SSRC = 0x11223344
const SPS = Buffer.from([0x67, 0x42, 0x00, 0x1F])
const PPS = Buffer.from([0x68, 0xCE, 0x3C, 0x80])

function rtp(seq: number, ts: number, payload: Buffer, marker = false): Buffer {
  const header = Buffer.alloc(12)
  header[0] = 0x80
  header[1] = (marker ? 0x80 : 0) | 96
  header.writeUInt16BE(seq, 2)
  header.writeUInt32BE(ts, 4)
  header.writeUInt32BE(SSRC, 8)
  return Buffer.concat([header, payload])
}

function stapA(...nals: Buffer[]): Buffer {
  const parts: Buffer[] = [
    Buffer.from([(nals[0][0] & 0x60) | 24]),
  ]
  for (const nal of nals) {
    const size = Buffer.alloc(2)
    size.writeUInt16BE(nal.length)
    parts.push(size, nal)
  }
  return Buffer.concat(parts)
}

const idrFuStart = Buffer.from([0x7C, 0x85, 0xAA, 0xBB]) // FU-A indicator, start bit, inner type 5
const idrFuMiddle = Buffer.from([0x7C, 0x05, 0xCC, 0xDD])

describe('H264ParamSetFixer', () => {
  it('sends SPS and PPS in a STAP-A at the IDR timestamp, with contiguous sequence numbers', () => {
    const fixer = new H264ParamSetFixer()
    expect(fixer.process(rtp(10, 8000, SPS))).toEqual([])
    expect(fixer.process(rtp(11, 8000, PPS))).toEqual([])

    const idr = rtp(12, 9000, idrFuStart, true)
    const [stap, idrOut] = fixer.process(idr)
    expect(stap).toBeDefined()
    expect(idrOut).toBeDefined()

    // STAP-A: header and fields of the IDR, marker off, sps and pps inside
    expect(stap.readUInt16BE(2)).toBe(10)
    expect(stap.readUInt32BE(4)).toBe(9000)
    expect(stap.readUInt32BE(8)).toBe(SSRC)
    expect(stap[1] & 0x80).toBe(0)
    expect(stap[1] & 0x7F).toBe(96)
    expect(stap.subarray(12)).toEqual(stapA(SPS, PPS).subarray(0))

    // the IDR keeps its own payload and timestamp, moved to the next sequence number
    expect(idrOut.readUInt16BE(2)).toBe(11)
    expect(idrOut.readUInt32BE(4)).toBe(9000)
    expect(idrOut.subarray(12)).toEqual(idrFuStart)
    expect(idrOut[1] & 0x80).toBe(0x80)

    // the next fragment follows on without a gap
    const [middle] = fixer.process(rtp(13, 9000, idrFuMiddle))
    expect(middle.readUInt16BE(2)).toBe(12)
  })

  it('passes a STAP-A that already holds SPS, PPS and an IDR through unchanged', () => {
    const fixer = new H264ParamSetFixer()
    const packet = rtp(5, 9000, Buffer.concat([
      stapA(SPS, PPS, Buffer.from([0x65, 0x01, 0x02])),
    ]), true)
    expect(fixer.process(packet)).toEqual([packet])
  })

  it('passes a P-frame through unchanged', () => {
    const fixer = new H264ParamSetFixer()
    const packet = rtp(7, 12000, Buffer.from([0x41, 0x01, 0x02, 0x03]))
    expect(fixer.process(packet)).toEqual([packet])
  })

  it('returns a malformed short buffer as it is', () => {
    const fixer = new H264ParamSetFixer()
    const short = Buffer.from([0x80, 0x60])
    expect(fixer.process(short)).toEqual([short])
  })
})
