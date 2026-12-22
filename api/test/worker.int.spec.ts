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

// The periodic check is out of reach, so a test passes only through what it names.
const timing = {
  pollSeconds: 0.5,
  idleCheckMs: 100,
  recheckMs: 600_000,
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

async function start(handler?: JobHandler, changes?: Partial<typeof timing>) {
  const module = await Test.createTestingModule({
    imports: [WorkerModule.forRoot(settings)],
  })
    .overrideProvider(JOB_HANDLERS)
    .useValue(new Map(handler && [['NORMALIZE', handler]]))
    .overrideProvider(WORKER_TIMING)
    .useValue({ ...timing, ...changes })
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

async function wake() {
  const url = `${await app?.getUrl()}/wake`;
  expect((await fetch(url, { method: 'POST' })).status).toBe(202);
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

const untilAsleep = () =>
  until(async () => expect(await connections()).toBe(0));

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

  it('sleeps without connections when the queue is empty, until /wake', async () => {
    await start(async () => {}, { idleCheckMs: 1_000 });
    expect(await connections()).toBeGreaterThan(0);
    await untilAsleep();

    const { id } = await send();
    await wake();
    await untilState(id, 'completed');
  });

  it('wakes again when /wake arrives while it is falling asleep', async () => {
    const { queue } = await start(async () => {}, { idleCheckMs: 1_000 });
    const stop = queue.stop.bind(queue);
    let id = '';
    vi.spyOn(queue, 'stop').mockImplementationOnce(async (options) => {
      ({ id } = await send());
      await wake();
      await stop(options);
    });

    await until(() => expect(id).not.toBe(''));
    await untilState(id, 'completed');
  });

  it('stays awake for a delayed job (FR-2)', async () => {
    const { id } = await send({ startAfter: 2 });
    await start(async () => {});

    await untilState(id, 'completed');
  });

  it('finds a job without /wake at the next periodic check', async () => {
    await start(async () => {}, { recheckMs: 500 });
    await untilAsleep();

    const { id } = await send();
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
    await untilAsleep();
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

  it('does not abort a job it claimed while falling asleep', async () => {
    const { id } = await send();
    let aborted: boolean | undefined;
    await start(
      async ({ signal }) => {
        // The idle checks no longer see the job, as if it was claimed after them.
        await prisma.$executeRaw`
          UPDATE pgboss.job SET state = 'completed' WHERE id = ${id}::uuid`;
        await sleep(2_500);
        aborted = signal.aborted;
      },
      { stopTimeoutMs: 1_000 },
    );

    await until(() => expect(aborted).toBe(false));
    await untilAsleep();
  });

  it('stays awake for a retry queued by a job it claimed while falling asleep (FR-2)', async () => {
    const first = await send();
    let retry = '';
    await start(async ({ videoId }) => {
      if (videoId !== first.videoId) return;
      // As above: the idle checks no longer see the job.
      await prisma.$executeRaw`
        UPDATE pgboss.job SET state = 'completed' WHERE id = ${first.id}::uuid`;
      await sleep(1_500);
      ({ id: retry } = await send({ startAfter: 1 }));
    });

    await until(() => expect(retry).not.toBe(''));
    await untilState(retry, 'completed');
    await untilAsleep();
  });

  it('counts a failing idle check as work, and logs no content (US-6)', async () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockReturnValue();
    const { id } = await send();
    const gate = new AbortController();
    const handler = vi.fn<JobHandler>(async () => {
      await sleep(20_000, undefined, { signal: gate.signal }).catch(() => {});
    });
    const { app, queue } = await start(handler);
    await until(() => expect(handler).toHaveBeenCalled());
    const offWork = vi.spyOn(queue.boss, 'offWork');
    const stop = vi.spyOn(queue, 'stop');
    const check = vi
      .spyOn(app.get(PrismaService), '$queryRaw')
      .mockRejectedValue(new TypeError('secret title'));

    await until(() => expect(check.mock.calls.length).toBeGreaterThan(3));
    expect(offWork).not.toHaveBeenCalled();
    expect(stop).not.toHaveBeenCalled();
    expect(handler.mock.lastCall?.[0].signal.aborted).toBe(false);
    for (const call of error.mock.calls) {
      expect(call).toEqual([
        { event: 'worker.check_failed', error: 'TypeError' },
      ]);
    }
    check.mockRestore();
    gate.abort();
    await untilState(id, 'completed');
  });

  it('stops waiting at the time limit when it closes while falling asleep (plan #13)', async () => {
    const { id } = await send();
    const gate = new AbortController();
    const handler = vi.fn<JobHandler>(async () => {
      // As above: the idle checks no longer see the job. It ignores its signal.
      await prisma.$executeRaw`
        UPDATE pgboss.job SET state = 'completed' WHERE id = ${id}::uuid`;
      await sleep(20_000, undefined, { signal: gate.signal }).catch(() => {});
    });
    const { queue } = await start(handler, { stopTimeoutMs: 1_500 });
    const offWork = vi.spyOn(queue.boss, 'offWork');
    await until(() => expect(offWork).toHaveBeenCalled());

    const from = performance.now();
    await close();
    const took = performance.now() - from;
    gate.abort();
    expect(took).toBeGreaterThan(1_400);
    expect(took).toBeLessThan(5_000);
    expect(handler.mock.lastCall?.[0].signal.aborted).toBe(true);
  });

  it('tries again soon when it fails to wake', async () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockReturnValue();
    const { queue } = await start(async () => {});
    await untilAsleep();
    vi.spyOn(queue, 'ready').mockRejectedValueOnce(new Error('secret'));

    const { id } = await send();
    await wake();
    await untilState(id, 'completed');
    expect(error.mock.calls).toEqual([
      [{ event: 'worker.failed', error: 'Error' }],
    ]);
  });

  it('closes while it is waking, without starting a job', async () => {
    const handler = vi.fn<JobHandler>(async () => {});
    const { queue } = await start(handler);
    await untilAsleep();
    await send();
    const ready = queue.ready.bind(queue);
    let closed: Promise<void> | undefined;
    vi.spyOn(queue, 'ready').mockImplementationOnce(async () => {
      closed = close();
      await ready();
    });

    await wake();
    await until(() => expect(closed).toBeDefined());
    await closed;
    await untilAsleep();
    expect(handler).not.toHaveBeenCalled();
  });

  it('closes while an idle check gets no answer (plan #13)', async () => {
    const { app } = await start(async () => {}, { idleCheckMs: 1_000 });
    const check = vi
      .spyOn(app.get(PrismaService), '$queryRaw')
      .mockReturnValue(new Promise(() => {}) as never);
    await until(() => expect(check).toHaveBeenCalled());

    const closed = close().then(() => 'closed');
    expect(await Promise.race([closed, sleep(3_000, 'stuck')])).toBe('closed');
  });

  it('closes while it is starting, without a job or a connection (plan #13)', async () => {
    const { id } = await send();
    const handler = vi.fn<JobHandler>(async () => {});
    let closed: Promise<void> | undefined;
    vi.spyOn(QueueService.prototype, 'ready').mockImplementationOnce(
      async function (this: QueueService) {
        const starting = this.ready(); // The real one: this runs once.
        closed = app?.close();
        await starting;
      },
    );

    await start(handler);
    expect(closed).toBeDefined();
    await closed;
    await sleep(1_000); // Longer than a poll.
    expect(await connections()).toBe(0);
    expect(handler).not.toHaveBeenCalled();
    await untilState(id, 'created');
  });

  it('fails to start when pg-boss does, and still closes', async () => {
    vi.spyOn(QueueService.prototype, 'ready').mockRejectedValueOnce(
      new Error('pg-boss is not installed'),
    );

    await expect(start(async () => {})).rejects.toThrow('not installed');
    await close();
  });

  it('checks pg-boss once, then leaves jobs waiting and stays asleep, when it has no handlers', async () => {
    const ready = vi.spyOn(QueueService.prototype, 'ready');
    const { id } = await send();
    await start();

    await untilAsleep();
    await wake();
    await sleep(3 * timing.idleCheckMs);
    expect(ready).toHaveBeenCalledTimes(1);
    await untilState(id, 'created');
  });
});
