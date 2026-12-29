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
const createdAt = new Date('2026-12-21T10:00:00.123Z');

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

/** `PATCH /videos/:id` as this user; `null` sends no token. */
function patch(id: string, sub: string | null, body: unknown) {
  return fetch(`${baseUrl}/videos/${id}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      ...(sub && { Authorization: `Bearer ${signTestToken({ sub })}` }),
    },
    body: JSON.stringify(body),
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
      failure: null,
    };

    expect(await list(OTHER)).toEqual({ videos: [expected], nextCursor: null });
    const details = await get(`/videos/${id}`, OTHER);
    expect(details.status).toBe(200);
    expect(await details.json()).toEqual(expected);
  });

  it('AC-3: pages 51 videos of the same time without repeats or hidden videos', async () => {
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

  it('AC-2: lists newest first, and continues after the cursor video is deleted', async () => {
    const rows = Array.from({ length: 52 }, (_, i) =>
      row({ createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, 0, 52 - i)) }),
    );
    await prisma.video.createMany({ data: rows.toReversed() });

    const first = await list(OTHER);
    expect(ids(first)).toEqual(rows.slice(0, 50).map(({ id }) => id));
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

describe('the failure in a video answer (plan #14)', () => {
  const create = (
    state: 'PROCESSING' | 'FAILED',
    transcribe: Pick<Prisma.VideoStageCreateManyInput, 'state' | 'attempts'> & {
      error?: string;
    },
  ) =>
    prisma.video.create({
      data: {
        ...row({ state }),
        stages: {
          create: [
            { stage: 'NORMALIZE', state: 'SUCCEEDED', attempts: 1 },
            { stage: 'EXTRACT_AUDIO', state: 'SUCCEEDED', attempts: 2 },
            { stage: 'TRANSCRIBE', ...transcribe },
            { stage: 'ENRICH' },
            { stage: 'EMBED' },
          ],
        },
      },
    });

  /** The owner's list, details and edit answers for their only video. */
  async function ownerAnswers(id: string) {
    const [listed] = (await list(OWNER)).videos;
    const details = await get(`/videos/${id}`, OWNER);
    const edited = await patch(id, OWNER, { title: 'Aula' });
    expect([details.status, edited.status]).toEqual([200, 200]);
    return [listed, await details.json(), await edited.json()] as {
      state: string;
      failure: unknown;
    }[];
  }

  it('FR-3: the owner sees the failed stage and its reason; others get 404', async () => {
    const { id } = await create('FAILED', {
      state: 'FAILED',
      attempts: 4,
      error: 'processing failed',
    });

    for (const answer of await ownerAnswers(id)) {
      expect(answer.state).toBe('FAILED');
      expect(answer.failure).toEqual({
        stage: 'TRANSCRIBE',
        reason: 'processing failed',
      });
      expect(answer).not.toHaveProperty('stages');
    }

    expect(await list(OTHER)).toEqual({ videos: [], nextCursor: null });
    expect((await get(`/videos/${id}`, OTHER)).status).toBe(404);
    const edit = await patch(id, OTHER, { title: 'Nova' });
    expect(edit.status).toBe(404);
    expect(await edit.text()).not.toContain('processing failed');
  });

  it('FR-3: there is no failure while a stage waits for its retry', async () => {
    const { id } = await create('PROCESSING', {
      state: 'PENDING',
      attempts: 2,
    });

    for (const answer of await ownerAnswers(id)) {
      expect(answer.state).toBe('PROCESSING');
      expect(answer.failure).toBeNull();
    }
  });
});

describe('PATCH /videos/:id (plan #11)', () => {
  const states = [
    'PENDING_UPLOAD',
    'UPLOADED',
    'PROCESSING',
    'READY',
    'FAILED',
  ] as const;
  const create = (overrides: Partial<Prisma.VideoCreateManyInput> = {}) =>
    prisma.video.create({ data: row({ description: 'Antes', ...overrides }) });
  const stored = (id: string) =>
    prisma.video.findUniqueOrThrow({ where: { id } });

  it.each(states)('AC-5: the owner edits a video in %s', async (state) => {
    const before = await create({ state });

    const response = await patch(before.id, OWNER, { title: ' Nova ' });

    expect(response.status).toBe(200);
    const details = await get(`/videos/${before.id}`, OWNER);
    const body: unknown = await response.json();
    expect(body).toEqual(await details.json());
    expect(body).toMatchObject({ title: 'Nova', isOwner: true });
  });

  it.each([
    [{ title: 'Nova' }, { title: 'Nova' }],
    [{ description: 'Depois' }, { description: 'Depois' }],
    [{ description: ' ' }, { description: null }],
    [
      { title: 'Nova', description: 'Depois' },
      { title: 'Nova', description: 'Depois' },
    ],
  ])('AC-5: %j changes nothing else', async (body, changed) => {
    const before = await create({ uploadId: 'upload', language: 'pt' });
    const other = await create();

    expect((await patch(before.id, OWNER, body)).status).toBe(200);

    expect(await stored(before.id)).toEqual({
      ...before,
      ...changed,
      updatedAt: expect.any(Date) as Date,
    });
    expect(await stored(other.id)).toEqual(other);
  });

  it.each([{ state: 'READY' }, { ownerId: OTHER }, { summary: 'segredo' }])(
    'AC-5: refuses a valid title sent with %j',
    async (extra) => {
      const before = await create({ state: 'PROCESSING' });

      const body = { title: 'Nova', ...extra };
      const response = await patch(before.id, OWNER, body);

      expect(response.status).toBe(400);
      expect(await stored(before.id)).toEqual(before);
    },
  );

  it('AC-5: a refusal names the known fields, never values or unknown keys', async () => {
    const { id } = await create();

    const body = { title: 'segredo'.repeat(20), segredo: 1 };
    const response = await patch(id, OWNER, body);

    expect(response.status).toBe(400);
    const text = await response.text();
    expect(text).toContain('Invalid fields: title"');
    expect(text).not.toContain('segredo');
  });

  it.each(states)(
    "AC-4: another user's edit of a video in %s changes nothing",
    async (state) => {
      const before = await create({ state });

      const response = await patch(before.id, OTHER, { title: 'Nova' });

      expect(response.status).toBe(state === 'READY' ? 403 : 404);
      if (state !== 'READY') {
        const unknown = await patch(randomUUID(), OTHER, { title: 'Nova' });
        expect(unknown.status).toBe(404);
        expect(await response.text()).toBe(await unknown.text());
      }
      expect(await stored(before.id)).toEqual(before);
    },
  );

  it('AC-3: an invalid edit gets the same answer for hidden and unknown videos', async () => {
    const { id } = await create({ state: 'PROCESSING' });

    const hidden = await patch(id, OTHER, {});
    const unknown = await patch(randomUUID(), OTHER, {});
    expect([hidden.status, unknown.status]).toEqual([400, 400]);
    expect(await hidden.text()).toBe(await unknown.text());
  });

  it('AC-1: an edit needs sign-in', async () => {
    const before = await create();

    expect((await patch(before.id, null, { title: 'Nova' })).status).toBe(401);
    expect(await stored(before.id)).toEqual(before);
  });
});
