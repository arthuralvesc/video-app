import { defineConfig } from 'prisma/config';
import { localDatabaseUrl } from './src/lib/settings/settings.js';

// Not `loadSettings`: `prisma generate` runs on install, where production has
// no storage variables. The local default keeps `prisma migrate dev` free of
// an env file; production must set DATABASE_URL.
const url =
  process.env.DATABASE_URL ??
  (process.env.NODE_ENV === 'production' ? undefined : localDatabaseUrl);

export default defineConfig({
  schema: 'src/db/schema.prisma',
  migrations: { path: 'src/db/migrations' },
  ...(url ? { datasource: { url } } : {}),
});
