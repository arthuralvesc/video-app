import { expect, test } from '@playwright/test';
import { signTestToken, testWebOrigin } from './support/auth.js';

const preflight = (origin: string) => ({
  Origin: origin,
  'Access-Control-Request-Method': 'GET',
  'Access-Control-Request-Headers': 'authorization',
});

test('AC-1: a preflight from WEB_ORIGIN may send the Authorization header', async ({
  request,
}) => {
  const response = await request.fetch('/me', {
    method: 'OPTIONS',
    headers: preflight(testWebOrigin),
  });
  expect(response.status()).toBe(204);
  const headers = response.headers();
  expect(headers['access-control-allow-origin']).toBe(testWebOrigin);
  expect(headers['access-control-allow-headers']?.toLowerCase()).toContain(
    'authorization',
  );
});

test('AC-1: a preflight from another origin gets no allow header', async ({
  request,
}) => {
  const response = await request.fetch('/me', {
    method: 'OPTIONS',
    headers: preflight('https://evil.example.com'),
  });
  expect(response.headers()['access-control-allow-origin']).toBeUndefined();
});

test('AC-1: WEB_ORIGIN can read GET /me with a token, and its 401 without one', async ({
  request,
}) => {
  const signedIn = await request.get('/me', {
    headers: {
      Origin: testWebOrigin,
      Authorization: `Bearer ${signTestToken()}`,
    },
  });
  expect(signedIn.status()).toBe(200);
  expect(signedIn.headers()['access-control-allow-origin']).toBe(testWebOrigin);

  const signedOut = await request.get('/me', {
    headers: { Origin: testWebOrigin },
  });
  expect(signedOut.status()).toBe(401);
  expect(signedOut.headers()['access-control-allow-origin']).toBe(
    testWebOrigin,
  );
});

test('AC-1: GET /health from another origin still answers, with no allow header', async ({
  request,
}) => {
  const response = await request.get('/health', {
    headers: { Origin: 'https://evil.example.com' },
  });
  expect(response.status()).toBe(200);
  expect(response.headers()['access-control-allow-origin']).toBeUndefined();
});
