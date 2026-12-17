import { defineConfig } from '@playwright/test';
import { testJwtPublicKey } from './test/support/auth.js';

const port = 3100;
const baseURL = `http://localhost:${port}`;

// API tests use the `request` fixture only, so no browsers are installed.
export default defineConfig({
  testDir: 'test',
  testMatch: '*.e2e.ts',
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? 'github' : 'list',
  use: { baseURL },
  webServer: {
    command: 'npm run build && node dist/app/main',
    url: `${baseURL}/health`,
    // The test public key, so tests can sign tokens; Clerk is never called.
    env: {
      PORT: String(port),
      NODE_ENV: 'test',
      CLERK_JWT_KEY: testJwtPublicKey,
    },
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
