import type { FakeSocket } from '@/testing'

import { TestBed } from '@angular/core/testing'
import { firstValueFrom } from 'rxjs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { SOCKET_FACTORY } from '@/app/core/communication/socket.factory'
import { WsService } from '@/app/core/communication/ws.service'
import { environment } from '@/environments/environment'
import { fakeSocket, makeAuth } from '@/testing'
import { provideFakes } from '@/testing/providers'

/**
 * ⚠️ No `vi.mock('socket.io-client')` here. The unit-test builder compiles the
 * app through its build target, so socket.io is bundled into the service and a
 * module mock never reaches it - the service would quietly open a real socket.
 * The factory token is the seam that survives bundling.
 */
const io = vi.fn()

describe('WsService', () => {
  let service: WsService
  let auth: ReturnType<typeof makeAuth>
  let sockets: FakeSocket[]

  beforeEach(() => {
    sockets = []
    vi.mocked(io).mockReset()
    vi.mocked(io).mockImplementation(() => {
      const socket = fakeSocket(false)
      sockets.push(socket)
      return socket as any
    })

    auth = makeAuth()
    TestBed.configureTestingModule({
      providers: [
        provideFakes({ auth }),
        { provide: SOCKET_FACTORY, useValue: io },
      ],
    })
    service = TestBed.inject(WsService)
  })

  /**
   * The server closes a socket when the account's sessions end (log out of all devices, a new password). socket.io
   * does not reconnect a socket the server closed, so a wall tablet set to never sign out would sit on stale data.
   */
  describe('when the server closes the connection', () => {
    const settle = async () => {
      for (let tick = 0; tick < 5; tick += 1) {
        await Promise.resolve()
      }
    }

    it('checks the session, and connects again when it still stands', async () => {
      service.connectToNamespace('status')
      const socket = sockets[0]

      socket.fire('disconnect', 'io server disconnect')
      await settle()

      expect(auth.verifySessionAfterDisconnect).toHaveBeenCalledTimes(1)
      expect((socket as any).connect).toHaveBeenCalledTimes(1)
    })

    it('stays closed when the session has ended, as the browser is signed out', async () => {
      vi.mocked(auth.verifySessionAfterDisconnect).mockResolvedValue(false)
      service.connectToNamespace('status')
      const socket = sockets[0]

      socket.fire('disconnect', 'io server disconnect')
      await settle()

      expect((socket as any).connect).not.toHaveBeenCalled()
    })

    it('leaves a dropped connection to socket.io, which reconnects it by itself', async () => {
      service.connectToNamespace('status')
      const socket = sockets[0]

      socket.fire('disconnect', 'transport close')
      socket.fire('disconnect', 'io client disconnect')
      await settle()

      expect(auth.verifySessionAfterDisconnect).not.toHaveBeenCalled()
      expect((socket as any).connect).not.toHaveBeenCalled()
    })
  })

  describe('connecting', () => {
    it('opens the namespace with the app reconnection settings', () => {
      service.connectToNamespace('status')

      expect(io).toHaveBeenCalledTimes(1)
      const [url, options] = vi.mocked(io).mock.calls[0]
      expect(url).toBe(`${environment.api.socket}/status`)
      expect(options).toMatchObject({ reconnectionAttempts: 10, reconnectionDelayMax: 30000 })
    })

    it('starts the tries again when socket.io gives up on a shared socket', () => {
      service.connectToNamespace('status')

      sockets[0].fireManager('reconnect_failed')

      expect(sockets[0].connect).toHaveBeenCalledTimes(1)
    })

    it('does not bring back a socket of its own that the caller has ended', () => {
      const owned = service.connectToOwnedNamespace('log')
      sockets[0].fireManager('reconnect_failed')
      expect(sockets[0].connect).toHaveBeenCalledTimes(1)

      owned.end()
      sockets[0].fireManager('reconnect_failed')

      expect(sockets[0].connect).toHaveBeenCalledTimes(1)
    })

    it('connects on the path under the web root, which is all a reverse proxy may pass on', () => {
      const original = environment.api.socketPath
      try {
        environment.api.socketPath = '/homebridge/socket.io'

        service.connectToNamespace('status')

        expect(vi.mocked(io).mock.calls[0][1]).toMatchObject({ path: '/homebridge/socket.io' })
      } finally {
        environment.api.socketPath = original
      }
    })

    it('sends the token that is current at each handshake', () => {
      service.connectToNamespace('status')
      const { auth: authCallback } = vi.mocked(io).mock.calls[0][1] as any

      // socket.io calls this again on every reconnect. A plain object would
      // freeze whatever the token was when the socket was built - which during
      // bootstrap is null, and the server then rejects every retry
      const first = vi.fn()
      authCallback(first)
      expect(first).toHaveBeenCalledWith({ token: 'test-access-token' })

      auth.token = 'rotated-token'
      const second = vi.fn()
      authCallback(second)
      expect(second).toHaveBeenCalledWith({ token: 'rotated-token' })
    })
  })

  describe('caching a namespace', () => {
    it('returns the same namespace and does not open a second socket', () => {
      const first = service.connectToNamespace('status')
      const second = service.connectToNamespace('status')

      expect(second).toBe(first)
      expect(io).toHaveBeenCalledTimes(1)
    })

    it('registers the connect handler only once', () => {
      service.connectToNamespace('status')
      service.connectToNamespace('status')

      // Re-binding on a cache hit stacks a listener per call and eventually
      // trips MaxListenersExceededWarning, and doubles the emit on reconnect
      expect(sockets[0].handlers('connect')).toHaveLength(1)
    })

    it('opens a separate socket per namespace', () => {
      const status = service.connectToNamespace('status')
      const child = service.connectToNamespace('child-bridges')

      expect(child).not.toBe(status)
      expect(io).toHaveBeenCalledTimes(2)
    })

    it('replays the connection to a subscriber that arrives late', async () => {
      const namespace = service.connectToNamespace('status')

      sockets[0].fire('connect')

      // `connected` is a ReplaySubject(1) so a caller that subscribes after
      // the socket is already up still fires. This is what lets callers skip
      // an `if (socket.connected)` fallback, which would double-emit (#2806)
      await expect(firstValueFrom(namespace.connected!)).resolves.toBeUndefined()
    })
  })

  describe('getExistingNamespace', () => {
    it('returns nothing until the namespace has been opened', () => {
      expect(service.getExistingNamespace('status')).toBeUndefined()
    })

    it('returns the open namespace without opening another socket', () => {
      const opened = service.connectToNamespace('status')

      expect(service.getExistingNamespace('status')).toBe(opened)
      expect(io).toHaveBeenCalledTimes(1)
    })
  })

  describe('request', () => {
    it('emits the acknowledgement and completes', async () => {
      const namespace = service.connectToNamespace('status')
      sockets[0].respondTo('get-server-uptime-info', {
        time: { uptime: 42 },
      })

      await expect(firstValueFrom(namespace.request('get-server-uptime-info'))).resolves.toEqual({
        time: { uptime: 42 },
      })
      expect(sockets[0].payloadsFor('get-server-uptime-info')).toEqual([undefined])
    })

    it('sends the payload with the request', async () => {
      const namespace = service.connectToNamespace('status')
      sockets[0].respondTo('get-server-network-info', {})

      await firstValueFrom(namespace.request('get-server-network-info', {
        netInterfaces: ['eth0'],
      }))

      expect(sockets[0].payloadsFor('get-server-network-info')).toEqual([
        {
          netInterfaces: ['eth0'],
        },
      ])
    })

    it('fails when the server acknowledges with an error', async () => {
      const namespace = service.connectToNamespace('status')
      sockets[0].respondTo('restart-child-bridge', { error: 'Bridge not found' })

      await expect(firstValueFrom(namespace.request('restart-child-bridge', 'AA:BB'))).rejects.toEqual({ error: 'Bridge not found' })
    })

    it('treats a null acknowledgement as an empty result', async () => {
      const namespace = service.connectToNamespace('status')
      sockets[0].respondTo('get-dashboard-init', null)

      // typeof null is 'object', so without the null guard this throws inside
      // the acknowledgement callback rather than resolving
      await expect(firstValueFrom(namespace.request('get-dashboard-init'))).resolves.toBeNull()
    })
  })

  describe('end', () => {
    it('tells the server to end the session but leaves the listeners and the socket alone', () => {
      const namespace = service.connectToNamespace('status')

      namespace.end!()

      expect(sockets[0].emitted.at(-1)?.event).toBe('end')
      // The namespace is shared - status feeds the dashboard and every widget -
      // so wiping listeners or closing the socket when one consumer closes
      // would silence the rest.
      expect(sockets[0].removeAllListeners).not.toHaveBeenCalled()
      expect(sockets[0].disconnect).not.toHaveBeenCalled()
    })
  })

  describe('a connection of the caller\'s own', () => {
    it('opens a socket of its own on every call, with the same settings, and never caches it', () => {
      const first = service.connectToOwnedNamespace('log')
      const second = service.connectToOwnedNamespace('log')

      expect(second).not.toBe(first)
      expect(io).toHaveBeenCalledTimes(2)
      expect(vi.mocked(io).mock.calls.map(([url]) => url)).toEqual([
        `${environment.api.socket}/log`,
        `${environment.api.socket}/log`,
      ])
      expect(vi.mocked(io).mock.calls[1][1]).toMatchObject({ reconnectionAttempts: 10, reconnectionDelayMax: 30000 })
      expect(service.getExistingNamespace('log')).toBeUndefined()
    })

    it('leaves a shared connection to the same namespace alone', () => {
      const shared = service.connectToNamespace('log')

      const own = service.connectToOwnedNamespace('log')

      expect(own.socket).not.toBe(shared.socket)
      expect(service.connectToNamespace('log')).toBe(shared)
    })

    it('replays the connection to a subscriber that arrives late', async () => {
      const namespace = service.connectToOwnedNamespace('log')

      sockets[0].fire('connect')

      await expect(firstValueFrom(namespace.connected)).resolves.toBeUndefined()
    })

    it('ends by disconnecting its socket, which the server reads as the end, and sends no end of its own', () => {
      const namespace = service.connectToOwnedNamespace('log')

      namespace.end()

      expect(sockets[0].disconnect).toHaveBeenCalledOnce()
      expect(sockets[0].payloadsFor('end')).toEqual([])
    })
  })
})
