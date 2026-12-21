import type { CameraBridge, CameraCapacity, CameraIids, CameraStreamLike, ConnectionState, FrameBridgeStats, MediaFrame, TierCameraIids, VideoCodecName, WebRTCCameraIids } from '@homebridge/camera-utils/webrtc'
/**
 * Tracks the live camera views: each one pairs a HAP camera stream with a media bridge that serves a browser.
 *
 * Ported from homebridge-alexa (https://github.com/NorthernMan54/homebridge-alexa, src/lib/camera/sessions.js),
 * by the same author, and used with the owner's permission.
 *
 * A view is played one of three ways: relayed over WebRTC (start), straight from an iOS 27 camera (startDirect), or as
 * whole frames sent over the socket for the browser to decode with WebCodecs (startFrames).
 *
 * Every line about a view starts `[camera] <camera name> (<session id, 8 characters>)`, so one view can be followed
 * through a log. Nothing logged here carries keys, salts, PINs, or SDP.
 */

import crypto from 'node:crypto'
import os from 'node:os'

import { CameraError, canConvertVideo, capacityFor, DirectWebRTCSession, findFfmpeg, findVideoEncoder, FrameBridge, HapCameraStream, isOverloaded, MEDIA_TIMEOUT, TierCameraStream, WebRTCBridge } from '@homebridge/camera-utils/webrtc'
import { Inject, Injectable } from '@nestjs/common'
import { WsException } from '@nestjs/websockets'

import { ConfigService } from '../../../core/config/config.service.js'
import { Logger } from '../../../core/logger/logger.service.js'
import { AccessoriesService } from '../accessories.service.js'

export const MAX_SESSIONS = 4
/** Starting a stream, from the offer to the answer: the HAP exchange plus the ICE gathering */
const ANSWER_TIMEOUT = 15_000
/** An answered session whose WebRTC connection never comes up is torn down */
const CONNECT_TIMEOUT = 30_000
/** A WebRTC connection that stays disconnected this long is gone */
const DISCONNECT_GRACE = 15_000
const MAX_OFFER_LENGTH = 100_000
const MAX_UNIQUE_ID_LENGTH = 512
/** How long a bridge that sealed its offer with SFrame is not asked for a direct stream again */
const SEALED_BRIDGE_MS = 10 * 60_000
/** At most one failure warning per camera in this time; more are debug */
const WARN_GAP_MS = 10_000
/**
 * How far, in microseconds of media, the frames sent may run ahead of the last one the browser says it has. Past it
 * the socket is backed up, and video is dropped up to the next keyframe rather than queued behind the rest.
 */
export const MAX_FRAMES_AHEAD_US = 1_500_000
const VIDEO_CODECS: readonly VideoCodecName[] = ['h264', 'h265']

/** What an owner (a socket) needs to be: something the end of a stream can be reported to */
export interface CameraSessionOwner {
  emit: (event: string, ...args: any[]) => unknown
}

export interface StreamStopper extends CameraStreamLike {
  stop: () => Promise<void>
}

/** A view sent as whole frames: the bridge, and how far the browser has caught up */
export interface CameraFrameBridge {
  /** Start the camera; frames follow through onFrame. Resolves with the video codec and whether there is sound. */
  start: () => Promise<{ codec: VideoCodecName, audio: boolean }>
  /** The browser's decoder failed: drop to the next keyframe, and ask the camera for one */
  keyframeNeeded: () => void
  /** 'connected' at the first keyframe sent, 'stalled' when the video stops */
  onConnectionState: (listener: (state: ConnectionState) => void) => void
  readonly step?: string
  readonly stats?: FrameBridgeStats
  close: () => Promise<void>
}

interface FrameView {
  bridge?: CameraFrameBridge
  /** The time of the first frame sent and of the latest, in microseconds of media */
  first?: number
  sent: number
  /** The time of the latest frame the browser says it has */
  acked?: number
  /** What stopped the video, and why, when the bridge says */
  stall?: { what: string, why: string }
}

interface CameraSession {
  sessionId: string
  owner: CameraSessionOwner
  uniqueId: string
  name: string
  ended: boolean
  startedAt: number
  stream?: Pick<StreamStopper, 'stop'>
  bridge?: CameraBridge
  connected: boolean
  timer?: ReturnType<typeof setTimeout>
  /** A view the browser plays straight from the camera; only its signalling runs here */
  direct?: DirectWebRTCSession
  /** A view sent as whole frames over the owner's socket */
  frames?: FrameView
}

