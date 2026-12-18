import { Module } from '@nestjs/common';
import { DbModule } from '../../db/db.module.js';
import { StorageModule } from '../../lib/storage/storage.module.js';
import { UploadService } from './upload.service.js';
import { VideosController } from './videos.controller.js';

@Module({
  imports: [DbModule, StorageModule],
  controllers: [VideosController],
  providers: [UploadService],
})
export class VideosModule {}
