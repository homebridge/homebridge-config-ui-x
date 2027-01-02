import { HttpModule } from '@nestjs/axios'
import { Module } from '@nestjs/common'
import { PassportModule } from '@nestjs/passport'

import { ConfigModule } from '../../../core/config/config.module.js'
import { LoggerModule } from '../../../core/logger/logger.module.js'
import { SchedulerModule } from '../../../core/scheduler/scheduler.module.js'
import { AptPackageService } from './apt-package.service.js'
import { LinuxController } from './linux.controller.js'
import { LinuxService } from './linux.service.js'
import { SystemUpdatesService } from './system-updates.service.js'

@Module({
  imports: [
    PassportModule.register({ defaultStrategy: 'jwt' }),
    HttpModule,
    ConfigModule,
    LoggerModule,
    SchedulerModule,
  ],
  providers: [
    AptPackageService,
    LinuxService,
    SystemUpdatesService,
  ],
  exports: [
    AptPackageService,
  ],
  controllers: [
    LinuxController,
  ],
})
export class LinuxModule {}
