# Plan #3 follow-up: review nits 1, 2 and 4

Fixes three nits from the review of `0003-api-skeleton`, on the same branch. Completes no criterion. Estimate: under 40 changed lines.

## Tasks (one commit each)

1. **Settings parsed once (test first):**
   - Turn `SettingsModule` into a global dynamic module: `SettingsModule.forRoot(settings)` provides the `SETTINGS` token with `useValue`, and there is no more `useFactory` reading `process.env`.
   - Make `AppModule` dynamic too: `AppModule.forRoot(settings)` imports `SettingsModule.forRoot(settings)` and keeps `HealthController`.
   - In `main.ts`, pass the settings that were already validated: `NestFactory.create(AppModule.forRoot(settings))`.
   - Result: an invalid environment can only fail through the existing exit-code-1 path, never inside Nest's startup.
2. **One Node version:** in `ci.yml`, replace `node-version: 22` with `node-version-file: .nvmrc`.
3. **Lint the Playwright config:**
   - Add `playwright.config.ts` to the `lint` script.
   - Add it to the `format` script too, so both scripts cover the same files.
   - Fix anything oxlint reports in it.

## Tests

- Unit `settings.module.spec.ts`: a module built with `SettingsModule.forRoot({ NODE_ENV: 'test', PORT: 1234 })` resolves `SETTINGS` to that exact object, even when `process.env.PORT` is set to something invalid.
- Existing tests stay unchanged: `settings.spec.ts`, `health.controller.spec.ts` and `health.e2e.ts`.
- Confirm the test count in the output.

## Done when

- `npm run check` and `npm run test:e2e` pass from the root.
- `npm run build && npm run start:prod` still serves `/health`.
- CI's setup-node step picks Node 22 from `.nvmrc`.

## Out of scope

- Nit 3 (`reuseExistingServer`) and nit 5 (unused CI env variables): #4 and #5 deal with the env variables.
