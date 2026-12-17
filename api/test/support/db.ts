import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/db/generated/client.js';
import { testDatabaseUrl } from './test-database.js';

/** A client for the migrated test database. */
export const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: testDatabaseUrl() }),
});

/** Empties every app table; call it in `beforeEach`. */
export async function truncateAll(): Promise<void> {
export async function truncateAll(): Promise<void> {
  await prisma.$executeRaw`
    DO $$
    DECLARE names text;
    BEGIN
      SELECT string_agg(format('%I.%I', schemaname, tablename), ', ') INTO names
      FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> '_prisma_migrations';
      IF names IS NOT NULL THEN EXECUTE 'TRUNCATE ' || names || ' CASCADE'; END IF;
    END $$`;
}
}
