# Plan #4: Local services

Lines 4a and 4b of [the MVP plan](0000-plan.md): PostgreSQL with pgvector and AIStor Free for storage, confirmed by the ADR 0002 compatibility test. Completes no criterion. Follows ADR 0000 (Compose, pinned tags), 0001 (pgvector pinned to Neon's version) and 0002 (AIStor, checksums only when required, `ETag` exposed).

## Tasks (one commit each)

Split in two to stay under 400 lines: **4a** is tasks 3, 4 and the `unit` half of 7, with no services and no CI change; **4b**, branched from 4a, is tasks 1, 2, 5, 6, the `int` half of 7, 8 and 9.

1. **Pin Postgres:** replace `pgvector/pgvector:pg17` with the tag matching Neon's pgvector version (check Neon's extension list, e.g. `0.8.x-pg17`), in `docker-compose.yaml` and CI.
2. **Bucket and CORS:** a one-shot `aistor-init` Compose service (`mc`) that creates bucket `videos` and sets CORS: origin `http://localhost:3000`, methods `GET PUT`, expose `ETag`. Runs after `aistor` is healthy; idempotent.
3. **Storage settings (test first):** add `S3_ENDPOINT`, `S3_REGION` (default `auto`), `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET`, `WEB_ORIGIN` to `settings.ts`; secrets never appear in errors. In `development` and `test` they default to the local Compose values (`http://localhost:55307`, `minio`, `minio12345`, `videos`, `http://localhost:3000`), so `npm run dev` needs no env file; in `production` every one is required. Tests: defaults applied in development, each missing variable rejected in production.
4. **Storage client:** `src/lib/storage/s3-client.ts` builds `S3Client` with `forcePathStyle`, `requestChecksumCalculation` and `responseChecksumValidation` set to `WHEN_REQUIRED`. Add `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner`, pinned. No upload logic (that is #9).
5. **Compatibility test:** `test/storage-compat.int.spec.ts` against real AIStor (cases below).
6. **pgvector check:** `test/db-vector.int.spec.ts` with `pg`: `CREATE EXTENSION vector`, extension version equals the pin, a `<=>` query returns the nearest row. Schema and migrations stay in #5.
7. **Test split:** Vitest projects `unit` (`src/**/*.spec.ts`, excluding `*.int.spec.ts`) and `int` (`test/**/*.int.spec.ts`). `npm test` (and so `check`) runs `unit` only and needs no services; new script `test:int` runs `int` from `api/` and the root. Integration tests fail fast with "run docker compose up -d --wait" if services are down. Vitest sets `NODE_ENV=test` and the Playwright `webServer` passes `NODE_ENV=test`, so both pick up the local defaults; CI sets the values explicitly.
8. **CI:** drop the `postgres` service; write `minio.license` from secret `AISTOR_LICENSE`, run `docker compose up -d --wait`, set the task 3 variables (ports 55301/55307), and add a `npm run test:int` step after the gate.
9. **Docs:** AGENTS.md Commands gets `test:int` (needs services) and README setup (license file, `--wait`); ADR 0002 "To settle" records the result.

## Compatibility test cases

- Create multipart upload; presign `UploadPart` URLs; `PUT` two 5 MiB parts and a small last part with `fetch`.
- Preflight `OPTIONS` with `Origin: WEB_ORIGIN` allows `PUT`; part responses carry `Access-Control-Expose-Headers` including `ETag`.
- `ListParts` returns the stored parts, numbers, sizes and ETags; a missing part is detectable (resume).
- Complete; `HeadObject` reports the real size; presigned `GET` returns the bytes; a disallowed origin gets no CORS headers.
- Abort removes an open upload; objects use the `videos/{id}/` prefix and are deleted after each test.

## Done when

- `npm run check` passes with no services; `npm run test:int` and `npm run test:e2e` pass with services up; all three pass in CI.
- Compatibility test passes; if AIStor fails, stop and switch to Garage, then SeaweedFS, per ADR 0002.
- Each of 4a and 4b under 400 changed lines, lockfile excluded.

## Decisions

- Integration tests run in a separate `test:int` script, not in `check`.
- The CI `check-tests.sh` step is already fixed outside this PR; leave it as is.
- Fork PRs can't read `AISTOR_LICENSE`, so their storage steps fail; acceptable for a solo repo.
