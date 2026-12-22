import { PgBoss } from 'pg-boss';
import { testDatabaseUrl } from './test-database.js';

/** Deletes every job; call it in `beforeEach`. `truncateAll` clears only `public`. */
export async function clearJobs(): Promise<void> {
  const boss = new PgBoss({
    connectionString: testDatabaseUrl(),
    migrate: false,
    supervise: false,
    schedule: false,
    registerInstance: false,
  });
  await boss.start();
  try {
    await boss.deleteAllJobs();
  } finally {
    await boss.stop();
  }
}
