/**
 * Ported from homebridge-alexa (https://github.com/NorthernMan54/homebridge-alexa, src/lib/camera/errors.js).
 *
 * An error whose message is fit to show the person watching. `raw`, when there is one, is what HAP-NodeJS or the
 * network actually said, and is only for the log.
 */
export type CameraErrorType = 'ENDPOINT_BUSY' | 'ENDPOINT_UNREACHABLE' | 'INVALID_DIRECTIVE'

export class CameraError extends Error {
  constructor(public readonly type: CameraErrorType, message: string, public readonly raw?: string) {
    super(message)
    this.name = 'CameraError'
  }
}
