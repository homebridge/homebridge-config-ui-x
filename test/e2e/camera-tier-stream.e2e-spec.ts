import type { AddressInfo } from 'node:net'

import { Buffer } from 'node:buffer'
import http from 'node:http'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { CameraStreamsService } from '../../src/modules/accessories/camera/camera-streams.service.js'
import { HapCameraStream } from '../../src/modules/accessories/camera/hap-stream.js'
import { chooseTier, decodeTiers, readVideoTier, TierCameraStream } from '../../src/modules/accessories/camera/tier-stream.js'
import * as tlv from '../../src/modules/accessories/camera/tlv.js'

const LONG = (short: string) => `${short.padStart(8, '0')}-0000-1000-8000-0026BB765291`

/** One video tier entry: id (1), bitrate (3), width (4), height (5), fps (6) */
function videoTier(id: number, width: number, height: number): Buffer {
  const u16 = (n: number) => {
    const b = Buffer.alloc(2)
    b.writeUInt16LE(n)
    return b
  }
  const u32 = (n: number) => {
    const b = Buffer.alloc(4)
    b.writeUInt32LE(n)
    return b
  }
  return tlv.encode(1, u32(id), 3, u32(2000), 4, u16(width), 5, u16(height), 6, 30)
}

const VIDEO_TIERS = tlv.encode(1, 2, 2, 99, 3, videoTier(1, 1920, 1080), 3, videoTier(2, 1280, 720), 3, videoTier(3, 640, 360))
const AUDIO_TIERS = tlv.encode(1, 3, 2, 110, 3, tlv.encode(1, Buffer.from([7, 0, 0, 0]), 3, 4))

describe('chooseTier', () => {
  const tiers = decodeTiers(VIDEO_TIERS.toString('base64'), readVideoTier).tiers

  it('reads every tier', () => {
    expect(tiers).toEqual([
      {
        id: 1,
        bitrate: 2000,
        width: 1920,
        height: 1080,
        fps: 30,
      },
      {
        id: 2,
        bitrate: 2000,
        width: 1280,
        height: 720,
        fps: 30,
      },
      {
        id: 3,
        bitrate: 2000,
        width: 640,
        height: 360,
        fps: 30,
      },
    ])
  })

  it('picks the largest tier that fits, or the smallest when none does', () => {
    expect(chooseTier(tiers, 1280, 720).id).toBe(2)
    expect(chooseTier(tiers, 800, 600).id).toBe(3)
    expect(chooseTier(tiers, 320, 240).id).toBe(3)
  })
})

