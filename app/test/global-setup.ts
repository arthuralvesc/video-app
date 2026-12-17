import { clerkSetup } from '@clerk/testing/playwright';
import { developmentPublishableKey } from '../src/lib/clerk-development-key';

/** Gets a Clerk testing token, which gets the tests past bot protection. */
export default async function globalSetup() {
  // Fails here, naming what is missing, rather than in the middle of a test.
  const missing = [
    'CLERK_SECRET_KEY',
    'E2E_CLERK_USER_USERNAME',
    'E2E_CLERK_USER_PASSWORD',
  ].filter((name) => !process.env[name]);
  if (missing.length > 0) {
    throw new Error(`Missing environment variables: ${missing.join(', ')}`);
  }
  // `dotenv: false`: secrets come from the environment, never from a file.
  await clerkSetup({
    publishableKey: developmentPublishableKey,
    dotenv: false,
  });
}
