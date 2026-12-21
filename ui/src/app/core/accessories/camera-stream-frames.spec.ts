import type { FakeCanvas } from '@/testing/fakes/webcodecs.fake'

import { TestBed } from '@angular/core/testing'
import { Observable } from 'rxjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CameraStreamService } from '@/app/core/accessories/camera-stream.service'
import { WsService } from '@/app/core/communication/ws.service'
import { FakeAudioContext, FakeVideoDecoder, stubWebCodecs } from '@/testing/fakes/webcodecs.fake'

class FakePeerConnection {
  static instances: FakePeerConnection[] = []
  public iceGatheringState = 'complete'
  public localDescription = { type: 'offer', sdp: 'offer-sdp' }
  public ontrack: unknown = null
  public closed = false

  constructor() {
    FakePeerConnection.instances.push(this)
  }

  addTransceiver() {}
  async createOffer() {
    return this.localDescription
  }

  async setLocalDescription() {}
  async setRemoteDescription() {}
  addEventListener() {}
  removeEventListener() {}
  close() {
    this.closed = true
  }
}

function KEY(sessionId = 's1', timestamp = 0) {
  return {
    sessionId,
    kind: 'video',
    key: true,
    timestamp,
    codec: 'avc1.4d401f',
  }
}
const bytes = () => new Uint8Array([0, 0, 0, 1, 0x65]).buffer