export interface CameraTarget {
  host: string
  port: number
  pin: string
  name: string
  /** A classic camera's stream ids, or an iOS 27 camera's accessory, whose ids the stream reads itself */
  camera: CameraIids | TierCameraIids
  /** An iOS 27 camera's WebRTC stream service, for a view straight from the camera */
  webrtc?: WebRTCCameraIids
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new CameraError('ENDPOINT_UNREACHABLE', message, `no answer within ${ms} ms`)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/** The reason for a failure, as far as it can be shown: the message, and what the camera or network said */
function describeError(e: unknown): string {
  if (e instanceof CameraError) {
    return e.raw
      ? `${e.message} (${e.raw})`
      : e.message
  }
  return (e as Error)?.message || String(e)
}

@Injectable()
export class CameraStreamsService {
  /** Replaceable, for tests */
  public createStream = (target: CameraTarget): StreamStopper => 'form' in target.camera
    ? new TierCameraStream({ ...target, camera: target.camera })
    : new HapCameraStream({ ...target, camera: target.camera })

  public createDirect = (target: CameraTarget & { webrtc: WebRTCCameraIids }): DirectWebRTCSession => new DirectWebRTCSession({
    host: target.host,
    port: target.port,
    pin: target.pin,
    name: target.name,
    webrtc: target.webrtc,
  })

  public createBridge = (context: { sessionId: string, stream: StreamStopper, hevcAllowed?: boolean }): CameraBridge => {
    const tag = `[camera] ${context.stream.name} (${context.sessionId.slice(0, 8)})`
    return new WebRTCBridge({
      ...context,
      debug: message => this.logger.debug(`${tag} ${message}`),
      warn: message => this.logger.warn(`${tag} ${message}`),
    })
  }

  public createFrameBridge = (context: {
    sessionId: string
    stream: StreamStopper
    decodes: VideoCodecName[]
    onFrame: (frame: MediaFrame) => void
    congested: () => boolean
    onStall: (what: string, why: string) => void
  }): CameraFrameBridge => {
    const tag = `[camera] ${context.stream.name} (${context.sessionId.slice(0, 8)})`
    return new FrameBridge({
      ...context,
      debug: message => this.logger.debug(`${tag} ${message}`),
      warn: message => this.logger.warn(`${tag} ${message}`),
    })
  }

  /** Reads what this machine can take. Replaceable, for tests. */
  public readCapacity = async (): Promise<CameraCapacity> => {
    const info = await findFfmpeg().catch(() => null)
    const convertible = canConvertVideo(info)
    const hardwareEncoder = convertible && info
      ? await findVideoEncoder(info).then(encoder => encoder.hardware).catch(() => false)
      : false
    return capacityFor({
      cores: os.cpus().length,
      totalMemory: os.totalmem(),
      hardwareEncoder,
      convertible,
    })
  }

  private capacityOnce?: Promise<CameraCapacity>

  public maxSessions = MAX_SESSIONS
  public answerTimeout = ANSWER_TIMEOUT
  public connectTimeout = CONNECT_TIMEOUT
  public disconnectGrace = DISCONNECT_GRACE
  private readonly sessions = new Map<string, CameraSession>()
  private readonly warnedAt = new Map<string, number>()
  /** Bridges whose last direct offer came sealed with SFrame, by host:port, with the time */
  private readonly sealedBridges = new Map<string, number>()

  constructor(
    @Inject(ConfigService) private readonly configService: ConfigService,
    @Inject(Logger) private readonly logger: Logger,
    @Inject(AccessoriesService) private readonly accessoriesService: AccessoriesService,
  ) {}

  /** What this machine can take, read once and logged at debug */
  public capacity(): Promise<CameraCapacity> {
    this.capacityOnce ??= this.readCapacity().then((c) => {
      this.logger.debug(`[camera] capacity: ${c.cores} cores, ${c.memoryGb} GB, hw encoder: ${c.hardwareEncoder ? 'yes' : 'no'}, max live streams: ${c.maxStreams}, hevc conversion: ${c.hevcAllowed ? 'allowed' : 'not allowed'}`)
      return c
    })
    return this.capacityOnce
  }

  /** The number of views running */
  public get activeCount(): number {
    return this.sessions.size
  }

