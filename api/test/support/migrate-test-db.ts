import { execFileSync } from 'node:child_process';
import pg from 'pg';
import {
  serverUrl,
  testDatabaseName,
  testDatabaseUrl,
} from './test-database.js';

/**
 * Creates the test database if missing, then applies the migrations to it
 * with `prisma migrate deploy`. Never `db push` or `migrate reset`.
 */
export default async function migrateTestDatabase(): Promise<void> {
  const client = new pg.Client({ connectionString: serverUrl });
  await client.connect();
  try {
    const { rowCount } = await client.query(
      'SELECT 1 FROM pg_database WHERE datname = $1',
      [testDatabaseName],
    );
    if (rowCount === 0)
      await client.query(`CREATE DATABASE ${testDatabaseName}`);
  } finally {
    await client.end();
  }

  execFileSync('npx', ['prisma', 'migrate', 'deploy'], {
    cwd: new URL('../..', import.meta.url),
    env: { ...process.env, DATABASE_URL: testDatabaseUrl() },
    stdio: 'pipe',
  });
}
