# Plan #11: Library API

## Context

Line 11 of `docs/plans/0000-plan.md`: list, details, visibility rules, edit title and description. Completes **AC-3** (a video that isn't ready is visible only to its owner, and otherwise looks like one that doesn't exist) and **AC-5** (the owner can edit the title, 1–100 characters, and description, 0–1,000 characters, and nothing else). Follows ADR 0008.

#9 and #10 create and complete uploads, but nothing can read a video back yet. The upload page (#12), player (#20) and owner controls (#21) need these routes. The visibility rule written here is reused by playback, search and questions.

Also tests the parts of **AC-2** (list) and **AC-4** (edit) that exist now. #30 and #18 complete those criteria.

## Two PRs, in order

#10a and #10b were each over 460 changed lines, so this is split from the start. Each part branches from an updated `main`, never stacked.

- **11a**, branch `0011a-library-read`: plan file, list, details (**AC-3**)
- **11b**, branch `0011b-edit-video`: edit (**AC-5**), after 11a is merged

## Decisions

Made with the user:
- **List scope:** every ready video, plus the caller's own videos in any state, in one list.
- **Pagination:** newest first, 50 per page, with `nextCursor`.
- **Extra fields in an edit:** the whole request is refused with 400 and nothing changes.

Defaults chosen here:
- **Owner:** responses carry `isOwner`, never another user's Clerk ID. Storage keys and `uploadId` are never returned, or even selected.
- **Editing:** allowed in every state, including while uploading or after a failure.
- **Description:** trimmed. An empty one is stored and returned as `null`.
- **Stage progress and failure reasons** are not in the details yet: they come with #14 and #21.

## API

All routes are signed in through the global `ClerkAuthGuard`. A malformed `:id` is 404, using the existing `videoId` pipe.

`Video` in responses: `{ id, title, description, state, language, durationMs, sizeBytes, createdAt, isOwner }`, with `sizeBytes` as a number and `createdAt` in ISO format.

| Route | Result |
|---|---|
| `GET /videos?cursor=` | 200 `{ videos: Video[], nextCursor: string \| null }`; malformed cursor → 400 |
| `GET /videos/:id` | 200 `Video`; not visible or unknown → 404 |
| `PATCH /videos/:id` | 200 `Video`; see below |

`PATCH` body: `{ title?, description? }`, with at least one of them.
1. Invalid body → 400, before any lookup, so it reveals nothing about the video.
2. Someone else's ready video → 403.
3. Someone else's unready video, or an unknown one → the same 404 body.

## Tasks (test commit first, then implementation)

### 11a

1. **Docs:** this plan as `docs/plans/0011-library-api.md`.
2. **Cursor:** new `api/src/app/videos/library-rules.ts` with `PAGE_SIZE = 50`, `encodeCursor` and a zod `cursorSchema` that decodes it. The cursor holds `createdAt` and `id`, not just an ID, so paging still works if the last video on a page is deleted. Unit tests in `library-rules.spec.ts`.
3. **List and details:**
   - New `api/src/app/videos/video-access.ts`: `visibleTo(userId)` returns the Prisma filter `{ OR: [{ state: 'READY' }, { ownerId: userId }] }`. It is the only definition of the visibility rule.
   - New `api/src/app/videos/library.service.ts`: `list(userId, cursor?)` and `get(userId, id)`, with one shared `select` and one mapper to the response.
   - `list` orders by `createdAt desc, id desc` and reads `PAGE_SIZE + 1` rows to know whether another page exists. The cursor also contains an `OR`, so combine it with visibility under `AND`; merging the objects would drop one of the two rules.
   - Add both routes to `videos.controller.ts`, and `LibraryService` to `videos.module.ts`.
   - Add the new routes to the expected list in `api/src/app/app.routes.spec.ts` (AC-1).

No migration: the current columns are enough, and the library is too small to need another index.

### 11b

4. **Edit rules:** in `library-rules.ts`, a strict zod `editVideoSchema`. Export the title rule from `upload-rules.ts` as `titleSchema` and use it in both schemas. Title and description also refuse the NUL character, which PostgreSQL can't store and would otherwise cause a 500.
5. **Edit:**
   - `LibraryService.edit(userId, id, changes)` uses `updateManyAndReturn({ where: { id, ownerId } })`, so ownership is checked in the write itself. If no row changed, call `get`: visible → 403, otherwise its 404.
   - Move the "Invalid fields" error out of `start` in `videos.controller.ts` into a small `parseBody(schema, body)` helper used by both routes. It names known fields only, and never echoes values or unknown keys.
   - Extend `app.routes.spec.ts` with `PATCH /videos/:id`.

Nothing is logged with a title or description.

## Test cases (names include the criterion ID)

Integration tests go in `api/test/library.int.spec.ts`, with the same app setup as `upload-start.int.spec.ts`. Rows are inserted directly with `prisma`, since no files are needed.

**11a**
- **AC-3:** for each of the 4 unready states, the owner sees the video in the list and details. Another user doesn't see it in the list, and gets a 404 with a body identical to an unknown ID's.
- **AC-2:** a ready video is in another user's list and details, with `isOwner: false`.
- Responses contain exactly the documented fields (no `ownerId`, keys or `uploadId`).
- Paging: 51 visible videos with the same `createdAt`, mixed with another user's unready ones → pages of 50 and 1, no duplicates, no hidden videos on either page, last `nextCursor` null.
- Paging continues after the video the cursor points to is deleted.
- Malformed cursor → 400. Malformed ID → 404. No token → 401.

**11b**
- **AC-5 (unit):** titles of 1 and 100 characters pass; 0, only spaces and 101 fail. Descriptions of 0 and 1,000 pass; 1,001 fails. An empty body, an unknown field and a NUL character fail.
- **AC-5:** the owner edits only the title, only the description, and both. Omitted fields and every other column except `updatedAt` stay the same. Works on ready and unready videos.
- **AC-5:** a valid title sent with `state`, `ownerId` or `summary` → 400, and the row is unchanged.
- **AC-4:** another user's edit → 403 if ready, 404 if not (same body as an unknown ID), and the row is unchanged.
- No token → 401.

## Verification

From the root:

```bash
docker compose up -d --wait
```

From `api/`, for each PR:

```bash
npm run check
```

```bash
npm run test:int
```

```bash
npm run test:e2e
```

Check the test counts, because a mistyped path still exits 0. Then, with `npm run dev` and a real token, create a video with `POST /videos`, find it in `GET /videos`, and rename it with `PATCH`. With a second account, confirm that its details return 404.

Once 11a's plan file exists, `/ship-plan docs/plans/0011-library-api.md` can run each part.
