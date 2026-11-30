import type { FfmpegInfo } from '../../src/modules/accessories/camera/ffmpeg.js'

import { Buffer } from 'node:buffer'
import dgram from 'node:dgram'
import { EventEmitter } from 'node:events'
import os from 'node:os'
import { PassThrough } from 'node:stream'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CameraStreamsService } from '../../src/modules/accessories/camera/camera-streams.service.js'
import { canConvertAudio, canConvertVideo, parseCapabilities, parseCodecList, probeFfmpeg, videoEncoderCandidates } from '../../src/modules/accessories/camera/ffmpeg.js'
import { HapCameraStream } from '../../src/modules/accessories/camera/hap-stream.js'
import { KEYFRAME_GAP, WebRTCBridge } from '../../src/modules/accessories/camera/media-bridge.js'
import * as tlv from '../../src/modules/accessories/camera/tlv.js'

// A variable, so the compiler does not read werift's declarations (see werift-types.ts)
const WERIFT = 'werift'

const ENCODERS = `Encoders:
 V..... = Video
 ------
 V....D libx264              libx264 H.264 / AVC (codec h264)
 V....D h264_videotoolbox    VideoToolbox H.264 Encoder (codec h264)
 A....D libopus              libopus Opus (codec opus)
 A....D aac                  AAC (Advanced Audio Coding)
`
const DECODERS = `Decoders:
 ------
 V....D h264                 H.264 / AVC
 A....D aac                  AAC (Advanced Audio Coding)
 A....D libfdk_aac           Fraunhofer FDK AAC (codec aac)
`
const FULL: FfmpegInfo = {
  path: '/usr/bin/ffmpeg',
  opus: true,
  aacDecoder: 'aac_at',
  h264Encoders: ['libx264'],
}

describe('ffmpeg probe', () => {
  it('reads the names out of an encoders or decoders listing', () => {
    const names = parseCodecList(ENCODERS)
    expect([...names]).toEqual([
      'libx264',
      'h264_videotoolbox',
      'libopus',
      'aac',
    ])
  })

  it('finds opus, the AAC decoder, and the H.264 encoders', () => {
    expect(parseCapabilities('ffmpeg', ENCODERS, DECODERS)).toEqual({
      path: 'ffmpeg',
      opus: true,
      aacDecoder: 'libfdk_aac',
      h264Encoders: ['h264_videotoolbox', 'libx264'],
    })
    const bare = parseCapabilities('ffmpeg', ' V....D libx264  x\n', ' A....D aac   x\n')
    expect(bare).toEqual({
      path: 'ffmpeg',
      opus: false,
      aacDecoder: undefined, // the native aac decoder can not open AAC-ELD
      h264Encoders: ['libx264'],
    })
    expect(parseCapabilities('ffmpeg', ' A....D libopus x\n', ' A....D aac_at x\n').aacDecoder).toBe('aac_at')
    expect(canConvertAudio(bare)).toBe(false)
    expect(canConvertVideo(bare)).toBe(true)
    expect(canConvertAudio(parseCapabilities('f', '', ' A....D libopus x\n'))).toBe(false)
  })

  it('probes a binary, and gives null when it does not run or can do neither', async () => {
    const good = vi.fn(async (_bin: string, args: string[]) => args.includes('-encoders')
      ? ENCODERS
      : DECODERS)
    expect(await probeFfmpeg('ffmpeg', good as any)).toMatchObject({ opus: true, aacDecoder: 'libfdk_aac' })
    expect(good).toHaveBeenCalledTimes(2)
    expect(await probeFfmpeg('nope', (async () => {
      throw new Error('ENOENT')
    }) as any)).toBeNull()
    expect(await probeFfmpeg('empty', (async () => '') as any)).toBeNull()
  })

  it('tries the platform hardware encoder before libx264', () => {
    expect(videoEncoderCandidates('darwin', 'arm64').map(c => c.name)).toEqual(['h264_videotoolbox', 'libx264'])
    expect(videoEncoderCandidates('linux', 'arm64').map(c => c.name)).toEqual(['h264_v4l2m2m', 'libx264'])
    expect(videoEncoderCandidates('win32', 'x64').map(c => c.name)).toEqual(['libx264'])
  })
})