  /**
   * Start a view of a camera for an owner.
   * Resolves with the id of the session, the SDP answer, and whether audio and converted (HEVC) video are on it; throws a WsException whose message can be shown.
   */
  public async start(owner: CameraSessionOwner, payload: { uniqueId?: unknown, offer?: unknown }): Promise<{ sessionId: string, answer: string, audio: boolean, transcoded: boolean }> {
    // A refusal for a fault (the setup is wrong) is a warning; a setting or a normal limit is debug
    const refuse = (message: string, fault = false): WsException => {
      const line = `[camera] start refused: ${message}`
      if (fault) {
        this.logger.warn(line)
      } else {
        this.logger.debug(line)
      }
      return new WsException(message)
    }
    const uniqueId = this.checkCanStart(owner, payload?.uniqueId, refuse)
    const offer = payload?.offer
    if (typeof offer !== 'string' || !offer || offer.length > MAX_OFFER_LENGTH || !offer.startsWith('v=0') || !offer.includes('m=video')) {
      throw refuse('A WebRTC offer with a video section is required.')
    }
    if (isOverloaded()) {
      throw refuse('This machine is busy right now, so it cannot start a live view. Try again in a minute.')
    }
    const capacity = await this.capacity()
    // Again after the wait, so a start that raced this one is counted
    this.checkCanStart(owner, uniqueId, refuse)
    // Only relayed views cost this machine anything
    const relayed = [
      ...this.sessions.values(),
    ].filter(x => !x.direct).length
    if (relayed >= capacity.maxStreams) {
      throw refuse(`This machine is already showing the most live streams it can (${capacity.maxStreams}). Close another live view and try again.`)
    }

    // Reserve the place before the first await, so a racing start counts toward the limits
    const session: CameraSession = {
      sessionId: crypto.randomUUID(),
      owner,
      uniqueId,
      name: 'Camera',
      ended: false,
      startedAt: Date.now(),
      connected: false,
    }
    this.sessions.set(session.sessionId, session)

    try {
      const answer = await withTimeout((async () => {
        const target = await this.getTarget(uniqueId)
        this.checkLive(session)
        session.name = target.name
        this.logger.debug(`${this.tag(session)} starting: bridge ${target.host}:${target.port}, camera aid ${target.camera.aid}`)
        const stream = this.createStream(target)
        session.stream = stream
        const bridge = this.createBridge({ sessionId: session.sessionId, stream, hevcAllowed: capacity.hevcAllowed })
        session.bridge = bridge
        bridge.onConnectionState(state => this.onConnectionState(session, state))
        return bridge.answer(offer)
      })(), this.answerTimeout, 'the camera did not answer in time')
      this.checkLive(session)
      const bridge = session.bridge
      this.logger.debug(`${this.tag(session)} answer sent after ${Date.now() - session.startedAt} ms (audio ${bridge?.audio === true
        ? 'on'
        : 'off'}, transcoded ${bridge?.transcoded === true
        ? 'yes'
        : 'no'})`)
      if (!session.connected) {
        session.timer = setTimeout(() => {
          this.warnLimited(session.name, `${this.tag(session)} the browser did not connect to the video within ${Math.round(this.connectTimeout / 1000)} s; enable debug logging for details`)
          void this.end(session.sessionId, 'the video connection was not made in time', 'timeout')
        }, this.connectTimeout)
        session.timer.unref()
      }
      return {
        sessionId: session.sessionId,
        answer,
        audio: bridge?.audio === true,
        transcoded: bridge?.transcoded === true,
      }
    } catch (e) {
      // A view that was ended by someone else has already been reported
      if (!session.ended) {
        const timedOut = e instanceof CameraError && e.raw?.startsWith('no answer within') === true
        this.warnLimited(session.name, `${this.tag(session)} failed at ${session.bridge?.step ?? 'camera lookup'} after ${Date.now() - session.startedAt} ms: ${describeError(e)}; enable debug logging for details`)
        await this.end(session.sessionId, undefined, timedOut
          ? 'timeout'
          : 'error')
      } else {
        await this.end(session.sessionId)
      }
      throw this.toWsException(e, session.name)
    }
  }