describe('tierCameraStream against a fake iOS 27 bridge', () => {
  let server: http.Server
  let port: number
  let sockets: Set<unknown>
  let controls: Array<{ value: Record<number, Buffer>, r: boolean }>
  let controlStatus: number
  let services: unknown[]

  beforeEach(async () => {
    sockets = new Set()
    controls = []
    controlStatus = 0
    services = [
      {
        type: LONG('3E'),
        iid: 1,
        characteristics: [],
      },
      {
        type: LONG('8031'),
        iid: 40,
        characteristics: [
          {
            type: LONG('118'),
            iid: 41,
          },
          {
            type: LONG('8045'),
            iid: 42,
          },
          {
            type: LONG('8043'),
            iid: 43,
          },
          {
            type: LONG('8044'),
            iid: 44,
          },
          {
            type: LONG('8041'),
            iid: 45,
          },
        ],
      },
    ]
    let lastSetup: Buffer = Buffer.alloc(0)
    server = http.createServer((req, res) => {
      sockets.add(req.socket)
      let body = ''
      req.on('data', c => body += c)
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/hap+json')
        const value = (iid: number, v: unknown) => res.end(JSON.stringify({
          characteristics: [
            { aid: 24, iid, value: v },
          ],
        }))
        if (req.method === 'GET' && req.url === '/accessories') {
          res.end(JSON.stringify({
            accessories: [
              { aid: 1, services: [] },
              { aid: 24, services },
            ],
          }))
        } else if (req.method === 'PUT') {
          const c = JSON.parse(body).characteristics[0]
          const written = tlv.decode(Buffer.from(c.value, 'base64'))
          if (c.iid === 41) {
            lastSetup = tlv.encode(
              1,
              written[1],
              2,
              0,
              3,
              tlv.encode(1, 0, 2, '192.168.1.50', 3, tlv.u16(51000), 4, tlv.u16(51002)),
              4,
              tlv.encode(1, 0, 2, Buffer.alloc(16, 1), 3, Buffer.alloc(14, 2)),
              5,
              tlv.encode(1, 0, 2, Buffer.alloc(16, 3), 3, Buffer.alloc(14, 4)),
              6,
              tlv.u32(0x11223344),
              7,
              tlv.u32(0x55667788),
            )
            res.statusCode = 204
            res.end()
          } else if (c.iid === 42) {
            controls.push({ value: written, r: c.r === true })
            res.statusCode = 207
            value(42, tlv.encode(1, written[1], 2, controlStatus).toString('base64'))
          } else {
            res.statusCode = 400
            res.end()
          }
        } else if (req.url === '/characteristics?id=24.41') {
          value(41, lastSetup.toString('base64'))
        } else if (req.url === '/characteristics?id=24.45') {
          value(45, 1)
        } else if (req.url === '/characteristics?id=24.43') {
          value(43, VIDEO_TIERS.toString('base64'))
        } else if (req.url === '/characteristics?id=24.44') {
          value(44, AUDIO_TIERS.toString('base64'))
        } else {
          res.statusCode = 404
          res.end()
        }
      })
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as AddressInfo).port
  })

  afterEach(async () => {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  })

  const stream = () => new TierCameraStream({
    host: '127.0.0.1',
    port,
    pin: '031-45-154',
    camera: { aid: 24, form: 'tiers' },
  })

  it('reads its codecs from the tiers, sets up, starts the nearest tier with our SSRCs, and ends it, on one connection', async () => {
    const s = stream()

    expect(await s.videoCodecs()).toEqual(['h265'])
    expect(s.videoPayloadType).toBe(99)
    expect(await s.audioCodecs()).toEqual([
      {
        codec: 'opus',
        sampleRates: [48],
      },
    ])
    expect(s.encryptsWithOwnKey).toBe(true)

    const endpoint = await s.setup({
      address: '192.168.1.10',
      videoPort: 50000,
      audioPort: 50000,
      srtpKey: Buffer.alloc(16),
      srtpSalt: Buffer.alloc(14),
    })
    expect(endpoint).toMatchObject({ address: '192.168.1.50', videoPort: 51000, ssrc: 0x11223344 })

    await s.start({ width: 1280, height: 720 })
    expect(s.tier?.id).toBe(2)
    const start = controls[0]
    expect(start.r).toBe(true)
    expect(start.value[1]).toEqual(s.sessionId)
    expect(start.value[2][0]).toBe(2)
    expect(start.value[3].readUInt32LE()).toBe(2)
    expect(start.value[4].readUInt32LE()).toBe(s.videoSsrcOurs)
    expect(start.value[5].readUInt32LE()).toBe(7)
    expect(start.value[6].readUInt32LE()).toBe(s.audioSsrcOurs)

    await s.stop()
    expect(controls[1].value[2][0]).toBe(1)
    expect(sockets.size).toBe(1)
  })

  it('says the camera is busy when RTP Streaming Control answers busy', async () => {
    controlStatus = 3
    const s = stream()
    await s.setup({
      address: '192.168.1.10',
      videoPort: 50000,
      audioPort: 50000,
      srtpKey: Buffer.alloc(16),
      srtpSalt: Buffer.alloc(14),
    })

    const error = await s.start().catch(e => e)

    expect(error.type).toBe('ENDPOINT_BUSY')
    expect(error.raw).toContain('status 3 (busy)')
    await s.stop()
  })

  it('refuses clearly when the accessory has no multi-tier stream service', async () => {
    services = services.slice(0, 1)
    const s = stream()

    await expect(s.videoCodecs()).rejects.toThrow('This camera does not offer a live stream')
    await s.stop()
  })
})

describe('cameraStreamsService.createStream', () => {
  it('uses the multi-tier stream for an iOS 27 camera, and the classic one otherwise', async () => {
    const service = new CameraStreamsService({ ui: {} } as any, {
      debug: () => {},
    } as any, {} as any)
    const target = {
      host: '127.0.0.1',
      port: 1,
      pin: '1',
      name: 'Cam',
    }

    const tier = service.createStream({
      ...target,
      camera: { aid: 24, form: 'tiers' },
    })
    const classic = service.createStream({
      ...target,
      camera: { aid: 9, setup: 1, selected: 2 },
    })

    expect(tier).toBeInstanceOf(TierCameraStream)
    expect(classic).toBeInstanceOf(HapCameraStream)
    expect(classic).not.toBeInstanceOf(TierCameraStream)
    await Promise.all([
      tier.stop(),
      classic.stop(),
    ])
  })
})
