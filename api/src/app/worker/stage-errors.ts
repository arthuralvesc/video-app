/** Shown to the owner. Fixed texts, never an error's message (US-6). */
export type PermanentReason =
  'too long' | 'unsupported file' | 'no speech' | 'unsupported language';

/** The reason once the retries run out. */
export const PROCESSING_FAILED = 'processing failed';

/** Fails the video at once: another attempt would end the same way. */
export class PermanentError extends Error {
  override readonly name = 'PermanentError';

  constructor(readonly reason: PermanentReason) {
    super(reason);
  }
}
