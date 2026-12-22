import { clerk } from '@clerk/testing/playwright';
import type { Page } from '@playwright/test';

export const signInPage = /\/sign-in(\/|\?|$)/;

export async function signIn(page: Page) {
  // Clerk must be loaded on the page; /sign-in is public.
  await page.goto('/sign-in');
  // A sign-in token made with CLERK_SECRET_KEY: a password sign-in from a new
  // browser stops at Clerk's client trust check and creates no session.
  await clerk.signIn({ page, emailAddress: process.env.E2E_CLERK_USER_EMAIL! });
}
