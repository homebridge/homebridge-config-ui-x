import { Body, Controller, Get, Inject, Put, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger'

import { AdminGuard } from '../../../core/auth/guards/admin.guard.js'
import { JwtAuthGuard } from '../../../core/auth/guards/jwt-auth.guard.js'
import { AptPackageChannelDto } from './apt-package.dto.js'
import { AptPackageService } from './apt-package.service.js'
import { LinuxService } from './linux.service.js'

@ApiTags('Platform - Linux')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('platform-tools/linux')
export class LinuxController {
  constructor(
    @Inject(LinuxService) private readonly linuxServer: LinuxService,
    @Inject(AptPackageService) private readonly aptPackageService: AptPackageService,
  ) {}

  @UseGuards(AdminGuard)
  @ApiOperation({ summary: 'Restart the host server.' })
  @Put('restart-host')
  restartHost() {
    return this.linuxServer.restartHost()
  }

  @UseGuards(AdminGuard)
  @ApiOperation({ summary: 'Shutdown the host server.' })
  @Put('shutdown-host')
  shutdownHost() {
    return this.linuxServer.shutdownHost()
  }

  @UseGuards(AdminGuard)
  @ApiOperation({ summary: 'Start an update of the homebridge apt package. Homebridge and the UI are offline for part of the update.' })
  @Put('update-apt-package')
  updateAptPackage() {
    return this.aptPackageService.startUpdate()
  }

  @UseGuards(AdminGuard)
  @ApiOperation({ summary: 'Return the state of the current or last update of the homebridge apt package.' })
  @Get('update-apt-package')
  getAptPackageUpdate() {
    return this.aptPackageService.getUpdateResult()
  }

  @UseGuards(AdminGuard)
  @ApiOperation({ summary: 'Return the installed homebridge apt package, and the newest version of each channel.' })
  @Get('apt-package')
  getAptPackage() {
    return this.aptPackageService.getDetails()
  }

  @UseGuards(AdminGuard)
  @ApiOperation({ summary: 'Set the channel that updates of the homebridge apt package come from. This does not install anything.' })
  @Put('apt-package-channel')
  setAptPackageChannel(@Body() { channel }: AptPackageChannelDto) {
    return this.aptPackageService.setChannel(channel)
  }
}
