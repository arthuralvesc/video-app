import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { inspect } from 'node:util';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PgBoss, type SendOptions } from 'pg-boss';
import { LibraryService } from '../src/app/videos/library.service.js';
import { RetryService } from '../src/app/videos/retry.service.js';
import type { WorkerWaker } from '../src/app/videos/worker-waker.js';
import { PermanentError } from '../src/app/worker/stage-errors.js';
import {
  STAGE_HANDLERS,
  type StageHandler,
} from '../src/app/worker/stage-runner.js';
import { WorkerModule } from '../src/app/worker/worker.module.js';
import {
  WORKER_TIMING,
  WorkerService,
  workerTiming,
} from '../src/app/worker/worker.service.js';
import type { Stage } from '../src/db/generated/client.js';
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
  idleCheckMs: 100,
  recheckMs: 600_000,
  stopTimeoutMs: 5_000,
};

// A literal, not `Object.values(Stage)`, so a changed order fails here.
const STAGES: Stage[] = [
  'NORMALIZE',
  'EXTRACT_AUDIO',
  'TRANSCRIBE',
  'ENRICH',
  'EMBED',
];

const sender = new PgBoss({
  connectionString: testDatabaseUrl(),
  migrate: false,
  supervise: false,
  schedule: false,
  registerInstance: false,
});

let app: INestApplication | undefined;

/** Queue the jobs first: nothing here wakes a sleeping worker. */
async function start(handlers: [Stage, StageHandler][], timings = timing) {
  const module = await Test.createTestingModule({
    imports: [WorkerModule.forRoot(settings)],
  })
    .overrideProvider(STAGE_HANDLERS)
    .useValue(new Map(handlers))
    .overrideProvider(WORKER_TIMING)
    .useValue(timings)
    .compile();
  app = module.createNestApplication({ logger: false });
  await app.listen(0, '127.0.0.1');
}

const send = (videoId: string, options: SendOptions = {}) =>
  sender.send('NORMALIZE', { videoId }, options);

async function uploadedVideo(options?: SendOptions) {
  const { id } = await prisma.video.create({
    data: {
      ownerId: 'user_test',
      title: 'A video',
      state: 'UPLOADED',
      sizeBytes: 1_000n,
      sourceKey: 'videos/x/original',
    },
  });
  await send(id, options);
  return id;
}

const getVideo = (id: string) =>
  prisma.video.findUniqueOrThrow({ where: { id } });

async function stageStates(videoId: string) {
  const rows = await prisma.videoStage.findMany({
    where: { videoId },
    orderBy: { stage: 'asc' },
  });
  return rows.map(({ stage, state }) => [stage, state]);
}

/** The video's `NORMALIZE` stage. */
const getStage = (videoId: string) =>
  prisma.videoStage.findUniqueOrThrow({
    where: { videoId_stage: { videoId, stage: 'NORMALIZE' } },
  });

const jobs = (stage: Stage) =>
  prisma.$queryRaw<{ state: string; data: unknown }[]>`
    SELECT state::text, data FROM pgboss.job WHERE name = ${stage}`;

/** Every job of the stage has ended, whether or not it failed. */
const untilEnded = (stage: Stage) =>
  vi.waitFor(
    async () => {
      const states = (await jobs(stage)).map(({ state }) => state);
      expect(states).not.toEqual([]);
      for (const state of states) {
        expect(['completed', 'failed']).toContain(state);
      }
    },
    { timeout: 15_000, interval: 25 },
  );

/** Waits for `NORMALIZE`'s next retry and returns its delay in seconds. */
const untilRetry = () =>
  vi.waitFor(
    async () => {
      const delays = await prisma.$queryRaw<{ seconds: number }[]>`
        SELECT extract(epoch FROM start_after - created_on)::float8 AS seconds
        FROM pgboss.job
        WHERE name = 'NORMALIZE' AND state = 'created'
          AND start_after > created_on`;
      expect(delays, 'delayed retries').toHaveLength(1);
      return delays[0]?.seconds;
    },
    { timeout: 10_000, interval: 25 },
  );

