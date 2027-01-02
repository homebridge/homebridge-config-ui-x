import { Body, Controller, Get, Inject, Put, UseGuards } from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger'

import { AdminGuard } from '../../../core/auth/guards/admin.guard.js'
import { JwtAuthGuard } from '../../../core/auth/guards/jwt-auth.guard.js'
import { AptPackageChannelDto } from './apt-package.dto.js'
import { AptPackageService } from './apt-package.service.js'
import { LinuxService } from './linux.service.js'
import { SystemUpdatesService } from './system-updates.service.js'

@ApiTags('Platform - Linux')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('platform-tools/linux')
export class LinuxController {
  constructor(
    @Inject(LinuxService) private readonly linuxServer: LinuxService,
    @Inject(AptPackageService) private readonly aptPackageService: AptPackageService,
    @Inject(SystemUpdatesService) private readonly systemUpdatesService: SystemUpdatesService,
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

  @UseGuards(AdminGuard)
  @ApiOperation({ summary: 'Return the updates that are waiting for the system itself, without the homebridge apt package.' })
  @Get('system-updates')
  getSystemUpdates() {
    return this.systemUpdatesService.getUpdates()
  }

  @UseGuards(AdminGuard)
  @ApiOperation({ summary: 'Look for system updates now. This does not install anything.' })
  @Put('check-system-updates')
  checkSystemUpdates() {
    return this.systemUpdatesService.startCheck()
  }
}