  /**
   * Start a view the browser plays straight from an iOS 27 camera: ask the camera for its WebRTC offer.
   * Resolves with the id of the session and the camera's SDP offer; throws a WsException whose message can be shown.
   * The browser answers with answerDirect(). A camera without a direct stream, or whose bridge still seals its media
   * with SFrame, is refused, and the browser falls back to start().
   */
  public async startDirect(owner: CameraSessionOwner, payload: { uniqueId?: unknown }): Promise<{ sessionId: string, offer: string }> {
    const refuse = (message: string, fault = false): WsException => {
      const line = `[camera] direct start refused: ${message}`
      if (fault) {
        this.logger.warn(line)
      } else {
        this.logger.debug(line)
      }
      return new WsException(message)
    }
    const uniqueId = this.checkCanStart(owner, payload?.uniqueId, refuse)
    const session: CameraSession = {
      sessionId: crypto.randomUUID(),
      owner,
      uniqueId,
      name: 'Camera',
      ended: false,
      startedAt: Date.now(),
      connected: false,
    }
    this.sessions.set(session.sessionId, session)

    try {
      const offer = await withTimeout((async () => {
        const target = await this.getTarget(uniqueId)
        this.checkLive(session)
        session.name = target.name
        if (!target.webrtc) {
          throw new CameraError('ENDPOINT_UNREACHABLE', 'This camera has no direct stream')
        }
        // A bridge that sealed its last offer still would: skip the round trip, and the browser uses the relay at once
        const bridge = `${target.host}:${target.port}`
        const sealedAt = this.sealedBridges.get(bridge)
        if (sealedAt !== undefined && Date.now() - sealedAt < SEALED_BRIDGE_MS) {
          throw new CameraError('ENDPOINT_UNREACHABLE', 'This camera seals its video for Apple devices only', `bridge ${bridge} sealed its offer with SFrame ${Math.round((Date.now() - sealedAt) / 1000)} s ago`)
        }
        this.logger.debug(`${this.tag(session)} starting direct: bridge ${target.host}:${target.port}, camera aid ${target.webrtc.aid}`)
        const direct = this.createDirect({ ...target, webrtc: target.webrtc })
        session.direct = direct
        session.stream = direct
        return direct.offer().catch((e) => {
          if (direct.sealed) {
            this.sealedBridges.set(bridge, Date.now())
          }
          throw e
        })
      })(), this.answerTimeout, 'the camera did not offer a stream in time')
      this.checkLive(session)
      this.logger.debug(`${this.tag(session)} direct offer sent after ${Date.now() - session.startedAt} ms`)
      session.timer = setTimeout(() => {
        void this.end(session.sessionId, 'the browser did not answer the camera in time', 'timeout')
      }, this.connectTimeout)
      session.timer.unref()
      return { sessionId: session.sessionId, offer }
    } catch (e) {
      // Not a failure worth a warning: the browser falls back to the relayed view
      this.logger.debug(`${this.tag(session)} direct start failed after ${Date.now() - session.startedAt} ms: ${describeError(e)}`)
      await this.end(session.sessionId, undefined, 'error')
      throw this.toWsException(e, session.name)
    }
  }

  /**
   * Give the camera the browser's answer to its direct offer. Only the owner can.
   */
  public async answerDirect(owner: CameraSessionOwner, payload: { sessionId?: unknown, answer?: unknown }): Promise<{ ok: true }> {
    const { sessionId, answer } = payload ?? {}
    const session = typeof sessionId === 'string'
      ? this.sessions.get(sessionId)
      : undefined
    if (!session?.direct || session.owner !== owner || session.ended) {
      throw new WsException('The camera view has ended.')
    }
    if (typeof answer !== 'string' || !answer.startsWith('v=0') || answer.length > MAX_OFFER_LENGTH) {
      throw new WsException('A WebRTC answer is required.')
    }
    try {
      await withTimeout(session.direct.answer(answer), this.answerTimeout, 'the camera did not take the answer in time')
    } catch (e) {
      this.warnLimited(session.name, `${this.tag(session)} direct answer failed: ${describeError(e)}; enable debug logging for details`)
      await this.end(session.sessionId, undefined, 'error')
      throw this.toWsException(e, session.name)
    }
    // The browser owns the connection from here; the view ends when it stops it or its socket goes
    clearTimeout(session.timer)
    session.connected = true
    this.logger.debug(`${this.tag(session)} direct answer taken after ${Date.now() - session.startedAt} ms`)
    return { ok: true }
  }

