import { Inject, Injectable, Logger } from '@nestjs/common';
import { type Prisma, Stage } from '../../db/generated/client.js';
import { PrismaService } from '../../db/prisma.service.js';
import { QueueService } from '../../lib/queue/queue.service.js';
import type { StageJob } from '../../lib/queue/queues.js';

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

/** Prisma's 5 s could throw away a 2 h conversion over a slow save or a lock. */
const FINISH_TIMEOUT_MS = 30_000;

/** Rolls back a transaction whose job no longer applies. */
class StageSkipped extends Error {}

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
    try {
      const attempt = await this.start(stage, videoId);
      // Outside any transaction: this can take hours.
      const save = await handler(job);
      await this.finish(stage, videoId, attempt, save);
    } catch (error) {
      if (!(error instanceof StageSkipped)) throw error;
      this.logger.log({ event: 'stage.skipped', videoId, stage });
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
      { timeout: FINISH_TIMEOUT_MS },
    );
  }
}
