import type { Socket } from 'socket.io-client'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { retryWhileShown } from '@/app/core/communication/socket-retry'
import { fakeSocket } from '@/testing'

describe('retryWhileShown', () => {
  let socket: ReturnType<typeof fakeSocket>
  let shown: boolean

  function show(value: boolean): void {
    shown = value
    document.dispatchEvent(new Event('visibilitychange'))
  }

  beforeEach(() => {
    shown = true
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (shown ? 'visible' : 'hidden'),
    })
    socket = fakeSocket(false)
  })

  afterEach(() => {
    // Back to the value of the prototype
    delete (document as any).visibilityState
  })

  it('starts the tries again when socket.io gives up in a tab that is shown', () => {
    // Regression: after 10 failed tries (about 3 minutes) the page stayed dead until it was reloaded
    retryWhileShown(socket as unknown as Socket)

    socket.fireManager('reconnect_failed')
    socket.fireManager('reconnect_failed')

    expect(socket.connect).toHaveBeenCalledTimes(2)
  })

  it('waits in a hidden tab, and starts the tries again when the tab is shown', () => {
    retryWhileShown(socket as unknown as Socket)
    shown = false

    socket.fireManager('reconnect_failed')
    expect(socket.connect).not.toHaveBeenCalled()

    show(true)
    expect(socket.connect).toHaveBeenCalledTimes(1)

    // Only once for each time socket.io gives up
    show(false)
    show(true)
    expect(socket.connect).toHaveBeenCalledTimes(1)
  })

  it('leaves a socket closed that its owner has disconnected', () => {
    retryWhileShown(socket as unknown as Socket)
    shown = false
    socket.fireManager('reconnect_failed')

    socket.disconnect()
    show(true)
    socket.fireManager('reconnect_failed')

    expect(socket.connect).not.toHaveBeenCalled()
  })

  it('stops listening when told to', () => {
    const stop = retryWhileShown(socket as unknown as Socket)
    shown = false
    socket.fireManager('reconnect_failed')

    stop()
    show(true)
    socket.fireManager('reconnect_failed')

    expect(socket.connect).not.toHaveBeenCalled()
  })
})
