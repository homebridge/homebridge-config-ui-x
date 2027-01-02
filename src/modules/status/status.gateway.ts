import { Inject, UseGuards } from '@nestjs/common'
import { SubscribeMessage, WebSocketGateway, WsException } from '@nestjs/websockets'

import { WsAdminGuard } from '../../core/auth/guards/ws-admin-guard.js'
import { getWsUser } from '../../core/auth/guards/ws-token.js'
import { WsGuard } from '../../core/auth/guards/ws.guard.js'
import { devServerCorsConfig } from '../../core/cors.config.js'
import { bridgeStatusFor, serverInfoFor } from '../../core/response-fields.js'
import { PluginsService } from '../plugins/plugins.service.js'
import { StatusService } from './status.service.js'

@UseGuards(WsGuard)
@WebSocketGateway({
  namespace: 'status',
  allowEIO3: true,
  cors: devServerCorsConfig,
})
export class StatusGateway {
  constructor(
    @Inject(StatusService) private readonly statusService: StatusService,
    @Inject(PluginsService) private readonly pluginsService: PluginsService,
  ) {}

  // Each user sees the dashboard assigned to them (or the default one). The user is the one the guard verified the
  // token for: nothing in the message chooses whose dashboard is returned.
  @SubscribeMessage('get-dashboard-layout')
  async getDashboardLayout(client?: any) {
    try {
      return await this.statusService.getDashboardLayout(getWsUser(client)?.username)
    } catch (e) {
      return new WsException(e.message)
    }
  }

  /**
   * Bundles `get-dashboard-layout` and (when the host is a Raspberry Pi)
   * `get-raspberry-pi-throttled-status` into one WS request — the dashboard
   * page uses this on (re)connect so init is a single round-trip.
   */
  @SubscribeMessage('get-dashboard-init')
  async getDashboardInit(client?: any) {
    try {
      return await this.statusService.getDashboardInit(getWsUser(client)?.username)
    } catch (e) {
      return new WsException(e.message)
    }
  }

  // Only an admin can change a dashboard, create, rename or delete one, or choose who sees which
  @UseGuards(WsAdminGuard)
  @SubscribeMessage('set-dashboard-layout')
  async setDashboardLayout(client, payload) {
    try {
      return await this.statusService.setDashboardLayout(payload)
    } catch (e) {
      return new WsException(e.message)
    }
  }

  @UseGuards(WsAdminGuard)
  @SubscribeMessage('get-dashboards')
  async getDashboards() {
    try {
      return await this.statusService.getDashboards()
    } catch (e) {
      return new WsException(e.message)
    }
  }

  @UseGuards(WsAdminGuard)
  @SubscribeMessage('get-dashboard')
  async getDashboard(client, payload) {
    try {
      return await this.statusService.getDashboard(payload)
    } catch (e) {
      return new WsException(e.message)
    }
  }

  @UseGuards(WsAdminGuard)
  @SubscribeMessage('create-dashboard')
  async createDashboard(client, payload) {
    try {
      return await this.statusService.createDashboard(payload)
    } catch (e) {
      return new WsException(e.message)
    }
  }

  @UseGuards(WsAdminGuard)
  @SubscribeMessage('rename-dashboard')
  async renameDashboard(client, payload) {
    try {
      return await this.statusService.renameDashboard(payload)
    } catch (e) {
      return new WsException(e.message)
    }
  }

  @UseGuards(WsAdminGuard)
  @SubscribeMessage('delete-dashboard')
  async deleteDashboard(client, payload) {
    try {
      return await this.statusService.deleteDashboard(payload)
    } catch (e) {
      return new WsException(e.message)
    }
  }

  @UseGuards(WsAdminGuard)
  @SubscribeMessage('set-dashboard-assignments')
  async setDashboardAssignments(client, payload) {
    try {
      return await this.statusService.setDashboardAssignments(payload)
    } catch (e) {
      return new WsException(e.message)
    }
  }

