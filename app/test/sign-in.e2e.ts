import { clerk } from '@clerk/testing/playwright';
import { expect, test, type Page } from '@playwright/test';

const signInPage = /\/sign-in(\/|\?|$)/;

async function signIn(page: Page) {
  // Clerk must be loaded on the page; /sign-in is public.
  await page.goto('/sign-in');
  // A sign-in token made with CLERK_SECRET_KEY: a password sign-in from a new
  // browser stops at Clerk's client trust check and creates no session.
  await clerk.signIn({ page, emailAddress: process.env.E2E_CLERK_USER_EMAIL! });
}

test('AC-1: signed out, opening / lands on /sign-in', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(signInPage);
});

test('AC-1: signed in, the user sees the empty library and the API accepts the token', async ({
  page,
}) => {
  await signIn(page);
  const me = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/me' &&
      response.request().method() === 'GET',
  );

  await page.goto('/');

  expect((await me).status()).toBe(200);
  await expect(page.getByText('No videos yet')).toBeVisible();
  await expect(page.locator('.cl-userButtonTrigger')).toBeVisible();
});

test('AC-1: after signing out, / lands on /sign-in again', async ({ page }) => {
  await signIn(page);
  await page.goto('/');
  await expect(page.getByText('No videos yet')).toBeVisible();

  await clerk.signOut({ page });
  await page.goto('/');

  await expect(page).toHaveURL(signInPage);
});
