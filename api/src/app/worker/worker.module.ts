import { type DynamicModule, Module } from '@nestjs/common';
import { DbModule } from '../../db/db.module.js';
import { QueueModule } from '../../lib/queue/queue.module.js';
import { SettingsModule } from '../../lib/settings/settings.module.js';
import type { Settings } from '../../lib/settings/settings.js';
import { HealthController } from '../health/health.controller.js';
import { WorkerController } from './worker.controller.js';
import {
  JOB_HANDLERS,
  WORKER_TIMING,
  WorkerService,
  workerTiming,
} from './worker.service.js';

@Module({
  controllers: [HealthController, WorkerController],
  providers: [
    WorkerService,
    // Empty until #16: jobs wait in the queue.
    { provide: JOB_HANDLERS, useValue: new Map() },
    { provide: WORKER_TIMING, useValue: workerTiming },
  ],
})
export class WorkerModule {
  static forRoot(settings: Settings): DynamicModule {
    return {
      module: WorkerModule,
      imports: [
        SettingsModule.forRoot(settings),
        DbModule,
        QueueModule.forRoot('worker'),
      ],
    };
  }
}
