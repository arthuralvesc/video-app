import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma, type VideoStage } from '../../db/generated/client.js';
import { PrismaService } from '../../db/prisma.service.js';
import { QueueService } from '../../lib/queue/queue.service.js';
import {
  RECORD_TIMEOUT_MS,
  StageRunner,
  StageSkipped,
} from './stage-runner.js';

/** The worker stopped during the attempt. */
class StageInterrupted extends Error {
  override readonly name = 'StageInterrupted';
}

type Stopped = Pick<VideoStage, 'videoId' | 'stage' | 'state' | 'attempts'>;

/** Restarts stages that no job will finish, after a crash (FR-8, ADR 0003). */
@Injectable()
export class StageRecovery {
  private readonly logger = new Logger(StageRecovery.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(QueueService) private readonly queue: QueueService,
    @Inject(StageRunner) private readonly runner: StageRunner,
  ) {}

  /** Needs a started queue. One video's error doesn't stop the others, but is
   * thrown at the end, so that the worker stays awake and tries again. */
  async recover(): Promise<void> {
    const errors: unknown[] = [];
    for (const stopped of await this.findStopped(this.prisma)) {
      const { videoId, stage, state, attempts } = stopped;
      try {
        if (state === 'PENDING') await this.requeue(videoId);
        else
          await this.runner.fail(
            stage,
            videoId,
            attempts,
            new StageInterrupted(),
          );
      } catch (error) {
        // The attempt ended meanwhile.
        if (error instanceof StageSkipped) continue;
        errors.push(error);
        this.logger.error({
          event: 'stage.recovery_failed',
          videoId,
          stage,
          attempt: attempts,
          // The name only: the message can hold content (US-6).
          error: error instanceof Error ? error.name : 'Error',
        });
      }
    }
    if (errors.length > 0) throw errors[0];
  }

  /** Uses no attempt, because none started. */
  private async requeue(videoId: string): Promise<void> {
    const stage = await this.prisma.$transaction(
      async (tx) => {
        // Two workers can overlap in a deploy: the second finds the first's job.
        await tx.$queryRaw`
          SELECT id FROM "Video" WHERE id = ${videoId}::uuid FOR UPDATE`;
        const [stopped] = await this.findStopped(tx, videoId);
        if (stopped?.state !== 'PENDING') return;
        await this.queue.send(tx, stopped.stage, { videoId });
        return stopped.stage;
      },
      { timeout: RECORD_TIMEOUT_MS },
    );
    if (stage) this.logger.log({ event: 'stage.requeued', videoId, stage });
  }

  /** Unfinished videos whose current stage has no waiting, delayed or live job. */
  private findStopped(db: Prisma.TransactionClient, videoId?: string) {
    const only = videoId ? Prisma.sql`AND id = ${videoId}::uuid` : Prisma.empty;
    return db.$queryRaw<Stopped[]>`
      SELECT * FROM (
        SELECT DISTINCT ON (id) id AS "videoId",
          coalesce(s.stage, 'NORMALIZE') AS stage,
          coalesce(s.state, 'PENDING') AS state,
          coalesce(s.attempts, 0) AS attempts
        FROM "Video" v
        LEFT JOIN "VideoStage" s ON s."videoId" = id AND s.state <> 'SUCCEEDED'
        WHERE v.state IN ('UPLOADED', 'PROCESSING') ${only}
        ORDER BY id, s.stage
      ) AS current
      WHERE NOT EXISTS (
        SELECT 1 FROM pgboss.job
        WHERE name = current.stage::text
          AND data->>'videoId' = current."videoId"::text
          AND (job.state IN ('created', 'retry') OR job.state = 'active' AND
            coalesce(heartbeat_on + heartbeat_seconds * interval '1s' > now(), true))
      )`;
  }
}
