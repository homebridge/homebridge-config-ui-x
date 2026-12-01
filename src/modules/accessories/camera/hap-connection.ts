/**
 * A persistent HAP HTTP connection to a bridge, authenticated the way hap-client does: the Homebridge PIN as the
 * Authorization header, in insecure mode. HAP-NodeJS ties a stream session to the connection that set it up, so
 * everything for one stream goes over this one connection.
 */
import http from 'node:http'

import { CameraError } from './errors.js'

const REQUEST_TIMEOUT = 5000
const HAP_STATUS: Record<string, string> = {
  '-70401': 'insufficient privileges',
  '-70402': 'service communication failure',
  '-70403': 'resource busy',
  '-70404': 'read only',
  '-70405': 'write only',
  '-70406': 'notification not supported',
  '-70407': 'out of resources',
  '-70408': 'operation timed out',
  '-70409': 'resource does not exist',
  '-70410': 'invalid value',
  '-70411': 'insufficient authorization',
}
export const HAP_REFUSED = 'the camera\'s Homebridge refused the request: its PIN doesn\'t match, or it isn\'t running in insecure mode (-I)'
const REFUSED = HAP_REFUSED

export interface HapCharacteristicsResponse {
  characteristics?: Array<{ aid: number, iid: number, value?: any, status?: number }>
}

export interface HapConnectionOptions {
  host: string
  port: number
  /** The Authorization header value: the PIN of the bridge */
  pin: string
  name?: string
}

export function hapStatusError(status: number, characteristic: string): Error {
  const raw = `HAP status ${status} (${HAP_STATUS[String(status)] || 'unknown'}) on ${characteristic}`
  return Number(status) === -70401
    ? new CameraError('ENDPOINT_UNREACHABLE', REFUSED, raw)
    : new Error(raw)
}

export class HapConnection {
  public readonly host: string
  public readonly name: string
  private readonly port: number
  private readonly pin: string
  private readonly agent = new http.Agent({ keepAlive: true, maxSockets: 1 })
  protected started = false

  constructor(options: HapConnectionOptions) {
    this.host = options.host
    this.port = options.port
    this.pin = options.pin
    this.name = options.name ?? 'Camera'
  }

  protected request<T = HapCharacteristicsResponse>(method: string, path: string, body?: unknown): Promise<T | null> {
    return new Promise((resolve, reject) => {
      const req = http.request({
        host: this.host,
        port: this.port,
        method,
        path,
        agent: this.agent,
        timeout: REQUEST_TIMEOUT,
        headers: { 'Content-Type': 'application/json', 'Authorization': this.pin },
      }, (res) => {
        let data = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => {
          data += chunk
        })
        res.on('end', () => {
          const status = res.statusCode ?? 0
          if (status === 401 || status === 470) {
            reject(new CameraError('ENDPOINT_UNREACHABLE', REFUSED, `HAP ${method} ${path} returned HTTP ${status}`))
          } else if (status >= 300 && status !== 207) {
            reject(new Error(`HAP ${method} ${path} returned HTTP ${status}`))
          } else {
            try {
              resolve(data
                ? JSON.parse(data)
                : null)
            } catch (e) {
              reject(e)
            }
          }
        })
        res.on('error', reject)
      })
      req.on('timeout', () => req.destroy(new Error(`HAP ${method} ${path} timed out`)))
      req.on('error', reject)
      if (body) {
        req.write(JSON.stringify(body))
      }
      req.end()
    })
  }

  protected async write(aid: number, iid: number, value: string): Promise<void> {
    const response = await this.request('PUT', '/characteristics', {
      characteristics: [
        { aid, iid, value },
      ],
    })
    const failed = response?.characteristics?.find(c => c.status)
    if (failed) {
      throw hapStatusError(failed.status as number, `${aid}.${iid}`)
    }
  }

  protected async read(aid: number, iid: number): Promise<any> {
    const response = await this.request('GET', `/characteristics?id=${aid}.${iid}`)
    const characteristic = response?.characteristics?.[0]
    if (!characteristic) {
      throw new Error(`HAP returned no value for ${aid}.${iid}`)
    }
    if (characteristic.status) {
      throw hapStatusError(characteristic.status, `${aid}.${iid}`)
    }
    return characteristic.value
  }

  /** Tell the camera to end the stream; nothing to do here */
  protected async endStream(): Promise<void> {}

  /**
   * End the stream, if started, and close the connection.
   */
  public async stop(): Promise<void> {
    try {
      if (this.started) {
        this.started = false
        await this.endStream()
      }
    } finally {
      this.agent.destroy()
    }
  }
}
