import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  AbortMultipartUploadCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListPartsCommand,
} from '@aws-sdk/client-s3';
import { type INestApplication, Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app/app.module.js';
import {
  MAX_PARTS_IN_FLIGHT,
  PART_SIZE,
  UPLOAD_LIMIT,
} from '../src/app/videos/upload-rules.js';
import { WorkerWaker } from '../src/app/videos/worker-waker.js';
import { QueueService } from '../src/lib/queue/queue.service.js';
import { loadSettings } from '../src/lib/settings/settings.js';
import { createS3Client } from '../src/lib/storage/s3-client.js';
import { StorageService } from '../src/lib/storage/storage.service.js';
import { signTestToken, testJwtPublicKey } from './support/auth.js';
import { prisma, truncateAll } from './support/db.js';
import { clearJobs } from './support/queue.js';
import { testDatabaseUrl } from './support/test-database.js';

const settings = loadSettings({
  ...process.env,
  NODE_ENV: 'test',
  DATABASE_URL: testDatabaseUrl(),
  CLERK_JWT_KEY: testJwtPublicKey,
  // Nothing listens there: the default could be a real `npm run dev:worker`.
  WORKER_URL: 'http://127.0.0.1:2',
});
const s3 = createS3Client(settings);
const Bucket = settings.S3_BUCKET;

interface Upload {
  videoId: string;
  maxPartsInFlight: number;
  parts: { partNumber: number; url: string }[];
}

let app: INestApplication;
let baseUrl: string;

/** Runs the app for the enclosing `describe`, with an optional lower
 * stored-size limit so UP-2 needs no 10 GB upload, or a running worker. */
function withApp(limit?: number, workerUrl = () => settings.WORKER_URL) {
  beforeAll(async () => {
    let builder = Test.createTestingModule({
      imports: [AppModule.forRoot({ ...settings, WORKER_URL: workerUrl() })],
    });
    if (limit !== undefined) {
      builder = builder.overrideProvider(UPLOAD_LIMIT).useValue(limit);
    }
    app = (await builder.compile()).createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    baseUrl = await app.getUrl();
  });
  afterAll(() => app.close());
}

beforeEach(async () => {
  await truncateAll();
  await clearJobs();
});

afterEach(async () => {
  vi.restoreAllMocks();
  const open = await prisma.video.findMany({
    where: { uploadId: { not: null } },
  });
  for (const { sourceKey: Key, uploadId } of open) {
    await s3
      .send(
        new AbortMultipartUploadCommand({ Bucket, Key, UploadId: uploadId! }),
      )
      .catch(() => undefined);
  }
});

afterAll(() => prisma.$disconnect());

/** Deterministic bytes (xorshift32), so a failure reproduces. */
function file(size: number): Uint8Array<ArrayBuffer> {
  const words = new Uint32Array(Math.ceil(size / 4));
  let x = 1;
  for (let i = 0; i < words.length; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    words[i] = x >>> 0;
  }
  return new Uint8Array(words.buffer, 0, size);
}

const sha256 = (data: Uint8Array) =>
  createHash('sha256').update(data).digest('hex');

const keyOf = (id: string) => `videos/${id}/original`;
const head = (id: string) =>
  s3.send(new HeadObjectCommand({ Bucket, Key: keyOf(id) }));

const auth = (token: string | null = signTestToken()) =>
  token ? { Authorization: `Bearer ${token}` } : {};

const resume = (id: string, token?: string | null) =>
  fetch(`${baseUrl}/videos/${id}/upload`, { headers: auth(token) });

const complete = (id: string, token?: string | null) =>
  fetch(`${baseUrl}/videos/${id}/complete`, {
    method: 'POST',
    headers: auth(token),
  });

async function start(sizeBytes: number): Promise<Upload> {
  const response = await fetch(`${baseUrl}/videos`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth() },
    body: JSON.stringify({ title: 'Aula', sizeBytes, contentType: '' }),
  });
  expect(response.status).toBe(201);
  return (await response.json()) as Upload;
}

async function put(url: string, data: number | Uint8Array<ArrayBuffer>) {
  const body = typeof data === 'number' ? new Uint8Array(data) : data;
  const response = await fetch(url, { method: 'PUT', body });
  expect(response.status).toBe(200);
}

/** Every queued job, of any video. */
const jobs = () =>
  prisma.$queryRaw<{ name: string; data: unknown }[]>`
    SELECT name, data FROM pgboss.job`;