describe('hapCameraStream video codecs', () => {
  it('reads the codecs from Supported Video Stream Configuration', async () => {
    const config = Buffer.concat([
      tlv.encode(1, tlv.encode(1, 1, 2, Buffer.alloc(0), 3, Buffer.alloc(0))),
    ])
    const stream = new HapCameraStream({
      host: '127.0.0.1',
      port: 1,
      pin: '1',
      camera: {
        aid: 1,
        setup: 2,
        selected: 3,
        video: 4,
      },
    })
    ;(stream as any).read = async () => config.toString('base64')
    expect(await stream.videoCodecs()).toEqual(['h265'])
    const none = new HapCameraStream({
      host: '127.0.0.1',
      port: 1,
      pin: '1',
      camera: { aid: 1, setup: 2, selected: 3 },
    })
    expect(await none.videoCodecs()).toEqual([])
  })

  it('asks for H.265 in Start when told to', () => {
    const stream = new HapCameraStream({
      host: '127.0.0.1',
      port: 1,
      pin: '1',
      camera: { aid: 1, setup: 2, selected: 3 },
    })
    const video = (buffer: Buffer) => tlv.decode(tlv.decode(buffer)[2])[1][0]
    expect(video(stream.buildStartRequest())).toBe(0)
    expect(video(stream.buildStartRequest({ codec: 'h265' }))).toBe(1)
  })
})

interface FakeChild extends EventEmitter {
  stdin: PassThrough
  stderr: PassThrough
  kill: ReturnType<typeof vi.fn>
  args: string[]
  sdp: string
}

