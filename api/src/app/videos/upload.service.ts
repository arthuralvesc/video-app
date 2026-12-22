import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../db/prisma.service.js';
import { QueueService } from '../../lib/queue/queue.service.js';
import {
  StorageService,
  UploadGoneError,
} from '../../lib/storage/storage.service.js';
import {
  MAX_PARTS_IN_FLIGHT,
  PART_SIZE,
  PART_URL_TTL_SECONDS,
  UPLOAD_LIMIT,
  missingParts,
  type StartUpload,
} from './upload-rules.js';
import { WorkerWaker } from './worker-waker.js';

export interface StartedUpload {
  videoId: string;
  partSize: number;
  maxPartsInFlight: number;
  parts: { partNumber: number; url: string }[];
}

export interface ResumedUpload extends StartedUpload {
  storedParts: { partNumber: number; size: number }[];
}

export interface CompletedUpload {
  videoId: string;
  state: 'UPLOADED';
  sizeBytes: number;
}

/** Opens, resumes and completes a video's multipart upload (ADR 0002). */
@Injectable()
export class UploadService {
  private readonly logger = new Logger(UploadService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly queue: QueueService,
    private readonly waker: WorkerWaker,
    @Inject(UPLOAD_LIMIT) private readonly limit: number,
  ) {}

  async start(ownerId: string, input: StartUpload): Promise<StartedUpload> {
    const id = randomUUID();
    const key = `videos/${id}/original`;
    const uploadId = await this.storage.createMultipartUpload(
      key,
      input.contentType || undefined,
    );

    try {
      await this.prisma.video.create({
        data: {
          id,
          ownerId,
          title: input.title,
          sizeBytes: BigInt(input.sizeBytes),
          sourceKey: key,
          uploadId,
        },
      });
    } catch (error) {
      // Leave nothing open in storage; the original error still wins.
      // No row points at this upload, so a failed abort is only found here.
      await this.storage
        .abortMultipartUpload(key, uploadId)
        .catch((abortError: unknown) => {
          this.logger.warn({
            event: 'upload.abort_failed',
            videoId: id,
            stage: 'upload',
            error:
              abortError instanceof Error ? abortError.name : typeof abortError,
          });
        });
      throw error;
    }

    const parts = missingParts(input.sizeBytes, []); // All of them.
    return {
      videoId: id,
      partSize: PART_SIZE,
      maxPartsInFlight: MAX_PARTS_IN_FLIGHT,
      parts: await this.presign(key, uploadId, parts),
    };
  }

  /** The parts already stored, and fresh URLs for the missing ones (UP-5). */
  async resume(ownerId: string, id: string): Promise<ResumedUpload> {
    const { sourceKey, sizeBytes, ...video } = await this.ownVideo(ownerId, id);
    const uploadId = this.openUploadId(video);
    const stored = await this.storedParts(id, sourceKey, uploadId);
    const missing = missingParts(
      Number(sizeBytes),
      stored.map((p) => p.partNumber),
    );
    return {
      videoId: id,
      partSize: PART_SIZE,
      maxPartsInFlight: MAX_PARTS_IN_FLIGHT,
      storedParts: stored.map(({ partNumber, size }) => ({ partNumber, size })),
      parts: await this.presign(sourceKey, uploadId, missing),
    };
  }

