import { generateKeyPairSync } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { signTestToken, type TestTokenClaims } from './support/auth.js';

const now = () => Math.floor(Date.now() / 1000);
const bearer = (claims: TestTokenClaims = {}) =>
  `Bearer ${signTestToken(claims)}`;

const refused: [string, () => Record<string, string>][] = [
  ['no header', () => ({})],
  [
    'a non-Bearer header',
    () => ({ authorization: `Basic ${signTestToken()}` }),
  ],
  ['a malformed token', () => ({ authorization: 'Bearer not.a.token' })],
  [
    'a token signed by another key',
    () => ({
      authorization: bearer({
        key: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey,
      }),
    }),
  ],
  ['an expired token', () => ({ authorization: bearer({ exp: now() - 60 }) })],
  [
    'a token not yet valid',
    () => ({ authorization: bearer({ nbf: now() + 60 }) }),
  ],
  [
    'a token for another authorized party',
    () => ({ authorization: bearer({ azp: 'https://evil.example.com' }) }),
  ],
  [
    'a token with no authorized party',
    () => ({ authorization: bearer({ azp: null }) }),
  ],
];

for (const [name, headers] of refused) {
  test(`AC-1: GET /me with ${name} is 401`, async ({ request }) => {
    const response = await request.get('/me', { headers: headers() });
    expect(response.status()).toBe(401);
    expect(await response.json()).toEqual({
      statusCode: 401,
      message: 'Unauthorized',
    });
  });
}

test('AC-1: GET /me with a valid token returns its subject', async ({
  request,
}) => {
  const response = await request.get('/me', {
    headers: { authorization: bearer({ sub: 'user_e2e' }) },
  });
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ userId: 'user_e2e' });
});
