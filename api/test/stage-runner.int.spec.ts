import { randomUUID } from 'node:crypto';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PgBoss } from 'pg-boss';
import {
  STAGE_HANDLERS,
  type StageHandler,
} from '../src/app/worker/stage-runner.js';
import { WorkerModule } from '../src/app/worker/worker.module.js';
import { WORKER_TIMING } from '../src/app/worker/worker.service.js';
import type { Stage } from '../src/db/generated/client.js';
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
async function start(handlers: [Stage, StageHandler][]) {
  const module = await Test.createTestingModule({
    imports: [WorkerModule.forRoot(settings)],
  })
    .overrideProvider(STAGE_HANDLERS)
    .useValue(new Map(handlers))
    .overrideProvider(WORKER_TIMING)
    .useValue(timing)
    .compile();
  app = module.createNestApplication({ logger: false });
  await app.listen(0, '127.0.0.1');
}

const send = (videoId: string) => sender.send('NORMALIZE', { videoId });

async function uploadedVideo() {
  const { id } = await prisma.video.create({
    data: {
      ownerId: 'user_test',
      title: 'A video',
      state: 'UPLOADED',
      sizeBytes: 1_000n,
      sourceKey: 'videos/x/original',
    },
  });
  await send(id);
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

const spyOnLog = (level: 'log' | 'error') =>
  vi.spyOn(Logger.prototype, level).mockReturnValue();
let log: ReturnType<typeof spyOnLog>;
let error: ReturnType<typeof spyOnLog>;

function expectSkippedOnce(videoId: string) {
  // Nest logs its startup as plain strings.
  const events = log.mock.calls.filter(([entry]) => typeof entry === 'object');
  expect(events).toEqual([
    [{ event: 'stage.skipped', videoId, stage: 'NORMALIZE' }],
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

  it('saves nothing and queues nothing when the save function throws', async () => {
    const videoId = await uploadedVideo();
    const written = vi.fn();
    const handler: StageHandler = async () => async (tx) => {
      await tx.video.update({
        where: { id: videoId },
        data: { playbackKey: 'playback' },
      });
      written();
      throw new Error('save failed');
    };
    await start([['NORMALIZE', handler]]);

    await untilEnded('NORMALIZE');
    expect(written).toHaveBeenCalledTimes(1);
    expect((await getVideo(videoId)).playbackKey).toBeNull();
    // Not its exact state, which plan #14b changes.
    expect((await stageStates(videoId))[0]).not.toContain('SUCCEEDED');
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
    expectSkippedOnce(videoId);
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
    expectSkippedOnce(videoId);
  });
});