/** Runs `action` while the next completion is reading the stored size. */
function duringNextHeadObject(action: () => Promise<unknown>) {
  const storage = app.get(StorageService);
  const headObject = storage.headObject.bind(storage);
  vi.spyOn(storage, 'headObject').mockImplementationOnce(async (key) => {
    const size = await headObject(key);
    await action();
    return size;
  });
}

/** Starts a one-part upload of `declared` bytes and stores `stored` bytes. */
async function uploadOnePart(declared: number, stored: number) {
  const { videoId, parts } = await start(declared);
  await put(parts[0]!.url, stored);
  return videoId;
}

describe('GET /videos/:id/upload (plan #10)', () => {
  withApp();

  it('UP-5: an upload interrupted at 50% re-sends at most max(5%, 100 MB)', async () => {
    const size = 4 * PART_SIZE;
    const started = await start(size);
    expect(started.maxPartsInFlight).toBe(MAX_PARTS_IN_FLIGHT);
    await put(started.parts[0]!.url, PART_SIZE);
    await put(started.parts[1]!.url, PART_SIZE);
    // Parts 3 and 4 were in flight when the connection dropped.
    const sentBeforeDrop = [1, 2, 3, 4];

    const response = await resume(started.videoId);

    expect(response.status).toBe(200);
    const resumed = (await response.json()) as Upload;
    expect(resumed).toMatchObject({
      videoId: started.videoId,
      partSize: PART_SIZE,
      maxPartsInFlight: MAX_PARTS_IN_FLIGHT,
      storedParts: [
        { partNumber: 1, size: PART_SIZE },
        { partNumber: 2, size: PART_SIZE },
      ],
    });
    expect(resumed.parts.map((p) => p.partNumber)).toEqual([3, 4]);
    // Bytes sent before the drop that the resume asks for again.
    const resent = resumed.parts
      .filter((p) => sentBeforeDrop.includes(p.partNumber))
      .reduce(
        (total, p) =>
          total + Math.min(PART_SIZE, size - (p.partNumber - 1) * PART_SIZE),
        0,
      );
    expect(resent).toBeLessThanOrEqual(Math.max(0.05 * size, 100_000_000));
  });

  it('UP-5: resuming an upload that storage no longer has returns 409', async () => {
    const { videoId } = await start(1_000);
    const video = await prisma.video.findUniqueOrThrow({
      where: { id: videoId },
    });
    // Expired after 7 days, or aborted.
    await s3.send(
      new AbortMultipartUploadCommand({
        Bucket,
        Key: video.sourceKey,
        UploadId: video.uploadId!,
      }),
    );

    expect((await resume(videoId)).status).toBe(409);
    expect((await resume(videoId)).status).toBe(409);
  });

  it("UP-5: another user's video, an unknown or malformed id, or no sign-in", async () => {
    const { videoId } = await start(1_000);

    for (const [id, token, status] of [
      [videoId, signTestToken({ sub: 'user_other' }), 404],
      [randomUUID(), signTestToken(), 404],
      ['not-a-uuid', signTestToken(), 404],
      [videoId, null, 401],
    ] as const) {
      expect((await resume(id, token)).status).toBe(status);
    }
  });
});

