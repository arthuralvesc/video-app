import { Inject, Injectable, Logger } from '@nestjs/common';
import { type Prisma, Stage } from '../../db/generated/client.js';
import { PrismaService } from '../../db/prisma.service.js';
import { QueueService } from '../../lib/queue/queue.service.js';
import type { StageJob } from '../../lib/queue/queues.js';
import { PermanentError, PROCESSING_FAILED } from './stage-errors.js';

/** Database writes only, through `tx`: it runs inside the runner's transaction. */
export type SaveResults = (tx: Prisma.TransactionClient) => Promise<void>;

/** Does the slow work. Its save must replace earlier output (FR-9). */
export type StageHandler = (
  job: StageJob & { signal: AbortSignal },
) => Promise<SaveResults | void>;

/** `Map<Stage, StageHandler>`: the stages this worker runs. */
export const STAGE_HANDLERS = Symbol('STAGE_HANDLERS');

/** Declared in run order. */
const STAGES = Object.values(Stage);

/** Prisma's 5 s could throw away a 2 h conversion over a slow save or a lock,
 * or lose its failure and leave the stage `RUNNING`. */
export const RECORD_TIMEOUT_MS = 30_000;

/** After the 1st, 2nd and 3rd failed attempts (FR-2). The 4th is final. */
const RETRY_SECONDS = [10, 20, 30];

/** Rolls back a transaction whose job no longer applies. */
export class StageSkipped extends Error {}

/** Records a stage's progress and queues the next one (ADR 0003).
 * Transactions update the video first, then the stage, to avoid deadlocks. */
@Injectable()
export class StageRunner {
  private readonly logger = new Logger(StageRunner.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(QueueService) private readonly queue: QueueService,
  ) {}

  async run(
    stage: Stage,
    handler: StageHandler,
    job: StageJob & { signal: AbortSignal },
  ): Promise<void> {
    const { videoId } = job;
    let attempt: number | undefined;
    try {
      attempt = await this.start(stage, videoId);
      try {
        // Outside any transaction: this can take hours.
        const save = await handler(job);
        await this.finish(stage, videoId, attempt, save);
      } catch (error) {
        if (error instanceof StageSkipped) throw error;
        await this.fail(stage, videoId, attempt, error);
      }
    } catch (error) {
      if (!(error instanceof StageSkipped)) throw error;
      this.logger.log({
        event: 'stage.skipped',
        videoId,
        stage,
        // None if the job never started an attempt.
        ...(attempt && { attempt }),
      });
    }
  }

  /** Returns the attempt's number. */
  private start(stage: Stage, videoId: string): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const video = await tx.video.updateMany({
        where: { id: videoId, state: { in: ['UPLOADED', 'PROCESSING'] } },
        data: { state: 'PROCESSING' },
      });
      if (video.count === 0) throw new StageSkipped();

      await tx.videoStage.createMany({
        data: STAGES.map((name) => ({ videoId, stage: name })),
        skipDuplicates: true,
      });
      const [started] = await tx.videoStage.updateManyAndReturn({
        where: { videoId, stage, state: 'PENDING' },
        data: { state: 'RUNNING', attempts: { increment: 1 }, error: null },
        select: { attempts: true },
      });
      if (!started) throw new StageSkipped();
      return started.attempts;
    });
  }

  /** Saves the results, the stage's success and the next job together. */
  private async finish(
    stage: Stage,
    videoId: string,
    attempt: number,
    save: SaveResults | void,
  ): Promise<void> {
    const next = STAGES[STAGES.indexOf(stage) + 1]; // None after `EMBED`.
    await this.prisma.$transaction(
      async (tx) => {
        const video = await tx.video.updateMany({
          where: { id: videoId, state: 'PROCESSING' },
          data: { state: next ? 'PROCESSING' : 'READY' },
        });
        if (video.count === 0) throw new StageSkipped();

        // The attempt number stops a late, abandoned attempt from overwriting a newer one.
        const finished = await tx.videoStage.updateMany({
          where: { videoId, stage, state: 'RUNNING', attempts: attempt },
          data: { state: 'SUCCEEDED' },
        });
        if (finished.count === 0) throw new StageSkipped();

        await save?.(tx);
        if (next) await this.queue.send(tx, next, { videoId });
      },
      { timeout: RECORD_TIMEOUT_MS },
    );
  }

  /** Schedules a retry, or fails the video. If this throws, the stage stays `RUNNING`. */
  async fail(
    stage: Stage,
    videoId: string,
    attempt: number,
    error: unknown,
  ): Promise<void> {
    const permanent = error instanceof PermanentError;
    const startAfter = permanent ? undefined : RETRY_SECONDS[attempt - 1];
    const reason = permanent ? error.reason : PROCESSING_FAILED;
    await this.prisma.$transaction(
      async (tx) => {
        const video = await tx.video.updateMany({
          where: { id: videoId, state: 'PROCESSING' },
          data: { state: startAfter ? 'PROCESSING' : 'FAILED' },
        });
        if (video.count === 0) throw new StageSkipped();

        // No row either if the finish committed but its answer was lost.
        const failed = await tx.videoStage.updateMany({
          where: { videoId, stage, state: 'RUNNING', attempts: attempt },
          data: startAfter
            ? { state: 'PENDING' }
            : { state: 'FAILED', error: reason },
        });
        if (failed.count === 0) throw new StageSkipped();

        if (startAfter) {
          await this.queue.send(tx, stage, { videoId }, { startAfter });
        }
      },
      { timeout: RECORD_TIMEOUT_MS },
    );
    this.logger.warn({
      event: 'stage.failed',
      videoId,
      stage,
      attempt,
      // The name only: the message can hold content (US-6).
      error: error instanceof Error ? error.name : 'Error',
      retryInSeconds: startAfter ?? null,
    });
  }
}
