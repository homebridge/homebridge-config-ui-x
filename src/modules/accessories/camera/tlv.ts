/**
 * TLV8 encoding as HAP uses it for camera characteristics.
 *
 * Ported from homebridge-alexa (https://github.com/NorthernMan54/homebridge-alexa, src/lib/camera/tlv.js),
 * by the same author, and used with the owner's permission.
 */
import { Buffer } from 'node:buffer'

export type TlvValue = Buffer | number | string

/**
 * Encode type/value pairs. A value is a Buffer, a number (one byte) or a string (UTF-8).
 * Values longer than 255 bytes are split into consecutive fragments of the same type.
 */
export function encode(...pairs: Array<number | TlvValue>): Buffer {
  const out: Buffer[] = []
  for (let i = 0; i < pairs.length; i += 2) {
    const type = pairs[i] as number
    let value = pairs[i + 1]
    if (typeof value === 'number') {
      value = Buffer.from([value])
    } else if (typeof value === 'string') {
      value = Buffer.from(value)
    }
    const bytes = value as Buffer
    if (bytes.length === 0) {
      out.push(Buffer.from([type, 0]))
    }
    for (let offset = 0; offset < bytes.length; offset += 255) {
      const chunk = bytes.subarray(offset, offset + 255)
      out.push(Buffer.from([type, chunk.length]), chunk)
    }
  }
  return Buffer.concat(out)
}

/**
 * Decode a TLV8 buffer into { type: Buffer }, joining fragments of the same type.
 */
export function decode(buffer: Buffer): Record<number, Buffer> {
  const result: Record<number, Buffer> = {}
  let last = -1
  for (let i = 0; i + 1 < buffer.length;) {
    const type = buffer[i]
    const length = buffer[i + 1]
    const value = buffer.subarray(i + 2, i + 2 + length)
    result[type] = (type === last && result[type])
      ? Buffer.concat([result[type], value])
      : value
    last = type
    i += 2 + length
  }
  return result
}

/**
 * Decode a TLV8 buffer into an ordered list of [type, Buffer], joining fragments. Unlike decode, keeps
 * repeated types, such as the codec entries of a Supported Audio Stream Configuration, which a
 * zero-length separator (type 0) keeps apart.
 */
export function decodeList(buffer: Buffer): Array<[number, Buffer]> {
  const result: Array<[number, Buffer]> = []
  let last = -1
  let lastLength = 0
  for (let i = 0; i + 1 < buffer.length;) {
    const type = buffer[i]
    const length = buffer[i + 1]
    const value = buffer.subarray(i + 2, i + 2 + length)
    if (type === last && lastLength === 255 && result.length) {
      result[result.length - 1][1] = Buffer.concat([result[result.length - 1][1], value])
    } else if (type !== 0) {
      result.push([type, value])
    }
    last = type
    lastLength = length
    i += 2 + length
  }
  return result
}

export function u16(n: number): Buffer {
  const b = Buffer.alloc(2)
  b.writeUInt16LE(n)
  return b
}

export function u32(n: number): Buffer {
  const b = Buffer.alloc(4)
  b.writeUInt32LE(n >>> 0)
  return b
}

export function f32(n: number): Buffer {
  const b = Buffer.alloc(4)
  b.writeFloatLE(n)
  return b
}
