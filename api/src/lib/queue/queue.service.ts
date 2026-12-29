import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
} from '@nestjs/common';
import {
  type ConstructorOptions,
  fromPrisma,
  PgBoss,
  type StopOptions,
} from 'pg-boss';
import type { Prisma } from '../../db/generated/client.js';
import { SETTINGS } from '../settings/settings.module.js';
import type { Settings } from '../settings/settings.js';
import { type QueueName, QUEUES, type StageJob } from './queues.js';

export const QUEUE_OPTIONS = Symbol('QUEUE_OPTIONS');

/** The job queue (ADR 0003). It connects on `ready()`, so startup needs no database. */
@Injectable()
export class QueueService implements OnModuleDestroy {
  /** For workers. Stop it with `stop()`, so that `ready()` starts it again. */
  readonly boss: PgBoss;
  private readonly logger = new Logger(QueueService.name);
  private starting: Promise<void> | undefined;
  /** Settles, and never rejects, when the last requested start or stop ends. */
  private lastTurn: Promise<void> = Promise.resolve();

  constructor(
    @Inject(SETTINGS) settings: Settings,
    @Inject(QUEUE_OPTIONS) options: ConstructorOptions,
  ) {
    this.boss = new PgBoss({
      ...options,
      connectionString: settings.DATABASE_URL,
      // The tables come only from our migrations.
      migrate: false,
      schedule: false,
    });
    // An unhandled `error` event would stop the process. Names only: messages can hold content.
    this.boss.on('error', (error) =>
      this.logger.error({ event: 'queue.error', error: error.name ?? 'Error' }),
    );
    this.boss.on('warning', ({ data }) =>
      this.logger.warn({
        event: 'queue.warning',
        error: 'type' in data ? data.type : 'Warning',
      }),
    );
  }

  /** Starts pg-boss and sets up the queues. Calls share one start until it fails or stops. */
  ready(): Promise<void> {
    if (!this.starting) {
      const starting = this.inTurn(() => this.start()).catch(
        (error: unknown) => {
          if (this.starting === starting) this.starting = undefined;
          throw error;
        },
      );
      this.starting = starting;
    }
    return this.starting;
  }

  /** Queues a job in the caller's transaction. Call `ready()` before opening it.
   * `startAfter` is in seconds, from the start of that transaction. */
  async send(
    tx: Prisma.TransactionClient,
    queue: QueueName,
    job: StageJob,
    options: { startAfter?: number } = {},
  ): Promise<void> {
    const id = await this.boss.send(queue, job, {
      ...options,
      db: fromPrisma(tx),
    });
    if (!id) throw new Error(`pg-boss returned no job ID for ${queue}`);
  }

  /** Closes pg-boss's connections, after any start or stop requested before it. */
  async stop(options?: StopOptions): Promise<void> {
    this.starting = undefined;
    await this.inTurn(() => this.boss.stop(options));
  }

  async onModuleDestroy(): Promise<void> {
    await this.stop();
  }

  /** pg-boss breaks if it stops while `start()` is still setting up the queues. */
  private inTurn(step: () => Promise<void>): Promise<void> {
    const turn = this.lastTurn.then(step);
    this.lastTurn = turn.catch(() => {});
    return turn;
  }

  private async start(): Promise<void> {
    await this.boss.start();
    for (const [name, options] of Object.entries(QUEUES)) {
      await this.boss.createQueue(name, options);
      // `createQueue` alone keeps an existing queue's old options.
      await this.boss.updateQueue(name, options);
    }
  }
}
