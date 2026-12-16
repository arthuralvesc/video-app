import { defineConfig } from 'prisma/config';

// Same local default as `settings.ts`, so `prisma migrate dev` needs no env
// file. Production must set DATABASE_URL.
const url =
  process.env.DATABASE_URL ??
  (process.env.NODE_ENV === 'production'
    ? undefined
    : 'postgres://app:app@localhost:55301/videos');

export default defineConfig({
  schema: 'src/db/schema.prisma',
  migrations: { path: 'src/db/migrations' },
  ...(url ? { datasource: { url } } : {}),
});
