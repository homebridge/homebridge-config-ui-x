import { TestBed } from '@angular/core/testing'
import { Observable, of, throwError } from 'rxjs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CameraStreamService } from '@/app/core/accessories/camera-stream.service'
import { WsService } from '@/app/core/communication/ws.service'

class FakePeerConnection {
  static last: FakePeerConnection
  public iceGatheringState = 'gathering'
  public localDescription: { type: string, sdp: string } | null = null
  public remoteDescription: unknown = null
  public ontrack: ((event: any) => void) | null = null
  public closed = false
  public transceivers: any[] = []
  public sender = {
    replaceTrack: vi.fn(async () => {}),
  }

  private listeners = new Map<string, Array<() => void>>()

  constructor(public config: unknown) {
    FakePeerConnection.last = this
  }

  addTransceiver(kind: string, init: unknown) {
    this.transceivers.push({ kind, init })
    return { sender: this.sender }
  }

  async createOffer() {
    return { type: 'offer', sdp: 'offer-sdp' }
  }

  async setLocalDescription(description: { type: string, sdp: string }) {
    this.localDescription = description
  }

  async setRemoteDescription(description: unknown) {
    this.remoteDescription = description
  }

  addEventListener(type: string, fn: () => void) {
    this.listeners.set(type, [
      ...(this.listeners.get(type) ?? []),
      fn,
    ])
  }

  removeEventListener(type: string, fn: () => void) {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter(f => f !== fn))
  }

  gather(state: string) {
    this.iceGatheringState = state
    this.listeners.get('icegatheringstatechange')?.forEach(fn => fn())
  }

  close() {
    this.closed = true
  }
}