/** Makes each of the 3 retries due at once, and returns the delays they had. */
async function runRetries() {
  const delays: unknown[] = [];
  while (delays.length < 3) {
    delays.push(await untilRetry());
    await prisma.$executeRaw`
      UPDATE pgboss.job SET start_after = created_on
      WHERE name = 'NORMALIZE' AND state = 'created'`;
  }
  return delays;
}

/** The owner's retry, with its own queue connection as in the API. */
async function retryByHand(videoId: string) {
  const db = prisma as PrismaService;
  const queue = new QueueService(settings, {
    supervise: false,
    registerInstance: false,
  });
  const wake = async () => app!.get(WorkerService).wake();
  const waker = { wake } as unknown as WorkerWaker;
  const retries = new RetryService(db, new LibraryService(db), queue, waker);
  try {
    await retries.retry('user_test', videoId);
  } finally {
    await queue.stop();
  }
}

const spyOnLog = (level: 'log' | 'warn' | 'error') =>
  vi.spyOn(Logger.prototype, level).mockReturnValue();
let log: ReturnType<typeof spyOnLog>;
let warn: ReturnType<typeof spyOnLog>;
let error: ReturnType<typeof spyOnLog>;

/** The runner's own entries: Nest and pg-boss log too. */
const stageEvents = () =>
  [...log.mock.calls, ...warn.mock.calls]
    .map(([entry]) => entry as { event?: string })
    .filter(({ event }) => event?.startsWith('stage.'));

/** `attempt` only if the job started one. */
function expectSkippedOnce(videoId: string, attempt?: number) {
  expect(stageEvents()).toEqual([
    { event: 'stage.skipped', videoId, stage: 'NORMALIZE', attempt },
  ]);
  expect(error).not.toHaveBeenCalled();
}

beforeAll(async () => {
  await sender.start();
  await sender.createQueue('NORMALIZE', { retryLimit: 0 });
});

beforeEach(async () => {
  await truncateAll();
  await clearJobs();
  log = spyOnLog('log');
  warn = spyOnLog('warn');
  error = spyOnLog('error');
});

afterEach(async () => {
  vi.restoreAllMocks();
  await app?.close();
  app = undefined;
});

afterAll(async () => {
  await sender.stop();
  await prisma.$disconnect();
});

