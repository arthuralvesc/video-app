import { z } from 'zod';
import { storableText, titleSchema } from './upload-rules.js';

/** Videos per page of `GET /videos`. */
export const PAGE_SIZE = 50;

/** The last millisecond of year 9999: later times aren't real cursors. */
const MAX_TIME = Date.UTC(9999, 11, 31, 23, 59, 59, 999);

/** Where a page ended. It holds the sort values, not just an ID, so paging
 * still works after that video is deleted. */
export interface LibraryCursor {
  createdAt: Date;
  id: string;
}

export function encodeCursor({ createdAt, id }: LibraryCursor): string {
  return Buffer.from(JSON.stringify([createdAt.getTime(), id])).toString(
    'base64url',
  );
}

/** Decodes the `cursor` query value made by `encodeCursor`. */
export const cursorSchema = z
  .string()
  .transform((value, ctx): unknown => {
    try {
      return JSON.parse(Buffer.from(value, 'base64url').toString());
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Malformed cursor' });
      return z.NEVER;
    }
  })
  .pipe(z.tuple([z.int().min(0).max(MAX_TIME), z.uuid()]))
  .transform(([time, id]): LibraryCursor => ({
    createdAt: new Date(time),
    id,
  }));

/** The body of `PATCH /videos/:id`: one or both fields, and nothing else
 * (AC-5). An empty description is stored as `null`. */
export const editVideoSchema = z
  .strictObject({
    title: titleSchema.exactOptional(),
    description: storableText
      .trim()
      .max(1000)
      .transform((text) => text || null)
      .exactOptional(),
  })
  .refine((changes) => Object.keys(changes).length > 0, 'Nothing to edit');

export type EditVideo = z.infer<typeof editVideoSchema>;
