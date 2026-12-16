import { loadSettings } from './settings.js';

const local = {
  DATABASE_URL: 'postgres://app:app@localhost:55301/videos',
  S3_ENDPOINT: 'http://localhost:55307',
  S3_REGION: 'auto',
  S3_ACCESS_KEY_ID: 'minio',
  S3_SECRET_ACCESS_KEY: 'minio12345',
  S3_BUCKET: 'videos',
  WEB_ORIGIN: 'http://localhost:3000',
};

const production = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgres://prod-user:db-password@db.example.com/videos',
  S3_ENDPOINT: 'https://account.r2.cloudflarestorage.com',
  S3_ACCESS_KEY_ID: 'key-id',
  S3_SECRET_ACCESS_KEY: 'super-secret-value',
  S3_BUCKET: 'videos-prod',
  WEB_ORIGIN: 'https://app.example.com',
};

describe('loadSettings', () => {
  it('applies defaults when variables are missing in development', () => {
    expect(loadSettings({ NODE_ENV: 'development' })).toEqual({
      NODE_ENV: 'development',
      PORT: 3000,
      ...local,
    });
  });

  it('requires every service variable when NODE_ENV is unset', () => {
    const load = () =>
      loadSettings({ S3_ENDPOINT: 'https://x.r2.cloudflarestorage.com' });
    for (const name of [
      'DATABASE_URL',
      'S3_ACCESS_KEY_ID',
      'S3_SECRET_ACCESS_KEY',
      'S3_BUCKET',
      'WEB_ORIGIN',
    ]) {
      expect(load).toThrow(new RegExp(name));
    }
  });

  it('defaults NODE_ENV to development once storage is set', () => {
    const { NODE_ENV, ...storage } = production;
    expect(NODE_ENV).toBe('production');
    expect(loadSettings(storage).NODE_ENV).toBe('development');
  });

  it.each(['development', 'test'])(
    'defaults the database and storage to the local Compose values in %s',
    (env) => {
      expect(loadSettings({ NODE_ENV: env })).toMatchObject(local);
    },
  );

  it('parses valid values', () => {
    expect(loadSettings({ ...production, PORT: '8080' })).toEqual({
      ...production,
      PORT: 8080,
      S3_REGION: 'auto',
    });
  });

  it.each([
    'DATABASE_URL',
    'S3_ENDPOINT',
    'S3_ACCESS_KEY_ID',
    'S3_SECRET_ACCESS_KEY',
    'S3_BUCKET',
    'WEB_ORIGIN',
  ])('rejects a missing %s in production', (name) => {
    expect(() => loadSettings({ ...production, [name]: undefined })).toThrow(
      new RegExp(name),
    );
  });

  it.each(['S3_ENDPOINT', 'WEB_ORIGIN'])(
    'rejects a %s that is not a URL',
    (name) => {
      expect(() =>
        loadSettings({ NODE_ENV: 'test', [name]: 'not a url' }),
      ).toThrow(new RegExp(name));
    },
  );

  it.each(['abc', '70000', '0', '3.5'])('rejects PORT=%s', (port) => {
    expect(() => loadSettings({ NODE_ENV: 'test', PORT: port })).toThrow(
      /PORT/,
    );
  });

  it('rejects an unknown NODE_ENV', () => {
    expect(() => loadSettings({ NODE_ENV: 'staging' })).toThrow(/NODE_ENV/);
  });

  it('names every invalid variable and none of their values', () => {
    let message = '';
    try {
      loadSettings({
        ...production,
        S3_ENDPOINT: undefined,
        NODE_ENV: 'secret-env-value',
        PORT: 'secret-port-value',
      });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/NODE_ENV/);
    expect(message).toMatch(/PORT/);
    expect(message).not.toMatch(
      /secret-env-value|secret-port-value|super-secret-value|key-id/,
    );
  });

  it('rejects a DATABASE_URL that is not a URL without showing it', () => {
    let message = '';
    try {
      loadSettings({ ...production, DATABASE_URL: 'db-password not a url' });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/DATABASE_URL/);
    expect(message).not.toMatch(/db-password/);
  });
});