describe('stage runner (plan #14)', () => {
  it('runs the 5 stages in order, each once, then the video is ready (PR-3)', async () => {
    const videoId = await uploadedVideo();
    const seen: unknown[] = [];
    await start(
      STAGES.map((stage) => [
        stage,
        async (job) => {
          const { state } = await getVideo(job.videoId);
          seen.push([stage, state, await stageStates(job.videoId)]);
        },
      ]),
    );

    await untilEnded('EMBED');
    const statesDuring = (running: number) =>
      STAGES.map((stage, index) => {
        if (index === running) return [stage, 'RUNNING'];
        return [stage, index < running ? 'SUCCEEDED' : 'PENDING'];
      });
    expect(seen).toEqual(
      STAGES.map((stage, index) => [stage, 'PROCESSING', statesDuring(index)]),
    );
    expect(await stageStates(videoId)).toEqual(statesDuring(STAGES.length));
    expect((await getVideo(videoId)).state).toBe('READY');
    expect(await prisma.videoStage.count({ where: { attempts: 1 } })).toBe(5);
    expect(error).not.toHaveBeenCalled();
  });

  it('is not ready while the last stage has not succeeded (PR-3)', async () => {
    const videoId = await uploadedVideo();
    const firstFour = STAGES.slice(0, 4);
    await start(firstFour.map((stage) => [stage, async () => {}]));

    await untilEnded('ENRICH');
    expect(await stageStates(videoId)).toEqual([
      ...firstFour.map((stage) => [stage, 'SUCCEEDED']),
      ['EMBED', 'PENDING'],
    ]);
    expect((await getVideo(videoId)).state).toBe('PROCESSING');
  });

  it('saves the results and leaves one job waiting for a stage without a handler', async () => {
    const videoId = await uploadedVideo();
    const handler: StageHandler = async () => async (tx) => {
      await tx.video.update({
        where: { id: videoId },
        data: { playbackKey: 'playback' },
      });
    };
    await start([['NORMALIZE', handler]]);

    await untilEnded('NORMALIZE');
    expect((await getVideo(videoId)).playbackKey).toBe('playback');
    expect(await jobs('EXTRACT_AUDIO')).toEqual([
      { state: 'created', data: { videoId } },
    ]);
  });

  it('holds no transaction open while the handler runs', async () => {
    const videoId = await uploadedVideo();
    const handler: StageHandler = async () => {
      await prisma.$transaction([
        prisma.$executeRaw`SET LOCAL lock_timeout = '1s'`,
        prisma.video.update({
          where: { id: videoId },
          data: { title: 'Edited' },
        }),
      ]);
    };
    await start([['NORMALIZE', handler]]);

    await untilEnded('NORMALIZE');
    expect((await getVideo(videoId)).title).toBe('Edited');
    expect((await stageStates(videoId))[0]).toEqual(['NORMALIZE', 'SUCCEEDED']);
  });

  it.each([
    'the save function, after its writes,',
    'queuing the next stage, after the save,',
  ])('saves nothing and retries when %s fails', async (failing) => {
    const videoId = await uploadedVideo();
    const written = vi.fn();
    const handler: StageHandler = async () => async (tx) => {
      await tx.video.update({
        where: { id: videoId },
        data: { playbackKey: 'playback' },
      });
      written();
      if (failing.startsWith('the save')) throw new Error('save failed');
      const queue = app!.get(QueueService);
      vi.spyOn(queue, 'send').mockRejectedValueOnce(new Error('send failed'));
    };
    await start([['NORMALIZE', handler]]);

    expect(await untilRetry()).toBe(10);
    expect(written).toHaveBeenCalledTimes(1);
    expect((await getVideo(videoId)).playbackKey).toBeNull();
    expect((await getStage(videoId)).state).toBe('PENDING');
    expect(await jobs('EXTRACT_AUDIO')).toEqual([]);
  });

  it('skips a second job for a stage that succeeded', async () => {
    const videoId = await uploadedVideo();
    await send(videoId);
    const handler = vi.fn<StageHandler>(async () => {});
    await start([['NORMALIZE', handler]]);

    await untilEnded('NORMALIZE');
    expect(handler).toHaveBeenCalledTimes(1);
    expect(await jobs('EXTRACT_AUDIO')).toHaveLength(1);
    expect((await stageStates(videoId))[0]).toEqual(['NORMALIZE', 'SUCCEEDED']);
    expectSkippedOnce(videoId);
  });

  it('skips a job whose video was deleted', async () => {
    const videoId = randomUUID();
    await send(videoId);
    const handler = vi.fn<StageHandler>(async () => {});
    await start([['NORMALIZE', handler]]);

    await untilEnded('NORMALIZE');
    expect(handler).not.toHaveBeenCalled();
    expect(await prisma.videoStage.count()).toBe(0);
    expect(await jobs('EXTRACT_AUDIO')).toEqual([]);
    expectSkippedOnce(videoId);
  });

  it('discards the results of a video deleted while its handler runs', async () => {
    const videoId = await uploadedVideo();
    const save = vi.fn(async () => {});
    const handler: StageHandler = async () => {
      await prisma.video.delete({ where: { id: videoId } });
      return save;
    };
    await start([['NORMALIZE', handler]]);

    await untilEnded('NORMALIZE');
    expect(save).not.toHaveBeenCalled();
    expect(await prisma.videoStage.count()).toBe(0);
    expect(await jobs('EXTRACT_AUDIO')).toEqual([]);
    expectSkippedOnce(videoId, 1);
  });

  it('discards the results of an attempt that a newer one replaced', async () => {
    const videoId = await uploadedVideo();
    const save = vi.fn(async () => {});
    const handler: StageHandler = async () => {
      await prisma.videoStage.updateMany({
        where: { videoId, stage: 'NORMALIZE' },
        data: { attempts: 2 },
      });
      return save;
    };
    await start([['NORMALIZE', handler]]);

    await untilEnded('NORMALIZE');
    expect(save).not.toHaveBeenCalled();
    expect((await stageStates(videoId))[0]).toEqual(['NORMALIZE', 'RUNNING']);
    expect(await jobs('EXTRACT_AUDIO')).toEqual([]);
    expectSkippedOnce(videoId, 1);
  });
});

