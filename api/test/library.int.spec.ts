import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app/app.module.js';
import type { Prisma } from '../src/db/generated/client.js';
import { loadSettings } from '../src/lib/settings/settings.js';
import { signTestToken, testJwtPublicKey } from './support/auth.js';
import { prisma, truncateAll } from './support/db.js';
import { testDatabaseUrl } from './support/test-database.js';

const settings = loadSettings({
  ...process.env,
  NODE_ENV: 'test',
  DATABASE_URL: testDatabaseUrl(),
  CLERK_JWT_KEY: testJwtPublicKey,
});
const OWNER = 'user_owner';
const OTHER = 'user_other';

let app: INestApplication;
let baseUrl: string;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot(settings)],
  }).compile();
  app = moduleRef.createNestApplication({ logger: false });
  await app.listen(0, '127.0.0.1');
  baseUrl = await app.getUrl();
});

beforeEach(truncateAll);

afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

interface Page {
  videos: { id: string }[];
  nextCursor: string | null;
}

/** `GET path` as this user; `null` sends no token. */
function get(path: string, sub: string | null) {
  return fetch(`${baseUrl}${path}`, {
    headers: sub ? { Authorization: `Bearer ${signTestToken({ sub })}` } : {},
  });
}

async function list(sub: string, cursor?: string | null): Promise<Page> {
  const query = cursor ? `?cursor=${cursor}` : '';
  const response = await get(`/videos${query}`, sub);
  expect(response.status).toBe(200);
  return (await response.json()) as Page;
}

function row(
  overrides: Partial<Prisma.VideoCreateManyInput> = {},
): Prisma.VideoCreateManyInput & { id: string } {
  const id = randomUUID();
  return {
    ownerId: OWNER,
    title: 'Aula',
    state: 'READY',
    sizeBytes: 1_000n,
    sourceKey: `videos/${id}/original`,
    ...overrides,
    id,
  };
}

const ids = (page: Page) => page.videos.map(({ id }) => id);

describe('GET /videos and GET /videos/:id (plan #11)', () => {
  it.each(['PENDING_UPLOAD', 'UPLOADED', 'PROCESSING', 'FAILED'] as const)(
    'AC-3: a video in %s is visible only to its owner',
    async (state) => {
      const { id } = await prisma.video.create({ data: row({ state }) });

      expect(ids(await list(OWNER))).toEqual([id]);
      const own = await get(`/videos/${id}`, OWNER);
      expect(own.status).toBe(200);
      expect(await own.json()).toMatchObject({ id, state, isOwner: true });

      expect(await list(OTHER)).toEqual({ videos: [], nextCursor: null });
      const hidden = await get(`/videos/${id}`, OTHER);
      const unknown = await get(`/videos/${randomUUID()}`, OTHER);
      expect(hidden.status).toBe(404);
      expect(unknown.status).toBe(404);
      expect(await hidden.text()).toBe(await unknown.text());
    },
  );

  it('AC-2: any user lists and reads a ready video, with only the documented fields', async () => {
    const createdAt = new Date('2026-12-21T10:00:00.123Z');
    const { id } = await prisma.video.create({
      data: row({
        createdAt,
        description: 'Sobre a aula',
        language: 'pt',
        durationMs: 61_000,
        sizeBytes: 10_000_000_000n,
        uploadId: 'upload',
        playbackKey: 'playback',
        audioKey: 'audio',
      }),
    });
    const expected = {
      id,
      title: 'Aula',
      description: 'Sobre a aula',
      state: 'READY',
      language: 'pt',
      durationMs: 61_000,
      sizeBytes: 10_000_000_000,
      createdAt: createdAt.toISOString(),
      isOwner: false,
    };

    expect(await list(OTHER)).toEqual({ videos: [expected], nextCursor: null });
    const details = await get(`/videos/${id}`, OTHER);
    expect(details.status).toBe(200);
    expect(await details.json()).toEqual(expected);
  });

  it('AC-2: lists the newest video first', async () => {
    const day = (n: number) =>
      row({ createdAt: new Date(Date.UTC(2026, 11, n)) });
    const [oldest, middle, newest] = [day(1), day(2), day(3)];
    await prisma.video.createMany({ data: [middle, newest, oldest] });

    expect(ids(await list(OTHER))).toEqual([newest.id, middle.id, oldest.id]);
  });

  it('AC-3: pages 51 videos of the same time without repeats or hidden videos', async () => {
    const createdAt = new Date('2026-12-21T10:00:00.123Z');
    // Someone else's ready videos and the caller's own unready ones.
    const visible = Array.from({ length: 51 }, (_, i) =>
      i % 2
        ? row({ createdAt })
        : row({ createdAt, ownerId: OTHER, state: 'PROCESSING' }),
    );
    const hidden = Array.from({ length: 20 }, () =>
      row({ createdAt, state: 'PROCESSING' }),
    );
    await prisma.video.createMany({ data: [...hidden, ...visible] });

    const first = await list(OTHER);
    expect(first.videos).toHaveLength(50);
    expect(first.nextCursor).toEqual(expect.any(String));
    const second = await list(OTHER, first.nextCursor);
    expect(second.videos).toHaveLength(1);
    expect(second.nextCursor).toBeNull();

    expect([...ids(first), ...ids(second)].sort()).toEqual(
      visible.map(({ id }) => id).sort(),
    );
  });

  it('AC-2: exactly 50 videos are one page', async () => {
    await prisma.video.createMany({
      data: Array.from({ length: 50 }, () => row()),
    });

    const page = await list(OTHER);
    expect(page.videos).toHaveLength(50);
    expect(page.nextCursor).toBeNull();
  });

  it('AC-2: paging continues after the video the cursor points to is deleted', async () => {
    const rows = Array.from({ length: 52 }, (_, i) =>
      row({ createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 0, 52 - i)) }),
    );
    await prisma.video.createMany({ data: rows });

    const first = await list(OTHER);
    await prisma.video.delete({ where: { id: first.videos.at(-1)!.id } });

    const second = await list(OTHER, first.nextCursor);
    expect(ids(second)).toEqual([rows[50]!.id, rows[51]!.id]);
  });

  it.each(['cursor=nonsense', 'cursor=', 'cursor=a&cursor=b'])(
    'AC-2: refuses the malformed cursor in ?%s',
    async (query) => {
      expect((await get(`/videos?${query}`, OTHER)).status).toBe(400);
    },
  );

  it('AC-3: a malformed id is not found', async () => {
    expect((await get('/videos/not-a-uuid', OTHER)).status).toBe(404);
  });

  it('AC-1: the list and details need sign-in', async () => {
    const { id } = await prisma.video.create({ data: row() });

    expect((await get('/videos', null)).status).toBe(401);
    expect((await get(`/videos/${id}`, null)).status).toBe(401);
  });
});
