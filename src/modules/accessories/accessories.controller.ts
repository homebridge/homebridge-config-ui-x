import type { FastifyReply } from 'fastify'
import type { Buffer } from 'node:buffer'

import {
  BadGatewayException,
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Put,
  Request,
  Res,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common'
import { ApiBearerAuth, ApiOperation, ApiParam, ApiTags } from '@nestjs/swagger'

import { JwtAuthGuard } from '../../core/auth/guards/jwt-auth.guard.js'
import { AccessorySetCharacteristicDto } from './accessories.dto.js'
import { AccessoriesService, CameraBusyError, CameraSnapshotError } from './accessories.service.js'

@ApiTags('Accessories')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('accessories')
export class AccessoriesController {
  constructor(
    @Inject(AccessoriesService) private readonly accessoriesService: AccessoriesService,
  ) {}

  @ApiOperation({
    summary: 'Return a list of Homebridge accessories.',
    description: 'Homebridge must be running in `insecure` mode to access the accessory list.',
  })
  @Get('/')
  getAccessories() {
    return this.accessoriesService.loadAccessories()
  }

  @ApiOperation({
    summary: 'Get the accessory and room layout for the authenticating user.',
  })
  @Get('/layout')
  getAccessoryLayout(@Request() req) {
    return this.accessoriesService.getAccessoryLayout(req.user.username)
  }

  @ApiOperation({
    summary: 'Get the accessory labels and floors for the authenticating user.',
  })
  @Get('/metadata')
  getAccessoryMetadata(@Request() req) {
    return this.accessoriesService.getAccessoryMetadata(req.user.username)
  }

  @ApiOperation({
    summary: 'Get a live JPEG snapshot from a camera.',
    description: 'Cached for 10 seconds per camera. Get the `uniqueId` from `GET /api/accessories`.',
  })
  @ApiParam({ name: 'uniqueId' })
  @Get('/:uniqueId/snapshot')
  async getCameraSnapshot(@Param('uniqueId') uniqueId: string, @Res({ passthrough: true }) res: FastifyReply) {
    // Lets a browser page on another origin (the dev server) read the reason
    res.header('Access-Control-Expose-Headers', 'Retry-After, X-Snapshot-Reason')
    let image: Buffer | null
    try {
      image = await this.accessoriesService.getCameraSnapshot(uniqueId)
    } catch (e) {
      if (e instanceof CameraBusyError) {
        res.header('X-Snapshot-Reason', 'busy')
        res.header('Retry-After', String(e.retryAfter))
        throw new ServiceUnavailableException('The machine is busy. Try the snapshot again later.')
      }
      if (e instanceof CameraSnapshotError) {
        res.header('X-Snapshot-Reason', e.reason)
        throw new BadGatewayException('Could not get a snapshot from the camera.')
      }
      throw e
    }
    res.header('Cache-Control', 'no-store')
    if (!image) {
      res.header('X-Snapshot-Reason', 'no-image')
      res.status(204)
      return undefined
    }
    res.header('Content-Type', 'image/jpeg')
    return image
  }

  @ApiOperation({
    summary: 'Get a single accessory and refresh its characteristics.',
    description: 'Get the `uniqueId` from `GET /api/accessories`.',
  })
  @Get('/:uniqueId')
  getAccessory(@Param('uniqueId') uniqueId: string) {
    return this.accessoriesService.getAccessory(uniqueId)
  }

  @ApiOperation({
    summary: 'Set the value of an accessory characteristic.',
    description: 'Get the `uniqueId` and `characteristicType` values from `GET /api/accessories`.',
  })
  @ApiParam({ name: 'uniqueId' })
  @Put('/:uniqueId')
  setAccessoryCharacteristic(@Param('uniqueId') uniqueId, @Body() body: AccessorySetCharacteristicDto) {
    return this.accessoriesService.setAccessoryCharacteristic(uniqueId, body.characteristicType, body.value)
  }
}