  /**
   * Start a view sent as whole frames, which the browser decodes itself with WebCodecs. The camera's H.264 or H.265
   * goes through as it is, so nothing is converted here; a camera whose video the browser can not decode is refused,
   * and the browser falls back to start(). Frames go to the owner as `camera-frame` events, which name the session; the
   * owner says how far it has got with ackFrames(), and asks for a keyframe with frameKeyframe().
   * Resolves with the id of the session, the video codec, and whether there is sound; throws a WsException whose
   * message can be shown.
   */
  public async startFrames(owner: CameraSessionOwner, payload: { uniqueId?: unknown, decodes?: unknown }): Promise<{ sessionId: string, codec: VideoCodecName, audio: boolean }> {
    const refuse = (message: string, fault = false): WsException => {
      const line = `[camera] frames start refused: ${message}`
      if (fault) {
        this.logger.warn(line)
      } else {
        this.logger.debug(line)
      }
      return new WsException(message)
    }
    const uniqueId = this.checkCanStart(owner, payload?.uniqueId, refuse)
    const decodes = Array.isArray(payload?.decodes)
      ? VIDEO_CODECS.filter(codec => (payload.decodes as unknown[]).includes(codec))
      : []
    if (!decodes.length) {
      throw refuse('The video codecs this browser decodes are required.')
    }
    if (isOverloaded()) {
      throw refuse('This machine is busy right now, so it cannot start a live view. Try again in a minute.')
    }
    const capacity = await this.capacity()
    this.checkCanStart(owner, uniqueId, refuse)
    // Nothing is converted, but the camera's media still comes through here, as for a relayed view
    const relayed = [
      ...this.sessions.values(),
    ].filter(x => !x.direct).length
    if (relayed >= capacity.maxStreams) {
      throw refuse(`This machine is already showing the most live streams it can (${capacity.maxStreams}). Close another live view and try again.`)
    }

    const view: FrameView = { sent: 0 }
    const session: CameraSession = {
      sessionId: crypto.randomUUID(),
      owner,
      uniqueId,
      name: 'Camera',
      ended: false,
      startedAt: Date.now(),
      connected: false,
      frames: view,
    }
    this.sessions.set(session.sessionId, session)

    try {
      const started = await withTimeout((async () => {
        const target = await this.getTarget(uniqueId)
        this.checkLive(session)
        session.name = target.name
        this.logger.debug(`${this.tag(session)} starting frames (${decodes.join(', ')}): bridge ${target.host}:${target.port}, camera aid ${target.camera.aid}`)
        const stream = this.createStream(target)
        session.stream = stream
        const bridge = this.createFrameBridge({
          sessionId: session.sessionId,
          stream,
          decodes,
          onFrame: frame => this.sendFrame(session, frame),
          congested: () => view.sent - (view.acked ?? view.first ?? view.sent) > MAX_FRAMES_AHEAD_US,
          onStall: (what, why) => {
            view.stall = { what, why }
          },
        })
        view.bridge = bridge
        bridge.onConnectionState(state => this.onConnectionState(session, state))
        return bridge.start()
      })(), this.answerTimeout, 'the camera did not start in time')
      this.checkLive(session)
      this.logger.debug(`${this.tag(session)} frames started after ${Date.now() - session.startedAt} ms (${started.codec}, audio ${started.audio
        ? 'on'
        : 'off'})`)
      if (!session.connected) {
        session.timer = setTimeout(() => {
          this.warnLimited(session.name, `${this.tag(session)} no picture was sent to the browser within ${Math.round(this.connectTimeout / 1000)} s; enable debug logging for details`)
          void this.end(session.sessionId, 'the camera sent no picture in time', 'timeout')
        }, this.connectTimeout)
        session.timer.unref()
      }
      return { sessionId: session.sessionId, codec: started.codec, audio: started.audio }
    } catch (e) {
      // Not a failure worth a warning: the browser falls back to the relayed view, which says what went wrong
      this.logger.debug(`${this.tag(session)} frames start failed at ${view.bridge?.step ?? 'camera lookup'} after ${Date.now() - session.startedAt} ms: ${describeError(e)}`)
      await this.end(session.sessionId, undefined, 'error')
      throw this.toWsException(e, session.name)
    }
  }

  /**
   * The browser has the frames of a view up to this time, in microseconds of media. Only the owner can say so; a
   * view that is gone is ignored.
   */
  public ackFrames(owner: CameraSessionOwner, payload: { sessionId?: unknown, timestamp?: unknown }): void {
    const view = this.ownFrames(owner, payload?.sessionId)
    const timestamp = payload?.timestamp
    if (view && typeof timestamp === 'number' && Number.isFinite(timestamp)) {
      // Never past what was sent, so a wrong count can not hide a backed-up socket
      view.acked = Math.min(view.sent, Math.max(view.acked ?? -Infinity, timestamp))
    }
  }

