# video-app

## Setup

1. `npm install` from the root (also generates the Prisma client).
2. Put the AIStor license in `minio.license` at the root (see ADR 0002).
3. `docker compose up -d --wait` from the root.
4. Once, and after each pull with new migrations: `npm run db:deploy` from `api/`.
5. `npm run dev` from `api/`: the API on http://localhost:4000.
6. `npm run dev` from `app/`: the web app on http://localhost:3000, the API's default `WEB_ORIGIN`. It needs `CLERK_SECRET_KEY` (below).

## Web app settings

| Variable | Default in development and test | Notes |
|---|---|---|
| `NEXT_PUBLIC_API_URL` | `http://localhost:4000` | Required in production. |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | the development instance's key (`app/src/lib/clerk-development-key.ts`) | Public. Required in production. |
| `CLERK_SECRET_KEY` | none | Secret. Keep it in `app/.env.local` (ignored by git) and in CI secrets; never commit it. |

A production build (`npm run build` from `app/`) fails, naming the variable, when a required one is missing.

`npm test` in `app/` passes with no tests (`--passWithNoTests`), so a mistyped path exits 0: check the test count.

## Browser e2e

`npm run test:e2e` from `app/` builds and starts the API on 3100 (development JWT key, `WEB_ORIGIN` set to the web app) and the web app on 3200, then signs in with Chromium against the Clerk development instance. Root `npm run test:e2e` runs only the API's e2e.

- Once: `npx playwright install chromium` from `app/`, and the local services running (above).
- Export `CLERK_SECRET_KEY` and `E2E_CLERK_USER_EMAIL` in the shell. Playwright doesn't read env files. Without them the run fails, naming the missing ones.
- The test user is created once, by hand, in the development instance, with an email address. Tests sign in with a sign-in token made from `CLERK_SECRET_KEY`, not a password: a password sign-in from a new browser stops at Clerk's client trust check. CI reads the same two values from repository secrets, so pull requests from forks fail this step.

## Sign-in (Clerk)

The API checks Clerk session tokens offline with the instance's public key, `CLERK_JWT_KEY`, and accepts only tokens issued for `WEB_ORIGIN`. Every route except `GET /health` needs one. CORS allows only `WEB_ORIGIN`.

- **Production:** set `CLERK_JWT_KEY` to the production instance's JWT public key (Clerk dashboard, Configure → API keys). Startup fails without it. A one-line value may use `\n` for the line breaks.
- **Development:** the development instance's public key is the default (`developmentJwtKey` in `api/src/lib/settings/settings.ts`). If that instance is recreated, replace it.
- **Tests:** sign their own tokens with the key pair in `api/test/support/auth.ts`.