describe('webRTCBridge with ffmpeg and keyframes', () => {
  let camera: dgram.Socket
  let received: Buffer[]
  let browsers: any[]
  let bridges: WebRTCBridge[]
  let children: FakeChild[]
  const spawn = vi.fn((_bin: string, args: string[]) => {
    const child = new EventEmitter() as FakeChild
    child.stdin = new PassThrough()
    child.stderr = new PassThrough()
    child.kill = vi.fn()
    child.args = args
    child.sdp = ''
    child.stdin.on('data', d => child.sdp += d)
    children.push(child)
    return child as any
  })

  beforeEach(async () => {
    received = []
    browsers = []
    bridges = []
    children = []
    spawn.mockClear()
    camera = dgram.createSocket('udp4')
    camera.on('message', msg => received.push(msg))
    await new Promise<void>(resolve => camera.bind(0, '127.0.0.1', resolve))
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await Promise.all(bridges.map(b => b.close().catch(() => {})))
    await Promise.all(browsers.map(b => b.close().catch(() => {})))
    camera.close()
  })

  async function offer(audio: boolean): Promise<{ sdp: string, browser: any }> {
    const { RTCPeerConnection, RTCRtpCodecParameters } = await import(WERIFT) as any
    const browser = new RTCPeerConnection({
      iceServers: [],
      codecs: {
        video: [
          new RTCRtpCodecParameters({ mimeType: 'video/H264', clockRate: 90000, parameters: 'level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f' }),
        ],
        audio: [
          new RTCRtpCodecParameters({ mimeType: 'audio/opus', clockRate: 48000, channels: 2 }),
        ],
      },
    })
    browser.addTransceiver('video', { direction: 'recvonly' })
    if (audio) {
      browser.addTransceiver('audio', { direction: 'recvonly' })
    }
    await browser.setLocalDescription(await browser.createOffer())
    browsers.push(browser)
    return { sdp: browser.localDescription.sdp, browser }
  }

  function makeStream(options: { audio?: Array<{ codec: 'opus' | 'aac-eld', sampleRates: number[] }>, video?: Array<'h264' | 'h265'> } = {}) {
    const setupKeys: { key?: Buffer, salt?: Buffer } = {}
    const stream = {
      host: '127.0.0.1',
      name: 'Test',
      audioCodecs: vi.fn(async () => options.audio ?? [
        {
          codec: 'opus' as const,
          sampleRates: [16],
        },
      ]),
      videoCodecs: vi.fn(async () => options.video ?? ['h264' as const]),
      setup: vi.fn(async (t: any) => {
        setupKeys.key = t.srtpKey
        setupKeys.salt = t.srtpSalt
        return {
          address: '127.0.0.1',
          videoPort: camera.address().port,
          audioPort: camera.address().port,
          ssrc: 0x1234,
          audioSsrc: 0x5678,
          srtpKey: Buffer.alloc(16, 1),
          srtpSalt: Buffer.alloc(14, 2),
          audioSrtpKey: Buffer.alloc(16, 3),
          audioSrtpSalt: Buffer.alloc(14, 4),
        }
      }),
      start: vi.fn(async () => {}),
    }
    return { stream, setupKeys }
  }

  function bridgeFor(stream: any, ffmpeg: FfmpegInfo | null) {
    const bridge = new WebRTCBridge({
      sessionId: 't',
      stream,
      ffmpeg: async () => ffmpeg,
      spawn: spawn as any,
    })
    bridges.push(bridge)
    return bridge
  }

  /** The PLI and FIR (as [fmt]) among what the fake camera received, decrypted as the camera would */
  async function feedback(setupKeys: { key?: Buffer, salt?: Buffer }): Promise<number[]> {
    const { SrtcpSession, RtcpPacketConverter } = await import(WERIFT) as any
    const session = new SrtcpSession({
      keys: {
        localMasterKey: setupKeys.key,
        localMasterSalt: setupKeys.salt,
        remoteMasterKey: Buffer.alloc(16, 1),
        remoteMasterSalt: Buffer.alloc(14, 2),
      },
      profile: 1,
    })
    const formats: number[] = []
    for (const message of received) {
      for (const packet of RtcpPacketConverter.deSerialize(session.decrypt(message))) {
        if (packet.type === 206) {
          formats.push(packet.feedback.count)
        }
      }
    }
    return formats
  }

  const settle = () => new Promise(resolve => setTimeout(resolve, 100))

  it('asks the camera for a keyframe at the start, and on the browser PLI and FIR, at most once in 2 s', async () => {
    const { sdp } = await offer(false)
    const { stream, setupKeys } = makeStream()
    const bridge = bridgeFor(stream, null)
    let now = 1_000_000
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    await bridge.answer(sdp)
    await settle()
    expect(await feedback(setupKeys)).toEqual([1, 4]) // PLI, FIR

    const sender = (bridge as any).pc.getTransceivers().find((t: any) => t.kind === 'video').sender
    now += KEYFRAME_GAP - 100
    sender.onPictureLossIndication.execute()
    sender.onFullIntraRequest.execute({})
    await settle()
    expect(await feedback(setupKeys)).toEqual([1, 4])

    now += 200
    sender.onPictureLossIndication.execute()
    await settle()
    expect(await feedback(setupKeys)).toEqual([1, 4, 1, 4])
  }, 20_000)

  it('keeps video only without ffmpeg, even with an audio m-line', async () => {
    const { sdp } = await offer(true)
    const { stream } = makeStream({
      audio: [
        {
          codec: 'aac-eld',
          sampleRates: [16],
        },
      ],
    })
    const bridge = bridgeFor(stream, null)
    const answer = await bridge.answer(sdp)
    expect(spawn).not.toHaveBeenCalled()
    expect(bridge.audio).toBe(false)
    expect(bridge.transcoded).toBe(false)
    expect(answer).toMatch(/m=audio \d+ \S+ \d[\s\S]*a=inactive/)
    expect(answer).not.toContain('a=sendonly\r\na=mid:1')
  }, 20_000)

  it('keeps video only with ffmpeg when the offer has no audio m-line', async () => {
    const { sdp } = await offer(false)
    const { stream } = makeStream({
      audio: [
        {
          codec: 'aac-eld',
          sampleRates: [16],
        },
      ],
    })
    const bridge = bridgeFor(stream, FULL)
    await bridge.answer(sdp)
    expect(spawn).not.toHaveBeenCalled()
    expect(bridge.audio).toBe(false)
    expect(stream.start).toHaveBeenCalledWith(expect.objectContaining({
      audio: { codec: 'aac-eld', sampleRate: 16 },
    }))
  }, 20_000)

  it('converts AAC-ELD to Opus with ffmpeg and an audio m-line, and kills ffmpeg on close', async () => {
    const { sdp } = await offer(true)
    const { stream } = makeStream({
      audio: [
        {
          codec: 'aac-eld',
          sampleRates: [16],
        },
      ],
    })
    const bridge = bridgeFor(stream, FULL)
    const answer = await bridge.answer(sdp)
    expect(bridge.audio).toBe(true)
    expect(bridge.transcoded).toBe(false)
    expect(answer).toContain('opus')
    expect(stream.start).toHaveBeenCalledWith(expect.objectContaining({
      audio: { codec: 'aac-eld', sampleRate: 16 },
    }))
    expect(spawn).toHaveBeenCalledTimes(1)
    const [child] = children
    expect(child.args).toContain('libopus')
    expect(child.args).not.toContain('libfdk_aac')
    expect(child.sdp).toContain('MPEG4-GENERIC/16000/1')
    expect(child.kill).not.toHaveBeenCalled()
    await bridge.close()
    expect(child.kill).toHaveBeenCalledWith('SIGKILL')
  }, 20_000)

  it('prefers Opus when the camera offers it: no ffmpeg, highest rate, audio on', async () => {
    const { sdp } = await offer(true)
    const info = vi.fn()
    const { stream } = makeStream({
      audio: [
        {
          codec: 'aac-eld',
          sampleRates: [16],
        },
        {
          codec: 'opus',
          sampleRates: [16, 24],
        },
      ],
    })
    const bridge = new WebRTCBridge({
      sessionId: 't',
      stream,
      ffmpeg: async () => FULL,
      spawn: spawn as any,
      debug: info,
    })
    bridges.push(bridge)
    await bridge.answer(sdp)
    expect(bridge.audio).toBe(true)
    expect(spawn).not.toHaveBeenCalled()
    expect(stream.start).toHaveBeenCalledWith(expect.objectContaining({
      audio: { codec: 'opus', sampleRate: 24 },
    }))
    const audioLines = info.mock.calls.map(c => String(c[0])).filter(l => l.startsWith('audio:'))
    expect(audioLines).toHaveLength(1)
    expect(audioLines[0]).toContain('opus-passthrough')
    expect(audioLines[0]).toContain('aac-eld 16 kHz, opus 16/24 kHz')
  }, 20_000)

  it('has no audio path, and says why, when the offer has audio but only AAC-ELD without ffmpeg', async () => {
    const { sdp } = await offer(true)
    const info = vi.fn()
    const { stream } = makeStream({
      audio: [
        {
          codec: 'aac-eld',
          sampleRates: [16],
        },
      ],
    })
    const bridge = new WebRTCBridge({
      sessionId: 't',
      stream,
      ffmpeg: async () => null,
      spawn: spawn as any,
      debug: info,
    })
    bridges.push(bridge)
    await bridge.answer(sdp)
    expect(bridge.audio).toBe(false)
    expect(info.mock.calls.map(c => String(c[0])).find(l => l.startsWith('audio:'))).toContain('none (the camera offers only AAC-ELD')
  }, 20_000)

  it('has no audio when the browser offer has none, even with Opus', async () => {
    const { sdp } = await offer(false)
    const { stream } = makeStream()
    const bridge = bridgeFor(stream, FULL)
    await bridge.answer(sdp)
    expect(bridge.audio).toBe(false)
  }, 20_000)

  it('warns, with the exit code and the last stderr lines, when the audio ffmpeg stops unexpectedly', async () => {
    const { sdp } = await offer(true)
    const warn = vi.fn()
    const { stream } = makeStream({
      audio: [
        {
          codec: 'aac-eld',
          sampleRates: [16],
        },
      ],
    })
    const bridge = new WebRTCBridge({
      sessionId: 't',
      stream,
      ffmpeg: async () => FULL,
      spawn: spawn as any,
      warn,
    })
    bridges.push(bridge)
    await bridge.answer(sdp)
    children[0].stderr.write('one\ntwo\nthree\nfour\nfive\nsix\n')
    await settle()
    children[0].emit('exit', 176, null)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0][0]).toContain('stopped unexpectedly (176): two | three | four | five | six')
    children[0].emit('error', new Error('ENOENT'))
    expect(warn.mock.calls[1][0]).toContain('failed to start: ENOENT')
  }, 20_000)

  it('streams HEVC through an H.264 converter, and kills it on close', async () => {
    const { sdp } = await offer(false)
    const { stream } = makeStream({
      video: ['h265'],
    })
    const bridge = bridgeFor(stream, FULL)
    await bridge.answer(sdp)
    expect(bridge.transcoded).toBe(true)
    expect(stream.start).toHaveBeenCalledWith(expect.objectContaining({ codec: 'h265' }))
    expect(children).toHaveLength(1)
    expect(children[0].args).toContain('libx264')
    expect(children[0].sdp).toContain('H265/90000')
    await bridge.close()
    expect(children[0].kill).toHaveBeenCalledWith('SIGKILL')
  }, 20_000)

  it('prefers H.264 passthrough when the camera offers both codecs', async () => {
    const { sdp } = await offer(false)
    const { stream } = makeStream({
      video: ['h265', 'h264'],
    })
    const bridge = bridgeFor(stream, FULL)
    await bridge.answer(sdp)
    expect(bridge.transcoded).toBe(false)
    expect(spawn).not.toHaveBeenCalled()
  }, 20_000)

  it.each([
    ['no ffmpeg', null],
    [
      'ffmpeg without an H.264 encoder',
      { ...FULL, h264Encoders: [] },
    ],
  ])('refuses an HEVC-only camera with %s, before the camera is set up', async (_name, ffmpeg) => {
    const { sdp } = await offer(false)
    const { stream } = makeStream({
      video: ['h265'],
    })
    const bridge = bridgeFor(stream, ffmpeg)
    await expect(bridge.answer(sdp)).rejects.toThrow('This camera sends HEVC video, which needs ffmpeg with an H.264 encoder')
    expect(stream.setup).not.toHaveBeenCalled()
    expect(spawn).not.toHaveBeenCalled()
  }, 20_000)

  it('refuses an HEVC camera on a machine too small to convert it, before the camera is set up', async () => {
    const { sdp } = await offer(false)
    const { stream } = makeStream({
      video: ['h265'],
    })
    const bridge = new WebRTCBridge({
      sessionId: 't',
      stream,
      ffmpeg: async () => FULL,
      spawn: spawn as any,
      hevcAllowed: false,
    })
    bridges.push(bridge)
    await expect(bridge.answer(sdp)).rejects.toThrow('This camera sends HEVC video, which this machine is too small to convert')
    expect(stream.setup).not.toHaveBeenCalled()
  }, 20_000)
})

