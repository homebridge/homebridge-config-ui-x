/**
 * The part of werift the camera bridge uses.
 *
 * werift 0.28.0 ships declaration files that do not compile (they name types that are missing from the package), and
 * this project does not skip checking declaration files. So the package is loaded by a name the compiler can not
 * follow (see `loadWerift`) and typed here, for only what the bridge calls. Replace this with the package's own
 * types when a werift release fixes its declarations.
 */
import type { Buffer } from 'node:buffer'

export interface WeriftEvent<T extends any[]> {
  subscribe: (listener: (...args: T) => void) => { unSubscribe: () => void }
}

export interface RtpPacket {
  header: { sequenceNumber: number, payloadType: number }
  payload: Buffer
}

export interface MediaStreamTrack {
  writeRtp: (packet: RtpPacket | Buffer) => void
  codec?: { payloadType: number }
  stop: () => void
}

export interface RtpTransceiver {
  kind: string
  codecs?: Array<{ payloadType: number, mimeType?: string }>
  sender: {
    codec?: { payloadType: number }
    replaceTrack: (track: MediaStreamTrack | null) => Promise<void>
    onPictureLossIndication: WeriftEvent<[]>
    onFullIntraRequest: WeriftEvent<[unknown]>
  }
  setDirection: (direction: 'sendonly' | 'recvonly' | 'sendrecv' | 'inactive') => void
}

export interface RTCPeerConnection {
  connectionStateChange: WeriftEvent<[string]>
  localDescription?: { sdp: string }
  setRemoteDescription: (description: { type: 'offer' | 'answer', sdp: string }) => Promise<unknown>
  setLocalDescription: (description: unknown) => Promise<unknown>
  createAnswer: () => Promise<unknown>
  getTransceivers: () => RtpTransceiver[]
  close: () => Promise<void>
}

export interface SrtpKeys {
  localMasterKey: Buffer
  localMasterSalt: Buffer
  remoteMasterKey: Buffer
  remoteMasterSalt: Buffer
}

export interface SrtpSession {
  decrypt: (buf: Buffer) => Buffer
}

export interface SrtcpSession {
  encrypt: (buf: Buffer) => Buffer
}

export interface RtcpReceiverInfo {
  readonly kind?: 'RtcpReceiverInfo'
}

export interface Werift {
  RtcpPayloadSpecificFeedback: new (props: { feedback: unknown }) => { serialize: () => Buffer }
  PictureLossIndication: new (props: { senderSsrc: number, mediaSsrc: number }) => unknown
  FullIntraRequest: new (props: { senderSsrc: number, mediaSsrc: number, fir: Array<{ ssrc: number, sequenceNumber: number }> }) => unknown
  RTCPeerConnection: new (config?: Record<string, unknown>) => RTCPeerConnection
  RTCRtpCodecParameters: new (props: { mimeType: string, clockRate: number, channels?: number, rtcpFeedback?: Array<{ type: string, parameter?: string }>, parameters?: string }) => unknown
  MediaStreamTrack: new (props: { kind: 'audio' | 'video' }) => MediaStreamTrack
  RtpPacket: { deSerialize: (buf: Buffer) => RtpPacket }
  isRtcp: (buf: Buffer) => boolean
  SrtpSession: new (props: { keys: SrtpKeys, profile: number }) => SrtpSession
  SrtcpSession: new (props: { keys: SrtpKeys, profile: number }) => SrtcpSession
  RtcpReceiverInfo: new (props: { ssrc: number, fractionLost: number, packetsLost: number, highestSequence: number, jitter: number, lsr: number, dlsr: number }) => RtcpReceiverInfo
  RtcpRrPacket: new (props: { ssrc: number, reports: RtcpReceiverInfo[] }) => { serialize: () => Buffer }
}
