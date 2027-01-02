import type { Socket } from 'socket.io-client'

/**
 * Keep a socket trying to reconnect for as long as its tab is shown.
 *
 * socket.io stops for good after `reconnectionAttempts` failed tries (10 in this app, about 3 minutes), and the
 * page is then dead until it is reloaded: no status, no logs, a restart page that waits for ever, a kiosk tablet
 * that never comes back when the server took a while to restart. The limit is there so a tab nobody is looking at
 * does not keep asking a server that is gone, so it is kept for a hidden tab only: a tab that is shown starts its
 * tries again, and a hidden one does so when it is next shown.
 *
 * @param socket - the socket to keep trying
 * @param doc - the document of the tab
 * @returns a function that stops this, for the owner of a socket to call when it disconnects the socket
 */
export function retryWhileShown(socket: Socket, doc: Document = document): () => void {
  const retry = (): void => {
    doc.removeEventListener('visibilitychange', retry)
    // `active` is false once the owner has called disconnect(): that socket must stay closed
    if (!socket.active) {
      return
    }
    if (doc.visibilityState === 'hidden') {
      doc.addEventListener('visibilitychange', retry)
      return
    }
    // A no-op on a socket that is connected again, or whose manager another socket has already started again
    socket.connect()
  }

  socket.io.on('reconnect_failed', retry)

  return () => {
    socket.io.off('reconnect_failed', retry)
    doc.removeEventListener('visibilitychange', retry)
  }
}
