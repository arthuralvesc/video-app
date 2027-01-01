import { type DynamicModule, Module } from '@nestjs/common';
import { DbModule } from '../../db/db.module.js';
import type { Stage } from '../../db/generated/client.js';
import { QueueModule } from '../../lib/queue/queue.module.js';
import { SettingsModule } from '../../lib/settings/settings.module.js';
import type { Settings } from '../../lib/settings/settings.js';
import { HealthController } from '../health/health.controller.js';
import { StageRecovery } from './stage-recovery.js';
import {
  STAGE_HANDLERS,
  type StageHandler,
  StageRunner,
} from './stage-runner.js';
import { WorkerController } from './worker.controller.js';
import {
  JOB_HANDLERS,
  type JobHandler,
  WORKER_TIMING,
  WorkerService,
  workerTiming,
} from './worker.service.js';

@Module({
  controllers: [HealthController, WorkerController],
  providers: [
    WorkerService,
    StageRunner,
    StageRecovery,
    // Empty until #16: jobs wait in the queue.
    { provide: STAGE_HANDLERS, useValue: new Map() },
    {
      provide: JOB_HANDLERS,
      inject: [StageRunner, STAGE_HANDLERS],
      useFactory: (runner: StageRunner, handlers: Map<Stage, StageHandler>) =>
        new Map<Stage, JobHandler>(
          [...handlers].map(([stage, handler]) => [
            stage,
            (job) => runner.run(stage, handler, job),
          ]),
        ),
    },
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