describe('cameraStreamsService answer flags', () => {
  // The busy check reads the real load average, which is high on a shared CI runner
  beforeEach(() => {
    vi.spyOn(os, 'loadavg').mockReturnValue([0, 0, 0])
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('reports audio and transcoded from the bridge', async () => {
    const accessories = {
      getCameraStreamTarget: vi.fn(async () => ({
        host: '10.0.0.5',
        port: 1,
        pin: '1',
        name: 'Cam',
        camera: { aid: 9, setup: 1, selected: 2 },
      })),
    }
    const logger = {
      debug: vi.fn(),
      warn: vi.fn(),
      log: vi.fn(),
      error: vi.fn(),
    }
    const service = new CameraStreamsService({ homebridgeInsecureMode: true, ui: {} } as any, logger as any, accessories as any)
    service.createStream = vi.fn(() => ({
      host: 'x',
      name: 'x',
      audioCodecs: vi.fn(),
      setup: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(async () => {}),
    }) as any)
    service.createBridge = vi.fn(() => ({
      answer: async () => 'v=0 answer',
      close: async () => {},
      onConnectionState: () => {},
      audio: true,
      transcoded: true,
    }) as any)
    const owner = {
      emit: vi.fn(),
    }
    const result = await service.start(owner, { uniqueId: 'c', offer: 'v=0\r\nm=video 9' })
    expect(result).toMatchObject({ audio: true, transcoded: true })
    await service.endForOwner(owner)
  })
})
