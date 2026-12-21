import type { CameraStreamLike, MediaFrame } from '@homebridge/camera-utils/webrtc'

import type { CameraFrameBridge } from '../../src/modules/accessories/camera/camera-streams.service.js'

import { Buffer } from 'node:buffer'
import crypto from 'node:crypto'
import dgram from 'node:dgram'
import os from 'node:os'

import { CameraError } from '@homebridge/camera-utils/webrtc'
import { WsException } from '@nestjs/websockets'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RtpHeader, SrtpSession } from 'werift'

import { AccessoriesGateway } from '../../src/modules/accessories/accessories.gateway.js'
import { CameraStreamsService, MAX_FRAMES_AHEAD_US } from '../../src/modules/accessories/camera/camera-streams.service.js'

const IIDS = {
  aid: 9,
  setup: 118,
  selected: 117,
  active: 177,
}

interface FakeFrameBridge {
  context: Parameters<CameraStreamsService['createFrameBridge']>[0]
  start: ReturnType<typeof vi.fn>
  keyframeNeeded: ReturnType<typeof vi.fn>
  close: ReturnType<typeof vi.fn>
  listener?: (state: string) => void
}

function frame(timestamp: number, kind: 'video' | 'audio' = 'video', key = false): MediaFrame {
  return {
    kind,
    key,
    timestamp,
    codec: key
      ? 'avc1.4d401f'
      : undefined,
    data: new Uint8Array([1, 2, 3]),
  }
}

function newService() {
  const config = { homebridgeInsecureMode: true, ui: {} as Record<string, unknown> }
  const logger = {
    debug: vi.fn(),
    warn: vi.fn(),
    log: vi.fn(),
    error: vi.fn(),
  }
  const accessories = {
    getCameraStreamTarget: vi.fn(async (id: string) => ({
      host: '10.0.0.5',
      port: 1,
      pin: '1',
      name: `Cam ${id}`,
      camera: IIDS,
    })),
  }
  const service = new CameraStreamsService(config as any, logger as any, accessories as any)
  service.readCapacity = async () => ({
    cores: 8,
    memoryGb: 16,
    hardwareEncoder: false,
    maxStreams: 4,
    hevcAllowed: false,
  })
  return { service, config, logger }
}

