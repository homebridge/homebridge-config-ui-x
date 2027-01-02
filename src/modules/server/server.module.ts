import { Module } from '@nestjs/common'
import { PassportModule } from '@nestjs/passport'

import { ConfigModule } from '../../core/config/config.module.js'
import { FsModule } from '../../core/fs/fs.module.js'
import { HomebridgeIpcModule } from '../../core/homebridge-ipc/homebridge-ipc.module.js'
import { LoggerModule } from '../../core/logger/logger.module.js'
import { AccessoriesModule } from '../accessories/accessories.module.js'
import { ChildBridgesModule } from '../child-bridges/child-bridges.module.js'
import { ConfigEditorModule } from '../config-editor/config-editor.module.js'
import { PluginsModule } from '../plugins/plugins.module.js'
import { ServerNetworkService } from './server-network.service.js'
import { ServerSslService } from './server-ssl.service.js'
import { ServerController } from './server.controller.js'
import { ServerService } from './server.service.js'

@Module({
  imports: [
    PassportModule.register({ defaultStrategy: 'jwt' }),
    ConfigModule,
    LoggerModule,
    ConfigEditorModule,
    AccessoriesModule,
    ChildBridgesModule,
    HomebridgeIpcModule,
    FsModule,
    PluginsModule,
  ],
  providers: [
    ServerService,
    ServerNetworkService,
    ServerSslService,
  ],
  controllers: [
    ServerController,
  ],
  exports: [
    ServerService,
  ],
})
export class ServerModule {}
