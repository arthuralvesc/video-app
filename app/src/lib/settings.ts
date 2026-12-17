import { z } from 'zod';

/** The Clerk development instance's publishable key: public, it only names the instance. */
export const developmentPublishableKey =
  'pk_test_YmVsb3ZlZC1hbmNob3Z5LTk0NjcuY2xlcmsuYWNjb3VudHMuZGV2JA';

const schema = z.object({
  NEXT_PUBLIC_API_URL: z.url({ protocol: /^https?$/ }),
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: z
    .string()
    .regex(/^pk_(test|live)_[A-Za-z0-9+/=_-]+$/),
});

const localDefaults: Record<keyof z.input<typeof schema>, string> = {
  NEXT_PUBLIC_API_URL: 'http://localhost:4000',
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: developmentPublishableKey,
};

export type Settings = { apiUrl: string; clerkPublishableKey: string };

/**
 * Validates the web app's environment. In `development` and `test`, missing
 * variables fall back to the local API and the Clerk development instance;
 * otherwise each one is required. The error names each bad variable, never
 * its value.
 */
export function loadSettings(
  env: Record<string, string | undefined>,
): Settings {
  const local = env.NODE_ENV === 'development' || env.NODE_ENV === 'test';
  const result = schema.safeParse({
    ...(local ? localDefaults : {}),
    ...withoutUndefined(env),
  });
  if (!result.success) {
    const names = [
      ...new Set(result.error.issues.map((issue) => issue.path.join('.'))),
    ];
    throw new Error(`Invalid environment variables: ${names.join(', ')}`);
  }
  return {
    apiUrl: result.data.NEXT_PUBLIC_API_URL.replace(/\/$/, ''),
    clerkPublishableKey: result.data.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
  };
}

function withoutUndefined(
  env: Record<string, string | undefined>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(env).filter(
      (entry): entry is [string, string] => entry[1] !== undefined,
    ),
  );
}

/** Next.js inlines `NEXT_PUBLIC_*` only when each is written out in full. */
export const settings = loadSettings({
  NODE_ENV: process.env.NODE_ENV,
  NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:
    process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
});
