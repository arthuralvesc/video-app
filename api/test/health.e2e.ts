import { expect, test } from '@playwright/test';

test('AC-1: GET /health answers without an Authorization header', async ({
  request,
}) => {
  const response = await request.get('/health');
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ status: 'ok' });
});

test('AC-1: an unknown route is 404, not 401, without a token', async ({
  request,
}) => {
  const response = await request.get('/no-such-route');
  expect(response.status()).toBe(404);
});
