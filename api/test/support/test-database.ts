/** The server the app uses, from DATABASE_URL or the local Compose default. */
export const serverUrl =
  process.env.DATABASE_URL ?? 'postgres://app:app@localhost:55301/videos';

/** Integration tests use their own database on that server, never `videos`. */
export const testDatabaseName = 'videos_test';

export function testDatabaseUrl(): string {
  const url = new URL(serverUrl);
  url.pathname = `/${testDatabaseName}`;
  return url.toString();
}
