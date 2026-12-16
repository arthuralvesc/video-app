# Plan #5: Database

Line 5 of [the MVP plan](0000-plan.md): Prisma, the video and stage tables, the first migration and a test database. Completes no criterion. Follows ADR 0001 (PostgreSQL 17 with pgvector, Prisma 7 with the pg adapter, owner stored as a Clerk user ID) and 0003 (five stages, each with its own state), plus the AGENTS.md rules (schema in `src/db`, changes only through migrations).

## Tasks (one commit each)

1. **Dependencies:** add `prisma`, `@prisma/client` and `@prisma/adapter-pg` pinned to exactly 7.10.1 (unpinned pulls an 8.0 release candidate). Move `pg` from dev to runtime dependencies.
2. **Database setting (test first):** add `DATABASE_URL` to `settings.ts`. In `development` and `test` it defaults to `postgres://app:app@localhost:55301/videos`; in `production` it is required. The value never appears in errors. Tests: default applied in development, missing value rejected in production.
3. **Schema:** `src/db/schema.prisma` and `prisma.config.ts` pointing to it, with the `prisma-client` generator writing to an ignored folder.
   - `Video`: `id` (UUID), `ownerId` (Clerk user ID), `title`, `description`, `state` (`PENDING_UPLOAD`, `UPLOADED`, `PROCESSING`, `READY`, `FAILED`), `language`, `durationMs`, `sizeBytes`, `sourceKey`, `playbackKey`, `audioKey` (nullable until set), `createdAt`, `updatedAt`. Index on `ownerId`.
   - `VideoStage`: `videoId`, `stage` (`NORMALIZE`, `EXTRACT_AUDIO`, `TRANSCRIBE`, `ENRICH`, `EMBED`), `state` (`PENDING`, `RUNNING`, `SUCCEEDED`, `FAILED`), `attempts`, `error`, timestamps. Unique on `videoId` + `stage`; deleted with its video.
4. **First migration:** `npx prisma migrate dev --name init` from `api/`. The migration starts with `CREATE EXTENSION IF NOT EXISTS vector`, so later vector tables need no extra step.
5. **Client:** `src/db/prisma.service.ts`, a Nest provider that builds `PrismaClient` with `PrismaPg` from `DATABASE_URL` and disconnects on shutdown; `DbModule` exports it and `AppModule` imports it. The health check stays independent of the database.
6. **Test database:** integration tests use a separate `videos_test` database on the same server. The `int` globalSetup creates it if missing and runs `prisma migrate deploy` against it; `test/support/db.ts` gives a client and a `truncateAll()` helper for `beforeEach`.
7. **Schema test:** `test/db-schema.int.spec.ts` (cases below).
8. **Scripts and CI:** `prisma generate` runs on `postinstall`, so `npm ci` and `check` see the generated types without services. Add `db:migrate` (`prisma migrate dev`) and `db:deploy` (`prisma migrate deploy`) to `api/package.json`. CI needs no new service.
9. **Docs:** AGENTS.md Commands gets `db:migrate` and `db:deploy`; README setup mentions running `db:deploy` once after `docker compose up`.

## Schema test cases

- A video with its 5 stages is saved and read back, with stages in ADR 0003 order.
- A second row for the same video and stage is rejected.
- Deleting a video removes its stages.
- `durationMs` and `sizeBytes` keep whole numbers, including a size above 2 GiB.
- The `vector` extension exists in the migrated test database.

## Done when

- `npm run check` passes with no services; `npm run test:int` and `npm run test:e2e` pass with services up; all three pass in CI.
- `npx prisma migrate deploy` on an empty database gives the same schema as `migrate dev`.
- Under 400 changed lines, lockfile, migration SQL and generated client excluded.

## Decisions

- Only `Video` and `VideoStage` now; the other ADR 0001 tables arrive with the PRs that use them.
- Times and sizes are whole numbers (`Int` for milliseconds, `BigInt` for bytes).
- Integration tests use a separate `videos_test` database, so they never touch local development data.
- No `prisma db push` or `prisma migrate reset` anywhere, including test setup.
