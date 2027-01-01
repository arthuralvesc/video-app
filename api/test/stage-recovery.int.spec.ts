import { setTimeout as sleep } from 'node:timers/promises';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PgBoss, type SendOptions } from 'pg-boss';
import { StageRecovery } from '../src/app/worker/stage-recovery.js';
import {
  STAGE_HANDLERS,
  type StageHandler,
} from '../src/app/worker/stage-runner.js';
import { WorkerModule } from '../src/app/worker/worker.module.js';
import {
  WORKER_TIMING,
  workerTiming,
} from '../src/app/worker/worker.service.js';
import {
  Stage,
  type StageState,
  type VideoState,
} from '../src/db/generated/client.js';
import { QueueService } from '../src/lib/queue/queue.service.js';
import { QUEUES } from '../src/lib/queue/queues.js';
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
  heartbeatRefreshSeconds: 1,
  idleCheckMs: 100,
  recheckMs: 600_000,
  stopTimeoutMs: 5_000,
};

const STAGES = Object.values(Stage); // Order checked in stage-runner.int.spec.ts.

const sender = new PgBoss({
  connectionString: testDatabaseUrl(),
  migrate: false,
  supervise: false,
  schedule: false,
  registerInstance: false,
});

let app: INestApplication | undefined;
let logged: unknown[];

async function start(handlers: [Stage, StageHandler][], changes = {}) {
  const module = await Test.createTestingModule({
    imports: [WorkerModule.forRoot(settings)],
  })
    .overrideProvider(STAGE_HANDLERS)
    .useValue(new Map(handlers))
    .overrideProvider(WORKER_TIMING)
    .useValue({ ...timing, ...changes })
    .compile();
  app = module.createNestApplication({ logger: false });
  await app.listen(0, '127.0.0.1');
}

/** Starts a worker that neither checks by itself nor runs `NORMALIZE`. */
async function startIdle() {
  await start([['EMBED', async () => {}]], { idleCheckMs: 600_000 });
  return app!.get(StageRecovery);
}

/** A video whose stages before `stage` succeeded. No `stage`: no rows. */
async function createVideo(
  state: VideoState,
  stage?: Stage,
  stageState: StageState = 'PENDING',
  attempts = 0,
) {
  const names = STAGES.slice(0, stage ? STAGES.indexOf(stage) + 1 : 0);
  const rows = names.map((name) =>
    name === stage
      ? { stage: name, state: stageState, attempts }
      : { stage: name, state: 'SUCCEEDED' as const, attempts: 1 },
  );
  const { id } = await prisma.video.create({
    data: {
      ownerId: 'user_test',
      title: 'A video',
      state,
      sizeBytes: 1_000n,
      sourceKey: 'videos/x/original',
      stages: { create: rows },
    },
  });
  return id;
}

const send = (stage: Stage, videoId: string, options: SendOptions = {}) =>
  sender.send(stage, { videoId }, { heartbeatSeconds: 120, ...options });

/** A `RUNNING` stage whose worker last sent a heartbeat `secondsAgo`. */
async function claimedVideo(stage: Stage, attempts = 1, secondsAgo = 121) {
  const videoId = await createVideo('PROCESSING', stage, 'RUNNING', attempts);
  const id = await send(stage, videoId);
  expect(await sender.fetch(stage)).toMatchObject([{ id }]);
  await prisma.$executeRaw`
    UPDATE pgboss.job
    SET heartbeat_on = now() - ${secondsAgo}::int * interval '1 second'
    WHERE id = ${id}::uuid`;
  return videoId;
}

const getVideo = (id: string) =>
  prisma.video.findUniqueOrThrow({ where: { id } });

const getStage = (videoId: string, stage: Stage) =>
  prisma.videoStage.findUnique({
    where: { videoId_stage: { videoId, stage } },
  });