  @SubscribeMessage('homebridge-version-check')
  async homebridgeVersionCheck() {
    try {
      return await this.pluginsService.getHomebridgePackage()
    } catch (e) {
      return new WsException(e.message)
    }
  }

  @SubscribeMessage('homebridge-ui-version-check')
  async homebridgeUiVersionCheck() {
    try {
      return await this.pluginsService.getHomebridgeUiPackage()
    } catch (e) {
      return new WsException(e.message)
    }
  }

  @SubscribeMessage('npm-version-check')
  async npmVersionCheck() {
    try {
      return await this.pluginsService.getNpmPackage()
    } catch (e) {
      return new WsException(e.message)
    }
  }

  @SubscribeMessage('docker-version-check')
  async dockerVersionCheck() {
    try {
      return await this.statusService.getDockerDetails()
    } catch (e) {
      return new WsException(e.message)
    }
  }

  @SubscribeMessage('nodejs-version-check')
  async nodeVersionCheck() {
    try {
      return await this.statusService.getNodeVersionInfo()
    } catch (e) {
      return new WsException(e.message)
    }
  }

  @SubscribeMessage('clear-nodejs-version-cache')
  clearNodeJsVersionCache() {
    this.statusService.clearNodeJsVersionCache()
    return { success: true }
  }

  @SubscribeMessage('get-out-of-date-plugins')
  async getOutOfDatePlugins() {
    try {
      return await this.pluginsService.getOutOfDatePlugins()
    } catch (e) {
      return new WsException(e.message)
    }
  }

  @SubscribeMessage('get-version-overview')
  async getVersionOverview(client) {
    try {
      const overview = await this.statusService.getVersionOverview()
      return {
        ...overview,
        serverInfo: serverInfoFor(getWsUser(client), overview.serverInfo),
      }
    } catch (e) {
      return new WsException(e.message)
    }
  }

  @SubscribeMessage('get-homebridge-server-info')
  async getHomebridgeServerInfo(client) {
    try {
      return serverInfoFor(getWsUser(client), await this.statusService.getHomebridgeServerInfo())
    } catch (e) {
      return new WsException(e.message)
    }
  }

  @SubscribeMessage('get-server-cpu-info')
  async getServerCpuInfo() {
    try {
      return await this.statusService.getServerCpuInfo()
    } catch (e) {
      return new WsException(e.message)
    }
  }

  @SubscribeMessage('get-server-memory-info')
  async getServerMemoryInfo() {
    try {
      return await this.statusService.getServerMemoryInfo()
    } catch (e) {
      return new WsException(e.message)
    }
  }

  @SubscribeMessage('get-server-network-info')
  async getServerNetworkInfo(client, payload?: { netInterfaces: string[] }) {
    try {
      return await this.statusService.getCurrentNetworkUsage(payload?.netInterfaces || [])
    } catch (e) {
      return new WsException(e.message)
    }
  }

  @SubscribeMessage('get-server-uptime-info')
  async getServerUptimeInfo() {
    try {
      return await this.statusService.getServerUptimeInfo()
    } catch (e) {
      return new WsException(e.message)
    }
  }

  @SubscribeMessage('get-homebridge-pairing-pin')
  async getHomebridgePairingPin(client) {
    try {
      return bridgeStatusFor(getWsUser(client), await this.statusService.getHomebridgePairingPin())
    } catch (e) {
      return new WsException(e.message)
    }
  }

  @SubscribeMessage('get-homebridge-status')
  async getHomebridgeStatus(client) {
    try {
      return bridgeStatusFor(getWsUser(client), await this.statusService.getHomebridgeStatus())
    } catch (e) {
      return new WsException(e.message)
    }
  }

  @SubscribeMessage('monitor-server-status')
  async serverStatus(client) {
    this.statusService.watchStats(client)
  }

  @SubscribeMessage('get-raspberry-pi-throttled-status')
  async getRaspberryPiThrottledStatus() {
    try {
      return await this.statusService.getRaspberryPiThrottledStatus()
    } catch (e) {
      return new WsException(e.message)
    }
  }
}
