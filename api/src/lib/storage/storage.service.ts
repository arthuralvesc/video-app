import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  ListPartsCommand,
  type S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Inject, Injectable } from '@nestjs/common';
import { SETTINGS } from '../settings/settings.module.js';
import type { Settings } from '../settings/settings.js';
import { createS3Client } from './s3-client.js';

export interface StoredPart {
  partNumber: number;
  size: number;
  etag: string;
}

/** The multipart upload no longer exists: expired, aborted or completed. */
export class UploadGoneError extends Error {
  override readonly name = 'UploadGoneError';
}

/** Object storage for the app's bucket (ADR 0002): multipart uploads and objects. */
@Injectable()
export class StorageService {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(@Inject(SETTINGS) settings: Settings) {
    this.client = createS3Client(settings);
    this.bucket = settings.S3_BUCKET;
  }

  /** Opens a multipart upload and returns its upload ID. */
  async createMultipartUpload(
    key: string,
    contentType?: string,
  ): Promise<string> {
    const { UploadId } = await this.client.send(
      new CreateMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        ...(contentType ? { ContentType: contentType } : {}),
      }),
    );
    if (!UploadId) throw new Error('Storage returned no UploadId');
    return UploadId;
  }

  /** A URL the browser can PUT one part to, valid for `expiresIn` seconds. */
  presignPart(
    key: string,
    uploadId: string,
    partNumber: number,
    expiresIn: number,
  ): Promise<string> {
    return getSignedUrl(
      this.client,
      new UploadPartCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
        PartNumber: partNumber,
      }),
      { expiresIn },
    );
  }

  async abortMultipartUpload(key: string, uploadId: string): Promise<void> {
    await this.client.send(
      new AbortMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
      }),
    );
  }

  /** Every part stored so far, following `NextPartNumberMarker`. */
  async listParts(key: string, uploadId: string): Promise<StoredPart[]> {
    const parts: StoredPart[] = [];
    let marker: string | undefined;
    do {
      const page = await this.client
        .send(
          new ListPartsCommand({
            Bucket: this.bucket,
            Key: key,
            UploadId: uploadId,
            ...(marker ? { PartNumberMarker: marker } : {}),
          }),
        )
        .catch((error: unknown) => {
          if (error instanceof Error && error.name === 'NoSuchUpload') {
            throw new UploadGoneError(error.name, { cause: error });
          }
          throw error;
        });
      for (const part of page.Parts ?? []) {
        parts.push({
          partNumber: part.PartNumber!,
          size: part.Size!,
          etag: part.ETag!,
        });
      }
      marker = page.IsTruncated ? page.NextPartNumberMarker : undefined;
    } while (marker);
    return parts;
  }

  async completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: Pick<StoredPart, 'partNumber' | 'etag'>[],
  ): Promise<void> {
    await this.client.send(
      new CompleteMultipartUploadCommand({
        Bucket: this.bucket,
        Key: key,
        UploadId: uploadId,
        MultipartUpload: {
          Parts: parts.map((p) => ({ PartNumber: p.partNumber, ETag: p.etag })),
        },
      }),
    );
  }

  /** The stored size of an object, in bytes; `null` if there is none. */
  async headObject(key: string): Promise<number | null> {
    const head = await this.client
      .send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }))
      .catch((error: unknown) => {
        if (error instanceof Error && error.name === 'NotFound') return null;
        throw error;
      });
    if (head === null) return null;
    const { ContentLength } = head;
    if (ContentLength === undefined) {
      throw new Error('Storage returned no ContentLength');
    }
    return ContentLength;
  }

  async deleteObject(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
    );
  }
}
