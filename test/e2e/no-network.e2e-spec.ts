import { createServer } from 'node:http'
import net from 'node:net'

import axios from 'axios'
import { describe, expect, it } from 'vitest'

/**
 * The guard in test/no-network.setup.ts, which vitest.config.js loads for every spec.
 */
describe('the network in tests', () => {
  it('refuses a plain connection to another machine', async () => {
    const connected = new Promise((resolve, reject) => {
      const socket = net.connect({ host: 'registry.npmjs.org', port: 443 })
      socket.on('connect', resolve)
      socket.on('error', reject)
    })

    await expect(connected).rejects.toThrow('the tests must not use the network')
  })

  it('refuses an https request to another machine, as the plugin service would make it', async () => {
    await expect(axios.get('https://registry.npmjs.org/homebridge')).rejects.toMatchObject({ code: 'ECONNREFUSED' })
  })

  it('refuses an address on the local network, where a real homebridge may be', async () => {
    await expect(axios.get('http://192.168.1.10:51826/accessories')).rejects.toMatchObject({ code: 'ECONNREFUSED' })
  })

  it('still reaches a server on this machine', async () => {
    const server = createServer((_req, res) => res.end('ok'))
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address() as net.AddressInfo

    try {
      expect((await axios.get(`http://127.0.0.1:${port}/`)).data).toBe('ok')
      expect((await axios.get(`http://localhost:${port}/`)).data).toBe('ok')
    } finally {
      server.close()
    }
  })
})
