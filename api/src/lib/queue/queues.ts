import type { UpdateQueueOptions } from 'pg-boss';
import type { Stage } from '../../db/generated/client.js';

/** One queue per stage (ADR 0003), only for stages that exist so far. */
export const QUEUES = {
  NORMALIZE: {
    // The app schedules retries.
    retryLimit: 0,
    expireInSeconds: 3 * 60 * 60,
    // The default of 14 days could delete jobs still waiting for #16.
    retentionSeconds: 90 * 24 * 60 * 60,
  },
} satisfies Partial<Record<Stage, UpdateQueueOptions>>;

export type QueueName = keyof typeof QUEUES;

/** The whole payload: no titles or other content (US-6). */
export type StageJob = { videoId: string };