describe('cameraStreamsService frames', () => {
  let service: CameraStreamsService
  let config: ReturnType<typeof newService>['config']
  let logger: ReturnType<typeof newService>['logger']
  let streams: Array<{ stop: ReturnType<typeof vi.fn> }>
  let bridges: FakeFrameBridge[]
  const owner = () => ({
    emit: vi.fn(),
  })

  beforeEach(() => {
    ({ service, config, logger } = newService())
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
    service.createFrameBridge = vi.fn((context) => {
      const bridge: FakeFrameBridge = {
        context,
        start: vi.fn(async () => ({ codec: 'h264' as const, audio: true })),
        keyframeNeeded: vi.fn(),
        close: vi.fn(async () => {}),
      }
      bridges.push(bridge)
      return {
        start: bridge.start,
        keyframeNeeded: bridge.keyframeNeeded,
        close: bridge.close,
        onConnectionState: (listener: (state: string) => void) => {
          bridge.listener = listener
        },
        step: 'camera start',
        stats: {
          videoPackets: 9,
          videoFrames: 3,
          videoBytes: 900,
          keyframes: 1,
          audioFrames: 5,
          packetsLost: 0,
          framesBroken: 0,
          framesSkipped: 2,
          framesDropped: 1,
          decryptFailures: 0,
          keyframeRequests: 2,
          viewerKeyframeRequests: 1,
        },
      } as CameraFrameBridge
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('starts a view, and sends its frames to the owner with the session they belong to', async () => {
    const socket = owner()
    const result = await service.startFrames(socket, {
      uniqueId: 'cam1',
      decodes: ['h265', 'vp9', 'h264'],
    })
    expect(result).toEqual({
      sessionId: expect.stringMatching(/^[\da-f-]{36}$/),
      codec: 'h264',
      audio: true,
    })
    // Only the codecs the bridge knows, whatever else the browser sends
    expect(bridges[0].context.decodes).toEqual(['h264', 'h265'])
    expect(service.activeCount).toBe(1)

    const key = frame(0, 'video', true)
    bridges[0].context.onFrame(key)
    bridges[0].context.onFrame(frame(20_000, 'audio', true))
    expect(socket.emit).toHaveBeenNthCalledWith(1, 'camera-frame', {
      sessionId: result.sessionId,
      kind: 'video',
      key: true,
      timestamp: 0,
      codec: 'avc1.4d401f',
    }, key.data)
    expect(socket.emit).toHaveBeenNthCalledWith(2, 'camera-frame', expect.objectContaining({ kind: 'audio', timestamp: 20_000 }), expect.any(Uint8Array))

    await service.stop(socket, { sessionId: result.sessionId })
    expect(bridges[0].close).toHaveBeenCalled()
    expect(streams[0].stop).toHaveBeenCalled()
    expect(service.activeCount).toBe(0)
    // What it carried is in the log at its end
    expect(logger.debug).toHaveBeenCalledWith(expect.stringMatching(/ended \(closed by user\).*frames: video 3 \(1 key\), 900 bytes; audio 5; lost packets 0; dropped 0 broken, 3 behind; decrypt failures 0; keyframe requests 2 \(browser 1\)/))
    // Nothing is sent after the end
    bridges[0].context.onFrame(frame(40_000))
    expect(socket.emit).toHaveBeenCalledTimes(2)
  })

  it('refuses a start that names no codec the browser decodes, before the camera is set up', async () => {
    for (const decodes of [
      undefined,
      [],
      ['vp8'],
      'h264',
    ]) {
      await expect(service.startFrames(owner(), { uniqueId: 'cam1', decodes })).rejects.toThrow('The video codecs this browser decodes are required.')
    }
    expect(service.createStream).not.toHaveBeenCalled()
  })

  it('makes the checks of every start: the setting, insecure mode, and one view of a camera', async () => {
    config.ui.accessoryCameras = false
    await expect(service.startFrames(owner(), {
      uniqueId: 'cam1',
      decodes: ['h264'],
    })).rejects.toThrow('Camera live view is turned off in Settings.')
    config.ui.accessoryCameras = true
    config.homebridgeInsecureMode = false
    await expect(service.startFrames(owner(), {
      uniqueId: 'cam1',
      decodes: ['h264'],
    })).rejects.toThrow('Homebridge must be running in insecure mode to watch cameras.')
    config.homebridgeInsecureMode = true

    const socket = owner()
    await service.startFrames(socket, {
      uniqueId: 'cam1',
      decodes: ['h264'],
    })
    await expect(service.startFrames(socket, {
      uniqueId: 'cam1',
      decodes: ['h264'],
    })).rejects.toThrow('This camera is already being watched here.')
    await expect(service.start(owner(), { uniqueId: 'cam1', offer: 'v=0\r\nm=video 9 UDP 1\r\n' })).rejects.toThrow('already being watched in another window')
  })

  it('counts a view of frames with the relayed ones, against what this machine can take', async () => {
    service.readCapacity = async () => ({
      cores: 2,
      memoryGb: 2,
      hardwareEncoder: false,
      maxStreams: 1,
      hevcAllowed: false,
    })
    await service.startFrames(owner(), {
      uniqueId: 'cam1',
      decodes: ['h264'],
    })
    await expect(service.startFrames(owner(), {
      uniqueId: 'cam2',
      decodes: ['h264'],
    })).rejects.toThrow('the most live streams it can (1)')
    expect(service.activeCount).toBe(1)
  })

  it('is backed up while the frames sent run too far ahead of those the owner has, and only the owner can say', async () => {
    const socket = owner()
    const { sessionId } = await service.startFrames(socket, {
      uniqueId: 'cam1',
      decodes: ['h264'],
    })
    const { onFrame, congested } = bridges[0].context
    expect(congested()).toBe(false)
    onFrame(frame(1_000_000, 'video', true))
    onFrame(frame(1_000_000 + MAX_FRAMES_AHEAD_US))
    expect(congested()).toBe(false)
    onFrame(frame(1_000_000 + MAX_FRAMES_AHEAD_US + 40_000))
    expect(congested()).toBe(true)

    // Another socket can not speak for this one
    service.ackFrames(owner(), { sessionId, timestamp: 9e15 })
    expect(congested()).toBe(true)
    // An ack past what was sent counts as all of it, and one that goes back is ignored
    service.ackFrames(socket, { sessionId, timestamp: 9e15 })
    expect(congested()).toBe(false)
    service.ackFrames(socket, { sessionId, timestamp: 0 })
    service.ackFrames(socket, { sessionId, timestamp: 'x' })
    onFrame(frame(1_000_000 + 2 * MAX_FRAMES_AHEAD_US))
    expect(congested()).toBe(false)
    onFrame(frame(1_000_000 + 2 * MAX_FRAMES_AHEAD_US + 80_000))
    expect(congested()).toBe(true)
  })

  it('asks the camera for a keyframe when the owner\'s decoder fails, and for no one else', async () => {
    const socket = owner()
    const { sessionId } = await service.startFrames(socket, {
      uniqueId: 'cam1',
      decodes: ['h264'],
    })
    service.frameKeyframe(owner(), { sessionId })
    service.frameKeyframe(socket, { sessionId: 'nope' })
    expect(bridges[0].keyframeNeeded).not.toHaveBeenCalled()
    service.frameKeyframe(socket, { sessionId })
    expect(bridges[0].keyframeNeeded).toHaveBeenCalledTimes(1)
  })

  it('ends a stalled view with the reason the bridge gives, and tells the owner', async () => {
    const socket = owner()
    const { sessionId } = await service.startFrames(socket, {
      uniqueId: 'cam1',
      decodes: ['h264'],
    })
    bridges[0].listener?.('connected')
    bridges[0].context.onStall('no keyframe could be sent for 10 s', 'the connection to the viewer is too slow for the camera\'s video')
    bridges[0].listener?.('stalled')
    await vi.waitFor(() => expect(socket.emit).toHaveBeenCalledWith('camera-ended', {
      sessionId,
      reason: 'the connection to the viewer is too slow for the camera\'s video',
    }))
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('no keyframe could be sent for 10 s; enable debug logging for details'))
    expect(service.activeCount).toBe(0)
  })

  it('ends a view that sends no picture in time', async () => {
    service.connectTimeout = 20
    const socket = owner()
    const { sessionId } = await service.startFrames(socket, {
      uniqueId: 'cam1',
      decodes: ['h264'],
    })
    await vi.waitFor(() => expect(socket.emit).toHaveBeenCalledWith('camera-ended', { sessionId, reason: 'the camera sent no picture in time' }))
    expect(service.activeCount).toBe(0)
  })

  it('refuses a camera whose video the browser can not decode, quietly, so the browser can use the relay', async () => {
    service.createFrameBridge = vi.fn(() => ({
      start: async () => {
        throw new CameraError('ENDPOINT_UNREACHABLE', 'This camera sends HEVC video, which this browser can not decode')
      },
      keyframeNeeded: () => {},
      onConnectionState: () => {},
      close: vi.fn(async () => {}),
    }))
    const error = await service.startFrames(owner(), {
      uniqueId: 'cam1',
      decodes: ['h264'],
    }).catch(e => e)
    expect(error).toBeInstanceOf(WsException)
    expect(error.getError()).toBe('Could not start Cam cam1: This camera sends HEVC video, which this browser can not decode.')
    expect(streams[0].stop).toHaveBeenCalled()
    expect(service.activeCount).toBe(0)
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it('gives up when the camera does not start in time', async () => {
    service.answerTimeout = 20
    service.createFrameBridge = vi.fn(() => ({
      start: () => new Promise<never>(() => {}),
      keyframeNeeded: () => {},
      onConnectionState: () => {},
      close: vi.fn(async () => {}),
    }))
    await expect(service.startFrames(owner(), {
      uniqueId: 'cam1',
      decodes: ['h264'],
    })).rejects.toThrow(/did not start in time/)
    expect(service.activeCount).toBe(0)
  })

  it('is wired to the socket events by the gateway', async () => {
    const gateway = new AccessoriesGateway({} as any, service)
    const socket = owner()
    const { sessionId } = await gateway.startCameraFrames(socket, {
      uniqueId: 'cam1',
      decodes: ['h264'],
    }) as { sessionId: string }
    expect(sessionId).toBeTruthy()
    // A refusal is the answer, not a throw, so the browser hears it
    expect(await gateway.startCameraFrames(socket, { uniqueId: 'cam2', decodes: [] })).toBeInstanceOf(WsException)

    bridges[0].context.onFrame(frame(0, 'video', true))
    bridges[0].context.onFrame(frame(MAX_FRAMES_AHEAD_US + 1))
    expect(bridges[0].context.congested()).toBe(true)
    gateway.ackCameraFrames(socket, { sessionId, timestamp: MAX_FRAMES_AHEAD_US + 1 })
    expect(bridges[0].context.congested()).toBe(false)
    gateway.cameraFramesKeyframe(socket, { sessionId })
    expect(bridges[0].keyframeNeeded).toHaveBeenCalled()

    gateway.handleDisconnect(socket)
    await vi.waitFor(() => expect(streams[0].stop).toHaveBeenCalled())
    expect(service.activeCount).toBe(0)
  })
})

/**
 * A camera that sends an H.264 keyframe, then a frame each 33 ms, and Opus each 20 ms, over SRTP, as a classic HomeKit
 * camera does once its stream is started.
 */
function srtpCamera(): CameraStreamLike & { stopCamera: () => void } {
  const key = crypto.randomBytes(16)
  const salt = crypto.randomBytes(14)
  const timers: Array<ReturnType<typeof setInterval>> = []
  const socket = dgram.createSocket('udp4')
  let target: { address: string, port: number } | undefined
  const srtp = new SrtpSession({
    keys: {
      localMasterKey: key,
      localMasterSalt: salt,
      remoteMasterKey: key,
      remoteMasterSalt: salt,
    },
    profile: 1,
  })
  const sps = Buffer.from('674d4029eca02802dd8088000003000800000301e078c18cb0', 'hex')
  const pps = Buffer.from('68ebe3cb22c0', 'hex')
  const idr = Buffer.from('6588840012345678', 'hex')
  const stapA = Buffer.concat([
    Buffer.from([24]),
    ...[sps, pps, idr].flatMap(n => [
      Buffer.from([0, n.length]),
      n,
    ]),
  ])
  return {
    host: '127.0.0.1',
    name: 'Porch',
    audioCodecs: async () => [
      {
        codec: 'opus',
        sampleRates: [16],
      },
    ],
    videoCodecs: async () => ['h264'],
    setup: ({ address, videoPort }) => new Promise((resolve) => {
      target = { address, port: videoPort }
      socket.bind(0, '127.0.0.1', () => resolve({
        address: '127.0.0.1',
        videoPort: socket.address().port,
        audioPort: socket.address().port,
        ssrc: 4242,
        audioSsrc: 4343,
        srtpKey: key,
        srtpSalt: salt,
        audioSrtpKey: key,
        audioSrtpSalt: salt,
      }))
    }),
    start: async () => {
      let sequence = 1
      let audioSequence = 1
      let frames = 0
      const send = (payload: Buffer, header: RtpHeader) => {
        if (target) {
          socket.send(srtp.encrypt(payload, header), target.port, target.address)
        }
      }
      timers.push(setInterval(() => {
        send(frames % 30 === 0
          ? stapA
          : Buffer.from('419a0212345678', 'hex'), new RtpHeader({
          payloadType: 99,
          ssrc: 4242,
          sequenceNumber: sequence++,
          timestamp: ++frames * 3000,
          marker: true,
        }))
      }, 33))
      timers.push(setInterval(() => {
        send(Buffer.from([0x78, 1, 2, 3]), new RtpHeader({
          payloadType: 110,
          ssrc: 4343,
          sequenceNumber: audioSequence,
          timestamp: audioSequence++ * 320,
          marker: true,
        }))
      }, 20))
    },
    stopCamera: () => {
      timers.forEach(t => clearInterval(t))
      socket.close()
    },
  }
}

describe('cameraStreamsService frames from a camera', () => {
  it('sends the camera\'s video from a keyframe with its codec string, and its Opus sound, to the owner', async () => {
    const { service } = newService()
    vi.spyOn(os, 'loadavg').mockReturnValue([0, 0, 0])
    const camera = srtpCamera()
    const stop = vi.fn(async () => camera.stopCamera())
    service.createStream = () => Object.assign(camera, { stop })
    const sent: Array<[Record<string, unknown>, Uint8Array]> = []
    const socket = {
      emit: vi.fn((event: string, head: Record<string, unknown>, data: Uint8Array) => {
        if (event === 'camera-frame') {
          sent.push([head, data])
        }
      }),
    }
    try {
      const result = await service.startFrames(socket, {
        uniqueId: 'cam1',
        decodes: ['h264'],
      })
      expect(result).toMatchObject({ codec: 'h264', audio: true })
      await vi.waitFor(() => expect(sent.filter(([head]) => head.kind === 'audio').length).toBeGreaterThan(3), { timeout: 3000 })
      const [first] = sent
      expect(first[0]).toMatchObject({
        sessionId: result.sessionId,
        kind: 'video',
        key: true,
        codec: 'avc1.4d4029',
      })
      // Annex B, with the parameter sets ahead of the picture
      expect(Buffer.from(first[1]).subarray(0, 5).toString('hex')).toBe('0000000167')
      expect(sent.find(([head]) => head.kind === 'audio')?.[0]).toMatchObject({ codec: 'opus', key: true })
    } finally {
      await service.endForOwner(socket)
    }
    expect(stop).toHaveBeenCalled()
  })
})
