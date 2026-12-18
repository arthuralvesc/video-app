import {
  AbortMultipartUploadCommand,
  ListPartsCommand,
} from '@aws-sdk/client-s3';
import { Logger, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { MockInstance } from 'vitest';
import { AppModule } from '../src/app/app.module.js';
import { PrismaService } from '../src/db/prisma.service.js';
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
const TEN_GB = 10_000_000_000;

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
  // Calls through to the real service; records every upload the app opens.
  opened = vi.spyOn(app.get(StorageService), 'createMultipartUpload');
});

afterEach(async () => {
  for (const [index, call] of (opened?.mock.calls ?? []).entries()) {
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
      .catch(() => undefined); // Already aborted by the app.
  }
  vi.restoreAllMocks();
});

afterAll(async () => {
  await app.close();
  await prisma.$disconnect();
});

function startUpload(body: unknown, token: string | null = signTestToken()) {
  return fetch(`${baseUrl}/videos`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

interface Started {
  videoId: string;
  partSize: number;
  parts: { partNumber: number; url: string }[];
}

describe('POST /videos (plan #9)', () => {
  it('UP-1: accepts exactly 10 GB and opens the upload with every part URL', async () => {
    const response = await startUpload({
      title: '  Aula 1  ',
      sizeBytes: TEN_GB,
      contentType: 'video/mp4',
    });

    expect(response.status).toBe(201);
    const body = (await response.json()) as Started;
    expect(body.partSize).toBe(33_554_432);
    expect(body.parts).toHaveLength(299);
    expect(body.parts.map((p) => p.partNumber)).toEqual(
      Array.from({ length: 299 }, (_, i) => i + 1),
    );

    const video = await prisma.video.findUniqueOrThrow({
      where: { id: body.videoId },
    });
    expect(video).toMatchObject({
      state: 'PENDING_UPLOAD',
      ownerId: 'user_test',
      title: 'Aula 1',
      sizeBytes: 10_000_000_000n,
      sourceKey: `videos/${body.videoId}/original`,
    });
    expect(video.uploadId).toBeTruthy();

    const listed = await s3.send(
      new ListPartsCommand({
        Bucket,
        Key: video.sourceKey,
        UploadId: video.uploadId!,
      }),
    );
    expect(listed.Parts ?? []).toEqual([]);

    const put = await fetch(body.parts[0]!.url, {
      method: 'PUT',
      body: new Uint8Array([1, 2, 3, 4]),
    });
    expect(put.status).toBe(200);
    expect(put.headers.get('etag')).toBeTruthy();
  });

  it('UP-1: rejects one byte over 10 GB before opening any upload', async () => {
    const response = await startUpload({
      title: 'Too big',
      sizeBytes: TEN_GB + 1,
      contentType: 'video/mp4',
    });

    expect(response.status).toBe(400);
    expect(await prisma.video.count()).toBe(0);
    expect(opened).not.toHaveBeenCalled();
  });

  it('UP-1: rejects a wrong type without echoing the title', async () => {
    const title = 'Secret title';
    const response = await startUpload({
      title,
      sizeBytes: 1_000,
      contentType: 'image/png',
    });

    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain(title);
    expect(await prisma.video.count()).toBe(0);
    expect(opened).not.toHaveBeenCalled();
  });

  it('UP-1: aborts the upload when the insert fails', async () => {
    vi.spyOn(app.get(PrismaService).video, 'create').mockRejectedValue(
      new Error('insert failed'),
    );

    const response = await startUpload({
      title: 'Aula 2',
      sizeBytes: 1_000,
      contentType: '',
    });

    expect(response.status).toBe(500);
    expect(opened).toHaveBeenCalledOnce();
    const [Key] = opened.mock.calls[0]!;
    const UploadId = await opened.mock.results[0]!.value;
    await expect(
      s3.send(new ListPartsCommand({ Bucket, Key, UploadId })),
    ).rejects.toMatchObject({ name: 'NoSuchUpload' });
  });

  it('UP-1: logs an abort that fails after a failed insert, without the title', async () => {
    vi.spyOn(app.get(PrismaService).video, 'create').mockRejectedValue(
      new Error('insert failed'),
    );
    vi.spyOn(app.get(StorageService), 'abortMultipartUpload').mockRejectedValue(
      new Error('abort failed'),
    );
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const title = 'Secret title';

    const response = await startUpload({
      title,
      sizeBytes: 1_000,
      contentType: 'video/mp4',
    });

    expect(response.status).toBe(500);
    const [Key] = opened.mock.calls[0]!;
    const videoId = Key.split('/')[1];
    expect(warn).toHaveBeenCalledWith({
      event: 'upload.abort_failed',
      videoId,
      stage: 'upload',
      error: 'Error',
    });
    expect(JSON.stringify(warn.mock.calls)).not.toContain(title);
  });

  it('UP-1: needs sign-in', async () => {
    const response = await startUpload(
      { title: 'Aula 3', sizeBytes: 1_000, contentType: 'video/mp4' },
      null,
    );

    expect(response.status).toBe(401);
    expect(opened).not.toHaveBeenCalled();
  });
});
