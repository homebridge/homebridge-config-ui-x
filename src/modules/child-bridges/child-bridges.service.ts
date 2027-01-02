import type { ChildBridgeMetadata } from './child-bridges.interfaces.js'

import { Inject, Injectable } from '@nestjs/common'

import { getWsUser } from '../../core/auth/guards/ws-token.js'
import { HomebridgeIpcService } from '../../core/homebridge-ipc/homebridge-ipc.service.js'
import { RE_CHAR_PAIRS } from '../../core/regex.constants.js'
import { bridgeStatusFor } from '../../core/response-fields.js'
import { AccessoriesService } from '../accessories/accessories.service.js'

@Injectable()
export class ChildBridgesService {
  // Sockets that are already sent child bridge status updates
  private readonly watchedClients = new WeakSet<object>()

  constructor(
    @Inject(HomebridgeIpcService) private readonly homebridgeIpcService: HomebridgeIpcService,
    @Inject(AccessoriesService) private readonly accessoriesService: AccessoriesService,
  ) {}

  /**
   * Return an array of child bridges
   */
  public async getChildBridges(): Promise<ChildBridgeMetadata[]> {
    return await this.askChildBridges() ?? []
  }

  /**
   * Ask Homebridge for its child bridges, and answer null where it does not
   * reply. An empty list is a reply too: a Homebridge that is up and runs no
   * child bridge.
   */
  public async askChildBridges(): Promise<ChildBridgeMetadata[] | null> {
    try {
      return await this.homebridgeIpcService.requestResponse('childBridgeMetadataRequest', 'childBridgeMetadataResponse') as ChildBridgeMetadata[]
    } catch (e) {
      return null
    }
  }

  /**
   * Socket Handler - Per Client
   * Start watching for child bridge status events
   * @param client
   */
  public async watchChildBridgeStatus(client) {
    // One watch per socket. The socket is shared by every page and widget (and the update-all window) in a
    // browser tab, and each asks for the updates: a second watch would send every update twice
    if (this.watchedClients.has(client)) {
      return
    }
    this.watchedClients.add(client)

    const listener = (data) => {
      client.emit('child-bridge-status-update', bridgeStatusFor(getWsUser(client), data))
    }

    this.homebridgeIpcService.setMaxListeners(this.homebridgeIpcService.getMaxListeners() + 1)
    this.homebridgeIpcService.on('childBridgeStatusUpdate', listener)

    // Cleanup on disconnect
    const onEnd = () => {
      this.watchedClients.delete(client)
      // Take off only this watch's own handlers. The socket has other 'disconnect' handlers (the gateway's, and the
      // one that forgets a closed socket), and removing every handler would remove those too
      client.off('end', onEnd)
      client.off('disconnect', onEnd)
      client.setMaxListeners(client.getMaxListeners() - 2)
      this.homebridgeIpcService.removeListener('childBridgeStatusUpdate', listener)
      this.homebridgeIpcService.setMaxListeners(this.homebridgeIpcService.getMaxListeners() - 1)
    }

    client.setMaxListeners(client.getMaxListeners() + 2)
    client.on('end', onEnd)
    client.on('disconnect', onEnd)
  }

  /**
   * Start / stop / restart a child bridge
   * @param event
   * @param deviceId
   * @returns ok when done
   */
  public stopStartRestartChildBridge(event: 'startChildBridge' | 'stopChildBridge' | 'restartChildBridge', deviceId: string) {
    if (deviceId.length === 12) {
      deviceId = deviceId.match(RE_CHAR_PAIRS)?.join(':') ?? deviceId
    }

    this.homebridgeIpcService.sendMessage(event, deviceId)

    setTimeout(() => {
      this.accessoriesService.resetInstancePool()
    }, 5000)

    return {
      ok: true,
    }
  }

  /**
   * Restart a single child bridge
   */
  public restartChildBridge(deviceId: string) {
    return this.stopStartRestartChildBridge('restartChildBridge', deviceId)
  }

  /**
   * Restart a single child bridge
   */
  public stopChildBridge(deviceId: string) {
    return this.stopStartRestartChildBridge('stopChildBridge', deviceId)
  }

  /**
   * Start a single (currently stopped) child bridge
   */
  public startChildBridge(deviceId: string) {
    return this.stopStartRestartChildBridge('startChildBridge', deviceId)
  }
}