  /** Assembles the stored parts, checks the real size (UP-2, UP-6) and queues
   * the first stage. */
  async complete(ownerId: string, id: string): Promise<CompletedUpload> {
    const video = await this.ownVideo(ownerId, id);
    if (video.state === 'UPLOADED') {
      // A retry after success is harmless.
      return this.completed(id, video.sizeBytes);
    }
    const { sourceKey } = video;
    const uploadId = this.openUploadId(video);
    const size = await this.assemble(
      id,
      sourceKey,
      uploadId,
      Number(video.sizeBytes),
    );
    if (size > this.limit) {
      await this.storage.deleteObject(sourceKey);
      await this.prisma.video.deleteMany({ where: { id } });
      this.logger.warn({
        event: 'upload.too_large',
        videoId: id,
        stage: 'upload',
      });
      throw new BadRequestException('The file is too large');
    }

    // Before the transaction: a slow start would use up its 5 s limit.
    await this.queue.ready();
    const changed = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.video.updateMany({
        where: { id, state: 'PENDING_UPLOAD' },
        data: { state: 'UPLOADED', uploadId: null, sizeBytes: BigInt(size) },
      });
      if (count === 0) return false;
      await this.queue.send(tx, 'NORMALIZE', { videoId: id });
      return true;
    });
    if (changed) {
      // Not awaited: the upload is complete either way.
      void this.waker.wake(id, 'NORMALIZE');
      return this.completed(id, size);
    }

    const current = await this.prisma.video.findUnique({ where: { id } });
    if (!current) {
      // Deleted meanwhile (#18): leave no file behind.
      await this.storage.deleteObject(sourceKey);
      throw new NotFoundException();
    }
    if (current.state !== 'UPLOADED') this.uploadClosed();
    // An overlapping completion finished first, and queued the job.
    return this.completed(id, current.sizeBytes);
  }

  private completed(id: string, sizeBytes: number | bigint): CompletedUpload {
    return { videoId: id, state: 'UPLOADED', sizeBytes: Number(sizeBytes) };
  }

  /** Assembles the stored parts into one object and returns its size.
   * An earlier attempt may have assembled it and then failed: storage no
   * longer has the upload, but has the object. */
  private async assemble(
    id: string,
    key: string,
    uploadId: string,
    declaredSize: number,
  ): Promise<number> {
    const stored = await this.storage
      .listParts(key, uploadId)
      .catch((error: unknown) => {
        if (error instanceof UploadGoneError) return null;
        throw error;
      });
    if (stored === null) {
      const size = await this.storage.headObject(key);
      if (size !== null) return size;
      return this.uploadGone(id);
    }
    const missing = missingParts(
      declaredSize,
      stored.map((p) => p.partNumber),
    );
    if (missing.length > 0) {
      throw new ConflictException({
        message: 'Parts are missing',
        missingParts: missing,
      });
    }
    await this.storage.completeMultipartUpload(key, uploadId, stored);
    const size = await this.storage.headObject(key);
    if (size === null) throw new Error('The assembled object is missing');
    return size;
  }

  /** The stored parts; 409 once storage no longer has the upload. */
  private storedParts(id: string, key: string, uploadId: string) {
    return this.storage.listParts(key, uploadId).catch((error: unknown) => {
      if (error instanceof UploadGoneError) return this.uploadGone(id);
      throw error;
    });
  }

  /** Expired or aborted in storage: the client must start over. */
  private uploadGone(id: string): never {
    this.logger.warn({
      event: 'upload.gone',
      videoId: id,
      stage: 'upload',
      error: 'NoSuchUpload',
    });
    this.uploadClosed();
  }

  /** The caller's video; someone else's is not found (AGENTS.md). */
  private async ownVideo(ownerId: string, id: string) {
    const video = await this.prisma.video.findFirst({ where: { id, ownerId } });
    if (!video) throw new NotFoundException();
    return video;
  }

  /** The open upload's ID; 409 once the video has left `PENDING_UPLOAD`. */
  private openUploadId(video: { state: string; uploadId: string | null }) {
    if (video.state !== 'PENDING_UPLOAD' || !video.uploadId) {
      this.uploadClosed();
    }
    return video.uploadId;
  }

  private uploadClosed(): never {
    throw new ConflictException('The upload is no longer open');
  }

  private presign(key: string, uploadId: string, numbers: number[]) {
    return Promise.all(
      numbers.map(async (partNumber) => ({
        partNumber,
        url: await this.storage.presignPart(
          key,
          uploadId,
          partNumber,
          PART_URL_TTL_SECONDS,
        ),
      })),
    );
  }
}
