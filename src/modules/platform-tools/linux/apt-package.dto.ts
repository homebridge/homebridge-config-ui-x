import type { AptPackageChannel } from './apt-package.interfaces.js'

import { ApiProperty } from '@nestjs/swagger'
import { IsDefined, IsIn } from 'class-validator'

import { APT_PACKAGE_CHANNELS_TO_CHOOSE } from './apt-package.interfaces.js'

export class AptPackageChannelDto {
  @ApiProperty({ required: true, enum: APT_PACKAGE_CHANNELS_TO_CHOOSE })
  @IsDefined()
  @IsIn(APT_PACKAGE_CHANNELS_TO_CHOOSE)
  channel: AptPackageChannel
}
