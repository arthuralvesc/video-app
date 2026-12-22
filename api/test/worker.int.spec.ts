import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PgBoss, type SendOptions } from 'pg-boss';
import { WorkerModule } from '../src/app/worker/worker.module.js';
import {
  JOB_HANDLERS,
  type JobHandler,
  WORKER_TIMING,
} from '../src/app/worker/worker.service.js';
import { PrismaService } from '../src/db/prisma.service.js';
import { QueueService } from '../src/lib/queue/queue.service.js';
import { loadSettings } from '../src/lib/settings/settings.js';
import { prisma, truncateAll } from './support/db.js';
import { clearJobs } from './support/queue.js';
import { testDatabaseUrl } from './support/test-database.js';

const settings = loadSettings({
  ...process.env,
  NODE_ENV: 'test',
  DATABASE_URL: testDatabaseUrl(),
});

const timing = {
  pollSeconds: 0.5,
  stopTimeoutMs: 5_000,
};

/** Queues and reads jobs, under a name that `connections()` doesn't count. */
const sender = new PgBoss({
  connectionString: testDatabaseUrl(),
  application_name: 'test',
  migrate: false,
  supervise: false,
  schedule: false,
  registerInstance: false,
});

let app: INestApplication | undefined;

async function start(handler?: JobHandler) {
  const module = await Test.createTestingModule({
    imports: [WorkerModule.forRoot(settings)],
  })
    .overrideProvider(JOB_HANDLERS)
    .useValue(new Map(handler && [['NORMALIZE', handler]]))
    .overrideProvider(WORKER_TIMING)
    .useValue(timing)
    .compile();
  app = module.createNestApplication({ logger: false });
  await app.listen(0, '127.0.0.1');
  return { app, queue: app.get(QueueService) };
}

async function close() {
  const closing = app?.close();
  app = undefined;
  await closing;
}

async function send(options: SendOptions = {}) {
  const videoId = randomUUID();
  const id = await sender.send('NORMALIZE', { videoId }, options);
  return { id: id as string, videoId };
}

const until = (check: () => unknown) =>
  vi.waitFor(check, { timeout: 10_000, interval: 25 });

const untilState = (id: string, state: string) =>
  until(async () =>
    expect(await sender.getJobById('NORMALIZE', id)).toMatchObject({ state }),
  );

async function connections() {
  const [row] = await prisma.$queryRaw<{ count: number }[]>`
    SELECT count(*)::int AS count FROM pg_stat_activity
    WHERE datname = current_database() AND application_name LIKE 'pgboss%'`;
  return row?.count;
}

beforeAll(async () => {
  await sender.start();
  await sender.createQueue('NORMALIZE', { retryLimit: 0 });
});

beforeEach(async () => {
  await truncateAll();
  await clearJobs();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await close();
});

afterAll(async () => {
  await sender.stop();
  await prisma.$disconnect();
});

describe('worker (plan #13)', () => {
  it('runs a job queued before startup, with its video ID', async () => {
    const { id, videoId } = await send();
    const handler = vi.fn<JobHandler>(async () => {});
    await start(handler);

    await untilState(id, 'completed');
    expect(handler.mock.calls).toEqual([
      [{ videoId, signal: expect.any(AbortSignal) as AbortSignal }],
    ]);
  });

  it('never runs two jobs at once', async () => {
    const jobs = [await send(), await send()];
    let running = 0;
    let most = 0;
    await start(async () => {
      most = Math.max(most, ++running);
      await sleep(700); // Longer than a poll.
      running--;
    });

    for (const { id } of jobs) await untilState(id, 'completed');
    expect(most).toBe(1);
  });

  it('runs a delayed job (FR-2)', async () => {
    const { id } = await send({ startAfter: 2 });
    await start(async () => {});

    await untilState(id, 'completed');
  });

  it('runs a failing job once and logs no content (US-6)', async () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockReturnValue();
    const { id, videoId } = await send();
    const handler = vi.fn<JobHandler>(async () => {
      throw new TypeError('secret title');
    });
    await start(handler);

    await untilState(id, 'failed');
    expect(handler).toHaveBeenCalledTimes(1);
    expect(error.mock.calls).toEqual([
      [
        {
          event: 'job.failed',
          videoId,
          stage: 'NORMALIZE',
          error: 'TypeError',
        },
      ],
    ]);
  });

  it('lets a running job finish, with its database write, when it closes', async () => {
    const { id } = await send();
    const gate = new AbortController();
    const handler = vi.fn<JobHandler>(async () => {
      await sleep(20_000, undefined, { signal: gate.signal }).catch(() => {});
      await worker.app.get(PrismaService).video.create({
        data: {
          ownerId: 'user_test',
          title: 'A video',
          sizeBytes: 1_000n,
          sourceKey: 'videos/x/source',
        },
      });
    });
    const worker = await start(handler);
    await until(() => expect(handler).toHaveBeenCalled());
    const stop = vi.spyOn(worker.queue, 'stop');

    const closed = close();
    await until(() => expect(stop).toHaveBeenCalled());
    gate.abort();
    await closed;

    expect(await prisma.video.count()).toBe(1);
    await untilState(id, 'completed');
  });

  it('fails to start when pg-boss does, and still closes', async () => {
    vi.spyOn(QueueService.prototype, 'ready').mockRejectedValueOnce(
      new Error('pg-boss is not installed'),
    );

    await expect(start(async () => {})).rejects.toThrow('not installed');
    await close();
  });

  it('checks pg-boss, then leaves jobs waiting without connections, when it has no handlers', async () => {
    const ready = vi.spyOn(QueueService.prototype, 'ready');
    const { id } = await send();
    await start();

    expect(ready).toHaveBeenCalledTimes(1);
    await until(async () => expect(await connections()).toBe(0));
    await untilState(id, 'created');
  });
});
