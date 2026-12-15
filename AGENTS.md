# AGENTS.md

Signed-in users upload videos in Portuguese or English; the app makes them playable and generates a summary, chapters and tags.
Any signed-in user can then search inside one video and ask questions, with answers that cite exact moments.

- `docs/spec.md`: acceptance criteria with IDs (`UP-1`, `QA-3`). `docs/adr/`: decisions, start at `0000`. `docs/plans/0000-plan.md`: PR order.

## Commands

Run from `api/`; there is no root `package.json` yet.

- Dev: `npm run dev`
- Gate: `npm run check` (types, lint, unit tests; **not** e2e, which is `npm run test:e2e`)
- One file: `npm test -- src/app.controller.spec.ts`
- One test: `npm test -- src/app.controller.spec.ts -t "test name"`
- A mistyped path still exits 0 (`--passWithNoTests`): confirm the test count in the output.
- Local services, from the root: `docker compose up -d` (Postgres on 55301, S3 on 55307)

## Structure (target, inside `api/`)

- `src/app`: NestJS modules by feature, plus the HTTP and worker entrypoints
- `src/lib`: shared code and wrappers around outside services (storage, AI, ffmpeg)
- `src/db`: Prisma schema, client, migrations and raw vector SQL

## Rules

- One line of `docs/plan.md` per PR, in order, at most 400 changed lines including tests (lockfiles and generated files excluded).
- Put the criterion ID in the test name. Integration tests use real Postgres, storage and ffmpeg; mock only AI models.
- Save a stage's results, its state and the next job in one transaction. Rerunning a stage replaces its output.
- The app schedules retries (10, 20, 30 s) as delayed jobs; pg-boss's own retries stay off. Permanent errors never retry.
- The model returns segment numbers, never times. Times come from the database, in whole milliseconds.
- A video that isn't ready is "not found" to non-owners; changing someone else's ready video is "forbidden".
- A worker that finishes a file must check the video still exists, and remove the file if not.
- Configure the S3 client to calculate checksums only when required, or presigned uploads to R2 can fail.
- Pin `prisma`, `@prisma/client` and `@prisma/adapter-pg` to 7.10.1; unpinned installs pull an 8.0 release candidate.
- `whisper-1` shuts down on 26 February 2027: call it only through `TranscriptionProvider`; the replacement is due 31 January.

## Forbidden

- Titles, transcripts, questions or answers in logs, usage records or production Langfuse.
- Sending video data through the API: browsers use presigned URLs.
- Vector queries without a video filter, or adding a vector index.
- Business logic or database access in Next.js.
- Adding Redis, a separate vector database, or anything in the spec's "Out of scope".
- `prisma db push` or `prisma migrate reset`: change the schema only through migrations (`npx prisma migrate dev`, then `npx prisma migrate deploy`, from `api/`).
- `git push --force` or `git push -f`.
- Reading, editing or printing `.env` files, including from shell commands.
