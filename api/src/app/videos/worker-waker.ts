import { setTimeout } from 'node:timers/promises';
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { QueueName } from '../../lib/queue/queues.js';
import { SETTINGS } from '../../lib/settings/settings.module.js';
import type { Settings } from '../../lib/settings/settings.js';

const TRIES = 3;
const TIMEOUT_MS = 2_000;
/** Without it, a refused connection would use up every try at once. */
const PAUSE_MS = 1_000;

/** Tells the sleeping worker that there is a job (ADR 0003). */
@Injectable()
export class WorkerWaker implements OnModuleDestroy {
  private readonly logger = new Logger(WorkerWaker.name);
  private readonly shutdown = new AbortController();
  private readonly url: URL;

  constructor(@Inject(SETTINGS) settings: Settings) {
    this.url = new URL('/wake', settings.WORKER_URL);
  }

  /** Never rejects, so callers need not wait for it. If every try fails, the
   * worker finds the job at its next periodic check. */
  async wake(videoId: string, stage: QueueName): Promise<void> {
    const { signal } = this.shutdown;
    let error = await this.request();
    for (let tries = 1; error && tries < TRIES; tries++) {
      // Ends early on a shutdown, and then the remaining tries fail at once.
      await setTimeout(PAUSE_MS, undefined, { signal }).catch(() => undefined);
      error = await this.request();
    }
    if (error) {
      this.logger.error({ event: 'worker.wake_failed', videoId, stage, error });
    }
  }

  /** Pending tries must not keep the API alive. */
  onModuleDestroy(): void {
    this.shutdown.abort();
  }

  /** Returns the error's name if the try failed. */
  private async request(): Promise<string | undefined> {
    try {
      const response = await fetch(this.url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.any([
          this.shutdown.signal,
          AbortSignal.timeout(TIMEOUT_MS),
        ]),
      });
      await response.body?.cancel();
      return response.ok ? undefined : `Http${response.status}`;
    } catch (error) {
      return error instanceof Error ? error.name : 'Error';
    }
  }
}
