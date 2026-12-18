import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../db/prisma.service.js';
import { StorageService } from '../../lib/storage/storage.service.js';
import {
  PART_SIZE,
  PART_URL_TTL_SECONDS,
  partCount,
  type StartUpload,
} from './upload-rules.js';

export interface StartedUpload {
  videoId: string;
  partSize: number;
  parts: { partNumber: number; url: string }[];
}

/** Opens a multipart upload for a new video (ADR 0002). */
@Injectable()
export class UploadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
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
      await this.storage.abortMultipartUpload(key, uploadId).catch(() => {});
      throw error;
    }

    const parts = await Promise.all(
      Array.from({ length: partCount(input.sizeBytes) }, async (_, i) => ({
        partNumber: i + 1,
        url: await this.storage.presignPart(
          key,
          uploadId,
          i + 1,
          PART_URL_TTL_SECONDS,
        ),
      })),
    );
    return { videoId: id, partSize: PART_SIZE, parts };
  }
}
