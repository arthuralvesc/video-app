# Plan #9: Start an upload

## Context

Line 9 of `docs/plans/0000-plan.md`: create the video, check limits, issue part URLs. Completes **UP-1** (a file of exactly 10 GB is accepted; one byte larger is rejected before any video data is uploaded). Follows ADR 0002 (multipart upload, equal 32 MiB parts, presigned URLs, prefix `videos/{id}/`) and ADR 0008 (any signed-in user may upload). Resume and complete come in #10, so this PR only opens the upload.

Branch `0009-start-upload` from `main`. The first commit adds this plan as `docs/plans/0009-start-upload.md`, as plans #3–#8 did.

## Decisions (made with the user)

- **Declared type:** accept a `contentType` that starts with `video/`, or an empty one (browsers send `''` for MKV and some others). Reject anything else with 400. The real file check is ffprobe in #16 (UP-4).
- **Title:** the client sends `title`, trimmed, 1–100 characters (same rule as AC-5). The upload page (#12) fills it in from the file name.
- **Limits:** `sizeBytes` is a whole number from 1 to 10,000,000,000 (1 GB = 10^9 bytes, spec §2).
- **Parts:** `PART_SIZE = 32 MiB`, part count = `ceil(size / PART_SIZE)` (10 GB gives 299), and the last part is smaller. Every part URL is issued at the start and expires after 24 h. #10 re-issues URLs for missing parts on resume.

## API

`POST /videos`, signed in (the existing global `ClerkAuthGuard`), body `{ title, sizeBytes, contentType }`:
- **201:** `{ videoId, partSize, parts: [{ partNumber, url }] }`
- **400:** invalid body, too large, or wrong type. Nothing is created in the database or in storage.

Steps:
1. Validate with zod.
2. `id = randomUUID()`, key `videos/{id}/original`.
3. `CreateMultipartUpload` (with `ContentType` when the client sent one).
4. Insert the `Video` row (`PENDING_UPLOAD`, `ownerId`, `title`, `sizeBytes`, `sourceKey`, `uploadId`). If the insert fails, abort the multipart upload and rethrow.
5. Presign every part.

Neither the title nor the file name ever goes into a log.

## Tasks (one commit each)

1. **Docs:** this plan as `docs/plans/0009-start-upload.md`.
2. **Migration:** add `uploadId String?` to `Video` in `api/src/db/schema.prisma`, then from `api/` run `npm run db:migrate -- --name video_upload_id`. It is cleared on completion (#10) and read by cleanup and delete (#18, #19).
3. **Storage service (test first):** `api/src/lib/storage/storage.module.ts` + `storage.service.ts`. It builds the client with the existing `createS3Client` (`api/src/lib/storage/s3-client.ts`, which already uses checksums only when required) and the bucket from `SETTINGS` (`api/src/lib/settings/settings.module.ts`). Methods: `createMultipartUpload(key, contentType?)`, `presignPart(key, uploadId, partNumber, expiresIn)`, `abortMultipartUpload(key, uploadId)`.
4. **Upload rules (test first):** `api/src/app/videos/upload-rules.ts`: `MAX_UPLOAD_BYTES`, `PART_SIZE`, the zod `startUploadSchema`, and `partCount(size)`. Unit tests in `upload-rules.spec.ts`.
5. **Endpoint:** `api/src/app/videos/videos.module.ts`, `videos.controller.ts` (`POST /videos`, `@CurrentUser()` from `api/src/app/auth/current-user.decorator.ts`), and `upload.service.ts` (the steps above, using `PrismaService` from `api/src/db/prisma.service.ts`). Import `VideosModule` in `api/src/app/app.module.ts`. A zod parse failure becomes `BadRequestException` with a short message that never echoes the title.
6. **Integration test:** `api/test/upload-start.int.spec.ts` builds the app with `@nestjs/testing` and `AppModule.forRoot(loadSettings({...process.env, NODE_ENV: 'test', DATABASE_URL: testDatabaseUrl(), CLERK_JWT_KEY: testJwtPublicKey}))`, listens on port 0 and calls it with `fetch` and `signTestToken` (`api/test/support/auth.ts`). Uses `truncateAll()` (`api/test/support/db.ts`) and aborts the uploads it opens in `afterEach`.

## Test cases (names include UP-1)

Unit (`upload-rules.spec.ts`):
- UP-1: 10,000,000,000 bytes is accepted. 10,000,000,001, 0, -1, 1.5 and a string are rejected.
- UP-1: 10 GB gives 299 parts, 1 byte gives 1 part, and exactly 32 MiB gives 1 part.
- `video/mp4`, `video/quicktime` and `''` are accepted. `image/png` and `application/octet-stream` are rejected.
- A title of 0 characters, or 101 characters, is rejected. Spaces around it are trimmed.

Integration (`upload-start.int.spec.ts`):
- **UP-1: exactly 10 GB → 201.** The response has 299 part URLs and `partSize` 33,554,432. The row is `PENDING_UPLOAD` with the caller as owner, `sizeBytes` 10^10 and an `uploadId`. `ListParts` on that upload works (it exists). A `PUT` of a few bytes to part 1's URL returns 200 with an `ETag`.
- **UP-1: one byte over → 400.** No `Video` row, and a spy on `StorageService.createMultipartUpload` (the real service) was never called, so nothing was opened.
- Wrong type → 400, with no row and no upload opened.
- Database insert fails (forced with a spy) → the multipart upload is aborted, so `ListParts` fails with `NoSuchUpload`.
- No token → 401. The route sweep in `api/src/app/app.routes.spec.ts` already fails on any public route.

## Size

Estimated at about 420 lines. If the diff goes over 400, split it into **9a** (migration + storage service + upload rules, with their unit tests) and **9b** (endpoint + integration test). Each goes to `main` in order, not stacked.

## Verification

From the root:

```bash
docker compose up -d --wait
```

From `api/`:

```bash
npm run check
```

```bash
npm run test:int
```

```bash
npm run test:e2e
```

Check the test counts in the output, because a mistyped path still exits 0. Then sign in to the web app locally, call `POST /videos` with a real token, and confirm the multipart upload exists in AIStor. Open the PR to `main` with "UP-1" in the commit and PR titles.
