import type { FakeCanvas } from '@/testing/fakes/webcodecs.fake'
import type { Mock } from 'vitest'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { decodableCodecs, FramesPlayer, framesSupported, readLivePath, writeLivePath } from '@/app/core/accessories/camera-frames'
import { FakeAudioContext, FakeAudioDecoder, FakeVideoDecoder, stubWebCodecs } from '@/testing/fakes/webcodecs.fake'

const KEY = {
  sessionId: 's1',
  kind: 'video' as const,
  key: true,
  timestamp: 0,
  codec: 'avc1.4d401f',
}
function delta(timestamp: number) {
  return {
    sessionId: 's1',
    kind: 'video' as const,
    key: false,
    timestamp,
  }
}
const bytes = () => new Uint8Array([0, 0, 0, 1, 0x65]).buffer

describe('the live path chosen on this browser', () => {
  afterEach(() => localStorage.removeItem('uix-camera-live-path'))

  it('is automatic until WebRTC is chosen, and back again', () => {
    expect(readLivePath()).toBe('auto')
    writeLivePath('webrtc')
    expect(readLivePath()).toBe('webrtc')
    writeLivePath('auto')
    expect(localStorage.getItem('uix-camera-live-path')).toBeNull()
    expect(readLivePath()).toBe('auto')
  })
})

describe('whether a page can play frames', () => {
  let canvas: FakeCanvas | undefined

  afterEach(() => {
    canvas?.restore()
    canvas = undefined
    vi.unstubAllGlobals()
  })

  it('can not without WebCodecs, which a browser lends only to a secure page', () => {
    expect(framesSupported()).toBe(false)
    canvas = stubWebCodecs()
    expect(framesSupported()).toBe(true)
    vi.stubGlobal('isSecureContext', false)
    expect(framesSupported()).toBe(false)
  })

  it('names the video codecs the browser decodes', async () => {
    canvas = stubWebCodecs()
    expect(await decodableCodecs()).toEqual(['h264'])
    FakeVideoDecoder.supported.add('hvc1.1.6.L93.B0')
    expect(await decodableCodecs()).toEqual(['h264', 'h265'])
  })
})

