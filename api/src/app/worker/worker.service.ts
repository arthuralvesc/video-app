import { once } from 'node:events';
import { setTimeout } from 'node:timers/promises';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { PrismaService } from '../../db/prisma.service.js';
import { QueueService } from '../../lib/queue/queue.service.js';
import type { QueueName, StageJob } from '../../lib/queue/queues.js';
import { StageRecovery } from './stage-recovery.js';

export type JobHandler = (
  job: StageJob & { signal: AbortSignal },
) => Promise<void>;

/** `Map<QueueName, JobHandler>`: the worker listens only to these queues. */
export const JOB_HANDLERS = Symbol('JOB_HANDLERS');
export const WORKER_TIMING = Symbol('WORKER_TIMING');

export const workerTiming = {
  pollSeconds: 2,
  heartbeatRefreshSeconds: 20,
  idleCheckMs: 30_000,
  /** In case a wake request was lost. */
  recheckMs: 90 * 60_000,
  stopTimeoutMs: 25_000,
};

/** Runs jobs, and closes pg-boss while there are none so that Neon can sleep (ADR 0003). */
@Injectable()
export class WorkerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(WorkerService.name);
  private readonly shutdown = new AbortController();
  private readonly shutdownStarted = once(this.shutdown.signal, 'abort');
  private nap = new AbortController();
  private woken = false;
  private loop: Promise<void> | undefined;

  constructor(
    @Inject(JOB_HANDLERS)
    private readonly handlers: Map<QueueName, JobHandler>,
    @Inject(WORKER_TIMING) private readonly timing: typeof workerTiming,
    @Inject(QueueService) private readonly queue: QueueService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(StageRecovery) private readonly recovery: StageRecovery,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    // Also without handlers, so that a missing migration fails the deploy.
    await this.queue.ready();
    if (this.handlers.size > 0) this.loop = this.run();
    else await this.queue.stop();
  }

  wake(): void {
    this.woken = true;
    this.nap.abort();
  }

  /** Lets running handlers finish. Not `onApplicationShutdown`: Prisma would
   * already be disconnected. */
  async onModuleDestroy(): Promise<void> {
    this.shutdown.abort();
    await this.loop;
  }

  /** The only code that starts and stops pg-boss, so the two never overlap. Never rejects. */
  private async run(): Promise<void> {
    while (!this.shutdown.signal.aborted) {
      // Cleared before looking at the queue, so that a later wake isn't lost.
      this.woken = false;
      let pause = this.timing.recheckMs;
      try {
        // Again if a job claimed after the last check left a retry or a next stage.
        do await this.workUntilIdle();
        while (!this.shutdown.signal.aborted && (await this.hasWork()));
      } catch (error) {
        this.logFailure('worker.failed', error);
        pause = this.timing.idleCheckMs;
      }
      await this.queue
        .stop({ graceful: true, timeout: this.timing.stopTimeoutMs })
        .catch((error: unknown) =>
          this.logFailure('worker.stop_failed', error),
        );
      await this.sleep(pause);
    }
  }

  private async workUntilIdle(): Promise<void> {
    await this.queue.ready();
    if (this.shutdown.signal.aborted) return;
    for (const [stage, handler] of this.handlers) {
      await this.queue.boss.work<StageJob>(
        stage,
        {
          pollingIntervalSeconds: this.timing.pollSeconds,
          heartbeatRefreshSeconds: this.timing.heartbeatRefreshSeconds,
          batchSize: 1,
        },
        async ([job]) => {
          if (job) await this.handle(stage, handler, job);
        },
      );
    }

    let quietChecks = 0;
    while (quietChecks < 2) {
      await this.sleep(this.timing.idleCheckMs);
      if (this.shutdown.signal.aborted) return;
      if (this.woken) {
        this.woken = false;
        quietChecks = 0;
      } else {
        const busy = await this.hasWork();
        if (this.shutdown.signal.aborted) return;
        quietChecks = busy ? 0 : quietChecks + 1;
      }
    }

    // A poll can still claim a job after the last check. Unlike `stop()`, this
    // waits for it without a time limit; only a shutdown cuts it short.
    const idle = [...this.handlers.keys()].map((stage) =>
      this.queue.boss.offWork(stage),
    );
    await Promise.race([Promise.all(idle), this.shutdownStarted]);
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

  /** Waiting, delayed and running jobs. Not `getQueueStats`, which can be a minute old.
   * A shutdown ends it early, so that a stuck database can't hold it up. */
  private async hasWork(): Promise<boolean> {
    try {
      // First, so that a recovered stage counts as work.
      await Promise.race([this.recovery.recover(), this.shutdownStarted]);
      const query = this.prisma.$queryRaw<{ busy: boolean }[]>`
        SELECT EXISTS (
          SELECT 1 FROM pgboss.job
          WHERE name = ANY(${[...this.handlers.keys()]})
            AND state IN ('created', 'retry', 'active')
        ) AS busy`;
      const [row] = await Promise.race([
        query,
        this.shutdownStarted.then(() => [{ busy: false }]),
      ]);
      return row?.busy ?? true;
    } catch (error) {
      // Counts as work: a database blip must not stop a long conversion.
      this.logFailure('worker.check_failed', error);
      return true;
    }
  }

  /** Ends early on a wake or a shutdown. */
  private async sleep(ms: number): Promise<void> {
    if (this.woken) return;
    this.nap = new AbortController();
    const signal = AbortSignal.any([this.nap.signal, this.shutdown.signal]);
    await setTimeout(ms, undefined, { signal }).catch(() => undefined);
  }

  /** Logs the error's name only: its message can hold content (US-6). */
  private logFailure(event: string, error: unknown, ids: object = {}): void {
    const name = error instanceof Error ? error.name : 'Error';
    this.logger.error({ event, ...ids, error: name });
  }
}
