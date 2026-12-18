import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Resolves the path aliases declared in tsconfig.json, including the ones
  // added by `nest g library`. Requires Vite 8, which ships this option.
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    // Settings fall back to the local Compose values in `test`.
    env: { NODE_ENV: 'test' },
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['src/**/*.spec.ts'],
          exclude: ['**/*.int.spec.ts'],
        },
      },
      {
        extends: true,
        test: {
          name: 'int',
          include: ['test/**/*.int.spec.ts'],
          globalSetup: [
            'test/support/require-services.ts',
            'test/support/migrate-test-db.ts',
          ],
          testTimeout: 30_000,
          // Files share videos_test and truncate it, so they run one at a time.
          fileParallelism: false,
        },
      },
    ],
  },
});
