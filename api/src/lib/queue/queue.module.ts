import { type DynamicModule, Module } from '@nestjs/common';
import type { ConstructorOptions } from 'pg-boss';
import { QUEUE_OPTIONS, QueueService } from './queue.service.js';

const OPTIONS: Record<'api' | 'worker', ConstructorOptions> = {
  // No background queries: they would keep Neon awake until the API restarts.
  api: {
    supervise: false,
    registerInstance: false,
    queueCacheIntervalSeconds: 86_400,
    max: 2,
  },
  worker: {},
};

@Module({})
export class QueueModule {
  static forRoot(role: 'api' | 'worker'): DynamicModule {
    return {
      module: QueueModule,
      providers: [
        QueueService,
        { provide: QUEUE_OPTIONS, useValue: OPTIONS[role] },
      ],
      exports: [QueueService],
    };
  }
}
