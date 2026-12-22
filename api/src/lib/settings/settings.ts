import { createPublicKey } from 'node:crypto';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  S3_ENDPOINT: z.url(),
  S3_REGION: z.string().min(1).default('auto'),
  S3_ACCESS_KEY_ID: z.string().min(1),
  S3_SECRET_ACCESS_KEY: z.string().min(1),
  S3_BUCKET: z.string().min(1),
  /** Stored as its origin (no path or trailing slash): CORS compares it with
   * the browser's Origin header exactly, and Clerk's `azp` claim too. Only
   * http(s): any other scheme has the origin "null", which CORS would allow. */
  WEB_ORIGIN: z
    .url({ protocol: /^https?$/ })
    .transform((value) => new URL(value).origin),
  /** Where the API wakes the worker (ADR 0003), stored as its origin. */
  WORKER_URL: z
    .url({ protocol: /^https?$/ })
    .transform((value) => new URL(value).origin),
  /** PEM public key of the Clerk instance; one-line values may use `\n`. */
  CLERK_JWT_KEY: z
    .string()
    .transform((value) => value.replaceAll('\\n', '\n'))
    .refine(isPublicKey),
});

/** The Clerk development instance's public key: it checks tokens, cannot sign them. */
export const developmentJwtKey = `-----BEGIN PUBLIC KEY-----
MIIBojANBgkqhkiG9w0BAQEFAAOCAY8AMIIBigKCAYEAx8wQ/+06G3oFTkS03aeh
qEJF3guPFGa70NGioS+W8+b2W7H989kk2MDHiSWVq5H/NYCWkwU/Ab9wZr6HUmcm
0XY2G/RngOkMNd4wWYxdca4GNgaK9Gz1gE8FCkcIYwRdJgoVbkv9KqBpQX8B8Umi
hgwEX+Mw9dzXg8hvVPm3m1mYZDtyCbMDp7kv+ynZgKZTibFbmH5ORd+IdUbyRDAO
RJjzHg0ixs722AtAPqqrdACTlbGTsGZVwborVDfk1Kyrxv1HrdHXQT4Ln2tYk3cx
VZqUsbllyHFhww21O0E2nnVUBCNlEKWQOa/oZ8hZt4G66UHqDQvFUYwsDNE5HpD/
Vs68HkjpQ1lV4QSIDwZ8CGTP0mE/MXrq1ciEtk31uoEsn9OBiFfnRpbwHOs1MLVd
n1KsadKukbk77GFAq1Pz6/uwxEyI31CiWwcj/foVebc6JQkjrqQ4ZyohpeQlr6UI
thxU/IaW7Rdy+kiM9d/EEMC6uZeSnrmEIw9Dem0c/V0ZAgMBAAE=
-----END PUBLIC KEY-----
`;

export type Settings = z.infer<typeof schema>;

/** The Compose Postgres server; the Prisma CLI and the test support use it too. */
export const localDatabaseUrl = 'postgres://app:app@localhost:55301/videos';

/** The Compose services (docker-compose.yaml) and the Clerk development
 * instance, so `npm run dev` needs no env file. */
const localDefaults: Record<string, string> = {
  DATABASE_URL: localDatabaseUrl,
  S3_ENDPOINT: 'http://localhost:55307',
  S3_ACCESS_KEY_ID: 'minio',
  S3_SECRET_ACCESS_KEY: 'minio12345',
  S3_BUCKET: 'videos',
  WEB_ORIGIN: 'http://localhost:3000',
  WORKER_URL: 'http://localhost:4001',
  CLERK_JWT_KEY: developmentJwtKey,
};

/**
 * Validates the environment. When NODE_ENV is `development` or `test`, missing
 * database, storage and worker variables fall back to the local services; otherwise,
 * including when NODE_ENV is unset, each one is required. Locally, CLERK_JWT_KEY falls
 * back to the Clerk development key. The error names each bad variable, never
 * its value.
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

function isPublicKey(value: string): boolean {
  try {
    // createPublicKey also accepts a private key, so check the PEM label.
    return (
      value.trim().startsWith('-----BEGIN PUBLIC KEY-----') &&
      createPublicKey(value).type === 'public'
    );
  } catch {
    return false;
  }
}
