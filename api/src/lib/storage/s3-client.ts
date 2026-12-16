import { S3Client } from '@aws-sdk/client-s3';
import type { Settings } from '../settings/settings.js';

type StorageSettings = Pick<
  Settings,
  'S3_ENDPOINT' | 'S3_REGION' | 'S3_ACCESS_KEY_ID' | 'S3_SECRET_ACCESS_KEY'
>;

/**
 * The one S3 client for AIStor locally and R2 in production (ADR 0002).
 * Checksums run only when required: R2 rejects presigned uploads that carry
 * checksum parameters the browser can't compute.
 */
export function createS3Client(settings: StorageSettings): S3Client {
  return new S3Client({
    endpoint: settings.S3_ENDPOINT,
    region: settings.S3_REGION,
    credentials: {
      accessKeyId: settings.S3_ACCESS_KEY_ID,
      secretAccessKey: settings.S3_SECRET_ACCESS_KEY,
    },
    forcePathStyle: true,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
  });
}
