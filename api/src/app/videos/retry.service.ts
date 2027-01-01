import {
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { PrismaService } from '../../db/prisma.service.js';
import { QueueService } from '../../lib/queue/queue.service.js';
import { LibraryService, type VideoDetails } from './library.service.js';
import { WorkerWaker } from './worker-waker.js';

/** Restarts a failed video at its failed stage (ADR 0003). */
@Injectable()
export class RetryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly library: LibraryService,
    private readonly queue: QueueService,
    private readonly waker: WorkerWaker,
  ) {}

  /** Gives the failed stage 4 new attempts (FR-5). The stages that succeeded
   * aren't touched, so none of them runs again (FR-4). Owner only (AC-4). */
  async retry(userId: string, id: string): Promise<VideoDetails> {
    const video = await this.library.get(userId, id);
    if (!video.isOwner) throw new ForbiddenException();

    // Before the transaction: a slow start would use up its 5 s limit.
    await this.queue.ready();
    const stage = await this.prisma.$transaction(async (tx) => {
      // The video first, then the stage, as in the worker, to avoid deadlocks.
      const { count } = await tx.video.updateMany({
        where: { id, ownerId: userId, state: 'FAILED' },
        data: { state: 'PROCESSING' },
      });
      if (count === 0) return null;
      const [failed] = await tx.videoStage.updateManyAndReturn({
        where: { videoId: id, state: 'FAILED' },
        data: { state: 'PENDING', attempts: 0, error: null },
        select: { stage: true },
      });
      if (!failed) throw new Error('A failed video has no failed stage');
      await this.queue.send(tx, failed.stage, { videoId: id });
      return failed.stage;
    });
    if (!stage) {
      await this.library.get(userId, id); // 404 if it was deleted meanwhile.
      throw new ConflictException('The video has not failed');
    }

    // Not awaited: the retry is queued either way.
    void this.waker.wake(id, stage);
    return this.library.get(userId, id);
  }
}
