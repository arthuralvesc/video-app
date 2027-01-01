import type { UpdateQueueOptions } from 'pg-boss';
import type { Stage } from '../../db/generated/client.js';

/** One queue per stage (ADR 0003). Jobs wait there until the stage has a handler. */
export const QUEUES = {
  NORMALIZE: options(3 * 60 * 60),
  EXTRACT_AUDIO: options(60 * 60),
  TRANSCRIBE: options(60 * 60),
  ENRICH: options(15 * 60),
  EMBED: options(15 * 60),
} satisfies Record<Stage, UpdateQueueOptions>;

function options(expireInSeconds: number) {
  return {
    // The app schedules retries.
    retryLimit: 0,
    expireInSeconds,
    // A job without a heartbeat for this long has crashed (FR-8).
    heartbeatSeconds: 120,
    // The default of 14 days could delete jobs still waiting for #16.
    retentionSeconds: 90 * 24 * 60 * 60,
  };
}

export type QueueName = keyof typeof QUEUES;

/** The whole payload: no titles or other content (US-6). */
export type StageJob = { videoId: string };
