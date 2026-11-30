/**
 * UDP helpers for the camera's RTP socket.
 *
 * Ported from homebridge-alexa (https://github.com/NorthernMan54/homebridge-alexa, src/lib/camera/udp.js).
 */
import dgram from 'node:dgram'

const RECEIVE_BUFFER_SIZES = [8, 4, 2, 1].map(mb => mb * 1024 * 1024)

export function bindSocket(address: string, port = 0): Promise<dgram.Socket> {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4')
    socket.once('error', reject)
    socket.bind(port, address, () => {
      socket.removeListener('error', reject)
      resolve(socket)
    })
  })
}

/**
 * The local address a host routes back to: the interface that reaches the camera's bridge.
 */
export function localAddressFor(host: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4')
    socket.once('error', (e) => {
      socket.close()
      reject(e)
    })
    socket.connect(9, host, () => {
      const address = socket.address().address
      socket.close()
      resolve(address)
    })
  })
}

/**
 * A camera on the same host writes each keyframe to our socket in one burst, faster than Node reads it; the kernel
 * holds the burst only if the buffer is big enough. Linux grants up to twice net.core.rmem_max without an error, and
 * macOS refuses a size over its limit, so ask for the largest that is accepted. Returns the size granted.
 */
export function growReceiveBuffer(socket: dgram.Socket): number {
  for (const size of RECEIVE_BUFFER_SIZES) {
    try {
      socket.setRecvBufferSize(size)
      break
    } catch { /* over this platform's limit: try smaller */ }
  }
  return socket.getRecvBufferSize()
}
