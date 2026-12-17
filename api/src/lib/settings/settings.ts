import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  S3_ENDPOINT: z.url(),
  S3_REGION: z.string().min(1).default('auto'),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  S3_BUCKET: z.string().min(1),
  WEB_ORIGIN: z.url(),
});

export type Settings = z.infer<typeof schema>;

/** The Compose Postgres server; the Prisma CLI and the test support use it too. */
export const localDatabaseUrl = 'postgres://app:app@localhost:55301/videos';

/** The Compose services (docker-compose.yaml), so `npm run dev` needs no env file. */
const localDefaults: Record<string, string> = {
  DATABASE_URL: localDatabaseUrl,
  S3_ENDPOINT: 'http://localhost:55307',
  S3_ACCESS_KEY_ID: 'minio',
  S3_SECRET_ACCESS_KEY: 'minio12345',
  S3_BUCKET: 'videos',
  WEB_ORIGIN: 'http://localhost:3000',
};

/**
 * Validates the environment. When NODE_ENV is `development` or `test`, missing
 * database and storage variables fall back to the local services; otherwise,
 * including when NODE_ENV is unset, each one is required. The error names each bad variable,
 * never its value.
 */
export function loadSettings(
  env: Record<string, string | undefined>,
): Settings {
  const local = env.NODE_ENV === 'development' || env.NODE_ENV === 'test';
  const input = local ? withDefaults(env, localDefaults) : env;
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  const names = [
    ...new Set(result.error.issues.map((issue) => issue.path.join('.'))),
  ];
  throw new Error(`Invalid environment variables: ${names.join(', ')}`);
}

function withDefaults(
  env: Record<string, string | undefined>,
  defaults: Record<string, string>,
): Record<string, string | undefined> {
  const merged = { ...env };
  for (const [name, value] of Object.entries(defaults)) {
    merged[name] ??= value;
  }
  return merged;
}
