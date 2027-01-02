import type { StreamableFile } from '@nestjs/common'
import type { FastifyRequest } from 'fastify'

import {
  Controller,
  Delete,
  Get,
  Inject,
  InternalServerErrorException,
  Param,
  Post,
  Put,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger'

import { AdminGuard } from '../../core/auth/guards/admin.guard.js'
import { JwtAuthGuard } from '../../core/auth/guards/jwt-auth.guard.js'
import { Logger } from '../../core/logger/logger.service.js'
import { BackupService } from './backup.service.js'

@ApiTags('Backup & Restore')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('backup')
export class BackupController {
  constructor(
    @Inject(BackupService) private readonly backupService: BackupService,
    @Inject(Logger) private readonly logger: Logger,
  ) {}

  @UseGuards(AdminGuard)
  @ApiOperation({ summary: 'Create a backup file and save it in the backup directory.' })
  @Post('/')
  async createBackupInDirectory(): Promise<void> {
    return await this.backupService.createBackupInDirectory()
  }

  @UseGuards(AdminGuard)
  @ApiOperation({ summary: 'Download a `.tar.gz` of the Homebridge instance.' })
  @Get('/download')
  async downloadBackup(@Res({ passthrough: true }) res): Promise<StreamableFile> {
    try {
      return await this.backupService.downloadBackup(res)
    } catch (e) {
      console.error(e)
      this.logger.error(`Backup Failed ${e}`)
      throw new InternalServerErrorException(e.message)
    }
  }

  @UseGuards(AdminGuard)
  @ApiOperation({ summary: 'Return the date and time of the next scheduled backup.' })
  @Get('/scheduled-backups/next')
  async getNextBackupTime() {
    return this.backupService.getNextBackupTime()
  }

  @UseGuards(AdminGuard)
  @ApiOperation({ summary: 'List available system generated instance backups.' })
  @Get('/scheduled-backups')
  async listScheduledBackups() {
    return this.backupService.listScheduledBackups()
  }

  @UseGuards(AdminGuard)
  @ApiOperation({ summary: 'Download a system generated instance backup.' })
  @ApiParam({ name: 'backupId', type: 'string' })
  @Get('/scheduled-backups/:backupId')
  async getScheduledBackup(@Param('backupId') backupId): Promise<StreamableFile> {
    return this.backupService.getScheduledBackup(backupId)
  }

  @UseGuards(AdminGuard)
  @ApiOperation({ summary: 'Delete a system generated instance backup.' })
  @ApiParam({ name: 'backupId', type: 'string' })
  @Delete('/scheduled-backups/:backupId')
  async deleteScheduledBackup(@Param('backupId') backupId): Promise<void> {
    await this.backupService.deleteScheduledBackup(backupId)
  }

  @UseGuards(AdminGuard)
  @ApiOperation({
    summary: 'Extract a system generated instance backup into the restore directory.',
    description: 'NOTE: This endpoint does not trigger the restore process.',
  })
  @ApiParam({ name: 'backupId', type: 'string' })
  @Post('/scheduled-backups/:backupId/restore')
  async restoreScheduledBackup(@Param('backupId') backupId): Promise<void> {
    return this.backupService.restoreScheduledBackup(backupId)
  }

  @UseGuards(AdminGuard)
  @Post('/restore')
  @ApiOperation({
    summary: 'Upload a `.tar.gz` of the Homebridge instance.',
    description: 'NOTE: This endpoint does not trigger the restore process.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
        },
      },
    },
  })
  async restoreBackup(@Req() req: FastifyRequest) {
    try {
      const data = await req.file()
      if (!data) {
        throw new Error('No file was sent.')
      }
      if (data.file.truncated) {
        throw new InternalServerErrorException(`Restore file exceeds maximum size ${globalThis.backup.maxBackupSizeText}.`)
      } else {
        await this.backupService.uploadBackupRestore(data)
      }
    } catch (err) {
      this.logger.error(`Restore backup failed as ${err.message}`)
      throw new InternalServerErrorException(err.message)
    }
  }

  @UseGuards(AdminGuard)
  @Put('/restore/trigger')
  @ApiOperation({
    summary: 'Triggers a headless restore process from the last uploaded backup file.',
    description: 'Logs to `stdout`/`stderr`.',
  })
  async restoreBackupTrigger() {
    return await this.backupService.triggerHeadlessRestore()
  }

  @UseGuards(AdminGuard)
  @ApiOperation({
    summary: 'Upload a `.hbfx` backup file created by third party apps.',
    description: 'NOTE: This endpoint does not trigger the restore process.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        file: {
          type: 'string',
          format: 'binary',
        },
      },
    },
  })
  @Post('/restore/hbfx')
  async restoreHbfx(@Req() req: FastifyRequest) {
    try {
      const data = await req.file()
      if (!data) {
        throw new Error('No file was sent.')
      }
      await this.backupService.uploadHbfxRestore(data)
    } catch (err) {
      this.logger.error(`Restore backup failed as ${err.message}`)
      throw new InternalServerErrorException(err.message)
    }
  }

  @UseGuards(AdminGuard)
  @Put('/restart')
  @ApiOperation({ summary: 'Trigger a hard restart of Homebridge (use after restoring backup).' })
  postBackupRestoreRestart() {
    return this.backupService.postBackupRestoreRestart()
  }
}
