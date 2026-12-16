import { randomBytes, randomUUID } from 'node:crypto';
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListMultipartUploadsCommand,
  ListObjectsV2Command,
  ListPartsCommand,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { loadSettings } from '../src/lib/settings/settings.js';
import { createS3Client } from '../src/lib/storage/s3-client.js';

// ADR 0002 "To settle": AIStor Free must handle what browser uploads need.
const settings = loadSettings(process.env);
const s3 = createS3Client(settings);
const Bucket = settings.S3_BUCKET;
const origin = settings.WEB_ORIGIN;
const foreignOrigin = 'http://evil.example';
const MiB = 1024 * 1024;

let prefix: string;
let Key: string;
// An unread body keeps a GET open, and AIStor holds deletes until it ends,
// so afterEach closes these before cleanup, even when an assertion failed.
const downloads: Response[] = [];

beforeEach(() => {
  prefix = `videos/${randomUUID()}/`;
  Key = `${prefix}original`;
});

afterEach(async () => {
  for (const response of downloads.splice(0)) {
    if (!response.bodyUsed) await response.body?.cancel();
  }
  const uploads = await s3.send(
    new ListMultipartUploadsCommand({ Bucket, Prefix: prefix }),
  );
  for (const upload of uploads.Uploads ?? []) {
    await s3.send(
      new AbortMultipartUploadCommand({
        Bucket,
        Key: upload.Key,
        UploadId: upload.UploadId,
      }),
    );
  }
  const objects = await s3.send(
    new ListObjectsV2Command({ Bucket, Prefix: prefix }),
  );
  if (objects.Contents?.length) {
    const { Errors } = await s3.send(
      new DeleteObjectsCommand({
        Bucket,
        Delete: { Objects: objects.Contents.map((o) => ({ Key: o.Key })) },
      }),
    );
    expect(Errors ?? []).toEqual([]);
  }
});

async function startUpload(): Promise<string> {
  const { UploadId } = await s3.send(
    new CreateMultipartUploadCommand({ Bucket, Key }),
  );
  if (!UploadId) throw new Error('no UploadId');
  return UploadId;
}

function partUrl(UploadId: string, PartNumber: number): Promise<string> {
  return getSignedUrl(
    s3,
    new UploadPartCommand({ Bucket, Key, UploadId, PartNumber }),
    { expiresIn: 600 },
  );
}

async function putPart(UploadId: string, PartNumber: number, body: Buffer) {
  const response = await fetch(await partUrl(UploadId, PartNumber), {
    method: 'PUT',
    headers: { Origin: origin },
    body: new Uint8Array(body),
  });
  expect(response.status).toBe(200);
  return response;
}

async function download(url: string, from: string): Promise<Response> {
  const response = await fetch(url, { headers: { Origin: from } });
  downloads.push(response);
  return response;
}

function preflight(url: string, from: string) {
  return fetch(url, {
    method: 'OPTIONS',
    headers: { Origin: from, 'Access-Control-Request-Method': 'PUT' },
  });
}

describe('AIStor compatibility (ADR 0002)', () => {
  it('allows the web origin to PUT parts and read their ETag', async () => {
    const UploadId = await startUpload();

    const allowed = await preflight(await partUrl(UploadId, 1), origin);
    expect(allowed.status).toBeLessThan(300);
    expect(allowed.headers.get('access-control-allow-origin')).toBe(origin);
    expect(allowed.headers.get('access-control-allow-methods')).toMatch(/PUT/);

    const part = await putPart(UploadId, 1, randomBytes(5 * MiB));
    expect(part.headers.get('etag')).toBeTruthy();
    expect(
      part.headers.get('access-control-expose-headers')?.toLowerCase(),
    ).toContain('etag');
  });

  it('gives a disallowed origin no CORS headers on preflight', async () => {
    const UploadId = await startUpload();
    const denied = await preflight(await partUrl(UploadId, 1), foreignOrigin);
    expect(denied.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('lists stored parts so a missing one can be resumed, then completes', async () => {
    const parts = [
      randomBytes(5 * MiB),
      randomBytes(5 * MiB),
      randomBytes(1000),
    ];
    const UploadId = await startUpload();
    const etags = new Map<number, string | null>();
    const send = async (n: number) => {
      const response = await putPart(UploadId, n, parts[n - 1]!);
      etags.set(n, response.headers.get('etag'));
    };

    await send(1);
    await send(3);
    const partial = await s3.send(
      new ListPartsCommand({ Bucket, Key, UploadId }),
    );
    expect(partial.Parts?.map((p) => p.PartNumber)).toEqual([1, 3]);

    await send(2);
    const stored = await s3.send(
      new ListPartsCommand({ Bucket, Key, UploadId }),
    );
    expect(stored.Parts?.map((p) => [p.PartNumber, p.Size, p.ETag])).toEqual(
      [1, 2, 3].map((n) => [n, parts[n - 1]!.length, etags.get(n)]),
    );

    await s3.send(
      new CompleteMultipartUploadCommand({
        Bucket,
        Key,
        UploadId,
        MultipartUpload: {
          Parts: stored.Parts?.map(({ PartNumber, ETag }) => ({
            PartNumber,
            ETag,
          })),
        },
      }),
    );

    const expected = Buffer.concat(parts);
    const head = await s3.send(new HeadObjectCommand({ Bucket, Key }));
    expect(head.ContentLength).toBe(expected.length);

    const getUrl = await getSignedUrl(
      s3,
      new GetObjectCommand({ Bucket, Key }),
      { expiresIn: 600 },
    );
    const allowed = await download(getUrl, origin);
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('access-control-allow-origin')).toBe(origin);
    expect(Buffer.from(await allowed.arrayBuffer()).equals(expected)).toBe(
      true,
    );

    const foreign = await download(getUrl, foreignOrigin);
    expect(foreign.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('removes an open upload on abort', async () => {
    const UploadId = await startUpload();
    await putPart(UploadId, 1, randomBytes(1000));
    await s3.send(new AbortMultipartUploadCommand({ Bucket, Key, UploadId }));

    const open = await s3.send(
      new ListMultipartUploadsCommand({ Bucket, Prefix: prefix }),
    );
    expect(open.Uploads ?? []).toEqual([]);
  });
});
