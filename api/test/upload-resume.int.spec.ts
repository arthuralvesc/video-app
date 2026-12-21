import { randomUUID } from 'node:crypto';
import { AbortMultipartUploadCommand } from '@aws-sdk/client-s3';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app/app.module.js';
import {
  MAX_PARTS_IN_FLIGHT,
  PART_SIZE,
} from '../src/app/videos/upload-rules.js';
import { loadSettings } from '../src/lib/settings/settings.js';
import { createS3Client } from '../src/lib/storage/s3-client.js';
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

interface Upload {
  videoId: string;
  maxPartsInFlight: number;
  parts: { partNumber: number; url: string }[];
}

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

beforeEach(() => truncateAll());

afterEach(async () => {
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

afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

const auth = (token: string | null = signTestToken()) =>
  token ? { Authorization: `Bearer ${token}` } : {};

const resume = (id: string, token?: string | null) =>
  fetch(`${baseUrl}/videos/${id}/upload`, { headers: auth(token) });

async function start(sizeBytes: number): Promise<Upload> {
  const response = await fetch(`${baseUrl}/videos`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth() },
    body: JSON.stringify({ title: 'Aula', sizeBytes, contentType: '' }),
  });
  expect(response.status).toBe(201);
  return (await response.json()) as Upload;
}

async function put(url: string, size: number) {
  const response = await fetch(url, {
    method: 'PUT',
    body: new Uint8Array(size),
  });
  expect(response.status).toBe(200);
}

describe('GET /videos/:id/upload (plan #10)', () => {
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