describe('CameraStreamService', () => {
  let service: CameraStreamService
  let video: HTMLVideoElement
  let handlers: Map<string, Array<(payload: any) => void>>
  let pending: Array<{ resource: string, payload: any, respond: (resp: any) => void, fail: (err: any) => void }>

  function request(resource: string, payload: any): Observable<any> {
    return new Observable((observer) => {
      pending.push({
        resource,
        payload,
        respond: (resp) => {
          observer.next(resp)
          observer.complete()
        },
        fail: (err) => {
          observer.error(err)
        },
      })
    })
  }

  function answer(resource: string, resp: any) {
    pending.find(p => p.resource === resource)!.respond(resp)
  }

  function emitSocket(event: string, payload: any) {
    handlers.get(event)?.forEach(fn => fn(payload))
  }

  async function flush() {
    await vi.advanceTimersByTimeAsync(0)
  }

  beforeEach(() => {
    vi.useFakeTimers()
    handlers = new Map()
    pending = []
    video = document.createElement('video')

    vi.stubGlobal('RTCPeerConnection', FakePeerConnection)

    const socket = {
      on: (event: string, fn: (payload: any) => void) => {
        handlers.set(event, [
          ...(handlers.get(event) ?? []),
          fn,
        ])
      },
      off: (event: string, fn: (payload: any) => void) => {
        handlers.set(event, (handlers.get(event) ?? []).filter(f => f !== fn))
      },
      emit: vi.fn(),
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
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('sends the offer only after ICE gathering completes', async () => {
    const started = service.start('camera-1', video)
    await flush()

    expect(pending.length).toBe(0)

    FakePeerConnection.last.gather('complete')
    await flush()

    expect(pending[0].resource).toBe('camera-start')
    expect(pending[0].payload).toEqual({
      uniqueId: 'camera-1',
      offer: 'offer-sdp',
    })
    expect(FakePeerConnection.last.transceivers).toEqual([
      {
        kind: 'video',
        init: { direction: 'recvonly' },
      },
      {
        kind: 'audio',
        init: { direction: 'sendrecv' },
      },
    ])
    expect(FakePeerConnection.last.config).toEqual({ iceServers: [] })

    answer('camera-start', {
      sessionId: 's1',
      answer: 'answer-sdp',
    })
    await started

    expect(FakePeerConnection.last.remoteDescription).toEqual({ type: 'answer', sdp: 'answer-sdp' })
    expect(service.state()).toEqual({ status: 'live' })
  })

  describe('talking through the camera', () => {
    const track = () => ({
      stop: vi.fn(),
      onended: null as (() => void) | null,
    })
    const microphone = (t: ReturnType<typeof track>) => ({
      getTracks: () => [t],
      getAudioTracks: () => [t],
    })

    async function live(talkback: boolean) {
      const started = service.start('camera-1', video)
      await flush()
      FakePeerConnection.last.gather('complete')
      await flush()
      answer('camera-start', { sessionId: 's1', answer: 'a', talkback })
      await started
    }

    it('leaves the microphone alone until the user talks, and releases it after', async () => {
      const t = track()
      const getUserMedia = vi.fn(async () => microphone(t))
      vi.stubGlobal('navigator', {
        mediaDevices: { getUserMedia },
      })
      await live(true)
      expect(service.talkback()).toBe(true)
      expect(getUserMedia).not.toHaveBeenCalled()

      const { sender } = FakePeerConnection.last
      await service.toggleTalk()
      expect(service.talking()).toBe(true)
      expect(sender.replaceTrack).toHaveBeenLastCalledWith(t)

      await service.toggleTalk()
      expect(service.talking()).toBe(false)
      expect(sender.replaceTrack).toHaveBeenLastCalledWith(null)
      expect(t.stop).toHaveBeenCalled()
    })

    it('never opens the microphone for a camera without a speaker', async () => {
      const getUserMedia = vi.fn()
      vi.stubGlobal('navigator', {
        mediaDevices: { getUserMedia },
      })
      await live(false)
      await service.toggleTalk()
      expect(service.talkback()).toBe(false)
      expect(getUserMedia).not.toHaveBeenCalled()
    })

    it('releases the microphone when the view stops while permission is asked, or while talking', async () => {
      const t = track()
      let allow!: (m: unknown) => void
      vi.stubGlobal('navigator', {
        mediaDevices: {
          getUserMedia: () => new Promise(resolve => allow = resolve),
        },
      })
      await live(true)
      const talking = service.toggleTalk()
      void service.stop()
      allow(microphone(t))
      await talking
      expect(t.stop).toHaveBeenCalled()
      expect(service.talking()).toBe(false)
    })

    it('releases the microphone when the server ends the view', async () => {
      const t = track()
      vi.stubGlobal('navigator', {
        mediaDevices: {
          getUserMedia: async () => microphone(t),
        },
      })
      await live(true)
      await service.toggleTalk()
      emitSocket('camera-ended', { sessionId: 's1', reason: 'x' })
      expect(t.stop).toHaveBeenCalled()
      expect(service.talking()).toBe(false)
    })

    it('says why the microphone could not be used', async () => {
      vi.stubGlobal('navigator', {})
      await live(true)
      await service.toggleTalk()
      expect(service.talkProblem()).toBe('insecure')

      for (const [name, problem] of [
        ['NotAllowedError', 'refused'],
        ['NotFoundError', 'missing'],
        ['OverconstrainedError', 'missing'],
        ['NotReadableError', 'failed'],
      ]) {
        vi.stubGlobal('navigator', {
          mediaDevices: {
            getUserMedia: async () => Promise.reject(Object.assign(new Error('no'), { name })),
          },
        })
        await service.toggleTalk()
        expect(service.talkProblem()).toBe(problem)
        expect(service.talking()).toBe(false)
      }
    })
  })

  it('keeps whether the camera has audio and is transcoded from the answer', async () => {
    const started = service.start('camera-1', video)
    await flush()
    FakePeerConnection.last.gather('complete')
    await flush()
    answer('camera-start', {
      sessionId: 's1',
      answer: 'a',
      audio: true,
      transcoded: true,
    })
    await started

    expect(service.audio()).toBe(true)
    expect(service.transcoded()).toBe(true)
  })

  it('stops waiting for ICE gathering after 3 seconds', async () => {
    void service.start('camera-1', video)
    await vi.advanceTimersByTimeAsync(3000)

    expect(pending[0].resource).toBe('camera-start')
  })

  it('plays the remote track in the video element', async () => {
    void service.start('camera-1', video)
    await flush()
    const stream = { id: 'remote' }

    FakePeerConnection.last.ontrack!({
      streams: [stream],
    })

    expect(video.srcObject).toBe(stream)
  })

  it('stop sends camera-stop for the session and closes the connection', async () => {
    const started = service.start('camera-1', video)
    await flush()
    FakePeerConnection.last.gather('complete')
    await flush()
    answer('camera-start', {
      sessionId: 's1',
      answer: 'a',
    })
    await started

    const pc = FakePeerConnection.last
    await service.stop()

    expect(pending.at(-1)!.resource).toBe('camera-stop')
    expect(pending.at(-1)!.payload).toEqual({ sessionId: 's1' })
    expect(pc.closed).toBe(true)
  })

  it('ignores camera-ended for other sessions and ends on its own session', async () => {
    const started = service.start('camera-1', video)
    await flush()
    FakePeerConnection.last.gather('complete')
    await flush()
    answer('camera-start', {
      sessionId: 's1',
      answer: 'a',
    })
    await started

    emitSocket('camera-ended', { sessionId: 'other', reason: 'Nope' })
    expect(service.state()).toEqual({ status: 'live' })
    expect(FakePeerConnection.last.closed).toBe(false)

    emitSocket('camera-ended', { sessionId: 's1', reason: 'Camera went offline' })
    expect(service.state()).toEqual({ status: 'ended', reason: 'Camera went offline' })
    expect(FakePeerConnection.last.closed).toBe(true)
  })

  it('surfaces a camera-start error', async () => {
    const started = service.start('camera-1', video)
    await flush()
    FakePeerConnection.last.gather('complete')
    await flush()
    pending.find(p => p.resource === 'camera-start')!.fail({ error: 'Camera is busy' })
    await started

    expect(service.state()).toEqual({ status: 'error', message: 'Camera is busy' })
    expect(FakePeerConnection.last.closed).toBe(true)
  })

  it('reports unsupported browsers without starting', async () => {
    vi.stubGlobal('RTCPeerConnection', undefined)

    await service.start('camera-1', video)

    expect(service.state()).toEqual({ status: 'unsupported' })
    expect(pending.length).toBe(0)
  })

  it('stops when the page is hidden', async () => {
    const started = service.start('camera-1', video)
    await flush()
    FakePeerConnection.last.gather('complete')
    await flush()
    answer('camera-start', {
      sessionId: 's1',
      answer: 'a',
    })
    await started

    window.dispatchEvent(new Event('pagehide'))

    expect(FakePeerConnection.last.closed).toBe(true)
    expect(pending.at(-1)!.resource).toBe('camera-stop')
  })
})

const OFFER_SDP = [
  'v=0',
  'o=- 1 1 IN IP4 127.0.0.1',
  's=-',
  't=0 0',
  'm=video 9 UDP/TLS/RTP/SAVPF 100',
  'a=mid:0',
  'a=rid:1 send max-width=3840;max-height=2160;max-fps=30;max-br=16000000',
  'm=video 9 UDP/TLS/RTP/SAVPF 101',
  'a=mid:1',
  'a=rid:1 send max-width=1280;max-height=720;max-fps=30;max-br=2000000',
  'm=video 9 UDP/TLS/RTP/SAVPF 102',
  'a=mid:2',
  'a=rid:1 send max-width=640;max-height=360;max-fps=15;max-br=500000',
  'm=audio 9 UDP/TLS/RTP/SAVPF 110',
  'a=mid:3',
  'a=rtpmap:110 opus/48000',
  '',
].join('\r\n')

class DirectPeerConnection {
  static instances: DirectPeerConnection[] = []
  public iceGatheringState = 'complete'
  public iceConnectionState = 'connected'
  public connectionState = 'connected'
  public localDescription: { type: string, sdp: string } | null = null
  public remoteDescription: { type: string, sdp: string } | null = null
  public ontrack: ((event: any) => void) | null = null
  public onconnectionstatechange: (() => void) | null = null
  public closed = false
  public transceivers: Array<{ mid: string, receiver: { track: { kind: string } }, stop: ReturnType<typeof vi.fn> }> = []

  constructor(public config: unknown) {
    DirectPeerConnection.instances.push(this)
  }

  addTransceiver() {}

  async createOffer() {
    return { type: 'offer', sdp: 'offer-sdp' }
  }

  async createAnswer() {
    return { type: 'answer', sdp: 'answer-sdp' }
  }

  async setLocalDescription(description: { type: string, sdp: string }) {
    this.localDescription = description
  }

  async setRemoteDescription(description: { type: string, sdp: string }) {
    this.remoteDescription = description
    this.transceivers = description.sdp.split(/\r?\n(?=m=)/).filter(sec => sec.startsWith('m=')).map(sec => ({
      mid: sec.match(/^a=mid:(\S+)/m)![1],
      receiver: {
        track: {
          kind: sec.slice(2, sec.indexOf(' ')),
        },
      },
      stop: vi.fn(),
    }))
  }

  getTransceivers() {
    return this.transceivers
  }

  async getStats() {
    return new Map()
  }

  addEventListener() {}

  removeEventListener() {}

  close() {
    this.closed = true
  }
}

describe('CameraStreamService direct view', () => {
  let video: HTMLVideoElement
  let calls: Array<{ resource: string, payload: any }>
  let offers: number
  let offerError: unknown
  let width: number
  let debugSpy: ReturnType<typeof vi.spyOn>

  function makeVideo(): HTMLVideoElement {
    const el = document.createElement('video')
    Object.defineProperty(el, 'videoWidth', {
      get: () => width,
    })
    el.play = vi.fn(() => Promise.resolve())
    return el
  }

  function support(mimeTypes: string[]) {
    vi.stubGlobal('RTCRtpReceiver', {
      getCapabilities: () => ({
        codecs: mimeTypes.map(mimeType => ({ mimeType })),
      }),
    })
  }

  function request(resource: string, payload: any): Observable<any> {
    calls.push({ resource, payload })
    switch (resource) {
      case 'camera-direct-offer':
        return offerError
          ? throwError(() => offerError)
          : of({ sessionId: `session-${++offers}`, offer: OFFER_SDP })
      case 'camera-start':
        return of({ sessionId: 'relay-1', answer: 'answer' })
      default:
        return of({})
    }
  }

  function makeService(): CameraStreamService {
    return TestBed.runInInjectionContext(() => new CameraStreamService())
  }

  const resources = () => calls.map(c => c.resource)

  beforeEach(() => {
    vi.useFakeTimers()
    localStorage.clear()
    calls = []
    offers = 0
    offerError = undefined
    width = 0
    DirectPeerConnection.instances = []
    video = makeVideo()
    debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {})
    vi.stubGlobal('RTCPeerConnection', DirectPeerConnection)
    vi.stubGlobal('MediaStream', class {
      addTrack() {}
    })
    support(['video/VP8', 'video/H265'])

    const socket = {
      on: vi.fn(),
      off: vi.fn(),
      emit: vi.fn(),
    }
    TestBed.configureTestingModule({
      providers: [
        {
          provide: WsService,
          useValue: {
            connectToNamespace: vi.fn(() => ({ socket, request })),
          },
        },
      ],
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    debugSpy.mockRestore()
    localStorage.clear()
  })

  it('plays the highest tier straight from the camera', async () => {
    const service = makeService()
    const started = service.start('camera-1', video)
    await vi.advanceTimersByTimeAsync(0)
    width = 1920
    await vi.advanceTimersByTimeAsync(100)
    await started

    expect(resources()).toEqual(['camera-direct-offer', 'camera-direct-answer'])
    expect(calls[0].payload).toEqual({ uniqueId: 'camera-1' })
    expect(calls[1].payload).toEqual({ sessionId: 'session-1', answer: 'answer-sdp' })

    const pc = DirectPeerConnection.instances[0]
    expect(pc.remoteDescription!.sdp).toContain('opus/48000/2')
    const byMid = Object.fromEntries(pc.transceivers.map(t => [t.mid, t.stop]))
    expect(byMid['0']).not.toHaveBeenCalled()
    expect(byMid['1']).toHaveBeenCalled()
    expect(byMid['2']).toHaveBeenCalled()
    expect(byMid['3']).not.toHaveBeenCalled()

    expect(service.state()).toEqual({ status: 'live' })
    expect(service.direct()).toEqual({
      mid: '0',
      width: 3840,
      height: 2160,
      bitrate: 16000000,
      fps: 30,
    })
    expect(service.transcoded()).toBe(false)
    expect(service.audio()).toBe(true)
    expect(resources()).not.toContain('camera-start')

    await service.stop()
  })

  it('steps down to a smaller tier when no picture comes, and remembers it', async () => {
    const service = makeService()
    const started = service.start('camera-1', video)
    await vi.advanceTimersByTimeAsync(6100)

    expect(resources().slice(0, 4)).toEqual([
      'camera-direct-offer',
      'camera-direct-answer',
      'camera-stop',
      'camera-direct-offer',
    ])
    expect(calls[2].payload).toEqual({ sessionId: 'session-1' })
    expect(DirectPeerConnection.instances[0].closed).toBe(true)

    width = 1280
    await vi.advanceTimersByTimeAsync(100)
    await started

    expect(service.state()).toEqual({ status: 'live' })
    expect(service.direct()).toMatchObject({ mid: '1', width: 1280, height: 720 })
    expect(resources()).not.toContain('camera-start')
    expect(JSON.parse(localStorage.getItem('uix-camera-tier-limit')!)).toMatchObject({ width: 3840, height: 2160 })

    // A new view on the same connection starts below the tier that failed
    const next = makeService()
    const nextVideo = makeVideo()
    const nextStarted = next.start('camera-2', nextVideo)
    await vi.advanceTimersByTimeAsync(100)
    await nextStarted

    expect(next.direct()).toMatchObject({ mid: '1', width: 1280, height: 720 })
    expect(calls.filter(c => c.resource === 'camera-direct-offer').length).toBe(3)

    await service.stop()
    await next.stop()
  })

  it('falls back to the relay when the direct offer is refused', async () => {
    offerError = { error: 'No direct stream' }
    const service = makeService()
    await service.start('camera-1', video)

    expect(resources()).toEqual(['camera-direct-offer', 'camera-start'])
    expect(service.state()).toEqual({ status: 'live' })
    expect(service.direct()).toBeUndefined()

    await service.stop()
  })

  it('goes straight to the relay without H265 support', async () => {
    support(['video/VP8', 'video/H264'])
    const service = makeService()
    await service.start('camera-1', video)

    expect(resources()).toEqual(['camera-start'])
    expect(service.state()).toEqual({ status: 'live' })
    expect(service.direct()).toBeUndefined()

    await service.stop()
  })

  it('logs to the console only while debug is on', async () => {
    const service = makeService()
    service.debug = true
    const started = service.start('camera-1', video)
    await vi.advanceTimersByTimeAsync(0)
    width = 1920
    await vi.advanceTimersByTimeAsync(100)
    await started
    await service.stop()

    expect(debugSpy).toHaveBeenCalled()
    for (const call of debugSpy.mock.calls) {
      expect(String(call[0]).startsWith('[camera]')).toBe(true)
    }

    debugSpy.mockClear()
    const quiet = makeService()
    const quietStarted = quiet.start('camera-1', makeVideo())
    await vi.advanceTimersByTimeAsync(100)
    await quietStarted
    await quiet.stop()

    expect(debugSpy).not.toHaveBeenCalled()
  })
})
