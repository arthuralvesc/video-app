import { loadSettings } from '../settings/settings.js';
import { createS3Client } from './s3-client.js';

describe('createS3Client', () => {
  const client = createS3Client(loadSettings({ NODE_ENV: 'test' }));

  it('calculates and validates checksums only when required (ADR 0002, R2 presigned uploads)', async () => {
    expect(await client.config.requestChecksumCalculation()).toBe(
      'WHEN_REQUIRED',
    );
    expect(await client.config.responseChecksumValidation()).toBe(
      'WHEN_REQUIRED',
    );
  });

  it('uses path-style addressing on the configured endpoint and region', async () => {
    expect(client.config.forcePathStyle).toBe(true);
    expect(await client.config.region()).toBe('auto');
    const endpoint = await client.config.endpoint?.();
    expect(endpoint?.hostname).toBe('localhost');
    expect(endpoint?.port).toBe(55307);
  });
});
