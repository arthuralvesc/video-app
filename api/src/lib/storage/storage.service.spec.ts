import {
  AbortMultipartUploadCommand,
  CreateMultipartUploadCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { loadSettings } from '../settings/settings.js';
import { StorageService } from './storage.service.js';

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
});
