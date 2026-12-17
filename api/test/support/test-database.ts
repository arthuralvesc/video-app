import { loadSettings } from '../../src/lib/settings/settings.js';

/**
 * The server the app uses, from DATABASE_URL or the local Compose default,
 * validated like the app's settings. `globalSetup` runs outside Vitest's
 * `test.env`, so NODE_ENV is set here.
 */
export const serverUrl = loadSettings({
  ...process.env,
  NODE_ENV: process.env.NODE_ENV ?? 'test',
}).DATABASE_URL;

/** Integration tests use their own database on that server, never `videos`. */
export const testDatabaseName = 'videos_test';

export function testDatabaseUrl(): string {
  const url = new URL(serverUrl);
  url.pathname = `/${testDatabaseName}`;
  return url.toString();
}
