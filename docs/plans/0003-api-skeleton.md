# Plan #3: API skeleton

Line 3 of [the MVP plan](0000-plan.md): npm workspaces, NestJS app, validated settings, health check, first tests in CI. Completes no criterion. Follows ADR 0000 (workspaces, Node 22), 0008 (health is the only public route) and 0009 (Vitest for unit tests, Playwright for end-to-end tests, CI on every change).

## Tasks (one commit each)

1. **Workspaces:** root `package.json` (private, `workspaces: ["api"]`, `engines.node: 22.x`), `.nvmrc` with 22, scripts `check` and `test:e2e` that run `-w api`. Delete `api/package-lock.json`, generate root lockfile. Remove the stray root `node_modules`, `api/AGENTS.md.orig` and `api/dist`; ignore `test-results/`.
2. **Layout:** move `main.ts` and `app.module.ts` to `src/app/`, delete the Hello World controller, service and both tests. Point `nest-cli.json` `entryFile` at `app/main` and fix `start:prod` (now `node dist/app/main`).
3. **Settings (test first):** `src/lib/settings/settings.ts` with a Zod 4 schema: `NODE_ENV` (development, test, production; default development) and `PORT` (integer 1–65535; default 3000). `loadSettings(env)` throws one error naming every invalid variable, never their values. Exposed through a `SettingsModule` with a `SETTINGS` token; later PRs add their own variables here.
4. **Fail fast:** `main.ts` loads settings before creating the app; an invalid environment exits with code 1 and the error message.
5. **Health (test first):** `src/app/health/` with `GET /health` → 200 `{ "status": "ok" }`. No database check yet (#5 adds it). Marked public, so #6 can skip it when adding Clerk.
6. **Graceful shutdown:** `app.enableShutdownHooks()`, needed later for flushing Langfuse (ADR 0009).
7. **Playwright instead of Supertest:** remove `supertest`, `@types/supertest` and `vitest.config.e2e.ts`; add `@playwright/test` (pinned) and `api/playwright.config.ts` with `testDir: test`, `testMatch: *.e2e.ts`, and a `webServer` that builds and starts the API on a test port and waits for `/health`. `test:e2e` becomes `playwright test`. Tests use the `request` fixture only, so no browsers are installed for the API. Ignore `playwright-report/`.
8. **CI:** run `npm ci` and the gate from the root; cache on the root lockfile; add a `test:e2e` step. Remove the `prisma migrate deploy` step (returns in #5) and the AIStor step (returns in #4). Rename S3 env names only when #4 defines them.
9. **Docs:** update the Commands section of `AGENTS.md` (root `package.json` now exists; run from root or `api/`).

## Tests

- Unit `settings.spec.ts`: defaults applied; `PORT=abc` and `PORT=70000` rejected; unknown `NODE_ENV` rejected; error lists every bad variable and contains no value.
- End-to-end `test/health.e2e.ts` (Playwright `request` against the running API): `GET /health` returns 200 and the JSON body with no `Authorization` header; unknown route returns 404.
- Vitest only matches `*.spec.ts` and Playwright only `*.e2e.ts`, so neither runs the other's files.
- Confirm the test count in output (mistyped paths pass with `--passWithNoTests`).

## Done when

- `npm run check` and `npm run test:e2e` pass from the root and from `api/`, and in CI.
- `npm run build && npm run start:prod` serves `/health` locally.
- Under 400 changed lines, lockfile excluded (estimate: ~200).

## Decisions

- The `scripts/check-tests.sh` step is already removed from CI; the script and step come back with #6, the first PR that completes a T criterion.
- The health route answers `GET` only and stays in request logs; `HEAD` and log exclusion are not in this PR.
