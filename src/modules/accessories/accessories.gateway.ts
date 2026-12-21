import type { OnGatewayDisconnect } from '@nestjs/websockets'

import { Inject, UseGuards } from '@nestjs/common'
import { SubscribeMessage, WebSocketGateway, WsException } from '@nestjs/websockets'

import { getWsUser } from '../../core/auth/guards/ws-token.js'
import { WsGuard } from '../../core/auth/guards/ws.guard.js'
import { devServerCorsConfig } from '../../core/cors.config.js'
import { AccessoriesService } from './accessories.service.js'
import { parseSaveAccessoryMetadata } from './accessory-metadata.dto.js'
import { CameraStreamsService } from './camera/camera-streams.service.js'

/** A camera request's refusal, as an answer the browser reads as an error */
function cameraRefusal(e: unknown): WsException {
  return e instanceof WsException
    ? e
    : new WsException((e as Error)?.message || 'The camera request failed.')
}

@UseGuards(WsGuard)
@WebSocketGateway({
  namespace: 'accessories',
  allowEIO3: true,
  cors: devServerCorsConfig,
})
export class AccessoriesGateway implements OnGatewayDisconnect {
  constructor(
    @Inject(AccessoriesService) private readonly accessoriesService: AccessoriesService,
    @Inject(CameraStreamsService) private readonly cameraStreamsService: CameraStreamsService,
  ) {}

  // A live camera view lasts as long as the socket that asked for it
  handleDisconnect(client: any) {
    this.cameraStreamsService.endForOwner(client).catch(() => {})
  }

  // Answers { sessionId, answer } for a WebRTC offer of the camera's live video, or throws a WsException
  @SubscribeMessage('camera-start')
  async startCamera(client: any, payload: { uniqueId: string, offer: string }) {
    // A refusal is returned, not thrown: a thrown one never answers the request, so the browser would wait for good
    return await this.cameraStreamsService.start(client, payload).catch(cameraRefusal)
  }

  // Answers { sessionId, offer } with an iOS 27 camera's own WebRTC offer, for a view straight from the camera, or throws a WsException
  @SubscribeMessage('camera-direct-offer')
  async startCameraDirect(client: any, payload: { uniqueId: string }) {
    // A refusal is returned, not thrown: a thrown one never answers the request, so the browser would wait for good
    return await this.cameraStreamsService.startDirect(client, payload).catch(cameraRefusal)
  }

  // Gives the camera the browser's answer to its direct offer
  @SubscribeMessage('camera-direct-answer')
  async answerCameraDirect(client: any, payload: { sessionId: string, answer: string }) {
    // A refusal is returned, not thrown: a thrown one never answers the request, so the browser would wait for good
    return await this.cameraStreamsService.answerDirect(client, payload).catch(cameraRefusal)
  }

  // Answers { sessionId, codec, audio } for a view sent as whole frames (`camera-frame` events), or throws a WsException
  @SubscribeMessage('camera-frames-start')
  async startCameraFrames(client: any, payload: { uniqueId: string, decodes: string[] }) {
    // A refusal is returned, not thrown: a thrown one never answers the request, so the browser would wait for good
    return await this.cameraStreamsService.startFrames(client, payload).catch(cameraRefusal)
  }

  // How far the browser has got with the frames of a view; sent without an answer
  @SubscribeMessage('camera-frames-ack')
  ackCameraFrames(client: any, payload: { sessionId: string, timestamp: number }) {
    this.cameraStreamsService.ackFrames(client, payload)
  }

  // The browser's decoder failed: send the frames again from the camera's next keyframe; sent without an answer
  @SubscribeMessage('camera-frames-keyframe')
  cameraFramesKeyframe(client: any, payload: { sessionId: string }) {
    this.cameraStreamsService.frameKeyframe(client, payload)
  }

  @SubscribeMessage('camera-stop')
  async stopCamera(client: any, payload: { sessionId: string }) {
    // A refusal is returned, not thrown: a thrown one never answers the request, so the browser would wait for good
    return await this.cameraStreamsService.stop(client, payload).catch(cameraRefusal)
  }

  @SubscribeMessage('get-accessories')
  connect(client: any, payload: any) {
    // Deliberately not awaited - but it must not be left to reject unhandled
    // either: there is no global unhandledRejection handler, so a rejection
    // here would take the whole UI process down.
    this.accessoriesService.connect(client).catch((e) => {
      client.emit('accessory-control-failure', e.message)
    })
  }

  // The layout is per user: the user is the one the guard verified the token for. The `user` the client sends in
  // the message is ignored, or any signed-in user could read or replace another user's (or an admin's) layout.
  @SubscribeMessage('get-layout')
  async getAccessoryLayout(client: any) {
    const user = getWsUser(client)
    if (!user) {
      return new WsException('Unauthorized')
    }
    return await this.accessoriesService.getAccessoryLayout(user.username)
  }

  @SubscribeMessage('save-layout')
  async saveAccessoryLayout(client: any, payload: any) {
    const user = getWsUser(client)
    if (!user) {
      return new WsException('Unauthorized')
    }
    try {
      return await this.accessoriesService.saveAccessoryLayout(user.username, payload?.layout)
    } catch (e) {
      return new WsException(e)
    }
  }

  // Labels and floors are per user, identified by the verified socket user; the client cannot name another user.
  @SubscribeMessage('get-metadata')
  async getAccessoryMetadata(client: any) {
    const user = getWsUser(client)
    if (!user) {
      return new WsException('Unauthorized')
    }
    return await this.accessoriesService.getAccessoryMetadata(user.username)
  }

  @SubscribeMessage('save-metadata')
  async saveAccessoryMetadata(client: any, payload: any) {
    const user = getWsUser(client)
    if (!user) {
      return new WsException('Unauthorized')
    }
    try {
      const data = await parseSaveAccessoryMetadata(payload)
      return await this.accessoriesService.saveAccessoryMetadata(user.username, data)
    } catch (e) {
      return new WsException(e?.message ?? 'Invalid accessory metadata')
    }
  }
}