describe('CameraStreamService frames', () => {
  let service: CameraStreamService
  let video: HTMLVideoElement
  let canvas: FakeCanvas
  let handlers: Map<string, Array<(...args: any[]) => void>>
  let pending: Array<{ resource: string, payload: any, respond: (resp: any) => void, fail: (err: any) => void }>
  let socket: { on: any, off: any, emit: ReturnType<typeof vi.fn>, io: { engine: { transport: { name: string } } } }
  let width: number

  function request(resource: string, payload: any): Observable<any> {
    return new Observable((observer) => {
      pending.push({
        resource,
        payload,
        respond: (resp) => {
          observer.next(resp)
          observer.complete()
        },
        fail: err => observer.error(err),
      })
    })
  }

  function find(resource: string) {
    return pending.find(p => p.resource === resource)
  }

  function emitSocket(event: string, ...args: any[]) {
    handlers.get(event)?.forEach(fn => fn(...args))
  }

  async function flush(ms = 0) {
    await vi.advanceTimersByTimeAsync(ms)
  }

  beforeEach(() => {
    vi.useFakeTimers()
    canvas = stubWebCodecs()
    FakePeerConnection.instances = []
    vi.stubGlobal('RTCPeerConnection', FakePeerConnection)
    handlers = new Map()
    pending = []
    width = 0
    video = document.createElement('video')
    video.play = vi.fn(async () => {})
    // jsdom plays nothing: the video has a size once the decoder has put out a picture
    Object.defineProperty(video, 'videoWidth', {
      get: () => width,
    })
    socket = {
      on: (event: string, fn: (...args: any[]) => void) => {
        handlers.set(event, [
          ...(handlers.get(event) ?? []),
          fn,
        ])
      },
      off: (event: string, fn: (...args: any[]) => void) => {
        handlers.set(event, (handlers.get(event) ?? []).filter(f => f !== fn))
      },
      emit: vi.fn(),
      io: {
        engine: {
          transport: { name: 'websocket' },
        },
      },
    }
    TestBed.configureTestingModule({
      providers: [
        CameraStreamService,
        {
          provide: WsService,
          useValue: {
            connectToNamespace: vi.fn(() => ({ socket, request })),
          },
        },
      ],
    })
    service = TestBed.inject(CameraStreamService)
  })

  afterEach(() => {
    void service.stop()
    canvas.restore()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    localStorage.removeItem('uix-camera-live-path')
  })

  /** Start, and let the server answer the frames request */
  async function startFrames(response: Record<string, unknown> = { sessionId: 's1', codec: 'h264', audio: false }) {
    void service.start('cam1', video)
    await flush()
    const start = find('camera-frames-start')!
    expect(start.payload).toEqual({
      uniqueId: 'cam1',
      decodes: ['h264'],
    })
    start.respond(response)
    await flush()
  }

  /** The decoder shows its first picture */
  async function showPicture() {
    FakeVideoDecoder.last.show(1280, 720)
    width = 1280
    await flush(100)
  }

  it('plays the camera as frames, from the frames that came before the answer named their session', async () => {
    void service.start('cam1', video)
    await flush()
    // A keyframe that beats the answer is kept, and one of another view is not played
    emitSocket('camera-frame', KEY(), bytes())
    find('camera-frames-start')!.respond({ sessionId: 's1', codec: 'h264', audio: false })
    await flush()
    emitSocket('camera-frame', KEY('other', 1), bytes())
    expect(FakeVideoDecoder.instances).toHaveLength(1)
    expect(FakeVideoDecoder.last.chunks).toHaveLength(1)
    expect(service.state()).toEqual({ status: 'connecting' })

    await showPicture()
    expect(service.state()).toEqual({ status: 'live' })
    expect(service.framed()).toBe(true)
    expect(service.transcoded()).toBe(false)
    expect(find('camera-start')).toBeUndefined()

    // The server hears how far this page has got as frames come, not on a timer a hidden tab would slow down
    const acks = () => socket.emit.mock.calls.filter(([event]) => event === 'camera-frames-ack').map(([, payload]) => payload)
    expect(acks()).toEqual([
      { sessionId: 's1', timestamp: 0 },
    ])
    const frameAt = (timestamp: number) => emitSocket('camera-frame', {
      sessionId: 's1',
      kind: 'video',
      key: false,
      timestamp,
    }, bytes())
    frameAt(33_000)
    frameAt(233_000)
    expect(acks()).toHaveLength(1)
    frameAt(266_000)
    frameAt(300_000)
    expect(acks()).toEqual([
      { sessionId: 's1', timestamp: 0 },
      { sessionId: 's1', timestamp: 266_000 },
    ])
  })

  it('uses the relay when the server can not send frames this browser decodes', async () => {
    void service.start('cam1', video)
    await flush()
    find('camera-frames-start')!.fail({ error: 'Could not start Cam: This camera sends HEVC video, which this browser can not decode.' })
    await flush()
    expect(find('camera-start')).toBeDefined()
    expect(find('camera-stop')).toBeUndefined()
    expect(handlers.get('camera-frame')).toEqual([])
    expect(service.framed()).toBe(false)
  })

  it('stops the frames and uses the relay when no picture comes in time', async () => {
    await startFrames()
    emitSocket('camera-frame', KEY(), bytes())
    await flush(7900)
    expect(find('camera-start')).toBeUndefined()
    await flush(200)
    expect(find('camera-stop')?.payload).toEqual({ sessionId: 's1' })
    expect(FakeVideoDecoder.last.state).toBe('closed')
    expect(find('camera-start')).toBeDefined()
    expect(video.srcObject).toBeNull()
  })

  it('uses the relay at once when the decoder fails before the first picture', async () => {
    await startFrames()
    for (let i = 0; i < 3; i++) {
      emitSocket('camera-frame', KEY('s1', i * 1_000_000), bytes())
      FakeVideoDecoder.last.init.error(new Error('unsupported'))
    }
    await flush(100)
    expect(find('camera-stop')?.payload).toEqual({ sessionId: 's1' })
    expect(find('camera-start')).toBeDefined()
  })

  it('asks the server for a keyframe when the decoder fails, and ends the view when it keeps failing', async () => {
    await startFrames()
    emitSocket('camera-frame', KEY(), bytes())
    await showPicture()
    FakeVideoDecoder.last.init.error(new Error('bad data'))
    expect(socket.emit).toHaveBeenCalledWith('camera-frames-keyframe', { sessionId: 's1' })
    for (let i = 1; i < 3; i++) {
      emitSocket('camera-frame', KEY('s1', i * 1_000_000), bytes())
      FakeVideoDecoder.last.init.error(new Error('bad data'))
    }
    expect(service.state()).toEqual({ status: 'error', message: 'This browser could not decode the camera\'s video (bad data).' })
    expect(find('camera-stop')?.payload).toEqual({ sessionId: 's1' })
    expect(handlers.get('camera-frame')).toEqual([])
  })

  it('ends when the server ends the view', async () => {
    await startFrames()
    emitSocket('camera-frame', KEY(), bytes())
    await showPicture()
    emitSocket('camera-ended', { sessionId: 's1', reason: 'the camera stopped streaming' })
    expect(service.state()).toEqual({ status: 'ended', reason: 'the camera stopped streaming' })
    expect(FakeVideoDecoder.last.state).toBe('closed')
    expect(handlers.get('camera-frame')).toEqual([])
  })

  it('stops the view on the server and releases the player when stopped', async () => {
    await startFrames()
    emitSocket('camera-frame', KEY(), bytes())
    await showPicture()
    await service.stop()
    expect(find('camera-stop')?.payload).toEqual({ sessionId: 's1' })
    expect(FakeVideoDecoder.last.state).toBe('closed')
    expect(handlers.get('camera-frame')).toEqual([])
    const emitted = socket.emit.mock.calls.length
    emitSocket('camera-frame', KEY('s1', 9_000_000), bytes())
    await flush(1000)
    expect(socket.emit.mock.calls).toHaveLength(emitted)
  })

  it('lets the sound start from the tap that turns it on', async () => {
    await startFrames({ sessionId: 's1', codec: 'h264', audio: true })
    emitSocket('camera-frame', KEY(), bytes())
    await showPicture()
    expect(service.audio()).toBe(true)
    service.soundOn()
    expect(FakeAudioContext.instances[0].resume).toHaveBeenCalled()
  })

  it('uses WebRTC when it was chosen on this browser', async () => {
    localStorage.setItem('uix-camera-live-path', 'webrtc')
    void service.start('cam1', video)
    await flush()
    expect(find('camera-frames-start')).toBeUndefined()
    expect(find('camera-start')).toBeDefined()
  })

  it('uses WebRTC while the socket runs over HTTP long polling', async () => {
    socket.io.engine.transport.name = 'polling'
    void service.start('cam1', video)
    await flush()
    expect(find('camera-frames-start')).toBeUndefined()
    expect(find('camera-start')).toBeDefined()
  })

  it('uses WebRTC when the browser decodes neither codec', async () => {
    FakeVideoDecoder.supported.clear()
    void service.start('cam1', video)
    await flush()
    expect(find('camera-frames-start')).toBeUndefined()
    expect(find('camera-start')).toBeDefined()
  })

  it('writes the details of a view of frames while debug is on', async () => {
    service.debug = true
    vi.spyOn(console, 'debug').mockImplementation(() => {})
    await startFrames()
    emitSocket('camera-frame', KEY(), bytes())
    await showPicture()
    await flush(2000)
    expect(service.details()).toMatch(/^webcodecs via ui \(camera srtp\) · 1280×720 · avc1\.4d401f · \d+ fps · .* Mbps · 0 skipped · 0 errors$/)
  })
})
