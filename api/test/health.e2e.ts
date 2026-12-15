import { expect, test } from '@playwright/test';

test('GET /health answers without an Authorization header', async ({
  request,
}) => {
  const response = await request.get('/health');
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok' });
});

test('an unknown route returns 404', async ({ request }) => {
  const response = await request.get('/no-such-route');
  expect(response.status()).toBe(404);
});
