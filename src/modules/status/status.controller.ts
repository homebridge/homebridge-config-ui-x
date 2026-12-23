import { Controller, Get, Inject, Request, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger'

import { JwtAuthGuard } from '../../core/auth/guards/jwt-auth.guard.js'
import { bridgeStatusFor, serverInfoFor } from '../../core/response-fields.js'
import { ChildBridgesService } from '../child-bridges/child-bridges.service.js'
import { StatusService } from './status.service.js'

@ApiTags('Server Status')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('status')
export class StatusController {
  constructor(
    @Inject(StatusService) private readonly statusService: StatusService,
    @Inject(ChildBridgesService) private readonly childBridgesService: ChildBridgesService,
  ) {}

  @ApiOperation({ summary: 'Return the current CPU load, load history and temperature (if available).' })
  @Get('/cpu')
  getServerCpuInfo() {
    return this.statusService.getServerCpuInfo()
  }

  @ApiOperation({ summary: 'Return total memory, memory usage, and memory usage history in bytes.' })
  @Get('/ram')
  getServerMemoryInfo() {
    return this.statusService.getServerMemoryInfo()
  }

  @ApiOperation({ summary: 'Returns the current transmitted and received bytes per second.' })
  @Get('/network')
  getServerNetworkInfo() {
    return this.statusService.getCurrentNetworkUsage()
  }

  @ApiOperation({ summary: 'Return the host and process (UI) uptime.' })
  @Get('/uptime')
  getServerUptimeInfo() {
    return this.statusService.getServerUptimeInfo()
  }

  @ApiOperation({
    summary: 'Return the current Homebridge status.',
    description: 'Possible Homebridge statuses are `up`, `pending` or `down`.',
  })
  @Get('/homebridge')
  async checkHomebridgeStatus() {
    return {
      status: await this.statusService.checkHomebridgeStatus(),
    }
  }

  @ApiOperation({
    summary: 'Return an array of the active child bridges and their status.',
    description: 'The pairing fields are only included for an admin.',
  })
  @Get('/homebridge/child-bridges')
  async getChildBridges(@Request() req) {
    return (await this.childBridgesService.getChildBridges()).map(bridge => bridgeStatusFor(req.user, bridge))
  }

  @ApiOperation({ summary: 'Return the current Homebridge version and package information.' })
  @Get('/homebridge-version')
  async getHomebridgeVersion() {
    return this.statusService.getHomebridgeVersion()
  }

  @ApiOperation({
    summary: 'Return general information about the host environment.',
    description: 'The paths, network and service user are only included for an admin.',
  })
  @Get('/server-information')
  async getHomebridgeServerInfo(@Request() req) {
    return serverInfoFor(req.user, await this.statusService.getHomebridgeServerInfo())
  }

  @ApiOperation({ summary: 'Return current Node.js version and update availability information.' })
  @Get('/nodejs')
  async getNodeVersionInfo() {
    return this.statusService.getNodeVersionInfo()
  }

  @ApiOperation({ summary: 'Returns throttled status for Raspberry Pi.' })
  @Get('/rpi/throttled')
  async getRaspberryPiThrottledStatus() {
    return this.statusService.getRaspberryPiThrottledStatus()
  }
}
