# Plan #12: Upload page

## Context

Line 12 of `docs/plans/0000-plan.md`: file picker, progress, resume. Completes **UP-8** (progress updates at least once every 5 s while data is being sent). Follows ADR 0002 (the browser sends 32 MiB parts straight to storage with presigned URLs, and on resume only the missing ones) and ADR 0008 (the API makes every decision).

The API can already start, resume, complete and list (#9–#11), but the web app only has a disabled "Upload video" button and a fixed "No videos yet". No line of the MVP plan covers showing the list, so this plan adds it: it is also how a user gets back to an unfinished upload.

## Six PRs, in order

Each branches from an updated `main` after the previous one is merged, never stacked, and stays under 400 changed lines.

- **12a-1**, branch `0012a-1-put-part`: this plan and sending one part (about 310 lines)
- **12a-2**, branch `0012a-2-send-parts`: sending all parts, with retries and total progress (about 230 lines)
- **12a-3**, branch `0012a-3-upload`: starting, resuming and completing an upload, and the suggested title (about 210 lines)
- **12b**, branch `0012b-upload-page`: the page and browser tests, completes **UP-8** (about 370 lines)
- **12c**, branch `0012c-library-list`: the video list with Resume links (about 200 lines)
- **12d**, branch `0012d-back-to-library`: a way back to the library from every upload screen (about 150 lines)

## Decisions

Made with the user:
- **Library list:** included, as its own small PR.
- **Same file on resume:** compared by size only, so resume works from any browser. Accepted risk: a different file of exactly the same size gives a corrupted video. The page shows the video's title and asks for the same file.
- **Start:** one file at a time. The title is filled in from the file name and can be edited; an Upload button starts it.

Defaults chosen here:
- **`XMLHttpRequest` for parts**, because `fetch` doesn't report upload progress. No new dependency.
- **Progress shows megabytes sent, to one decimal**, as well as the percentage. 1% of 10 GB is 100 MB, which takes 40 s at 20 Mbps, so a percentage alone would break UP-8.
- **Limits stay in the API.** A 400 from `POST /videos` shows one message covering type, 10 GB and title length. The page doesn't repeat the rules.
- **Failed part:** retried after 1, 2 and 4 s, then the upload stops as "interrupted" with a Resume button. A 4xx, such as an expired URL, isn't retried: Resume gets fresh URLs. A part with no progress for 60 s counts as failed.
- **No cancel button:** deletion is #18. Leaving the page only interrupts the upload. "Back to library" (12d, asked for by the user after trying the page) is on every screen, and asks first while a file is being sent.

## Page behaviour (12b)

One route, `/upload`. Once started, the address becomes `/upload?video=<id>` through `window.history.replaceState`, so a reload offers to resume.

| Situation | What the user sees |
|---|---|
| `/upload` | File picker, title, Upload button |
| `/upload?video=<id>`, `PENDING_UPLOAD` and own | Title and size, "Choose the same file to continue" |
| Chosen file has another size | "This isn't the same file", nothing sent |
| Uploading | Progress bar, percentage, MB sent of total; the browser warns before leaving |
| Interrupted | Message and Resume button, which reuses the file already chosen |
| Complete | "Upload complete" |
| All of the above and below | "Back to library"; while uploading, it first asks whether to stop the upload, which can be resumed within 7 days |
| Any other state | "This upload is already finished" |
| 404, or someone else's video | "Upload not found" |
| Resume returns 409 | "This upload has expired. Start again." with a link to `/upload` |
| Complete returns 400 | "The file is larger than 10 GB" |

If complete returns 409, call resume once, send whatever is missing and complete again. If the response to complete is lost, retrying is safe: the API returns the same 200.

## Tasks (test commit first, then implementation)

Before writing Next.js code, read the relevant guide in `node_modules/next/dist/docs/` (`app/AGENTS.md`).

### 12a

1. **Docs (12a-1):** this plan as `docs/plans/0012-upload-page.md`; line 12 of `0000-plan.md` becomes "Upload page: file picker, progress, resume, and the video list".
2. **Send one part (12a-1):** new `app/src/lib/upload/put-part.ts`, `putPart(url, blob, { onProgress, signal })`. Rejects with a typed `PartError` carrying the status (0 for network failure or stall). Never puts the URL in an error or log: it is signed.
3. **Send all parts (12a-2):** new `app/src/lib/upload/send-parts.ts`, `sendParts({ file, upload, onProgress, signal })`:
   - Part `n` is `file.slice((n - 1) * partSize, n * partSize)`.
   - At most `maxPartsInFlight` at once, using the API's value (UP-5).
   - Bytes sent = `storedParts` + finished parts + the current progress of each part in flight. A retried part goes back to 0.
   - When a part finally fails, abort the others and reject.
4. **Whole upload (12a-3):** new `app/src/lib/upload/upload.ts`: `startUpload`, `resumeUpload` and `completeUpload` (with the 409 rule above) on top of the existing `apiFetch` in `app/src/lib/api.ts`, plus `titleFromFileName` (drops the extension, trims, cuts to 100).

### 12b

5. **Local storage CORS:** in `docker-compose.yaml`, also allow `http://localhost:3200`, the web address in browser tests. Production is already set (`docs/deploy.md`, step 5).
6. **Page:** `app/src/app/upload/page.tsx` reads `searchParams` and renders the client component `upload-form.tsx` with the video ID, keyed by it. Unmounting aborts the parts in flight. The bar is a `role="progressbar"`.
7. **Entry point:** the library's disabled button becomes a link to `/upload`.
8. **Browser tests:** `app/test/upload.e2e.ts`. Move `signIn` from `sign-in.e2e.ts` to `app/test/support/sign-in.ts` and use it in both.

### 12c

9. **List:** `app/src/app/page.tsx` calls `GET /videos` instead of `GET /me`. Each row has title, state in plain words and date. "Load more" appears while `nextCursor` isn't null. The caller's own `PENDING_UPLOAD` videos link to `/upload?video=<id>` as "Resume".
10. **Existing tests that assume an empty library:** browser tests now leave videos in the local database (there is no delete until #18). `sign-in.e2e.ts` checks that `GET /videos` returned 200 and that the page loaded, not "No videos yet"; the unit test keeps covering the empty state. Update the manual check in `docs/deploy.md`.

### 12d

11. **Back to library:** a link above the heading of `/upload`, rendered by `upload-form.tsx`, replaces the one on "Upload complete". `beforeunload` doesn't fire for links inside the app, so while uploading the link's `onNavigate` asks with `window.confirm`. The browser's own Back button still leaves without asking.

## Test cases (names include the criterion ID)

**12a (unit, fake `XMLHttpRequest` and timers)**
- (12a-2) **UP-8:** every progress event reaches `onProgress` with the total across parts, including parts already stored.
- (12a-2) **UP-5:** never more than `maxPartsInFlight` at once; on resume, only the parts the API listed are sent.
- (12a-2) **UP-6:** the slices, joined in order, equal the file, including a short last part.
- (12a-2; the stall in 12a-1) A failed part is retried after 1, 2 and 4 s, then rejects and aborts the other. A 403 isn't retried. A 60 s stall is a failure.
- (12a-3) Complete: a 409 leads to one resume, the missing parts and a second complete; a second 409 rejects.
- (12a-3) Titles: extension removed, 100-character cut, `.mp4` alone gives an empty title.
- (12a-1 and 12a-3) US-6: errors and console output never contain the presigned URL, title or file name.

**12b**
- Unit: each row of the behaviour table; Upload is disabled without a file or title, and can't be pressed twice.
- **UP-8 (browser):** with the upload slowed through Chrome DevTools Protocol so it lasts over 10 s, the displayed MB changes at least once in every 5 s until all data is sent.
- **UP-5 (browser):** a 65 MiB file (3 parts) with parts 2 and 3 blocked → "interrupted". Reload, choose the file again → only parts 2 and 3 are sent, then "Upload complete".
- **AC-1:** signed out, `/upload` lands on `/sign-in`.

**12c (unit)**
- **AC-2:** lists title, state and date; Load more appends the next page and disappears on the last one.
- Resume appears only on the caller's own pending uploads. Empty and error states still work, and nothing from the response is logged.

**12d**
- **UP-5 (unit):** every screen links to the library. While uploading, staying keeps the parts in flight and leaving goes to the library; no other screen asks.
- **UP-5 (browser):** staying keeps the upload on screen; leaving stops it, and the library offers Resume.

## Verification

From the root; the services are stopped now, and this also applies the CORS change:

```bash
docker compose up -d --wait
```

```bash
npm run check
```

```bash
npm run test:int
```

The browser tests use the `videos` database, which `test:int` doesn't migrate:

```bash
npm run db:deploy -w api
```

```bash
npm run test:e2e -w app
```

The browser tests need `CLERK_SECRET_KEY` and `E2E_CLERK_USER_EMAIL` exported in the shell. Check the test counts, because a mistyped path still exits 0.

By hand, with `npm run dev` in `api/` and `app/`: upload a real video of over 100 MB, reload halfway, resume it from the library, and confirm that it finishes and shows as uploaded. After deploying, repeat once on the Vercel address to check R2's CORS rules.

Once 12a's plan file exists, `/ship-plan docs/plans/0012-upload-page.md` can run each part.
