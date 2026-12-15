import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z
    .enum(['development', 'test', 'production'])
    .default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
});

export type Settings = z.infer<typeof schema>;

/** Validates the environment. The error names each bad variable, never its value. */
export function loadSettings(
  env: Record<string, string | undefined>,
): Settings {
  const result = schema.safeParse(env);
  if (result.success) return result.data;
  const names = [
    ...new Set(result.error.issues.map((issue) => issue.path.join('.'))),
  ];
  throw new Error(`Invalid environment variables: ${names.join(', ')}`);
}