/** Jobs not claimed yet, with their delay in seconds. */
const waitingJobs = () =>
  prisma.$queryRaw`
    SELECT name AS stage, data->>'videoId' AS "videoId",
      extract(epoch FROM start_after - created_on)::float8 AS delay
    FROM pgboss.job WHERE state IN ('created', 'retry') ORDER BY delay`;

const until = (check: () => unknown) =>
  vi.waitFor(check, { timeout: 15_000, interval: 25 });

const interrupted = (videoId: string, stage: Stage) => ({
  event: 'stage.failed',
  videoId,
  stage,
  attempt: 1,
  error: 'StageInterrupted',
  retryInSeconds: 10,
});

beforeAll(async () => {
  await sender.start();
  for (const stage of STAGES) {
    await sender.createQueue(stage, { retryLimit: 0 });
  }
});

beforeEach(async () => {
  await truncateAll();
  await clearJobs();
  logged = [];
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation((entry: unknown) => {
      // Nest's own entries are text.
      if (typeof entry === 'object') logged.push(entry);
    });
  }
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

describe('crash recovery (plan #15)', () => {
  it.each(STAGES)('resumes after a crash during %s (FR-8)', async (stage) => {
    const videoId = await claimedVideo(stage);
    const ran: Stage[] = [];
    await start(STAGES.map((name) => [name, async () => void ran.push(name)]));

    await until(async () =>
      expect(await waitingJobs()).toEqual([{ stage, videoId, delay: 10 }]),
    );
    await prisma.$executeRaw`
      UPDATE pgboss.job SET start_after = created_on WHERE state = 'created'`;
    await until(async () =>
      expect((await getVideo(videoId)).state).toBe('READY'),
    );
    expect(ran).toEqual(STAGES.slice(STAGES.indexOf(stage)));
    expect((await getStage(videoId, stage))?.attempts).toBe(2);
    expect(logged).toEqual([interrupted(videoId, stage)]);
  });

  it('fails the video after a crash during the 4th attempt (FR-8)', async () => {
    const videoId = await claimedVideo('NORMALIZE', 4);
    const handler = vi.fn<StageHandler>(async () => {});
    await start([['NORMALIZE', handler]]);

    await until(async () =>
      expect((await getVideo(videoId)).state).toBe('FAILED'),
    );
    expect(await getStage(videoId, 'NORMALIZE')).toMatchObject({
      state: 'FAILED',
      attempts: 4,
      error: 'processing failed',
    });
    expect(await waitingJobs()).toEqual([]);
    expect(handler).not.toHaveBeenCalled();
  });

  it.each([
    ['a PENDING stage', 'EXTRACT_AUDIO', 2],
    ['an UPLOADED video with no stages', 'NORMALIZE', 0],
  ] as const)(
    'queues the lost job of %s without using an attempt (FR-8)',
    async (_case, stage, attempts) => {
      const videoId = await (attempts
        ? createVideo('PROCESSING', stage, 'PENDING', attempts)
        : createVideo('UPLOADED'));
      await start([[stage, async () => {}]]);

      await until(async () =>
        expect(await getStage(videoId, stage)).toMatchObject({
          state: 'SUCCEEDED',
          attempts: attempts + 1,
        }),
      );
      expect(logged).toEqual([{ event: 'stage.requeued', videoId, stage }]);
    },
  );

  it('notices a crash in time to resume within 5 min (FR-8)', () => {
    const limits = Object.values(QUEUES).map((queue) => queue.heartbeatSeconds);
    expect(limits).toEqual([120, 120, 120, 120, 120]);
    expect(workerTiming.heartbeatRefreshSeconds).toBe(20);
    expect(workerTiming.idleCheckMs).toBeLessThanOrEqual(30_000);
  });

  it('leaves alone videos that are not stopped (FR-8)', async () => {
    await claimedVideo('NORMALIZE', 1, 100);
    await send('NORMALIZE', await createVideo('UPLOADED'));
    const retried = await createVideo('PROCESSING', 'NORMALIZE', 'PENDING', 1);
    await send('NORMALIZE', retried, { startAfter: 30 });
    await createVideo('PENDING_UPLOAD');
    await createVideo('READY', 'EMBED', 'SUCCEEDED', 1);
    await createVideo('FAILED', 'NORMALIZE', 'FAILED', 4);
    const everything = () => prisma.$queryRaw`
      SELECT row_to_json(job)::text AS row FROM pgboss.job
      UNION ALL SELECT row_to_json(s)::text FROM "VideoStage" s
      UNION ALL SELECT row_to_json(v)::text FROM "Video" v ORDER BY row`;
    const before = await everything();

    await (await startIdle()).recover();
    expect(await everything()).toEqual(before);
    expect(logged).toEqual([]);
  });

  it('does not restart a handler that outlasts its heartbeat limit (FR-8)', async () => {
    const videoId = await createVideo('UPLOADED');
    await send('NORMALIZE', videoId, { heartbeatSeconds: 10 });
    const handler = vi.fn<StageHandler>(() => sleep(12_000));
    await start([['NORMALIZE', handler]]);

    await until(async () =>
      expect(await getStage(videoId, 'NORMALIZE')).toMatchObject({
        state: 'SUCCEEDED',
        attempts: 1,
      }),
    );
    expect(handler).toHaveBeenCalledTimes(1);
    expect(logged).toEqual([]);
  });

  it('sends heartbeats at the configured interval (FR-8)', async () => {
    const videoId = await createVideo('UPLOADED');
    // With this limit, pg-boss's default interval is 60 s.
    await send('NORMALIZE', videoId, { heartbeatSeconds: 120 });
    let finish = () => {};
    const running = new Promise<void>((resolve) => (finish = resolve));
    await start([['NORMALIZE', () => running]]);

    try {
      await until(async () =>
        expect(
          await prisma.$queryRaw`
            SELECT 1 AS sent FROM pgboss.job
            WHERE heartbeat_on > started_on + interval '500 ms'`,
        ).toEqual([{ sent: 1 }]),
      );
    } finally {
      finish();
    }
  });

  it('recovers the other videos when one fails, and tries it again (FR-8, US-6)', async () => {
    const stage = 'NORMALIZE';
    const ids = [await claimedVideo(stage), await claimedVideo(stage)];
    const recovery = await startIdle();
    vi.spyOn(app!.get(QueueService), 'send').mockRejectedValueOnce(
      new TypeError('private'),
    );

    // Still rejects, so that the worker stays awake to try again.
    await expect(recovery.recover()).rejects.toThrow(TypeError);
    const [job, ...others] = (await waitingJobs()) as { videoId: string }[];
    expect(others).toEqual([]);
    const recovered = job!.videoId;
    const failed = ids.find((id) => id !== recovered)!;
    expect(logged).toEqual([
      {
        event: 'stage.recovery_failed',
        videoId: failed,
        stage,
        attempt: 1,
        error: 'TypeError',
      },
      interrupted(recovered, stage),
    ]);

    await recovery.recover();
    expect(await waitingJobs()).toHaveLength(2);
  });

  it('queues one job per video when two checks overlap, and logs no content (FR-8, US-6)', async () => {
    const stage = 'NORMALIZE';
    const lost = await createVideo('UPLOADED');
    const crashed = await claimedVideo(stage);
    const recovery = await startIdle();

    await Promise.all([recovery.recover(), recovery.recover()]);
    expect(await waitingJobs()).toEqual([
      { stage, videoId: lost, delay: 0 },
      { stage, videoId: crashed, delay: 10 },
    ]);
    // A set: the order doesn't matter, but a repeated entry fails.
    expect(new Set(logged)).toEqual(
      new Set([
        { event: 'stage.requeued', videoId: lost, stage },
        interrupted(crashed, stage),
      ]),
    );
  });
});
