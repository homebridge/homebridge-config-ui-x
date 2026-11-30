import { TestBed } from '@angular/core/testing'
import { Observable } from 'rxjs'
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
  private listeners = new Map<string, Array<() => void>>()

  constructor(public config: unknown) {
    FakePeerConnection.last = this
  }

  addTransceiver(kind: string, init: unknown) {
    this.transceivers.push({ kind, init })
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
        init: { direction: 'recvonly' },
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
