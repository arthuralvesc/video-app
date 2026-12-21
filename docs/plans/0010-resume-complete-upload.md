# Plan #10: Resume and complete an upload

## Context

Line 10 of `docs/plans/0000-plan.md`: list stored parts, check the real size. Completes **UP-2** (a stored file over 10 GB is rejected even if the declared size was smaller, and removed at once), **UP-5** (resuming at 50% re-sends at most max(5% of the file, 100 MB)) and **UP-6** (a resumed upload is byte-identical to the original). Follows ADR 0002 steps 3–4. #9 opened the upload (`POST /videos`); this PR lets the browser resume it and finish it. Queuing processing waits for the worker (#13), and stage rows for #14: completion here only moves the video to `UPLOADED`.

Branch `0010-resume-complete-upload` from a freshly fetched `main` (the current branch's PR #27 is merged). The first commit adds this plan as `docs/plans/0010-resume-complete-upload.md`.

## Decisions (made with the user)

- **Over 10 GB at completion (UP-2):** delete the stored object and the `Video` row; respond 400 "too large". Nothing is left, as with UP-1.
- **Real size differs from declared but ≤ 10 GB:** accept, overwrite `sizeBytes` with the real size.
- **Missing parts block completion:** parts `1..partCount(declared size)` must all be stored, otherwise 409 with the missing part numbers. The upload stays open so the client can resume.
- **Parts in flight:** a lost part costs at most 32 MiB, so UP-5 holds when the browser has at most 2 parts in flight (2 × 32 MiB ≤ 100 MB; 3 would be 100.7 MB). New constant `MAX_PARTS_IN_FLIGHT = 2`, returned to the client so #12 uses it.

## API

Both signed in (global `ClerkAuthGuard`), `:id` validated as a UUID (bad UUID → 404). A video that is not the caller's → 404 (not ready = not found to non-owners, AGENTS.md).

**`GET /videos/:id/upload`** (resume)
- 200: `{ videoId, partSize, maxPartsInFlight, storedParts: [{ partNumber, size }], parts: [{ partNumber, url }] }`, where `parts` are fresh 24 h URLs for the missing part numbers only.
- 409 if the video is no longer `PENDING_UPLOAD`.

**`POST /videos/:id/complete`**
1. Load the caller's video. `UPLOADED` already → 200 with the same body (a retried request after success is harmless). Any other non-pending state → 409.
2. `ListParts` (paginated). Any of `1..N` missing → 409 `{ missingParts }`.
3. `CompleteMultipartUpload` with the stored parts' numbers and ETags (the client never sends ETags).
4. `HeadObject` → real size. If over the limit: `DeleteObject`, delete the row, 400 "too large" (UP-2).
5. `updateMany({ where: { id, state: PENDING_UPLOAD }, data: { state: UPLOADED, uploadId: null, sizeBytes: real } })`. If it updated 0 rows (deleted meanwhile, #18), delete the object.
- 200: `{ videoId, state: 'UPLOADED', sizeBytes }` (size as a number).

No title, file name or other content in logs; only `videoId`, event and error name, as in #9.

## Tasks (one commit each, tests first)

1. **Docs:** this plan as `docs/plans/0010-resume-complete-upload.md`.
2. **Storage service:** add to `api/src/lib/storage/storage.service.ts` `listParts(key, uploadId)` (loops over `NextPartNumberMarker`, returns `{ partNumber, size, etag }[]`), `completeMultipartUpload(key, uploadId, parts)`, `headObject(key)` → `ContentLength`, `deleteObject(key)`. Unit tests in `storage.service.spec.ts` alongside the existing ones.
3. **Upload rules:** in `api/src/app/videos/upload-rules.ts` add `MAX_PARTS_IN_FLIGHT = 2`, `missingParts(declaredSize, storedNumbers)`, and an injection token `UPLOAD_LIMIT` (provided as `MAX_UPLOAD_BYTES` in `VideosModule`) so the integration test can lower the stored-size limit without uploading 10 GB, using real storage. Unit tests in `upload-rules.spec.ts`: UP-5 `MAX_PARTS_IN_FLIGHT * PART_SIZE <= 100_000_000`; `missingParts` cases.
4. **Resume:** `UploadService.resume(ownerId, id)` in `api/src/app/videos/upload.service.ts`, reusing `presignPart` and `PART_URL_TTL_SECONDS`; `GET :id/upload` in `videos.controller.ts` with `ParseUUIDPipe`. Add `maxPartsInFlight` to the `POST /videos` response too.
5. **Complete:** `UploadService.complete(ownerId, id)` and `POST :id/complete`, the steps above.
6. **Integration test:** `api/test/upload-resume.int.spec.ts`, same setup as `api/test/upload-start.int.spec.ts` (`AppModule.forRoot`, `signTestToken`, `truncateAll`, abort opened uploads in `afterEach`), plus `.overrideProvider(UPLOAD_LIMIT)` for UP-2.

## Test cases (names include the criterion ID)

Integration (`upload-resume.int.spec.ts`), using a deterministic random buffer of `2 × PART_SIZE + 1 MiB`:
- **UP-5:** start, PUT part 1, stop (part 2 counted as lost in flight). Resume returns `storedParts` = [1] and URLs for exactly [2, 3]. Bytes re-sent = lost parts ≤ `MAX_PARTS_IN_FLIGHT × PART_SIZE` ≤ max(5% of the file, 100 MB).
- **UP-6:** continue that upload with the resumed URLs, complete → 200 `UPLOADED`, `uploadId` null, `sizeBytes` real; `GetObject` SHA-256 equals the original's.
- **UP-2:** limit lowered to 1,500; declare 1,000 bytes, PUT 2,000 bytes as part 1, complete → 400; `HeadObject` → `NotFound`, no `Video` row.
- **UP-2 boundary:** stored size exactly at the limit → 200.
- Real size smaller than declared (≤ limit) → 200, `sizeBytes` is the real size.
- Missing part → 409 with `missingParts`; the upload is still open (`ListParts` works) and resume still works.
- Complete twice → second call 200, same body. Resume after completion → 409.
- Another user's video → 404 on both routes; unknown or malformed id → 404; no token → 401.
- Row deleted between completion and the final update (spy on `prisma.video.updateMany` returning `{ count: 0 }` after deleting the row) → object deleted.

## Size

Estimated ~480 lines. If the diff goes over 400, split into **10a** (storage methods, upload rules, resume endpoint, UP-5 test) and **10b** (complete endpoint, UP-2 and UP-6 tests). Each PR goes to `main` in order, not stacked.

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

Confirm the test counts in the output (a mistyped path still exits 0). By hand: start an upload locally, PUT one part with curl, call `GET /videos/:id/upload`, send the rest, `POST /videos/:id/complete`, and check the object in AIStor. Commit and PR titles name UP-2, UP-5, UP-6.
