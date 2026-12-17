import { defineConfig, devices } from '@playwright/test';
import { developmentPublishableKey } from './src/lib/clerk-development-key';

const apiPort = 3100;
const webPort = 3200;
const apiUrl = `http://localhost:${apiPort}`;
const webUrl = `http://localhost:${webPort}`;

// Signs in for real against the Clerk development instance. Needs
// CLERK_SECRET_KEY, E2E_CLERK_USER_USERNAME and E2E_CLERK_USER_PASSWORD.
export default defineConfig({
  testDir: 'test',
  testMatch: '*.e2e.ts',
  globalSetup: './test/global-setup.ts',
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? 'github' : 'list',
  use: { baseURL: webUrl, trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      // `development` uses the development instance's JWT key (the default
      // from #6): these tokens are real. The API's own e2e uses port 3100
      // with the test key, so a running server is never reused.
      command: 'npm run build && node dist/app/main',
      cwd: '../api',
      url: `${apiUrl}/health`,
      env: {
        PORT: String(apiPort),
        NODE_ENV: 'development',
        WEB_ORIGIN: webUrl,
      },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `npm run build && npx next start --port ${webPort}`,
      url: `${webUrl}/sign-in`,
      env: {
        NEXT_PUBLIC_API_URL: apiUrl,
        NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: developmentPublishableKey,
      },
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
});