describe('FramesPlayer', () => {
  let canvas: FakeCanvas
  let video: HTMLVideoElement
  let events: { keyframeNeeded: Mock<() => void>, failed: Mock<(message: string) => void> }

  beforeEach(() => {
    canvas = stubWebCodecs()
    video = document.createElement('video')
    video.play = vi.fn(async () => {})
    events = {
      keyframeNeeded: vi.fn(),
      failed: vi.fn(),
    }
  })

  afterEach(() => {
    canvas.restore()
    vi.unstubAllGlobals()
  })

  it('plays the canvas in the video, and decodes from the first keyframe with its codec string', () => {
    const player = new FramesPlayer(video, false, events)
    expect(video.srcObject).toBeTruthy()
    expect(video.play).toHaveBeenCalled()

    player.push(delta(1), bytes())
    expect(FakeVideoDecoder.instances).toHaveLength(0)
    player.push(KEY, bytes())
    player.push(delta(33_000), bytes())
    const decoder = FakeVideoDecoder.last
    expect(decoder.config).toEqual({ codec: 'avc1.4d401f', optimizeForLatency: true })
    expect(decoder.chunks.map(c => [c.init.type, c.init.timestamp])).toEqual([
      ['key', 0],
      ['delta', 33_000],
    ])

    const frame = decoder.show(640, 360)
    expect(canvas.draw).toHaveBeenCalledWith(frame, 0, 0, 640, 360)
    expect(frame.close).toHaveBeenCalled()
    expect(player.stats).toMatchObject({
      codec: 'avc1.4d401f',
      width: 640,
      height: 360,
      received: 3,
      decoded: 1,
      skipped: 1,
    })

    player.close()
    expect(decoder.state).toBe('closed')
    expect(video.srcObject).toBeNull()
  })

  it('opens a new decoder when a keyframe brings another codec string, and keeps it for the same one', () => {
    const player = new FramesPlayer(video, false, events)
    player.push(KEY, bytes())
    player.push({ ...KEY, timestamp: 2_000_000 }, bytes())
    expect(FakeVideoDecoder.instances).toHaveLength(1)
    player.push({ ...KEY, timestamp: 4_000_000, codec: 'avc1.64002a' }, bytes())
    expect(FakeVideoDecoder.instances).toHaveLength(2)
    expect(FakeVideoDecoder.instances[0].state).toBe('closed')
    expect(FakeVideoDecoder.last.config?.codec).toBe('avc1.64002a')
  })

  it('leaves out the frames up to the next keyframe while the decoder is behind, and asks for one', () => {
    const player = new FramesPlayer(video, false, events)
    player.push(KEY, bytes())
    const decoder = FakeVideoDecoder.last
    decoder.decodeQueueSize = 11
    player.push(delta(33_000), bytes())
    player.push(delta(66_000), bytes())
    expect(events.keyframeNeeded).toHaveBeenCalledTimes(1)
    expect(decoder.chunks).toHaveLength(1)
    decoder.decodeQueueSize = 0
    player.push({ ...KEY, timestamp: 99_000 }, bytes())
    expect(decoder.chunks).toHaveLength(2)
    expect(player.stats.skipped).toBe(2)
  })

  it('starts again at a keyframe after a decoder error, and gives up after three in a row with no picture', () => {
    const player = new FramesPlayer(video, false, events)
    player.push(KEY, bytes())
    FakeVideoDecoder.last.init.error(new Error('bad data'))
    expect(events.keyframeNeeded).toHaveBeenCalledTimes(1)
    player.push(delta(33_000), bytes())
    expect(player.stats.skipped).toBe(1)

    // A picture between two errors starts the count again
    player.push({ ...KEY, timestamp: 1_000_000 }, bytes())
    FakeVideoDecoder.last.show()
    FakeVideoDecoder.last.init.error(new Error('bad data'))
    player.push({ ...KEY, timestamp: 2_000_000 }, bytes())
    FakeVideoDecoder.last.init.error(new Error('bad data'))
    expect(events.failed).not.toHaveBeenCalled()
    player.push({ ...KEY, timestamp: 3_000_000 }, bytes())
    FakeVideoDecoder.last.init.error(new Error('bad data'))
    expect(events.failed).toHaveBeenCalledWith('bad data')
    // Nothing more is decoded once it has failed
    player.push({ ...KEY, timestamp: 4_000_000 }, bytes())
    expect(FakeVideoDecoder.last.chunks).toHaveLength(1)
  })

  it('plays the sound into the video\'s stream once a tap lets it, a little ahead of the clock', () => {
    const player = new FramesPlayer(video, true, events)
    const sound = FakeAudioContext.instances[0]
    const decoder = FakeAudioDecoder.instances[0]
    expect(decoder.config).toEqual({ codec: 'opus', sampleRate: 48000, numberOfChannels: 1 })
    expect((video.srcObject as any).getAudioTracks()).toHaveLength(1)

    player.push({
      sessionId: 's1',
      kind: 'audio',
      key: true,
      timestamp: 20_000,
    }, bytes())
    expect(decoder.chunks[0].init).toMatchObject({ type: 'key', timestamp: 20_000 })
    const piece = () => ({
      numberOfChannels: 1,
      numberOfFrames: 960,
      sampleRate: 48000,
      copyTo: vi.fn(),
      close: vi.fn(),
    })

    // Silent until a tap starts the sound
    const before = piece()
    decoder.init.output(before)
    expect(sound.started).toHaveLength(0)
    expect(before.close).toHaveBeenCalled()

    player.soundOn()
    return vi.waitFor(() => expect(sound.state).toBe('running')).then(() => {
      sound.currentTime = 10
      decoder.init.output(piece())
      decoder.init.output(piece())
      expect(sound.started.map(s => s.at)).toEqual([
        expect.closeTo(10.1),
        expect.closeTo(10.12),
      ])
      player.close()
      expect(sound.close).toHaveBeenCalled()
      expect(decoder.state).toBe('closed')
    })
  })
})
