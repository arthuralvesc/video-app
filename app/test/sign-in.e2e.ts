import { clerk } from '@clerk/testing/playwright';
import { expect, test, type Page } from '@playwright/test';
import { signIn, signInPage } from './support/sign-in';

/** The loaded library: other tests leave videos in it, so it may not be empty. */
const library = (page: Page) => {
  const main = page.getByRole('main');
  return main.getByRole('list').or(main.getByText('No videos yet'));
};

test('AC-1: signed out, opening / lands on /sign-in', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(signInPage);
});

test('AC-1: signed in, the user sees the library and the API accepts the token', async ({
  page,
}) => {
  await signIn(page);
  const videos = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/videos' &&
      response.request().method() === 'GET',
  );

  await page.goto('/');

  expect((await videos).status()).toBe(200);
  await expect(library(page)).toBeVisible();
  await expect(page.locator('.cl-userButtonTrigger')).toBeVisible();
});

test('AC-1: after signing out, / lands on /sign-in again', async ({ page }) => {
  await signIn(page);
  await page.goto('/');
  await expect(library(page)).toBeVisible();

  await clerk.signOut({ page });
  await page.goto('/');

  await expect(page).toHaveURL(signInPage);
});
