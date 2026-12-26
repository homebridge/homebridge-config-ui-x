import { HttpModule } from '@nestjs/axios'
import { Module } from '@nestjs/common'
import { PassportModule } from '@nestjs/passport'

import { ConfigModule } from '../../../core/config/config.module.js'
import { LoggerModule } from '../../../core/logger/logger.module.js'
import { AptPackageService } from './apt-package.service.js'
import { LinuxController } from './linux.controller.js'
import { LinuxService } from './linux.service.js'

@Module({
  imports: [
    PassportModule.register({ defaultStrategy: 'jwt' }),
    HttpModule,
    ConfigModule,
    LoggerModule,
  ],
  providers: [
    AptPackageService,
    LinuxService,
  ],
  exports: [
    AptPackageService,
  ],
  controllers: [
    LinuxController,
  ],
})
export class LinuxModule {}
