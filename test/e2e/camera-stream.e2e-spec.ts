import type { AddressInfo } from 'node:net'

import { Buffer } from 'node:buffer'
import http from 'node:http'
import os from 'node:os'

import { capacityFor, HapCameraStream, isOverloaded, tlv, WebRTCBridge } from '@homebridge/camera-utils/webrtc'
import { NotFoundException } from '@nestjs/common'
import { WsException } from '@nestjs/websockets'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { AccessoriesGateway } from '../../src/modules/accessories/accessories.gateway.js'
import { CameraStreamsService } from '../../src/modules/accessories/camera/camera-streams.service.js'

const OFFER = 'v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\ns=-\r\nt=0 0\r\nm=video 9 UDP/TLS/RTP/SAVPF 102\r\n'
const IIDS = {
  aid: 9,
  setup: 118,
  selected: 117,
  active: 177,
}

describe('camera TLV', () => {
  it('round trips values, numbers and strings', () => {
    const encoded = tlv.encode(1, 'abc', 2, 7, 3, tlv.u16(1500), 4, tlv.u32(0xDEADBEEF))
    const decoded = tlv.decode(encoded)
    expect(decoded[1].toString()).toBe('abc')
    expect(decoded[2]).toEqual(Buffer.from([7]))
    expect(decoded[3].readUInt16LE()).toBe(1500)
    expect(decoded[4].readUInt32LE()).toBe(0xDEADBEEF)
  })

  it('splits values over 255 bytes into fragments and joins them again', () => {
    const big = Buffer.alloc(600, 0xAB)
    const encoded = tlv.encode(5, big, 6, 1)
    expect(encoded.length).toBe(600 + 3 * 2 + 3)
    const decoded = tlv.decode(encoded)
    expect(decoded[5].equals(big)).toBe(true)
    expect(decoded[6]).toEqual(Buffer.from([1]))
    expect(tlv.decodeList(encoded).map(([t]) => t)).toEqual([5, 6])
  })

  it('keeps repeated types apart in a list', () => {
    const list = Buffer.concat([
      tlv.encode(1, 'a'),
      tlv.encode(0, Buffer.alloc(0)),
      tlv.encode(1, 'b'),
    ])
    expect(tlv.decodeList(list).map(([, v]) => v.toString())).toEqual(['a', 'b'])
  })
})