describe('POST /videos/:id/complete (plan #10)', () => {
  withApp();

  const original = file(2 * PART_SIZE + 1024 * 1024);
  const slice = (n: number) =>
    original.subarray((n - 1) * PART_SIZE, n * PART_SIZE);

  it('UP-6: a resumed upload is stored byte for byte', async () => {
    const started = await start(original.length);
    await put(started.parts[0]!.url, slice(1));
    const resumed = (await (await resume(started.videoId)).json()) as Upload;
    for (const { partNumber, url } of resumed.parts) {
      await put(url, slice(partNumber));
    }

    const response = await complete(started.videoId);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      videoId: started.videoId,
      state: 'UPLOADED',
      sizeBytes: original.length,
    });
    const video = await prisma.video.findUniqueOrThrow({
      where: { id: started.videoId },
    });
    expect(video).toMatchObject({
      state: 'UPLOADED',
      uploadId: null,
      sizeBytes: BigInt(original.length),
    });
    const stored = await s3.send(
      new GetObjectCommand({ Bucket, Key: keyOf(started.videoId) }),
    );
    const bytes = await stored.Body!.transformToByteArray();
    expect(sha256(bytes)).toBe(sha256(original));
  });

  it('UP-6: a missing part blocks completion and leaves the upload open', async () => {
    const started = await start(original.length);
    await put(started.parts[0]!.url, slice(1));
    await put(started.parts[2]!.url, slice(3));

    const response = await complete(started.videoId);

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ missingParts: [2] });
    const { uploadId } = await prisma.video.findUniqueOrThrow({
      where: { id: started.videoId },
    });
    const listed = await s3.send(
      new ListPartsCommand({
        Bucket,
        Key: keyOf(started.videoId),
        UploadId: uploadId!,
      }),
    );
    expect(listed.Parts?.map((p) => p.PartNumber)).toEqual([1, 3]);
    const resumed = (await (await resume(started.videoId)).json()) as Upload;
    expect(resumed.parts.map((p) => p.partNumber)).toEqual([2]);
  });

  it('UP-6: completing an upload that storage no longer has returns 409', async () => {
    const videoId = await uploadOnePart(1_000, 1_000);
    const { uploadId } = await prisma.video.findUniqueOrThrow({
      where: { id: videoId },
    });
    await s3.send(
      new AbortMultipartUploadCommand({
        Bucket,
        Key: keyOf(videoId),
        UploadId: uploadId!,
      }),
    );

    expect((await complete(videoId)).status).toBe(409);
  });

  it('UP-2: a stored size smaller than declared replaces the declared size', async () => {
    const videoId = await uploadOnePart(1_000, 800);

    const response = await complete(videoId);

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ sizeBytes: 800 });
    const video = await prisma.video.findUniqueOrThrow({
      where: { id: videoId },
    });
    expect(video.sizeBytes).toBe(800n);
  });

  it('UP-6: completing twice answers the same; resuming after is a conflict', async () => {
    const videoId = await uploadOnePart(1_000, 1_000);

    const first = await complete(videoId);
    const second = await complete(videoId);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual(await first.json());
    expect((await resume(videoId)).status).toBe(409);
  });

  it('UP-6: a completion retried after a failure past assembly succeeds', async () => {
    const videoId = await uploadOnePart(1_000, 1_000);
    vi.spyOn(app.get(QueueService), 'send').mockRejectedValueOnce(
      new Error('connection lost'),
    );

    expect((await complete(videoId)).status).toBe(500);
    const retried = await complete(videoId);

    expect(retried.status).toBe(200);
    expect(await retried.json()).toEqual({
      videoId,
      state: 'UPLOADED',
      sizeBytes: 1_000,
    });
    expect((await head(videoId)).ContentLength).toBe(1_000);
  });

  it('UP-6: removes the file when the video is deleted during completion', async () => {
    const videoId = await uploadOnePart(1_000, 1_000);
    duringNextHeadObject(() => prisma.video.delete({ where: { id: videoId } }));

    expect((await complete(videoId)).status).toBe(404);
    await expect(head(videoId)).rejects.toMatchObject({ name: 'NotFound' });
  });

  it("UP-6: another user's video, an unknown or malformed id, or no sign-in", async () => {
    const videoId = await uploadOnePart(1_000, 1_000);

    for (const [id, token, status] of [
      [videoId, signTestToken({ sub: 'user_other' }), 404],
      [randomUUID(), signTestToken(), 404],
      ['not-a-uuid', signTestToken(), 404],
      [videoId, null, 401],
    ] as const) {
      expect((await complete(id, token)).status).toBe(status);
    }
  });
});

