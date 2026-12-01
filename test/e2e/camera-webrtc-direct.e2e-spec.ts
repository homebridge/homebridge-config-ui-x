import type { AddressInfo } from 'node:net'

import { Buffer } from 'node:buffer'
import http from 'node:http'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import * as tlv from '../../src/modules/accessories/camera/tlv.js'
import { DirectWebRTCSession } from '../../src/modules/accessories/camera/webrtc-direct.js'

const IIDS = {
  aid: 24,
  solicit: 138,
  answer: 139,
  control: 140,
}
const SESSION = Buffer.alloc(16, 7)
const SDP = 'v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 99\r\n'

describe('directWebRTCSession against a fake iOS 27 bridge', () => {
  let server: http.Server
  let port: number
  let sockets: Set<unknown>
  let writes: Array<{ iid: number, value: Record<number, Buffer>, r: boolean }>
  let solicitStatus: number
  let answerStatus: number
  let sframe: boolean

  beforeEach(async () => {
    sockets = new Set()
    writes = []
    solicitStatus = 0
    answerStatus = 0
    sframe = false
    server = http.createServer((req, res) => {
      sockets.add(req.socket)
      let body = ''
      req.on('data', c => body += c)
      req.on('end', () => {
        res.setHeader('Content-Type', 'application/hap+json')
        if (req.method !== 'PUT') {
          res.statusCode = 404
          res.end()
          return
        }
        const c = JSON.parse(body).characteristics[0]
        const raw = Buffer.from(c.value, 'base64')
        writes.push({
          iid: c.iid,
          value: tlv.decode(raw),
          r: c.r === true,
        })
        let answer: Buffer
        if (c.iid === IIDS.solicit) {
          answer = sframe
            ? tlv.encode(1, SESSION, 2, SDP, 4, solicitStatus, 5, Buffer.from([1, 2, 3]))
            : tlv.encode(1, SESSION, 2, SDP, 4, solicitStatus)
        } else if (c.iid === IIDS.answer) {
          answer = tlv.encode(1, SESSION, 2, answerStatus)
        } else if (c.iid === IIDS.control) {
          answer = tlv.encode(1, SESSION, 2, 0)
        } else {
          res.statusCode = 400
          res.end()
          return
        }
        res.statusCode = 207
        res.end(JSON.stringify({
          characteristics: [
            {
              aid: 24,
              iid: c.iid,
              value: answer.toString('base64'),
            },
          ],
        }))
      })
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as AddressInfo).port
  })

  afterEach(async () => {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
  })

  const session = () => new DirectWebRTCSession({
    host: '127.0.0.1',
    port,
    pin: '031-45-154',
    webrtc: IIDS,
  })

  it('offers, answers and ends the stream on one connection', async () => {
    const s = session()

    expect(await s.offer()).toBe(SDP)
    expect(writes[0].iid).toBe(138)
    expect(writes[0].r).toBe(true)
    expect(writes[0].value).toEqual({})

    await s.answer('v=0\r\nanswer\r\n')
    expect(writes[1].iid).toBe(139)
    expect(writes[1].r).toBe(true)
    expect(writes[1].value[1]).toEqual(SESSION)
    expect(writes[1].value[2].toString()).toBe('v=0\r\nanswer\r\n')

    await s.stop()
    expect(writes[2].iid).toBe(140)
    expect(writes[2].r).toBe(true)
    expect(writes[2].value[1]).toEqual(SESSION)
    expect(writes[2].value[2][0]).toBe(1)
    expect(sockets.size).toBe(1)
  })

  it('rejects an offer that carries an SFrame key, and still ends the session', async () => {
    sframe = true
    const s = session()

    const error = await s.offer().catch(e => e)

    expect(error.raw).toContain('SFrame')
    await s.stop()
    expect(writes.at(-1)?.iid).toBe(140)
    expect(writes.at(-1)?.value[2][0]).toBe(1)
  })

  it('reports privacy mode as busy when soliciting an offer', async () => {
    solicitStatus = 1
    const error = await session().offer().catch(e => e)

    expect(error.type).toBe('ENDPOINT_BUSY')
  })

  it('reports a busy camera when providing the answer', async () => {
    answerStatus = 2
    const s = session()
    await s.offer()

    const error = await s.answer(SDP).catch(e => e)

    expect(error.type).toBe('ENDPOINT_BUSY')
    await s.stop()
  })

  it('writes nothing when stopped before an offer', async () => {
    await session().stop()

    expect(writes).toEqual([])
  })
})
