import { randomUUID } from 'node:crypto';
import { AbortMultipartUploadCommand } from '@aws-sdk/client-s3';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { MockInstance } from 'vitest';
import { AppModule } from '../src/app/app.module.js';
import {
  MAX_PARTS_IN_FLIGHT,
  PART_SIZE,
} from '../src/app/videos/upload-rules.js';
import { loadSettings } from '../src/lib/settings/settings.js';
import { createS3Client } from '../src/lib/storage/s3-client.js';
import { StorageService } from '../src/lib/storage/storage.service.js';
import { signTestToken, testJwtPublicKey } from './support/auth.js';
import { prisma, truncateAll } from './support/db.js';
import { testDatabaseUrl } from './support/test-database.js';

const settings = loadSettings({
  ...process.env,
  NODE_ENV: 'test',
  DATABASE_URL: testDatabaseUrl(),
  CLERK_JWT_KEY: testJwtPublicKey,
});
const s3 = createS3Client(settings);
const Bucket = settings.S3_BUCKET;

/** Deterministic bytes (xorshift32), so a failure reproduces. */
function file(size: number, seed = 1): Uint8Array<ArrayBuffer> {
  const words = new Uint32Array(Math.ceil(size / 4));
  let x = seed;
  for (let i = 0; i < words.length; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    words[i] = x >>> 0;
  }
  return new Uint8Array(words.buffer, 0, size);
}

interface Part {
  partNumber: number;
  url: string;
}
interface Started {
  videoId: string;
  maxPartsInFlight: number;
  parts: Part[];
}
interface Resumed extends Started {
  partSize: number;
  storedParts: { partNumber: number; size: number }[];
}

let app: INestApplication;
let baseUrl: string;
let opened: MockInstance<StorageService['createMultipartUpload']>;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.forRoot(settings)],
  }).compile();
  app = moduleRef.createNestApplication({ logger: false });
  await app.listen(0, '127.0.0.1');
  baseUrl = await app.getUrl();
});

beforeEach(async () => {
  await truncateAll();
  opened = vi.spyOn(app.get(StorageService), 'createMultipartUpload');
});

afterEach(async () => {
  for (const [index, call] of opened.mock.calls.entries()) {
    const result = opened.mock.settledResults[index];
    if (result?.type !== 'fulfilled') continue;
    await s3
      .send(
        new AbortMultipartUploadCommand({
          Bucket,
          Key: call[0],
          UploadId: result.value,
        }),
      )
      .catch(() => undefined); // Already aborted.
  }
  vi.restoreAllMocks();
});

afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

function call(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
  token: string | null = signTestToken(),
) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function start(sizeBytes: number): Promise<Started> {
  const response = await call('POST', '/videos', {
    title: 'Aula',
    sizeBytes,
    contentType: 'video/mp4',
  });
  expect(response.status).toBe(201);
  return (await response.json()) as Started;
}

async function put(part: Part, data: Uint8Array<ArrayBuffer>) {
  const response = await fetch(part.url, { method: 'PUT', body: data });
  expect(response.status).toBe(200);
}

const slice = (data: Uint8Array<ArrayBuffer>, n: number) =>
  data.subarray((n - 1) * PART_SIZE, n * PART_SIZE);

describe('GET /videos/:id/upload (plan #10)', () => {
  const original = file(2 * PART_SIZE + 1024 * 1024);

  it('UP-5: resuming at part 2 of 3 re-sends only the lost part', async () => {
    const started = await start(original.length);
    expect(started.maxPartsInFlight).toBe(MAX_PARTS_IN_FLIGHT);
    await put(started.parts[0]!, slice(original, 1));
    // Part 2 was in flight when the connection dropped.

    const response = await call('GET', `/videos/${started.videoId}/upload`);

    expect(response.status).toBe(200);
    const resumed = (await response.json()) as Resumed;
    expect(resumed).toMatchObject({
      videoId: started.videoId,
      partSize: PART_SIZE,
      maxPartsInFlight: MAX_PARTS_IN_FLIGHT,
      storedParts: [{ partNumber: 1, size: PART_SIZE }],
    });
    expect(resumed.parts.map((p) => p.partNumber)).toEqual([2, 3]);
    const resent = slice(original, 2).length;
    expect(resent).toBeLessThanOrEqual(MAX_PARTS_IN_FLIGHT * PART_SIZE);
    expect(MAX_PARTS_IN_FLIGHT * PART_SIZE).toBeLessThanOrEqual(
      Math.max(0.05 * original.length, 100_000_000),
    );
    for (const part of resumed.parts) {
      await put(part, slice(original, part.partNumber));
    }
  });

  it("UP-5: another user's video, an unknown id or a malformed id is not found", async () => {
    const started = await start(1_000);
    const other = signTestToken({ sub: 'user_other' });

    for (const [id, token] of [
      [started.videoId, other],
      [randomUUID(), signTestToken()],
      ['not-a-uuid', signTestToken()],
    ] as const) {
      const response = await call(
        'GET',
        `/videos/${id}/upload`,
        undefined,
        token,
      );
      expect(response.status).toBe(404);
    }
    const response = await call(
      'GET',
      `/videos/${started.videoId}/upload`,
      undefined,
      null,
    );
    expect(response.status).toBe(401);
  });
});
