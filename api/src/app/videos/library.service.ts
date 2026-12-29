import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma, Stage } from '../../db/generated/client.js';
import { PrismaService } from '../../db/prisma.service.js';
import {
  PAGE_SIZE,
  encodeCursor,
  type EditVideo,
  type LibraryCursor,
} from './library-rules.js';
import { visibleTo } from './video-access.js';

/** Storage keys and `uploadId` are left out, so they can't leak. */
const videoFields = {
  id: true,
  ownerId: true,
  title: true,
  description: true,
  state: true,
  language: true,
  durationMs: true,
  sizeBytes: true,
  createdAt: true,
  stages: { where: { state: 'FAILED' }, select: { stage: true, error: true } },
} satisfies Prisma.VideoSelect;

type VideoRow = Prisma.VideoGetPayload<{ select: typeof videoFields }>;

export interface VideoDetails extends Omit<
  VideoRow,
  'ownerId' | 'sizeBytes' | 'createdAt' | 'stages'
> {
  sizeBytes: number;
  createdAt: string;
  isOwner: boolean;
  /** Why the video failed; null in any other state (FR-3). */
  failure: { stage: Stage; reason: string | null } | null;
}

export interface VideoPage {
  videos: VideoDetails[];
  nextCursor: string | null;
}

/** Lists and reads the videos a user may see, and edits their own (ADR 0008). */
@Injectable()
export class LibraryService {
  constructor(private readonly prisma: PrismaService) {}

  /** One page, newest first, after the cursor if there is one (AC-2, AC-3). */
  async list(userId: string, cursor?: LibraryCursor): Promise<VideoPage> {
    const rows = await this.prisma.video.findMany({
      where: { AND: [visibleTo(userId), cursor ? after(cursor) : {}] },
      select: videoFields,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: PAGE_SIZE + 1, // One more tells whether another page exists.
    });
    const page = rows.slice(0, PAGE_SIZE);
    const last = page.at(-1);
    return {
      videos: page.map((row) => toDetails(userId, row)),
      nextCursor: last && rows.length > PAGE_SIZE ? encodeCursor(last) : null,
    };
  }

  /** One video; one the user may not see is not found (AC-3). */
  async get(userId: string, id: string): Promise<VideoDetails> {
    const row = await this.prisma.video.findFirst({
      where: { AND: [visibleTo(userId), { id }] },
      select: videoFields,
    });
    if (!row) throw new NotFoundException();
    return toDetails(userId, row);
  }

  /** Changes the owner's video, in any state (AC-5). The write itself checks
   * the owner; anyone else gets 403 if they may see the video, or 404 (AC-4). */
  async edit(
    userId: string,
    id: string,
    changes: EditVideo,
  ): Promise<VideoDetails> {
    const { count } = await this.prisma.video.updateMany({
      where: { id, ownerId: userId },
      data: changes,
    });
    const video = await this.get(userId, id);
    if (count === 0) throw new ForbiddenException();
    return video;
  }
}

/** The videos that come after this position in the list's order. */
function after({ createdAt, id }: LibraryCursor): Prisma.VideoWhereInput {
  return {
    OR: [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: id } }],
  };
}

/** Says whether the caller owns the video, never who does. Only a failed video,
 * which only its owner can see, has a failure. */
function toDetails(
  userId: string,
  { ownerId, sizeBytes, createdAt, stages, ...video }: VideoRow,
): VideoDetails {
  const failed = video.state === 'FAILED' ? stages[0] : undefined;
  return {
    ...video,
    sizeBytes: Number(sizeBytes),
    createdAt: createdAt.toISOString(),
    isOwner: ownerId === userId,
    failure: failed ? { stage: failed.stage, reason: failed.error } : null,
  };
}