  /**
   * The browser's decoder of a view failed: the frames up to the next keyframe are not sent, and the camera is asked
   * for one. Only the owner can ask.
   */
  public frameKeyframe(owner: CameraSessionOwner, payload: { sessionId?: unknown }): void {
    this.ownFrames(owner, payload?.sessionId)?.bridge?.keyframeNeeded()
  }

  private ownFrames(owner: CameraSessionOwner, sessionId: unknown): FrameView | undefined {
    const session = typeof sessionId === 'string'
      ? this.sessions.get(sessionId)
      : undefined
    return session && session.owner === owner && !session.ended
      ? session.frames
      : undefined
  }

  /** Send a frame of a view to its owner: its details, then its bytes as a binary attachment */
  private sendFrame(session: CameraSession, frame: MediaFrame): void {
    const view = session.frames
    if (session.ended || !view) {
      return
    }
    view.first ??= frame.timestamp
    view.sent = Math.max(view.sent, frame.timestamp)
    try {
      session.owner.emit('camera-frame', {
        sessionId: session.sessionId,
        kind: frame.kind,
        key: frame.key,
        timestamp: frame.timestamp,
        codec: frame.codec,
      }, frame.data)
    } catch { /* the socket is gone; its disconnect ends the view */ }
  }

  /**
   * The checks every start makes: the setting, the id, insecure mode, the number of views, and one view per camera.
   * Returns the uniqueId.
   */
  private checkCanStart(owner: CameraSessionOwner, uniqueId: unknown, refuse: (message: string, fault?: boolean) => WsException): string {
    if (this.configService.ui.accessoryCameras === false) {
      throw refuse('Camera live view is turned off in Settings.')
    }
    if (typeof uniqueId !== 'string' || !uniqueId || uniqueId.length > MAX_UNIQUE_ID_LENGTH) {
      throw refuse('A camera uniqueId is required.')
    }
    if (!this.configService.homebridgeInsecureMode) {
      throw refuse('Homebridge must be running in insecure mode to watch cameras.', true)
    }
    if (this.sessions.size >= this.maxSessions) {
      throw refuse(`Too many camera views are open (${this.maxSessions}). Close one and try again.`)
    }
    for (const session of this.sessions.values()) {
      if (session.uniqueId !== uniqueId) {
        continue
      }
      if (session.owner === owner) {
        throw refuse('This camera is already being watched here.')
      }
      // Another window is already streaming it; a second stream would fight it for the camera
      this.logger.debug(`[camera] start refused: ${uniqueId} is already being watched in another window`)
      throw new WsException('This camera is already being watched in another window. Close it there and try again.')
    }
    return uniqueId
  }

  /**
   * Stop a view. Only the owner can; a view that is already gone is not an error.
   */
  public async stop(owner: CameraSessionOwner, payload: { sessionId?: unknown }): Promise<{ ok: true }> {
    const sessionId = payload?.sessionId
    if (typeof sessionId !== 'string' || !sessionId) {
      throw new WsException('A sessionId is required.')
    }
    const session = this.sessions.get(sessionId)
    if (session && session.owner === owner) {
      await this.end(sessionId)
    }
    return { ok: true }
  }

  /**
   * End every view an owner has, when its socket goes away.
   */
  public async endForOwner(owner: CameraSessionOwner): Promise<void> {
    const mine = [
      ...this.sessions.values(),
    ].filter(s => s.owner === owner)
    await Promise.all(mine.map(s => this.end(s.sessionId, undefined, 'socket disconnected')))
  }

