import { localDatabaseUrl } from '../src/lib/settings/settings.js';

async function loadServerUrl(databaseUrl: string | undefined) {
  vi.stubEnv('DATABASE_URL', databaseUrl);
  vi.resetModules();
  const { serverUrl } = await import('./support/test-database.js');
  return serverUrl;
}

describe('test database server', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('rejects a DATABASE_URL that is not Postgres, like the app settings', async () => {
    await expect(
      loadServerUrl('mysql://app:app@localhost:3306/videos'),
    ).rejects.toThrow('Invalid environment variables: DATABASE_URL');
  });

  it('falls back to the local default from the app settings', async () => {
    expect(localDatabaseUrl).toMatch(/^postgres:\/\//);
    await expect(loadServerUrl(undefined)).resolves.toBe(localDatabaseUrl);
  });
});