describe('queueing the first stage on completion (plan #13)', () => {
  withApp();

  it('UP-6: completing queues one job, and completing again adds none', async () => {
    const videoId = await uploadOnePart(1_000, 1_000);
    const queued = [{ name: 'NORMALIZE', data: { videoId } }];

    expect((await complete(videoId)).status).toBe(200);
    expect(await jobs()).toEqual(queued);

    expect((await complete(videoId)).status).toBe(200);
    expect(await jobs()).toEqual(queued);
  });

  it('UP-6: an incomplete upload queues no job', async () => {
    const { videoId } = await start(1_000);

    expect((await complete(videoId)).status).toBe(409);
    expect(await jobs()).toEqual([]);
  });

  it('UP-6: a failure while queueing undoes the completion, and a retry succeeds', async () => {
    const videoId = await uploadOnePart(1_000, 1_000);
    const queue = app.get(QueueService);
    const send = queue.send.bind(queue);
    // Fails after the insert, so the job itself must roll back too.
    vi.spyOn(queue, 'send').mockImplementationOnce(async (...args) => {
      await send(...args);
      throw new Error('connection lost');
    });

    expect((await complete(videoId)).status).toBe(500);
    const video = await prisma.video.findUniqueOrThrow({
      where: { id: videoId },
    });
    expect(video.state).toBe('PENDING_UPLOAD');
    expect(video.uploadId).not.toBeNull();
    expect(await jobs()).toEqual([]);

    expect((await complete(videoId)).status).toBe(200);
    expect(await jobs()).toEqual([{ name: 'NORMALIZE', data: { videoId } }]);
  });

  it('UP-6: overlapping completions both succeed, keep the file and queue one job', async () => {
    const videoId = await uploadOnePart(1_000, 1_000);
    let inner: Response | undefined;
    duringNextHeadObject(async () => {
      inner = await complete(videoId);
    });

    const outer = await complete(videoId);

    expect(inner?.status).toBe(200);
    expect(outer.status).toBe(200);
    expect(await outer.json()).toEqual(await inner?.json());
    expect((await head(videoId)).ContentLength).toBe(1_000);
    expect(await jobs()).toEqual([{ name: 'NORMALIZE', data: { videoId } }]);
  });
});

describe('waking the worker on completion (plan #13)', () => {
  const seen: unknown[] = [];
  /** Records what the database shows when a request arrives. */
  const worker = createServer((request, response) => {
    void (async () => {
      const videos = await prisma.video.findMany({ select: { state: true } });
      const { method, url } = request;
      seen.push({ method, url, videos, jobs: await jobs() });
      response.writeHead(202).end();
    })();
  });
  beforeAll(async () => {
    await new Promise<void>((done) => worker.listen(0, '127.0.0.1', done));
  });
  withApp(
    undefined,
    () => `http://127.0.0.1:${(worker.address() as AddressInfo).port}`,
  );
  afterAll(() => worker.close());

  it('UP-6: calls /wake once, after the completion and its job are committed', async () => {
    const wake = vi.spyOn(app.get(WorkerWaker), 'wake');
    const videoId = await uploadOnePart(1_000, 1_000);

    expect((await complete(videoId)).status).toBe(200);
    await vi.waitFor(() => expect(seen).toHaveLength(1), { timeout: 10_000 });
    expect(seen).toEqual([
      {
        method: 'POST',
        url: '/wake',
        videos: [{ state: 'UPLOADED' }],
        jobs: [{ name: 'NORMALIZE', data: { videoId } }],
      },
    ]);

    expect((await complete(videoId)).status).toBe(200);
    expect(wake).toHaveBeenCalledTimes(1);
  });
});

describe('completing while the worker is unreachable (plan #13)', () => {
  withApp();

  it('UP-6: answers 200 without waiting for the retries, then logs the failure', async () => {
    const error = vi.spyOn(Logger.prototype, 'error').mockReturnValue();
    const videoId = await uploadOnePart(1_000, 1_000);

    expect((await complete(videoId)).status).toBe(200);
    expect(error).not.toHaveBeenCalled();

    await vi.waitFor(() => expect(error).toHaveBeenCalled(), {
      timeout: 10_000,
    });
    expect(error.mock.calls).toEqual([
      [
        {
          event: 'worker.wake_failed',
          videoId,
          stage: 'NORMALIZE',
          error: 'TypeError',
        },
      ],
    ]);
  });
});

describe('stored-size limit on completion (plan #10)', () => {
  withApp(1_500);

  it('UP-2: rejects a stored file over the limit and removes it and the video', async () => {
    const videoId = await uploadOnePart(1_000, 2_000);

    const response = await complete(videoId);

    expect(response.status).toBe(400);
    await expect(head(videoId)).rejects.toMatchObject({ name: 'NotFound' });
    expect(await prisma.video.count({ where: { id: videoId } })).toBe(0);
    expect(await jobs()).toEqual([]);
  });

  it('UP-2: accepts a stored file exactly at the limit', async () => {
    const videoId = await uploadOnePart(1_000, 1_500);

    const response = await complete(videoId);

    expect(response.status).toBe(200);
    expect((await head(videoId)).ContentLength).toBe(1_500);
  });
});
