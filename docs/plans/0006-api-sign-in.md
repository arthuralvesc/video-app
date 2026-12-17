# Plan #6: API sign-in

Line 6 of [the MVP plan](0000-plan.md): Clerk check on every route except health. Completes **AC-1**. Follows ADR 0008 (`@clerk/backend`, API makes every decision, only health is public).

## Tasks (one commit each)

1. **Dependency:** add `@clerk/backend`, pinned to an exact version. Test tokens are signed with `node:crypto`, so no new dev dependency.
2. **Settings (test first):** add `CLERK_JWT_KEY` (PEM public key of the Clerk instance). In `development` it defaults to the Clerk development instance's public key (below); in `production` it is required, with no default; tests always pass the test key. A value with `\n` escapes, as one-line environment variables need, is turned back into line breaks. Tokens are verified offline with this key, so no `CLERK_SECRET_KEY` yet. `WEB_ORIGIN` becomes the authorized party (`azp`). Errors name the variable, never its value.
3. **Test keys:** `test/support/auth.ts` holds a fixed test RSA key pair and `signTestToken({ sub, azp, exp })`; the public key is passed as `CLERK_JWT_KEY` to the e2e server and unit tests.
4. **Guard:** `src/app/auth/clerk-auth.guard.ts`, registered as a global `APP_GUARD`. Skips routes marked `@Public()`; otherwise reads `Authorization: Bearer <token>`, calls `verifyToken` with `jwtKey` and `authorizedParties: [WEB_ORIGIN]`, and stores `{ userId: sub }` on the request. Any failure is a plain 401 with no detail; the token is never logged.
5. **Current user:** `@CurrentUser()` parameter decorator returning the Clerk user ID, for the upload and library PRs.
6. **First protected route:** `GET /me` returns `{ userId }`, so AC-1 has something to refuse now and the web skeleton (#7) can check its token.
7. **Route sweep (unit):** a test that walks every controller method with Nest's `DiscoveryService` and fails if any route other than `GET /health` is public, so later PRs cannot add an open route by accident.
8. **E2E (`test/auth.e2e.ts`):** cases below, against the built API with the test public key.
9. **CI and docs:** CI passes the test public key to e2e; README says production needs `CLERK_JWT_KEY` from the production instance (Configure → API keys), and that the development default must be replaced if the development instance is recreated.

## Test cases (names include AC-1)

- `/me` with no header, a non-Bearer header, or a malformed token → 401.
- Token signed by another key, expired, or not yet valid → 401.
- Token whose `azp` is not `WEB_ORIGIN` → 401.
- Valid token → 200 with its `sub` as `userId`.
- `/health` still answers 200 with no header; an unknown route is still 404.
- In `production`, missing `CLERK_JWT_KEY` stops startup with a message naming it; in `development`, the default is used.

## Done when

- `check`, `test:int` and `test:e2e` pass locally and in CI, with no call to Clerk's servers.
- Under 400 changed lines, lockfile excluded.

## Decisions

- `GET /me` is the first protected route and ships to production. It returns only the caller's own Clerk user ID. A test-only controller was rejected because the e2e tests run the built app, so it would need a test-mode switch that could be left on in production.
- The Clerk development instance's JWT public key is committed as the `development` default, so `npm run dev` needs no env file. It is a public key: it can check tokens but not create them. The secret key (`sk_…`) is never committed and isn't used yet.

## Development key

```
-----BEGIN PUBLIC KEY-----
MIIBojANBgkqhkiG9w0BAQEFAAOCAY8AMIIBigKCAYEAx8wQ/+06G3oFTkS03aeh
qEJF3guPFGa70NGioS+W8+b2W7H989kk2MDHiSWVq5H/NYCWkwU/Ab9wZr6HUmcm
0XY2G/RngOkMNd4wWYxdca4GNgaK9Gz1gE8FCkcIYwRdJgoVbkv9KqBpQX8B8Umi
hgwEX+Mw9dzXg8hvVPm3m1mYZDtyCbMDp7kv+ynZgKZTibFbmH5ORd+IdUbyRDAO
RJjzHg0ixs722AtAPqqrdACTlbGTsGZVwborVDfk1Kyrxv1HrdHXQT4Ln2tYk3cx
VZqUsbllyHFhww21O0E2nnVUBCNlEKWQOa/oZ8hZt4G66UHqDQvFUYwsDNE5HpD/
Vs68HkjpQ1lV4QSIDwZ8CGTP0mE/MXrq1ciEtk31uoEsn9OBiFfnRpbwHOs1MLVd
n1KsadKukbk77GFAq1Pz6/uwxEyI31CiWwcj/foVebc6JQkjrqQ4ZyohpeQlr6UI
thxU/IaW7Rdy+kiM9d/EEMC6uZeSnrmEIw9Dem0c/V0ZAgMBAAE=
-----END PUBLIC KEY-----
```