describe('stage failures (plan #14)', () => {
  it('fails after 4 attempts, with retries 10, 20 and 30 s after each failure (FR-1, FR-2)', async () => {
    const videoId = await uploadedVideo();
    const handler = vi.fn<StageHandler>().mockRejectedValue(new TypeError());
    await start([['NORMALIZE', handler]]);

    expect(await runRetries()).toEqual([10, 20, 30]);
    await untilEnded('NORMALIZE');
    expect(handler).toHaveBeenCalledTimes(4);
    expect(await getStage(videoId)).toMatchObject({
      state: 'FAILED',
      attempts: 4,
      error: 'processing failed',
    });
    expect((await getVideo(videoId)).state).toBe('FAILED');
    expect(await jobs('EXTRACT_AUDIO')).toEqual([]);
    expect(stageEvents()).toEqual(
      [10, 20, 30, null].map((retryInSeconds, index) => ({
        event: 'stage.failed',
        videoId,
        stage: 'NORMALIZE',
        attempt: index + 1,
        error: 'TypeError',
        retryInSeconds,
      })),
    );
    expect(error).not.toHaveBeenCalled();
  });

  it('shows the owner the failed stage and reason within 10 s of the 4th failure (FR-3)', async () => {
    const videoId = await uploadedVideo();
    const library = new LibraryService(prisma as PrismaService);
    let failedAt = 0;
    const handler: StageHandler = async () => {
      failedAt = performance.now();
      throw new Error('temporary');
    };
    await start([['NORMALIZE', handler]]);

    await runRetries();
    await vi.waitFor(
      async () => {
        expect(await library.get('user_test', videoId)).toMatchObject({
          state: 'FAILED',
          failure: { stage: 'NORMALIZE', reason: 'processing failed' },
        });
      },
      { timeout: 15_000, interval: 25 },
    );
    expect(performance.now() - failedAt).toBeLessThan(10_000);
    expect((await getStage(videoId)).attempts).toBe(4);
  });

  it('succeeds on the 4th attempt and queues the next stage (FR-1)', async () => {
    const videoId = await uploadedVideo();
    let calls = 0;
    const handler: StageHandler = async () => {
      if (++calls < 4) throw new Error('temporary');
    };
    await start([['NORMALIZE', handler]]);

    await runRetries();
    await untilEnded('NORMALIZE');
    expect(await getStage(videoId)).toMatchObject({
      state: 'SUCCEEDED',
      attempts: 4,
      error: null,
    });
    expect((await getVideo(videoId)).state).toBe('PROCESSING');
    expect(await jobs('EXTRACT_AUDIO')).toHaveLength(1);
  });

  it('starts the first retry 10 to 15 s after the failure, with the production timings (FR-2)', async () => {
    await uploadedVideo();
    const calls: number[] = [];
    const handler: StageHandler = async () => {
      calls.push(performance.now());
      if (calls.length === 1) throw new Error('temporary');
    };
    await start([['NORMALIZE', handler]], workerTiming);

    await vi.waitFor(() => expect(calls).toHaveLength(2), { timeout: 20_000 });
    const [failed = 0, retried = 0] = calls;
    expect(retried - failed).toBeGreaterThanOrEqual(10_000);
    expect(retried - failed).toBeLessThanOrEqual(15_000);
  });

  it.each([
    'too long',
    'unsupported file',
    'no speech',
    'unsupported language',
  ] as const)('fails at once when permanent: %s', async (reason) => {
    const videoId = await uploadedVideo();
    const handler = vi
      .fn<StageHandler>()
      .mockRejectedValue(new PermanentError(reason));
    await start([['NORMALIZE', handler]]);

    await untilEnded('NORMALIZE');
    expect(handler).toHaveBeenCalledTimes(1);
    expect(await getStage(videoId)).toMatchObject({
      state: 'FAILED',
      attempts: 1,
      error: reason,
    });
    expect((await getVideo(videoId)).state).toBe('FAILED');
    expect(await jobs('NORMALIZE')).toHaveLength(1);
    expect(await jobs('EXTRACT_AUDIO')).toEqual([]);
    expect(stageEvents()).toMatchObject([
      { error: 'PermanentError', retryInSeconds: null },
    ]);
  });

  it('keeps the results of completed stages when a later one fails (FR-6)', async () => {
    const videoId = await uploadedVideo();
    const results = { playbackKey: 'playback', durationMs: 60_000 };
    const normalize: StageHandler = async () => async (tx) => {
      await tx.video.update({ where: { id: videoId }, data: results });
    };
    const extractAudio: StageHandler = async () => {
      throw new PermanentError('unsupported file');
    };
    await start([
      ['NORMALIZE', normalize],
      ['EXTRACT_AUDIO', extractAudio],
    ]);

    await untilEnded('EXTRACT_AUDIO');
    expect(await getVideo(videoId)).toMatchObject({
      ...results,
      state: 'FAILED',
    });
    expect((await stageStates(videoId)).slice(0, 2)).toEqual([
      ['NORMALIZE', 'SUCCEEDED'],
      ['EXTRACT_AUDIO', 'FAILED'],
    ]);
  });

  it("leaves an error's message in neither the logs nor the database (US-6)", async () => {
    await uploadedVideo();
    const handler: StageHandler = async () => {
      throw new Error('secret title');
    };
    await start([['NORMALIZE', handler]]);

    await runRetries();
    await untilEnded('NORMALIZE');
    const rows = await prisma.$queryRaw`
      SELECT row_to_json(job)::text FROM pgboss.job
      UNION ALL SELECT row_to_json(s)::text FROM "VideoStage" s
      UNION ALL SELECT row_to_json(v)::text FROM "Video" v`;
    const logged = [log, warn, error].map(({ mock }) => mock.calls);
    const everything = inspect([rows, logged], { depth: null });
    expect(everything).toContain('NORMALIZE');
    expect(everything).not.toContain('secret title');
  });

  it('does not repeat a stage whose finish committed but reported an error', async () => {
    const videoId = await uploadedVideo();
    const handler = vi.fn<StageHandler>(async () => {
      const db = app!.get(PrismaService);
      const transaction = db.$transaction.bind(db) as (
        ...args: unknown[]
      ) => Promise<unknown>;
      vi.spyOn(db, '$transaction').mockImplementationOnce(
        async (...args: unknown[]) => {
          await transaction(...args);
          throw new Error('connection lost');
        },
      );
    });
    await start([['NORMALIZE', handler]]);

    await untilEnded('NORMALIZE');
    expect(handler).toHaveBeenCalledTimes(1);
    expect((await getStage(videoId)).state).toBe('SUCCEEDED');
    expect(await jobs('NORMALIZE')).toHaveLength(1);
    expect(await jobs('EXTRACT_AUDIO')).toHaveLength(1);
    expectSkippedOnce(videoId, 1);
  });

  it('retries a handler that stops when its job expires', async () => {
    const videoId = await uploadedVideo({ expireInSeconds: 1 });
    const handler: StageHandler = async ({ signal }) => {
      await sleep(20_000, undefined, { signal });
    };
    await start([['NORMALIZE', handler]]);

    expect(await untilRetry()).toBe(10);
    expect(await getStage(videoId)).toMatchObject({
      state: 'PENDING',
      attempts: 1,
    });
    expect((await getVideo(videoId)).state).toBe('PROCESSING');
  });

  it.each([
    [
      'its video was deleted',
      (id: string) => prisma.video.delete({ where: { id } }),
    ],
    [
      'a newer attempt replaced it',
      (videoId: string) =>
        prisma.videoStage.updateMany({
          where: { videoId, stage: 'NORMALIZE' },
          data: { attempts: 2 },
        }),
    ],
  ])('ignores the failure of a handler when %s', async (_case, change) => {
    const videoId = await uploadedVideo();
    const handler: StageHandler = async () => {
      await change(videoId);
      throw new Error('file is gone');
    };
    await start([['NORMALIZE', handler]]);

    await untilEnded('NORMALIZE');
    expect(await jobs('NORMALIZE')).toHaveLength(1);
    expectSkippedOnce(videoId, 1);
  });

  it('records a failure that waits over 5 s for a lock (plan #14)', async () => {
    const videoId = await uploadedVideo();
    let locked: Promise<unknown> | undefined;
    const handler: StageHandler = async () => {
      await new Promise<void>((resolve) => {
        locked = prisma.$transaction(
          async (tx) => {
            await tx.$queryRaw`
              SELECT id FROM "Video" WHERE id = ${videoId}::uuid FOR UPDATE`;
            resolve();
            await sleep(6_000);
          },
          { timeout: 10_000 },
        );
      });
      throw new Error('temporary');
    };
    await start([['NORMALIZE', handler]]);

    await vi.waitFor(() => expect(locked).toBeDefined(), { timeout: 5_000 });
    await locked;
    expect(await untilRetry()).toBe(10);
    expect(await getStage(videoId)).toMatchObject({
      state: 'PENDING',
      attempts: 1,
    });
    expect(error).not.toHaveBeenCalled();
  });

  it('logs a failure it could not record, and runs the next job', async () => {
    const videoId = await uploadedVideo();
    const nextId = await uploadedVideo();
    const handler: StageHandler = async (job) => {
      if (job.videoId !== videoId) return;
      vi.spyOn(app!.get(PrismaService), '$transaction').mockRejectedValueOnce(
        new RangeError('database down'),
      );
      throw new TypeError('secret title');
    };
    await start([['NORMALIZE', handler]]);

    await untilEnded('NORMALIZE');
    // Not the handler's error: pg-boss stores the message of what it gets (US-6).
    expect(error.mock.calls).toEqual([
      [
        {
          event: 'job.failed',
          videoId,
          stage: 'NORMALIZE',
          error: 'RangeError',
        },
      ],
    ]);
    expect((await getStage(videoId)).state).toBe('RUNNING');
    expect((await getStage(nextId)).state).toBe('SUCCEEDED');
  });
});