  /**
   * End a view: write END to the camera, close the sockets, and log why and what it carried. With a reason, the owner
   * is told that its view ended. `cause` is one of: closed by user, socket disconnected, camera stopped, timeout, error.
   * Safe to call twice.
   */
  public async end(sessionId: string, reason?: string, cause = 'closed by user'): Promise<void> {
    const session = this.sessions.get(sessionId)
    if (!session || session.ended) {
      return
    }
    session.ended = true
    clearTimeout(session.timer)
    this.sessions.delete(sessionId)
    const stats = session.bridge?.stats
    const frames = session.frames?.bridge?.stats
    this.logger.debug(`${this.tag(session)} ended (${cause}) after ${((Date.now() - session.startedAt) / 1000).toFixed(1)} s${
      stats
        ? `; video ${stats.videoPackets} packets, ${stats.videoBytes} bytes; audio ${stats.audioPackets} packets; decrypt failures ${stats.decryptFailures}; keyframe requests ${stats.keyframeRequests}`
        : ''}${
      frames
        ? `; frames: video ${frames.videoFrames} (${frames.keyframes} key), ${frames.videoBytes} bytes; audio ${frames.audioFrames}; lost packets ${frames.packetsLost}; dropped ${frames.framesBroken} broken, ${frames.framesDropped + frames.framesSkipped} behind; decrypt failures ${frames.decryptFailures}; keyframe requests ${frames.keyframeRequests} (browser ${frames.viewerKeyframeRequests})`
        : ''}`)
    if (reason) {
      try {
        session.owner.emit('camera-ended', { sessionId, reason })
      } catch { /* the socket is gone */ }
    }
    await (session.frames?.bridge ?? session.bridge)?.close().catch(e => this.logger.debug(`${this.tag(session)} closing the media failed: ${e.message}`))
    await session.stream?.stop().catch(e => this.logger.debug(`${this.tag(session)} stopping the stream failed: ${e.message}`))
  }

  /** A warning for a view's failure, at most one per camera in WARN_GAP_MS; the rest are debug */
  private warnLimited(key: string, message: string): void {
    const now = Date.now()
    const last = this.warnedAt.get(key)
    if (last === undefined || now - last >= WARN_GAP_MS) {
      this.warnedAt.set(key, now)
      this.logger.warn(message)
    } else {
      this.logger.debug(message)
    }
  }

  private tag(session: CameraSession): string {
    return `[camera] ${session.name} (${session.sessionId.slice(0, 8)})`
  }

  private getTarget(uniqueId: string): Promise<CameraTarget> {
    return this.accessoriesService.getCameraStreamTarget(uniqueId)
  }

  private checkLive(session: CameraSession): void {
    if (session.ended) {
      throw new CameraError('ENDPOINT_UNREACHABLE', 'The camera view ended')
    }
  }

  private onConnectionState(session: CameraSession, state: ConnectionState): void {
    if (session.ended) {
      return
    }
    clearTimeout(session.timer)
    if (state === 'connected') {
      this.logger.debug(`${this.tag(session)} ${session.frames
        ? 'first picture sent to the browser'
        : 'browser connected to the video'} after ${Date.now() - session.startedAt} ms`)
      session.connected = true
    } else if (state === 'failed') {
      this.warnLimited(session.name, `${this.tag(session)} ICE failed: the browser ${session.connected ? 'lost' : 'could not make'} the video connection; enable debug logging for details`)
      void this.end(session.sessionId, session.connected ? 'the video connection was lost' : 'the browser could not connect to the video', 'error')
    } else if (state === 'closed') {
      void this.end(session.sessionId, 'the video connection closed', 'closed by user')
    } else if (state === 'stalled') {
      const stall = session.frames?.stall
      this.warnLimited(session.name, `${this.tag(session)} ${stall?.what ?? `no video from the camera for ${Math.round(MEDIA_TIMEOUT / 1000)} s`}; enable debug logging for details`)
      void this.end(session.sessionId, stall?.why ?? 'the camera stopped sending video', 'camera stopped')
    } else if (state === 'disconnected') {
      // ICE may recover; if not, nothing else ends the view
      this.logger.debug(`${this.tag(session)} ICE disconnected; the view ends if it does not recover within ${Math.round(this.disconnectGrace / 1000)} s`)
      session.timer = setTimeout(() => {
        void this.end(session.sessionId, 'the video connection was lost', 'timeout')
      }, this.disconnectGrace)
      session.timer.unref()
    }
  }

  private toWsException(e: unknown, name: string): WsException {
    if (e instanceof WsException) {
      return e
    }
    if (e instanceof CameraError) {
      return new WsException(`Could not start ${name}: ${e.message}.`)
    }
    // hap-client style exceptions (Nest HttpException) carry a message fit to show
    const message = (e as Error)?.message
    return new WsException(typeof (e as any)?.getStatus === 'function' && message
      ? message
      : `Could not start the live view of ${name}.`)
  }
}
