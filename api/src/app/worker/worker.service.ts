import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { QueueService } from '../../lib/queue/queue.service.js';
import type { QueueName, StageJob } from '../../lib/queue/queues.js';

export type JobHandler = (
  job: StageJob & { signal: AbortSignal },
) => Promise<void>;

/** `Map<QueueName, JobHandler>`: the worker listens only to these queues. */
export const JOB_HANDLERS = Symbol('JOB_HANDLERS');
export const WORKER_TIMING = Symbol('WORKER_TIMING');

export const workerTiming = {
  pollSeconds: 2,
  stopTimeoutMs: 25_000,
};

/** Runs the queued jobs of each stage that has a handler (ADR 0003). */
@Injectable()
export class WorkerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(WorkerService.name);

  constructor(
    @Inject(JOB_HANDLERS)
    private readonly handlers: Map<QueueName, JobHandler>,
    @Inject(WORKER_TIMING) private readonly timing: typeof workerTiming,
    @Inject(QueueService) private readonly queue: QueueService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    // Also without handlers, so that a missing migration fails the deploy.
    await this.queue.ready();
    if (this.handlers.size > 0) await this.work();
    else await this.queue.stop();
  }

  /** Lets running handlers finish. Not `onApplicationShutdown`: Prisma would
   * already be disconnected. */
  async onModuleDestroy(): Promise<void> {
    await this.queue.stop({
      graceful: true,
      timeout: this.timing.stopTimeoutMs,
    });
  }

  private async work(): Promise<void> {
    for (const [stage, handler] of this.handlers) {
      await this.queue.boss.work<StageJob>(
        stage,
        { pollingIntervalSeconds: this.timing.pollSeconds, batchSize: 1 },
        async ([job]) => {
          if (job) await this.handle(stage, handler, job);
        },
      );
    }
  }

  private async handle(
    stage: QueueName,
    handler: JobHandler,
    job: { data: StageJob; signal: AbortSignal },
  ): Promise<void> {
    const { videoId } = job.data;
    try {
      await handler({ videoId, signal: job.signal });
    } catch (error) {
      this.logFailure('job.failed', error, { videoId, stage });
      throw error;
    }
  }

  /** Logs the error's name only: its message can hold content (US-6). */
  private logFailure(event: string, error: unknown, ids: object = {}): void {
    const name = error instanceof Error ? error.name : 'Error';
    this.logger.error({ event, ...ids, error: name });
  }
}