describe('manual retry (plan #15)', () => {
  it('FR-4: reruns no stage that succeeded, and the video becomes ready', async () => {
    const videoId = await uploadedVideo();
    const runs: Stage[] = [];
    await start(
      STAGES.map((stage) => [
        stage,
        async () => {
          const again = runs.includes(stage);
          runs.push(stage);
          if (stage === 'EXTRACT_AUDIO' && !again) {
            throw new PermanentError('unsupported file');
          }
        },
      ]),
    );
    await untilEnded('EXTRACT_AUDIO');
    expect((await getVideo(videoId)).state).toBe('FAILED');

    await retryByHand(videoId);

    await untilEnded('EMBED');
    expect((await getVideo(videoId)).state).toBe('READY');
    expect(runs).toEqual([
      'NORMALIZE',
      'EXTRACT_AUDIO',
      'EXTRACT_AUDIO',
      'TRANSCRIBE',
      'ENRICH',
      'EMBED',
    ]);
  });

  it('FR-5: gives the failed stage exactly 4 more attempts, 10, 20 and 30 s apart', async () => {
    const videoId = await uploadedVideo();
    const handler = vi.fn<StageHandler>().mockRejectedValue(new Error());
    await start([['NORMALIZE', handler]]);
    await runRetries();
    await untilEnded('NORMALIZE');
    expect(handler).toHaveBeenCalledTimes(4);

    await retryByHand(videoId);

    expect(await runRetries()).toEqual([10, 20, 30]);
    await untilEnded('NORMALIZE');
    expect(handler).toHaveBeenCalledTimes(8);
    expect(await getStage(videoId)).toMatchObject({
      state: 'FAILED',
      attempts: 4,
      error: 'processing failed',
    });
    expect((await getVideo(videoId)).state).toBe('FAILED');
  });
});
