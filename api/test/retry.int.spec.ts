import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app/app.module.js';
import { WorkerWaker } from '../src/app/videos/worker-waker.js';
import type { VideoState } from '../src/db/generated/client.js';
import { QueueService } from '../src/lib/queue/queue.service.js';
import { loadSettings } from '../src/lib/settings/settings.js';
import { signTestToken, testJwtPublicKey } from './support/auth.js';
import { prisma, truncateAll } from './support/db.js';
import { clearJobs } from './support/queue.js';
import { testDatabaseUrl } from './support/test-database.js';

const settings = loadSettings({
  ...process.env,
  NODE_ENV: 'test',
  DATABASE_URL: testDatabaseUrl(),
  CLERK_JWT_KEY: testJwtPublicKey,
});
const OWNER = 'user_owner';
const OTHER = 'user_other';

const wake = vi.fn<WorkerWaker['wake']>();
let app: INestApplication;
let baseUrl: string;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot(settings)],
  })
    .overrideProvider(WorkerWaker)
    .useValue({ wake })
    .compile();
  app = moduleRef.createNestApplication({ logger: false });
  await app.listen(0, '127.0.0.1');
  baseUrl = await app.getUrl();
});

beforeEach(async () => {
  await truncateAll();
  await clearJobs();
  wake.mockReset().mockResolvedValue();
});

afterEach(() => vi.restoreAllMocks());

afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

/** `POST /videos/:id/retry` as this user; `null` sends no token. */
const retry = (id: string, sub: string | null = OWNER) =>
  fetch(`${baseUrl}/videos/${id}/retry`, {
    method: 'POST',
    headers: sub ? { Authorization: `Bearer ${signTestToken({ sub })}` } : {},
  });

/** The owner's video. If it is `FAILED`, its `EXTRACT_AUDIO` failed. */
async function createVideo(state: VideoState = 'FAILED') {
  const failure = {
    state: 'FAILED',
    attempts: 4,
    error: 'processing failed',
  } as const;
  const { id } = await prisma.video.create({
    data: {
      ownerId: OWNER,
      title: 'Aula',
      state,
      sizeBytes: 1_000n,
      sourceKey: 'videos/x/original',
      playbackKey: 'playback',
      durationMs: 60_000,
      stages: {
        create: [
          { stage: 'NORMALIZE', state: 'SUCCEEDED', attempts: 2 },
          { stage: 'EXTRACT_AUDIO', ...(state === 'FAILED' && failure) },
          { stage: 'TRANSCRIBE' },
          { stage: 'ENRICH' },
          { stage: 'EMBED' },
        ],
      },
    },
  });
  return id;
}

/** The video with its stages, in run order. */
const stored = (id: string) =>
  prisma.video.findUniqueOrThrow({
    where: { id },
    include: { stages: { orderBy: { stage: 'asc' } } },
  });

/** Every queued job, of any video. */
const jobs = () =>
  prisma.$queryRaw<{ name: string; data: unknown }[]>`
    SELECT name, data FROM pgboss.job`;

const jobFor = (videoId: string) => ({
  name: 'EXTRACT_AUDIO',
  data: { videoId },
});

/** Nothing was written, queued or woken. */
async function expectUnchanged(before: Awaited<ReturnType<typeof stored>>) {
  expect(await stored(before.id)).toEqual(before);
  expect(await jobs()).toEqual([]);
  expect(wake).not.toHaveBeenCalled();
}

describe('POST /videos/:id/retry (plan #15)', () => {
  it('FR-4: restarts at the failed stage and leaves the succeeded one alone', async () => {
    const id = await createVideo();
    const before = await stored(id);

    const response = await retry(id);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      id,
      state: 'PROCESSING',
      failure: null,
      isOwner: true,
    });
    expect(await jobs()).toEqual([jobFor(id)]);
    const updatedAt = expect.any(Date) as Date;
    const [normalize, extractAudio, ...later] = before.stages;
    expect(await stored(id)).toEqual({
      ...before,
      state: 'PROCESSING',
      updatedAt,
      stages: [
        normalize,
        {
          ...extractAudio,
          state: 'PENDING',
          attempts: 0,
          error: null,
          updatedAt,
        },
        ...later,
      ],
    });
  });

  it.each([
    ['FAILED', 404],
    ['READY', 403],
  ] as const)(
    "AC-4: another user's retry of a video in %s gets %i and changes nothing",
    async (state, status) => {
      const before = await stored(await createVideo(state));

      expect((await retry(before.id, OTHER)).status).toBe(status);
      await expectUnchanged(before);
    },
  );

  it('AC-1: a retry needs sign-in', async () => {
    const before = await stored(await createVideo());

    expect((await retry(before.id, null)).status).toBe(401);
    await expectUnchanged(before);
  });

  it.each([
    ['unknown', randomUUID()],
    ['malformed', 'not-a-uuid'],
  ])('AC-3: an %s id is not found', async (_case, id) => {
    expect((await retry(id)).status).toBe(404);
  });

  it.each(['PENDING_UPLOAD', 'UPLOADED', 'PROCESSING', 'READY'] as const)(
    'FR-4: refuses to retry a video in %s',
    async (state) => {
      const before = await stored(await createVideo(state));

      const response = await retry(before.id);

      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({
        message: 'The video has not failed',
      });
      await expectUnchanged(before);
    },
  );

  it('FR-4: two retries at once queue one job', async () => {
    const id = await createVideo();

    const responses = await Promise.all([retry(id), retry(id)]);

    const statuses = responses.map(({ status }) => status);
    expect(statuses.sort((a, b) => a - b)).toEqual([200, 409]);
    expect(await jobs()).toEqual([jobFor(id)]);
    expect(wake).toHaveBeenCalledTimes(1);
  });

  it('FR-4: a video deleted during the retry is not found', async () => {
    const id = await createVideo();
    vi.spyOn(app.get(QueueService), 'ready').mockImplementationOnce(
      async () => {
        await prisma.video.delete({ where: { id } });
      },
    );

    expect((await retry(id)).status).toBe(404);
    expect(await jobs()).toEqual([]);
  });

  it('FR-4: if the job cannot be queued, nothing changes and a second retry works', async () => {
    const before = await stored(await createVideo());
    vi.spyOn(app.get(QueueService), 'send').mockRejectedValueOnce(
      new Error('send failed'),
    );

    expect((await retry(before.id)).status).toBe(500);
    await expectUnchanged(before);

    expect((await retry(before.id)).status).toBe(200);
    expect(await jobs()).toEqual([jobFor(before.id)]);
  });

  it('FR-4: a failed video with no failed stage gets 500 and stays failed', async () => {
    const id = await createVideo();
    await prisma.videoStage.updateMany({
      where: { videoId: id, state: 'FAILED' },
      data: { state: 'PENDING' },
    });
    const before = await stored(id);

    expect((await retry(id)).status).toBe(500);
    await expectUnchanged(before);
  });

  it('FR-4: wakes the worker once, after the retry and its job are committed', async () => {
    const id = await createVideo();
    const seen: unknown[] = [];
    wake.mockImplementation(async (...args) => {
      seen.push([args, (await stored(id)).state, await jobs()]);
    });

    expect((await retry(id)).status).toBe(200);
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(seen).toEqual([[[id, 'EXTRACT_AUDIO'], 'PROCESSING', [jobFor(id)]]]);
    expect(wake).toHaveBeenCalledTimes(1);
  });
});
