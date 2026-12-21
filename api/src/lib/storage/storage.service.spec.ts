import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  ListPartsCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { loadSettings } from '../settings/settings.js';
import { StorageService, UploadGoneError } from './storage.service.js';

const settings = loadSettings({ NODE_ENV: 'test', S3_BUCKET: 'bucket-x' });
const key = 'videos/abc/original';

describe('StorageService', () => {
  const storage = new StorageService(settings);
  let send: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    send = vi.spyOn(S3Client.prototype, 'send');
  });
  afterEach(() => vi.restoreAllMocks());

  it('UP-1: opens a multipart upload in the configured bucket and returns its ID', async () => {
    send.mockResolvedValue({ UploadId: 'up-1' } as never);

    await expect(storage.createMultipartUpload(key, 'video/mp4')).resolves.toBe(
      'up-1',
    );

    const [command] = send.mock.calls[0] as [CreateMultipartUploadCommand];
    expect(command).toBeInstanceOf(CreateMultipartUploadCommand);
    expect(command.input).toEqual({
      Bucket: 'bucket-x',
      Key: key,
      ContentType: 'video/mp4',
    });
  });

  it('UP-1: leaves ContentType out when there is none', async () => {
    send.mockResolvedValue({ UploadId: 'up-1' } as never);

    await storage.createMultipartUpload(key);

    const [command] = send.mock.calls[0] as [CreateMultipartUploadCommand];
    expect(command.input).toEqual({ Bucket: 'bucket-x', Key: key });
  });

  it('UP-1: fails when storage returns no upload ID', async () => {
    send.mockResolvedValue({} as never);
    await expect(storage.createMultipartUpload(key)).rejects.toThrow(
      /UploadId/,
    );
  });

  it('UP-1: presigns a part PUT that expires as asked, with no checksum parameters', async () => {
    const url = new URL(await storage.presignPart(key, 'up-1', 7, 86_400));

    expect(url.pathname).toBe(`/bucket-x/${key}`);
    expect(url.searchParams.get('uploadId')).toBe('up-1');
    expect(url.searchParams.get('partNumber')).toBe('7');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('86400');
    expect(url.search.toLowerCase()).not.toContain('checksum');
    expect(send).not.toHaveBeenCalled();
  });

  it('UP-1: aborts a multipart upload', async () => {
    send.mockResolvedValue({} as never);

    await storage.abortMultipartUpload(key, 'up-1');

    const [command] = send.mock.calls[0] as [AbortMultipartUploadCommand];
    expect(command).toBeInstanceOf(AbortMultipartUploadCommand);
    expect(command.input).toEqual({
      Bucket: 'bucket-x',
      Key: key,
      UploadId: 'up-1',
    });
  });

  it('UP-5: lists every stored part across pages', async () => {
    send
      .mockResolvedValueOnce({
        Parts: [{ PartNumber: 1, Size: 10, ETag: '"a"' }],
        IsTruncated: true,
        NextPartNumberMarker: '1',
      } as never)
      .mockResolvedValueOnce({
        Parts: [{ PartNumber: 3, Size: 4, ETag: '"c"' }],
        IsTruncated: false,
      } as never);

    await expect(storage.listParts(key, 'up-1')).resolves.toEqual([
      { partNumber: 1, size: 10, etag: '"a"' },
      { partNumber: 3, size: 4, etag: '"c"' },
    ]);

    const [first, second] = send.mock.calls.map(
      (args: unknown[]) => args[0] as ListPartsCommand,
    );
    expect(first).toBeInstanceOf(ListPartsCommand);
    const input = { Bucket: 'bucket-x', Key: key, UploadId: 'up-1' };
    expect(first!.input).toEqual(input);
    expect(second!.input).toEqual({ ...input, PartNumberMarker: '1' });
  });

  it('UP-5: listParts reports a missing upload as UploadGoneError', async () => {
    send.mockRejectedValueOnce(
      Object.assign(new Error('gone'), { name: 'NoSuchUpload' }) as never,
    );
    await expect(storage.listParts(key, 'up-1')).rejects.toBeInstanceOf(
      UploadGoneError,
    );
  });

  it('UP-5: listParts passes other errors through', async () => {
    const error = Object.assign(new Error('x'), { name: 'AccessDenied' });
    send.mockRejectedValueOnce(error as never);
    await expect(storage.listParts(key, 'up-1')).rejects.toBe(error);
  });

  it('UP-6: completes a multipart upload with the given parts', async () => {
    send.mockResolvedValue({} as never);

    await storage.completeMultipartUpload(key, 'up-1', [
      { partNumber: 1, etag: '"a"' },
      { partNumber: 2, etag: '"b"' },
    ]);

    const [command] = send.mock.calls[0] as [CompleteMultipartUploadCommand];
    expect(command).toBeInstanceOf(CompleteMultipartUploadCommand);
    expect(command.input).toEqual({
      Bucket: 'bucket-x',
      Key: key,
      UploadId: 'up-1',
      MultipartUpload: {
        Parts: [
          { PartNumber: 1, ETag: '"a"' },
          { PartNumber: 2, ETag: '"b"' },
        ],
      },
    });
  });

  it('UP-2: reads the stored size of an object', async () => {
    send.mockResolvedValue({ ContentLength: 2000 } as never);

    await expect(storage.headObject(key)).resolves.toBe(2000);

    const [command] = send.mock.calls[0] as [HeadObjectCommand];
    expect(command).toBeInstanceOf(HeadObjectCommand);
    expect(command.input).toEqual({ Bucket: 'bucket-x', Key: key });
  });

  it('UP-6: reads no size for a missing object', async () => {
    send.mockRejectedValueOnce(
      Object.assign(new Error('x'), { name: 'NotFound' }) as never,
    );
    await expect(storage.headObject(key)).resolves.toBeNull();
  });

  it('UP-2: fails when storage returns no size', async () => {
    send.mockResolvedValue({} as never);
    await expect(storage.headObject(key)).rejects.toThrow(/ContentLength/);
  });

  it('UP-2: deletes an object', async () => {
    send.mockResolvedValue({} as never);

    await storage.deleteObject(key);

    const [command] = send.mock.calls[0] as [DeleteObjectCommand];
    expect(command).toBeInstanceOf(DeleteObjectCommand);
    expect(command.input).toEqual({ Bucket: 'bucket-x', Key: key });
  });
});
