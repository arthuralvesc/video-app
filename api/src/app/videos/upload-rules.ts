import { z } from 'zod';

/** 10 GB, where 1 GB is 10^9 bytes (spec §2, UP-1). */
export const MAX_UPLOAD_BYTES = 10_000_000_000;

/** Every part but the last is this size (ADR 0002). */
export const PART_SIZE = 32 * 1024 * 1024;

/** A lost part costs at most `PART_SIZE`, so 2 in flight lose at most
 * 64 MiB, within the 100 MB that UP-5 allows; 3 would be 100.7 MB. */
export const MAX_PARTS_IN_FLIGHT = 2;

/** The stored-size limit checked on completion; tests may lower it (UP-2). */
export const UPLOAD_LIMIT = Symbol('UPLOAD_LIMIT');

/** Part URLs are issued at the start and stay valid this long. */
export const PART_URL_TTL_SECONDS = 24 * 60 * 60;

/** Text PostgreSQL can store: it refuses the NUL character. */
export const storableText = z
  .string()
  .refine((text) => !text.includes('\0'), 'Must not contain NUL');

/** A video's title, on upload and on edit (AC-5). */
export const titleSchema = storableText.trim().min(1).max(100);

/** The body of `POST /videos`. The declared type is only a first filter:
 * browsers send `''` for MKV and others, and ffprobe decides later (UP-4).
 * It becomes the S3 `Content-Type` header, so only a bare `video/subtype`
 * passes: Node throws on control or non-Latin-1 characters in headers. */
export const startUploadSchema = z.object({
  title: titleSchema,
  sizeBytes: z.number().int().min(1).max(MAX_UPLOAD_BYTES),
  contentType: z
    .string()
    .max(100)
    .regex(/^(video\/[\w.+-]+)?$/),
});

export type StartUpload = z.infer<typeof startUploadSchema>;

export function partCount(sizeBytes: number): number {
  return Math.ceil(sizeBytes / PART_SIZE);
}

/** Part numbers `1..partCount(declaredSize)` not yet stored, in order. */
export function missingParts(
  declaredSize: number,
  stored: readonly number[],
): number[] {
  const have = new Set(stored);
  return Array.from(
    { length: partCount(declaredSize) },
    (_, i) => i + 1,
  ).filter((n) => !have.has(n));
}
