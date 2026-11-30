import { Buffer } from 'node:buffer'

import { describe, expect, it } from 'vitest'

import { OpusForwarder } from '../../src/modules/accessories/camera/opus.js'

function rtp(seq: number, ts: number, pt = 110): Buffer {
  const b = Buffer.alloc(16)
  b[0] = 0x80
  b[1] = pt
  b.writeUInt16BE(seq, 2)
  b.writeUInt32BE(ts >>> 0, 4)
  b.writeUInt32BE(0x1234, 8)
  return b
}

describe('opusForwarder', () => {
  it('rescales 16 kHz timestamps to 48 kHz, maps the payload type and keeps sequence numbers', () => {
    const f = new OpusForwarder(16, 111)
    const a = f.convert(rtp(10, 1000))!
    const b = f.convert(rtp(11, 1320))!
    expect(a[1] & 0x7F).toBe(111)
    expect(b.readUInt16BE(2)).toBe(11)
    expect(b.readUInt32BE(4) - a.readUInt32BE(4)).toBe(960) // 320 samples at 16 kHz = 20 ms = 960 at 48 kHz
    expect(b.subarray(12)).toEqual(rtp(11, 1320).subarray(12))
  })

  it('rescales 24 kHz', () => {
    const f = new OpusForwarder(24, 96)
    const a = f.convert(rtp(1, 0))!
    const b = f.convert(rtp(2, 480))!
    expect(b.readUInt32BE(4) - a.readUInt32BE(4)).toBe(960)
  })

  it('wraps at 2^32', () => {
    const f = new OpusForwarder(16, 111)
    const a = f.convert(rtp(1, 0xFFFFFF00))!
    const c = f.convert(rtp(2, 0xFFFFFF00 + 456))! // the camera clock wrapped
    expect(((c.readUInt32BE(4) - a.readUInt32BE(4)) >>> 0)).toBe(456 * 3)
  })

  it('keeps the camera sequence numbers across their wrap and drops comfort noise', () => {
    const f = new OpusForwarder(16, 111)
    expect(f.convert(rtp(65535, 0))!.readUInt16BE(2)).toBe(65535)
    expect(f.convert(rtp(0, 320))!.readUInt16BE(2)).toBe(0)
    expect(f.convert(rtp(1, 640, 13))).toBeUndefined()
  })
})
