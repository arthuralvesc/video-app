# Plan #7: Web skeleton

Line 7 of [the MVP plan](0000-plan.md): Next.js, Tailwind, Clerk sign-in, API client, empty library page. Completes no criterion. Follows ADR 0000 (Next.js 16 + Tailwind, browser calls the API directly, no business logic in Next.js) and ADR 0008 (`@clerk/nextjs`, API makes every decision).

## Tasks (one commit each)

1. **Workspace:** add `app/` (name from ADR 0000 and `check-tests.sh`) to root `workspaces`; Next.js 16 App Router, TypeScript, Tailwind CSS 4, exact versions. Root `check` runs both workspaces' `check`.
2. **Gate for `app/`:** `typecheck`, `lint` (oxlint, same rules as `api/`), `test` (Vitest + Testing Library, jsdom), `check` combining them, with `--passWithNoTests` and the same caveat.
3. **Settings (test first):** `src/lib/settings.ts` validates `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` with zod; errors name the variable, never its value. The development instance's publishable key (`pk_test_…`, public) is committed as the default, like the JWT key in #6; `CLERK_SECRET_KEY` is never committed and is kept only in your local env file and in CI secrets. API URL defaults to `http://localhost:4000` in development. The API's `PORT` default moves from 3000 to 4000, since both currently default to 3000 and the web must stay on 3000 (`WEB_ORIGIN`).
4. **Clerk:** `ClerkProvider` in the root layout; `proxy.ts` (Next 16's rename of middleware) with `clerkMiddleware`, protecting every route except `/sign-in` and `/sign-up`; Clerk's `<SignIn />` / `<SignUp />` pages and a `<UserButton />` in the header.
5. **API client (test first):** `src/lib/api.ts`, `apiFetch(path, getToken)` that adds `Authorization: Bearer <token>`, parses JSON, and throws a typed `ApiError` with the status; 401 sends the user to sign-in. No token or response body is logged.
6. **Library page:** `/` is a client component that calls `GET /me` through the client (proving the token the API accepts) and shows an empty state ("No videos yet") with a disabled upload button; loading and error states included. No list call: the library API is #11.
7. **API CORS:** the API enables CORS for `WEB_ORIGIN` only, with the `Authorization` header allowed; e2e test that a preflight from `WEB_ORIGIN` passes and one from another origin gets no allow header.
8. **Browser e2e (Playwright, `app/test/sign-in.e2e.ts`):** `app/playwright.config.ts` starts two servers: the built API on 3100 with the development instance's JWT key (the default from #6, not the test key, because these tokens are real) and `WEB_ORIGIN` set to the web's address, and the built web app on 3200 pointing at it. A global setup calls `clerkSetup()` from `@clerk/testing` (pinned) for a testing token, which gets past Clerk's bot protection. Tests sign in with `clerk.signIn()` as a fixed test user from `E2E_CLERK_USER_EMAIL`, through a sign-in token made with `CLERK_SECRET_KEY` (a password sign-in stops at Clerk's client trust check). Chromium only.
9. **CI and docs:** CI runs `app` check, installs Chromium, runs the app's `test:e2e` with the Clerk secrets, and runs `check-tests.sh app`; README lists the web env vars and how to run both apps locally (API on 4000, web on 3000 = `WEB_ORIGIN`).

## Test cases

- Settings: missing or malformed variable → error naming it.
- Secret values never logged: settings errors, `ApiError` messages and a failed `/me` call never contain the token, `CLERK_SECRET_KEY` or the response body (checked by capturing console output and the error message).
- API client: token attached; non-2xx → `ApiError` with status; 401 → redirect to sign-in; network failure surfaced, not swallowed.
- Library page: shows empty state after `/me` succeeds; shows an error message when it fails.
- Browser e2e, signed out: opening `/` lands on `/sign-in`.
- Browser e2e, signed in: the test user sees the empty library and the header's user button, and the `/me` request returned 200.
- Browser e2e, sign out: after signing out, `/` lands on `/sign-in` again.
- API e2e: CORS allowed only for `WEB_ORIGIN`; `/health` and 401 behaviour unchanged.

## Done when

- `check`, `test:int` and `test:e2e` pass locally and in CI. The API's own e2e still never calls Clerk; only the app's browser e2e does, against the development instance.
- Under 400 changed lines, lockfile and Next's generated files excluded. If the browser e2e pushes it over, it moves to a separate PR (#7b) straight after.

## Decisions

- The development publishable key is committed as the default: it is public, and `npm run dev` then needs only `CLERK_SECRET_KEY` locally.
- The browser e2e runs in this PR against the Clerk development instance with testing tokens, not mocks, so sign-in is checked end to end. Without the secrets it fails rather than skips, so pull requests from forks will fail it.
- The test user is created once by hand in the development instance rather than by each run, so runs don't pile up users.

## Development publishable key

Clerk development instance `beloved-anchovy-9467.clerk.accounts.dev`. Public: it identifies the instance and can't sign anything.

```
pk_test_YmVsb3ZlZC1hbmNob3Z5LTk0NjcuY2xlcmsuYWNjb3VudHMuZGV2JA
```
