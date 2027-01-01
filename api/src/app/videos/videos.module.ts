import { Module } from '@nestjs/common';
import { DbModule } from '../../db/db.module.js';
import { QueueModule } from '../../lib/queue/queue.module.js';
import { StorageModule } from '../../lib/storage/storage.module.js';
import { LibraryService } from './library.service.js';
import { RetryService } from './retry.service.js';
import { MAX_UPLOAD_BYTES, UPLOAD_LIMIT } from './upload-rules.js';
import { UploadService } from './upload.service.js';
import { VideosController } from './videos.controller.js';
import { WorkerWaker } from './worker-waker.js';

@Module({
  imports: [DbModule, StorageModule, QueueModule.forRoot('api')],
  controllers: [VideosController],
  providers: [
    LibraryService,
    RetryService,
    UploadService,
    WorkerWaker,
    { provide: UPLOAD_LIMIT, useValue: MAX_UPLOAD_BYTES },
  ],
})
export class VideosModule {}