describe('hapCameraStream against a fake HAP bridge', () => {
  let server: http.Server
  let port: number
  let sockets: Set<unknown>
  let writes: Array<{ iid: number, value: Buffer }>
  let authorizations: Set<string | undefined>
  let setupRequest: Record<number, Buffer>
  let setupAnswer: (sessionId: Buffer) => Buffer
  let active = 1
  let audioConfig: Buffer = Buffer.alloc(0)

  const goodAnswer = (sessionId: Buffer, status = 0) => tlv.encode(
    1,
    sessionId,
    2,
    status,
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

  beforeEach(async () => {
    sockets = new Set()
    writes = []
    authorizations = new Set()
    active = 1
    setupAnswer = id => goodAnswer(id)
    let lastSetup: Buffer = Buffer.alloc(0)
    server = http.createServer((req, res) => {
      sockets.add(req.socket)
      authorizations.add(req.headers.authorization)
      let body = ''
      req.on('data', c => body += c)
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/hap+json')
        if (req.method === 'PUT') {
          const c = JSON.parse(body).characteristics[0]
          const value = Buffer.from(c.value, 'base64')
          writes.push({ iid: c.iid, value })
          if (c.iid === IIDS.setup) {
            setupRequest = tlv.decode(value)
            lastSetup = setupAnswer(setupRequest[1])
          }
          res.statusCode = 204
          res.end()
        } else if (req.url === `/characteristics?id=9.${IIDS.setup}`) {
          res.end(JSON.stringify({
            characteristics: [
              {
                aid: 9,
                iid: IIDS.setup,
                value: lastSetup.toString('base64'),
              },
            ],
          }))
        } else if (req.url === `/characteristics?id=9.${IIDS.active}`) {
          res.end(JSON.stringify({
            characteristics: [
              { aid: 9, iid: IIDS.active, value: active },
            ],
          }))
        } else if (req.url === '/characteristics?id=9.120') {
          res.end(JSON.stringify({
            characteristics: [
              {
                aid: 9,
                iid: 120,
                value: audioConfig.toString('base64'),
              },
            ],
          }))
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

  const make = () => new HapCameraStream({
    host: '127.0.0.1',
    port,
    pin: '031-45-154',
    camera: IIDS,
  })
  const target = {
    address: '192.168.1.10',
    videoPort: 40000,
    audioPort: 40000,
    srtpKey: Buffer.alloc(16, 9),
    srtpSalt: Buffer.alloc(14, 8),
  }

  it('sets up, starts and ends a stream over one connection with the pin', async () => {
    const stream = make()
    const endpoint = await stream.setup(target)

    // The Setup Endpoints request: session id, our address and ports, and the SRTP parameters
    expect(setupRequest[1]).toEqual(stream.sessionId)
    const controller = tlv.decode(setupRequest[3])
    expect(controller[2].toString()).toBe('192.168.1.10')
    expect(controller[3].readUInt16LE()).toBe(40000)
    expect(tlv.decode(setupRequest[4])[2]).toEqual(target.srtpKey)
    expect(tlv.decode(setupRequest[4])[3]).toEqual(target.srtpSalt)

    // The answer
    expect(endpoint).toMatchObject({
      address: '192.168.1.50',
      videoPort: 51000,
      audioPort: 51002,
      ssrc: 0x11223344,
      audioSsrc: 0x55667788,
    })
    expect(endpoint.srtpKey).toEqual(Buffer.alloc(16, 1))
    expect(endpoint.audioSrtpSalt).toEqual(Buffer.alloc(14, 4))

    await stream.start({
      width: 640,
      height: 360,
      fps: 15,
      bitrate: 600,
      audio: { codec: 'opus', sampleRate: 16 },
    })
    const selected = writes.find(w => w.iid === IIDS.selected)!
    const session = tlv.decode(tlv.decode(selected.value)[1])
    expect(session[1]).toEqual(stream.sessionId)
    expect(session[2]).toEqual(Buffer.from([1])) // START
    const video = tlv.decode(tlv.decode(selected.value)[2])
    expect(video[1]).toEqual(Buffer.from([0])) // H.264
    const attributes = tlv.decode(video[3])
    expect(attributes[1].readUInt16LE()).toBe(640)
    expect(attributes[2].readUInt16LE()).toBe(360)
    const rtp = tlv.decode(video[4])
    expect(rtp[2].readUInt32LE()).toBe(0x11223344)
    expect(tlv.decode(selected.value)[3]).toBeDefined() // an audio configuration

    await stream.stop()
    const end = writes.filter(w => w.iid === IIDS.selected).at(-1)!
    const endSession = tlv.decode(tlv.decode(end.value)[1])
    expect(endSession[2]).toEqual(Buffer.from([0])) // END
    expect(Object.keys(tlv.decode(end.value))).toEqual(['1'])

    expect(sockets.size).toBe(1)
    expect([...authorizations]).toEqual(['031-45-154'])
  })

  it('does not write END for a stream that was never started', async () => {
    const stream = make()
    await stream.setup(target)
    await stream.stop()
    expect(writes.filter(w => w.iid === IIDS.selected)).toHaveLength(0)
  })

  it('reports a busy camera', async () => {
    setupAnswer = id => goodAnswer(id, 1)
    await expect(make().setup(target)).rejects.toMatchObject({ type: 'ENDPOINT_BUSY' })
  })

  it('reports an answer for another session', async () => {
    setupAnswer = () => goodAnswer(Buffer.alloc(16, 0))
    await expect(make().setup(target)).rejects.toMatchObject({ type: 'ENDPOINT_UNREACHABLE' })
  })

  it('refuses when streaming is turned off in the Home app', async () => {
    active = 0
    await expect(make().setup(target)).rejects.toThrow(/turned off/)
    expect(writes).toHaveLength(0)
  })

  it('reads the audio codecs a camera offers', async () => {
    audioConfig = Buffer.concat([
      tlv.encode(1, tlv.encode(1, 3, 2, tlv.encode(1, 1, 2, 0, 3, 1))), // opus 16 kHz
      tlv.encode(0, Buffer.alloc(0)),
      tlv.encode(1, tlv.encode(1, 2, 2, tlv.encode(1, 1, 2, 0, 3, 2))), // aac-eld 24 kHz
    ])
    const stream = new HapCameraStream({
      host: '127.0.0.1',
      port,
      pin: '1',
      camera: { ...IIDS, audio: 120 },
    })
    expect(await stream.audioCodecs()).toEqual([
      {
        codec: 'opus',
        sampleRates: [16],
      },
      {
        codec: 'aac-eld',
        sampleRates: [24],
      },
    ])
  })
})

describe('cameraStreamsService', () => {
  let service: CameraStreamsService
  let accessories: { getCameraStreamTarget: ReturnType<typeof vi.fn> }
  let config: { homebridgeInsecureMode: boolean, ui: { accessoryCameras?: boolean } }
  let streams: Array<{ stop: ReturnType<typeof vi.fn> }>
  let bridges: Array<{ answer: ReturnType<typeof vi.fn>, close: ReturnType<typeof vi.fn>, listener?: (s: string) => void }>
  const logger = {
    debug: vi.fn(),
    warn: vi.fn(),
    log: vi.fn(),
    error: vi.fn(),
  }
  const owner = () => ({
    emit: vi.fn(),
  })

  beforeEach(() => {
    config = { homebridgeInsecureMode: true, ui: {} }
    accessories = {
      getCameraStreamTarget: vi.fn(async (id: string) => {
        if (id === 'light') {
          throw new NotFoundException(`Camera with uniqueId of '${id}' not found.`)
        }
        return {
          host: '10.0.0.5',
          port: 1,
          pin: '1',
          name: `Cam ${id}`,
          camera: IIDS,
        }
      }),
    }
    service = new CameraStreamsService(config as any, logger as any, accessories as any)
    service.readCapacity = async () => ({
      cores: 8,
      memoryGb: 16,
      hardwareEncoder: false,
      maxStreams: 4,
      hevcAllowed: true,
    })
    vi.spyOn(os, 'loadavg').mockReturnValue([0, 0, 0])
    streams = []
    bridges = []
    service.createStream = vi.fn(() => {
      const stream = {
        host: '10.0.0.5',
        name: 'x',
        audioCodecs: vi.fn(),
        setup: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(async () => {}),
      }
      streams.push(stream)
      return stream as any
    })
    service.createBridge = vi.fn(() => {
      const bridge: (typeof bridges)[number] = {
        answer: vi.fn(async () => 'v=0 answer'),
        close: vi.fn(async () => {}),
      }
      bridges.push(bridge)
      return {
        answer: bridge.answer,
        close: bridge.close,
        onConnectionState: (l: (s: string) => void) => {
          bridge.listener = l
        },
      } as any
    })
  })

  afterEach(async () => {
    await Promise.all(Array.from({ length: 1 }).map(() => undefined))
  })

  it('starts a view and answers with a session id and the SDP answer', async () => {
    const socket = owner()
    const result = await service.start(socket, { uniqueId: 'cam1', offer: OFFER })
    expect(result.answer).toBe('v=0 answer')
    expect(result.sessionId).toMatch(/^[\da-f-]{36}$/)
    expect(bridges[0].answer).toHaveBeenCalledWith(OFFER)
    expect(service.activeCount).toBe(1)
  })

  it('asks for talkback for a camera with a speaker, and says whether the view carries it', async () => {
    const plain = await service.start(owner(), { uniqueId: 'cam1', offer: OFFER })
    expect(plain.talkback).toBe(false)
    accessories.getCameraStreamTarget.mockResolvedValueOnce({
      host: '10.0.0.5',
      port: 1,
      pin: '1',
      name: 'Cam cam2',
      camera: IIDS,
      talkback: true,
    })
    const bridge = service.createBridge
    service.createBridge = vi.fn(ctx => Object.assign(bridge(ctx), { talkback: ctx.talkback }))
    const talking = await service.start(owner(), { uniqueId: 'cam2', offer: OFFER })
    expect(service.createBridge).toHaveBeenCalledWith(expect.objectContaining({ talkback: true }))
    expect(talking.talkback).toBe(true)
  })

  it.each([
    [
      { uniqueId: '', offer: OFFER },
    ],
    [
      { uniqueId: 5, offer: OFFER },
    ],
    [
      { uniqueId: 'cam1', offer: '' },
    ],
    [
      { uniqueId: 'cam1', offer: 'hello' },
    ],
    [
      { uniqueId: 'cam1', offer: 'v=0\r\nm=audio 9' },
    ],
    [undefined],
  ])('rejects a bad payload %j', async (payload) => {
    await expect(service.start(owner(), payload as any)).rejects.toBeInstanceOf(WsException)
    expect(service.activeCount).toBe(0)
    expect(service.createStream).not.toHaveBeenCalled()
  })

  it('rejects a service that is not a camera, with a readable message, and frees its place', async () => {
    const error = await service.start(owner(), { uniqueId: 'light', offer: OFFER }).catch(e => e)
    expect(error).toBeInstanceOf(WsException)
    expect(error.getError()).toContain('not found')
    expect(service.activeCount).toBe(0)
  })

  it('refuses to start a view when camera live view is turned off in Settings', async () => {
    config.ui.accessoryCameras = false
    const socket = owner()

    await expect(service.start(socket, { uniqueId: 'cam1', offer: OFFER })).rejects.toThrow('Camera live view is turned off in Settings.')
    expect(accessories.getCameraStreamTarget).not.toHaveBeenCalled()
    expect(service.createStream).not.toHaveBeenCalled()
  })

  it('needs insecure mode', async () => {
    config.homebridgeInsecureMode = false
    await expect(service.start(owner(), { uniqueId: 'cam1', offer: OFFER })).rejects.toThrow(/insecure mode/)
  })

  it('allows one view of a camera per socket, and four overall', async () => {
    const a = owner()
    await service.start(a, { uniqueId: 'cam1', offer: OFFER })
    await expect(service.start(a, { uniqueId: 'cam1', offer: OFFER })).rejects.toThrow('This camera is already being watched here.')
    await service.start(a, { uniqueId: 'cam2', offer: OFFER })
    await service.start(a, { uniqueId: 'cam3', offer: OFFER })
    await service.start(a, { uniqueId: 'cam4', offer: OFFER })
    expect(service.activeCount).toBe(4)
    await expect(service.start(owner(), { uniqueId: 'cam5', offer: OFFER })).rejects.toThrow(/Too many/)
  })

  it('refuses a second window on a camera another window is watching, with a debug line and no warning', async () => {
    await service.start(owner(), { uniqueId: 'cam1', offer: OFFER })
    logger.debug.mockClear()
    logger.warn.mockClear()

    await expect(service.start(owner(), { uniqueId: 'cam1', offer: OFFER }))
      .rejects
      .toThrow('This camera is already being watched in another window. Close it there and try again.')
    expect(service.activeCount).toBe(1)
    expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('already being watched in another window'))
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it('counts a start in progress toward the limits', async () => {
    const a = owner()
    const first = service.start(a, { uniqueId: 'cam1', offer: OFFER })
    await expect(service.start(a, { uniqueId: 'cam1', offer: OFFER })).rejects.toThrow(/already being watched/)
    await first
  })

  it('stop ends the view, writes END through the stream and closes the media', async () => {
    const socket = owner()
    const { sessionId } = await service.start(socket, { uniqueId: 'cam1', offer: OFFER })
    expect(await service.stop(socket, { sessionId })).toEqual({ ok: true })
    expect(streams[0].stop).toHaveBeenCalledTimes(1)
    expect(bridges[0].close).toHaveBeenCalledTimes(1)
    expect(service.activeCount).toBe(0)
    expect(socket.emit).not.toHaveBeenCalled()
    // Again: nothing more happens, and it is not an error
    expect(await service.stop(socket, { sessionId })).toEqual({ ok: true })
    expect(streams[0].stop).toHaveBeenCalledTimes(1)
  })

  it('does not let another socket stop a view', async () => {
    const { sessionId } = await service.start(owner(), { uniqueId: 'cam1', offer: OFFER })
    await service.stop(owner(), { sessionId })
    expect(service.activeCount).toBe(1)
    await expect(service.stop(owner(), {} as any)).rejects.toBeInstanceOf(WsException)
  })

  it('ends every view of a socket that disconnects, and leaves the others', async () => {
    const a = owner()
    const b = owner()
    await service.start(a, { uniqueId: 'cam1', offer: OFFER })
    await service.start(a, { uniqueId: 'cam2', offer: OFFER })
    await service.start(b, { uniqueId: 'cam3', offer: OFFER })
    await service.endForOwner(a)
    expect(service.activeCount).toBe(1)
    expect(streams.map(s => s.stop.mock.calls.length)).toEqual([1, 1, 0])
    expect(a.emit).not.toHaveBeenCalled()
  })

  it('tells the owner when the camera stops sending video, and cleans up', async () => {
    const socket = owner()
    const { sessionId } = await service.start(socket, { uniqueId: 'cam1', offer: OFFER })
    bridges[0].listener!('connected')
    bridges[0].listener!('stalled')
    await vi.waitFor(() => expect(streams[0].stop).toHaveBeenCalled())
    expect(socket.emit).toHaveBeenCalledWith('camera-ended', {
      sessionId,
      reason: expect.stringContaining('stopped sending video'),
    })
    expect(service.activeCount).toBe(0)
  })

  it('tears down a view whose connection never comes up', async () => {
    service.connectTimeout = 20
    const socket = owner()
    const { sessionId } = await service.start(socket, { uniqueId: 'cam1', offer: OFFER })
    await vi.waitFor(() => expect(socket.emit).toHaveBeenCalledWith('camera-ended', expect.objectContaining({ sessionId })))
    expect(streams[0].stop).toHaveBeenCalled()
  })

  it('keeps a connected view past the connect timeout', async () => {
    service.connectTimeout = 20
    await service.start(owner(), { uniqueId: 'cam1', offer: OFFER })
    bridges[0].listener!('connected')
    await new Promise(resolve => setTimeout(resolve, 60))
    expect(service.activeCount).toBe(1)
  })

  it('cleans up and throws a readable error when the camera fails, without leaking details', async () => {
    const original = service.createBridge
    service.createBridge = vi.fn((ctx) => {
      const bridge = original(ctx)
      bridge.answer = async () => {
        throw new Error('ECONNREFUSED 10.0.0.5:1 secret-pin')
      }
      return bridge
    })
    const error = await service.start(owner(), { uniqueId: 'cam1', offer: OFFER }).catch(e => e)
    expect(error).toBeInstanceOf(WsException)
    expect(error.getError()).toBe('Could not start the live view of Cam cam1.')
    expect(streams[0].stop).toHaveBeenCalled()
    expect(service.activeCount).toBe(0)
  })

  it('gives up when the camera does not answer in time', async () => {
    service.answerTimeout = 20
    service.createBridge = vi.fn(() => ({
      answer: () => new Promise<string>(() => {}),
      close: vi.fn(async () => {}),
      onConnectionState: () => {},
    }) as any)
    await expect(service.start(owner(), { uniqueId: 'cam1', offer: OFFER })).rejects.toThrow(/did not answer in time/)
    expect(service.activeCount).toBe(0)
  })

  it('is wired to the socket events by the gateway', async () => {
    const gateway = new AccessoriesGateway({} as any, service)
    const socket = owner()
    const { sessionId } = await gateway.startCamera(socket, { uniqueId: 'cam1', offer: OFFER }) as { sessionId: string }
    expect(sessionId).toBeTruthy()
    // A refusal is the answer, not a throw, so the browser hears it
    expect(await gateway.startCamera(socket, { uniqueId: 'light', offer: OFFER })).toBeInstanceOf(WsException)
    expect(JSON.parse(JSON.stringify(await gateway.startCameraDirect(socket, { uniqueId: 'light' })))).toHaveProperty('error')
    expect(await gateway.stopCamera(socket, { sessionId })).toEqual({ ok: true })

    await gateway.startCamera(socket, { uniqueId: 'cam2', offer: OFFER })
    gateway.handleDisconnect(socket)
    await vi.waitFor(() => expect(streams[1].stop).toHaveBeenCalled())
    expect(service.activeCount).toBe(0)
  })

  describe('a bridge that seals its direct offer', () => {
    const WEBRTC = {
      aid: 9,
      solicit: 1,
      answer: 2,
      control: 3,
    }
    let createDirect: ReturnType<typeof vi.fn>

    beforeEach(() => {
      vi.useFakeTimers({
        toFake: ['Date'],
      })
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
      const base = accessories.getCameraStreamTarget.getMockImplementation() as (id: string) => Promise<any>
      accessories.getCameraStreamTarget = vi.fn(async (id: string) => ({
        ...await base(id),
        webrtc: WEBRTC,
      }))
      createDirect = vi.fn(() => {
        const direct = {
          sealed: false,
          stop: vi.fn(async () => {}),
          offer: vi.fn(async () => {
            direct.sealed = true
            throw new Error('sealed')
          }),
        }
        return direct as any
      })
      service.createDirect = createDirect as any
    })

    afterEach(() => {
      vi.useRealTimers()
    })

    it('is not asked again for ten minutes, then is', async () => {
      await expect(service.startDirect(owner(), { uniqueId: 'cam1' })).rejects.toBeDefined()
      expect(createDirect).toHaveBeenCalledTimes(1)

      await expect(service.startDirect(owner(), { uniqueId: 'cam1' })).rejects.toBeDefined()
      expect(createDirect).toHaveBeenCalledTimes(1)

      vi.setSystemTime(new Date('2026-01-01T00:09:59Z'))
      await expect(service.startDirect(owner(), { uniqueId: 'cam1' })).rejects.toBeDefined()
      expect(createDirect).toHaveBeenCalledTimes(1)

      vi.setSystemTime(new Date('2026-01-01T00:10:01Z'))
      await expect(service.startDirect(owner(), { uniqueId: 'cam1' })).rejects.toBeDefined()
      expect(createDirect).toHaveBeenCalledTimes(2)
    })
  })
})

describe('webRTCBridge with werift', () => {
  it('answers a browser-style offer with an H.264 video section', async () => {
    const { RTCPeerConnection, RTCRtpCodecParameters } = await import('werift')
    const browser = new RTCPeerConnection({
      iceServers: [],
      codecs: {
        video: [
          new RTCRtpCodecParameters({ mimeType: 'video/H264', clockRate: 90000, parameters: 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f' }),
        ],
        audio: [],
      },
    })
    browser.addTransceiver('video', { direction: 'recvonly' })
    const offer = await browser.createOffer()
    await browser.setLocalDescription(offer)

    const stream = {
      host: '127.0.0.1',
      name: 'Test',
      audioCodecs: vi.fn(async () => [
        {
          codec: 'opus' as const,
          sampleRates: [16],
        },
      ]),
      setup: vi.fn(async (t: any) => ({
        address: '127.0.0.1',
        videoPort: t.videoPort,
        audioPort: t.videoPort,
        ssrc: 1,
        audioSsrc: 2,
        srtpKey: Buffer.alloc(16, 1),
        srtpSalt: Buffer.alloc(14, 2),
        audioSrtpKey: Buffer.alloc(16, 1),
        audioSrtpSalt: Buffer.alloc(14, 2),
      })),
      start: vi.fn(async () => {}),
    }
    const info = vi.fn()
    const warn = vi.fn()
    const bridge = new WebRTCBridge({
      sessionId: 'test',
      stream,
      debug: info,
      warn,
    })
    const answer = await bridge.answer(browser.localDescription!.sdp)
    expect(answer).toContain('m=video')
    expect(answer).toContain('H264')
    expect(answer).toContain('a=sendonly')
    expect(answer).not.toContain('a=recvonly')
    expect(stream.setup).toHaveBeenCalledWith(expect.objectContaining({
      address: '127.0.0.1',
      srtpKey: expect.any(Buffer),
    }))
    expect(stream.start).toHaveBeenCalledWith(expect.objectContaining({
      audio: { codec: 'opus', sampleRate: 16 },
    }))
    const lines = info.mock.calls.map(c => String(c[0]))
    expect(lines).toContainEqual(expect.stringMatching(/^starting: video H\.264 1280x720 30 fps 1500 kbps; transcoding no; ffmpeg not used$/))
    expect(lines).toContainEqual(expect.stringMatching(/^\+\d+ ms setup: local RTP 127\.0\.0\.1:\d+; asking 127\.0\.0\.1 for the camera's endpoints$/))
    expect(lines).toContainEqual(expect.stringMatching(/^\+\d+ ms setup endpoints answered: camera 127\.0\.0\.1:\d+ \(audio \d+\), ssrc 1, audio ssrc 2$/))
    expect(lines).toContainEqual(expect.stringMatching(/^\+\d+ ms stream started on the camera$/))
    // Nothing logged carries the SRTP key or salt, or a line of the SDP
    const logged = [
      ...info.mock.calls,
      ...warn.mock.calls,
    ].map(c => String(c[0])).join('\n')
    expect(logged).not.toContain('01'.repeat(16))
    expect(logged).not.toContain('02'.repeat(14))
    expect(logged).not.toMatch(/(^|\s)a=/m)
    expect(bridge.stats.videoPackets).toBe(0)
    await bridge.close()
    await browser.close()
  }, 20_000)
})

describe('camera log lines', () => {
  const PIN = '031-45-154'
  let logger: { debug: ReturnType<typeof vi.fn>, warn: ReturnType<typeof vi.fn>, log: ReturnType<typeof vi.fn>, error: ReturnType<typeof vi.fn> }
  let listener: ((state: string) => void) | undefined
  let answer: () => Promise<string>
  const stats = {
    videoPackets: 12,
    videoBytes: 4800,
    audioPackets: 3,
    decryptFailures: 1,
    keyframeRequests: 2,
  }

  beforeEach(() => {
    logger = {
      debug: vi.fn(),
      warn: vi.fn(),
      log: vi.fn(),
      error: vi.fn(),
    }
    listener = undefined
    answer = async () => 'v=0 answer'
  })

  function build(config: Record<string, unknown> = { homebridgeInsecureMode: true, ui: {} }): CameraStreamsService {
    const accessories = {
      getCameraStreamTarget: vi.fn(async () => ({
        host: '10.0.0.5',
        port: 51827,
        pin: PIN,
        name: 'Front Door',
        camera: IIDS,
      })),
    }
    const service = new CameraStreamsService(config as any, logger as any, accessories as any)
    service.readCapacity = async () => ({
      cores: 8,
      memoryGb: 16,
      hardwareEncoder: false,
      maxStreams: 4,
      hevcAllowed: true,
    })
    service.createStream = vi.fn(() => ({
      host: '10.0.0.5',
      name: 'Front Door',
      audioCodecs: vi.fn(),
      setup: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(async () => {}),
    }) as any)
    service.createBridge = vi.fn(() => ({
      answer: () => answer(),
      close: async () => {},
      onConnectionState: (l: (state: string) => void) => {
        listener = l
      },
      stats,
      step: 'camera setup',
      audio: true,
      transcoded: false,
    }) as any)
    return service
  }

  it('logs the start, the answer, the connection and the end of a view at debug, with no PIN or SDP', async () => {
    const service = build()
    const owner = owner_()
    const { sessionId } = await service.start(owner, { uniqueId: 'cam1', offer: OFFER })
    listener?.('connected')
    await service.stop(owner, { sessionId })
    const tag = `[camera] Front Door (${sessionId.slice(0, 8)})`
    const debug = logger.debug.mock.calls.map(c => String(c[0])).filter(l => l.startsWith('[camera] Front Door'))
    expect(debug).toEqual([
      expect.stringContaining(`${tag} starting: bridge 10.0.0.5:51827, camera aid 9`),
      expect.stringContaining(`${tag} answer sent after`),
      expect.stringContaining(`${tag} browser connected to the video after`),
      expect.stringContaining(`${tag} ended (closed by user) after`),
    ])
    expect(debug[3]).toContain('video 12 packets, 4800 bytes; audio 3 packets; decrypt failures 1; keyframe requests 2')
    // Routine lines never reach the log at info or warn
    expect(logger.log).not.toHaveBeenCalled()
    expect(logger.warn).not.toHaveBeenCalled()
    const all = [
      ...logger.debug.mock.calls,
      ...logger.warn.mock.calls,
    ].map(c => String(c[0])).join('\n')
    expect(all).not.toContain(PIN)
    expect(all).not.toMatch(/(^|\s)a=|v=0/m)
  })

  it('warns when a view is refused for a fault, and only logs a setting or a normal limit at debug', async () => {
    const off = build({
      homebridgeInsecureMode: true,
      ui: { accessoryCameras: false },
    })
    await expect(off.start(owner_(), { uniqueId: 'cam1', offer: OFFER })).rejects.toBeInstanceOf(WsException)
    expect(logger.debug).toHaveBeenCalledWith('[camera] start refused: Camera live view is turned off in Settings.')
    expect(logger.warn).not.toHaveBeenCalled()
    const insecure = build({ homebridgeInsecureMode: false, ui: {} })
    await expect(insecure.start(owner_(), { uniqueId: 'cam1', offer: OFFER })).rejects.toBeInstanceOf(WsException)
    expect(logger.warn).toHaveBeenCalledWith('[camera] start refused: Homebridge must be running in insecure mode to watch cameras.')
  })

  it('warns with the step and the reason when a view fails, and ends it as an error', async () => {
    const service = build()
    answer = async () => {
      throw new Error('HAP status -70402 (service communication failure) on 9.117')
    }
    const error = await service.start(owner_(), { uniqueId: 'cam1', offer: OFFER }).catch(e => e)
    expect(error).toBeInstanceOf(WsException)
    expect(logger.warn).toHaveBeenCalledWith(expect.stringMatching(/^\[camera\] Front Door \([0-9a-f]{8}\) failed at camera setup after \d+ ms: HAP status -70402.*enable debug logging for details$/))
    expect(logger.debug).toHaveBeenCalledWith(expect.stringMatching(/ended \(error\) after/))
  })

  function owner_() {
    return {
      emit: vi.fn(),
    }
  }
})

describe('camera capacity and limits', () => {
  const GB = 1024 ** 3

  // The busy check reads the real load average, which is high on a shared CI runner
  beforeEach(() => {
    vi.spyOn(os, 'loadavg').mockReturnValue([0, 0, 0])
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([
    [
      {
        cores: 2,
        totalMemory: 16 * GB,
        hardwareEncoder: false,
        convertible: true,
      },
      1,
      false,
    ],
    [
      {
        cores: 8,
        totalMemory: 1.5 * GB,
        hardwareEncoder: true,
        convertible: true,
      },
      1,
      true,
    ],
    [
      {
        cores: 4,
        totalMemory: 8 * GB,
        hardwareEncoder: false,
        convertible: true,
      },
      2,
      true,
    ],
    [
      {
        cores: 3,
        totalMemory: 3 * GB,
        hardwareEncoder: false,
        convertible: true,
      },
      2,
      false,
    ],
    [
      {
        cores: 8,
        totalMemory: 16 * GB,
        hardwareEncoder: false,
        convertible: true,
      },
      4,
      true,
    ],
    [
      {
        cores: 8,
        totalMemory: 16 * GB,
        hardwareEncoder: true,
        convertible: false,
      },
      4,
      false,
    ],
  ])('tiers a host of %j as %i live views, HEVC allowed %s', (host, maxStreams, hevcAllowed) => {
    expect(capacityFor(host)).toMatchObject({ maxStreams, hevcAllowed })
  })

  it('is busy when the 1-minute load is above 1.5 times the cores', () => {
    vi.spyOn(os, 'cpus').mockReturnValue(Array.from({ length: 4 }, () => ({}) as any))
    vi.spyOn(os, 'loadavg').mockReturnValue([5.9, 0, 0])
    expect(isOverloaded()).toBe(false)
    vi.spyOn(os, 'loadavg').mockReturnValue([6.5, 0, 0])
    expect(isOverloaded()).toBe(true)
  })

  it('refuses a live view with a readable message when the machine is already full, and when it is busy', async () => {
    const logger = {
      debug: vi.fn(),
      warn: vi.fn(),
      log: vi.fn(),
      error: vi.fn(),
    }
    const service = new CameraStreamsService({ homebridgeInsecureMode: true, ui: {} } as any, logger as any, {
      getCameraStreamTarget: vi.fn(async () => ({
        host: '10.0.0.5',
        port: 1,
        pin: '1',
        name: 'Cam',
        camera: IIDS,
      })),
    } as any)
    service.readCapacity = async () => ({
      cores: 2,
      memoryGb: 8,
      hardwareEncoder: false,
      maxStreams: 1,
      hevcAllowed: false,
    })
    service.createStream = vi.fn(() => ({
      host: 'x',
      name: 'Cam',
      audioCodecs: vi.fn(),
      setup: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(async () => {}),
    }) as any)
    service.createBridge = vi.fn(() => ({
      answer: async () => 'v=0 answer',
      close: async () => {},
      onConnectionState: () => {},
    }) as any)
    const socket = {
      emit: vi.fn(),
    }
    await service.start(socket, { uniqueId: 'a', offer: OFFER })
    const full = await service.start(socket, { uniqueId: 'b', offer: OFFER }).catch(e => e)
    expect(full.getError()).toBe('This machine is already showing the most live streams it can (1). Close another live view and try again.')
    await service.endForOwner(socket)

    vi.spyOn(os, 'loadavg').mockReturnValue([99, 0, 0])
    const busy = await service.start({
      emit: vi.fn(),
    }, { uniqueId: 'c', offer: OFFER }).catch(e => e)
    expect(busy.getError()).toBe('This machine is busy right now, so it cannot start a live view. Try again in a minute.')
  })
})
