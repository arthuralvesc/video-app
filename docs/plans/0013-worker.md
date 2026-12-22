# Plan #13: Worker

## Context

Line 13 of `docs/plans/0000-plan.md`: pg-boss, jobs queued in the same transaction as data, deployed to Railway. Completes no criterion; it is the base for PR-1, PR-7 and FR-1 to FR-9. Follows ADR 0000 (one image, two entrypoints) and ADR 0003 (queue), with one change to 0003: the worker polls only while it has work.

Today `POST /videos/:id/complete` moves a video to `UPLOADED` and nothing follows. After this, it also queues the first stage, and a worker service runs jobs.

**Not here:** stage rows, order, states and retries (#14); heartbeats and crash recovery (#15); ffmpeg work (#16).

## Five PRs, in order

Each PR targets `main`, and they merge in order. Each stays under 400 lines. The planned 13c was too big, so it became 13c, 13d and 13e.

- **13a**, branch `0013a-job-queue`: pg-boss's tables, queue wrapper
- **13b**, branch `0013b-queue-on-completion`: completing an upload queues the first job
- **13c**, branch `0013c-worker`: worker
- **13d**, branch `0013d-worker-sleep`: sleeping and `/wake`
- **13e**, branch `0013e-wake-from-api`: API wake, `WORKER_URL`, CI and docs

## Decisions

Made with the user:
- **Postgres stays on Neon's Free plan; the API and the worker run on Railway.** Expected use is far below 100 CU-hours a month.
- **The worker listens only to stages that have a handler.** Production has none until #16, so jobs wait in the queue. A placeholder would complete them and leave their videos stuck in `UPLOADED`.
- **pg-boss's tables come only from our migrations.** Both processes use `migrate: false`: pg-boss refuses to start if its tables are missing or too old.
- **Videos uploaded before 13b** have no job and never will. They are only tests.

Chosen here:
- **The worker sleeps when it has no work.** Neon sleeps only after 5 minutes without queries. A worker that polls every 2 s would keep it awake all month even with no users: about 183 CU-hours at the smallest size, and the Free plan stops the database at 100. Sleeping makes compute follow real use.
- **The API wakes the worker with an HTTP request** over Railway's private network. A PostgreSQL notification can't do it: the open connection it needs is lost when Neon sleeps.
- **The API runs no pg-boss background queries:** `supervise: false`, `registerInstance: false`, `queueCacheIntervalSeconds: 86_400` (the maximum). With the defaults, one completed upload would keep Neon awake until the API restarts.
- **The API starts pg-boss on first use**, so `/health` and the API e2e tests still need no database.
- **One queue per stage**, named after the `Stage` enum. Only `NORMALIZE` for now, with `retryLimit: 0` (the app schedules retries), `expireInSeconds` 3 h (ADR 0003) and `retentionSeconds` 90 days, because the default of 14 days could delete jobs still waiting for #16. The payload is only `{ videoId }` (US-6).
- **Queues are rows, not tables**, so the app creates them. Never use the `partition` queue option or `persistQueueStats`: both create tables at runtime.
- **`pg-boss` is pinned to 12.43.0** (schema version 49).

## 13a: tables and queue wrapper

**Tables.** From the root, `npm install -w api --save-exact pg-boss@12.43.0`. Then, from `api/`:

1. `npm run db:migrate -- --name pgboss_schema --create-only` creates an empty migration.
2. Fill it with the unedited output of `npx pg-boss plans create`, under a comment naming both versions. It is generated, so it doesn't count towards 400 lines.
3. `npm run db:deploy`, then `npm run db:migrate` again to confirm that Prisma reports no drift.

A later upgrade with a new schema version needs another migration, filled from `getMigrationPlans('pgboss', <old version>)`. Not `npx pg-boss plans migrate`, which always starts from version 0.

**Wrapper.** New `api/src/lib/queue/`:

- `queues.ts`: `QUEUES` with the options above, and `StageJob = { videoId: string }`.
- `queue.service.ts`: `QueueService` wraps one `PgBoss`, with `migrate: false` and `schedule: false`. The constructor opens no connection.
  - `ready()`: starts pg-boss, then `createQueue` and `updateQueue` for each queue (`createQueue` alone keeps an existing queue's old options). Calls share one promise, forgotten on failure or stop.
  - `send(tx, queue, job)`: `boss.send(queue, job, { db: fromPrisma(tx) })`. `tx` is required, so a job can't be queued outside a transaction by accident. Throws if pg-boss returns no job ID.
  - Listens to `error` and `warning`, because an unhandled `error` event stops the process. Logs the event and error name only.
  - `onModuleDestroy()` stops pg-boss.
- `queue.module.ts`: `QueueModule.forRoot('api' | 'worker')` chooses the settings. The API's are above, with a pool of 2; the worker keeps pg-boss's defaults.

**Tests**, `api/test/queue.int.spec.ts`. `truncateAll` clears only `public`, so add `clearJobs()` in `api/test/support/queue.ts` with pg-boss's `deleteAllJobs`.
- pg-boss starts on the migrated test database and `detectSchemaDrift()` returns `ok: true`. This also catches an upgrade without its migration.
- A committed transaction leaves its row and one job, with `{ videoId }` as the whole payload. A rolled-back one leaves neither.
- `ready()` called twice at once, or on a queue with other options, ends with the options in `QUEUES`. It works after a failed first attempt, and again after a stop.
- With the API's settings, `getInstances()` is empty.

## 13b: queue on completion

In `UploadService.complete` (`api/src/app/videos/upload.service.ts`), replace the final `updateMany`:

1. `await queue.ready()`, before the transaction so that a slow start doesn't use up its 5 s limit.
2. In one `prisma.$transaction`: the same `updateMany`, then `queue.send(tx, 'NORMALIZE', { videoId })` if it changed a row.
3. If it changed none, read the video again. Gone: delete the file and return 404, as today. Already `UPLOADED`: return the normal 200 and queue nothing.

Step 3 fixes an existing bug: when two completions overlap, the slower one deletes the file of a video that uploaded correctly.

**Tests**, in `api/test/upload-resume.int.spec.ts`:
- Completing queues one job; completing twice still leaves one. An incomplete or too-large upload queues none.
- If `send` fails: 500, the video is still `PENDING_UPLOAD`, no job. A retry succeeds.
- Two overlapping completions (the second finishes while the first is in `headObject`): both 200, the file exists, one job.
- **Two existing UP-6 tests must change**, because they spy on `prisma.video.updateMany`, which a transaction bypasses. "Retried after a failure past assembly" fails through `QueueService.send` instead. "Removes the file when the video is deleted during completion" deletes the row from a `StorageService.headObject` spy. Their assertions stay the same. Do this in the test commit: tests are locked after it.

## 13c, 13d and 13e: worker

### Code

- `api/src/app/worker.ts`: like `main.ts`, with `WorkerModule` and no CORS. A startup error logs its name and exits 1.
- `api/src/app/worker/worker.module.ts`: settings, `DbModule`, `QueueModule.forRoot('worker')`, `HealthController`, and `JOB_HANDLERS`, a map from stage to handler that is empty in production until #16. Tests override it.
- `api/src/app/worker/worker.controller.ts`: `POST /wake` → 202. It takes no input and only makes the worker look at the queue, and the service has no public address, so it needs no sign-in.
- `api/src/app/worker/worker.service.ts`:
  - **Awake:** `queue.ready()`, then `boss.work()` per handler, polling every 2 s, one job at a time.
  - **Falls asleep** when two checks, 30 s apart, find no waiting, delayed or running job in the queues it has handlers for: it stops pg-boss, which closes its connections. A delayed retry counts as work, so FR-2 still holds.
  - **Wakes** at startup, on `/wake`, and every 90 minutes in case a wake request was lost. A request that arrives while it is falling asleep wakes it again. The periodic check costs at most about 12 CU-hours a month.
  - **With no handlers**, it checks pg-boss once at startup, so a missing migration fails the deploy, and then stays asleep.
  - A handler gets `videoId` and the job's `AbortSignal`. If it throws, log `{ event: 'job.failed', videoId, stage, error: <name> }` and rethrow.
  - `onModuleDestroy()`: graceful stop, 25 s timeout. Not `onApplicationShutdown`: Prisma disconnects in `onModuleDestroy`, and Nest destroys importing modules first, so running handlers keep the database.
- **API side:** after the commit in `complete`, `POST {WORKER_URL}/wake` without waiting for it: 2 s timeout, 3 tries, then log `worker.wake_failed`. The upload succeeds either way.
- `WORKER_URL` in `settings.ts`: required in production, `http://localhost:4001` locally.
- `npm run dev:worker`: `NODE_ENV=development PORT=4001 node --watch dist/app/worker`. It reuses the build from `npm run dev`; a second `nest start --watch` would delete it.

### Tests

`api/test/worker.int.spec.ts`, with fake handlers and short sleep intervals (an injected setting):
- A job queued before startup runs, with its `videoId`. Two jobs never run at once.
- With an empty queue the worker sleeps, and pg-boss has no open connection. After `/wake` it runs a new job, also when the request arrives while it is falling asleep.
- It stays awake for a delayed job, and picks up a job without `/wake` at the next periodic check.
- A handler that throws runs once, its job ends as failed, and the log has no content.
- Closing the worker mid-job lets the handler finish, including a database write.
- With no handlers, it leaves a waiting job alone and stays asleep.

In `upload-resume.int.spec.ts`: completing calls `/wake` after the commit, and still returns 200 when the worker is unreachable.

### CI and docs

- `image` job in `.github/workflows/ci.yml`: add `WORKER_URL`, start the image with `node dist/app/worker`, wait for its `/health`, then `docker stop -t 30` and check the exit code isn't 137 (killed).
- ADR 0003: polling happens only while there is work, and why; the consequence about Neon never sleeping no longer applies.
- `docs/deploy.md`: the settings below. `AGENTS.md`: `npm run dev:worker` and the `pg-boss` pin.

### Railway

**Before merging 13e**, add `WORKER_URL` = `http://worker.railway.internal:4001` to `api`. Without it, the new API refuses to start.

**After merging 13e**, create the service `worker` with the same repository, branch, Dockerfile, watch paths, region, pre-deploy command, healthcheck path (`/health`), Wait for CI, restart policy, 1 replica and serverless off as `api`. Differences:
- **Start command** `node dist/app/worker`. Not through npm, which may not pass on the stop signal.
- **Draining time 30 s.** The default of 0 kills the worker without a clean stop.
- **No public domain.**
- **Variables:** the same as `api`, plus `PORT` = `4001`. Enter the sealed ones again.

Neon needs no change.

## Verification

From the root, `docker compose up -d --wait`. From `api/`, for each PR: `npm run check`, `npm run test:int` and `npm run test:e2e`. Check the test counts, because a mistyped path still exits 0. For 13b to 13e, also `npm run test:e2e` from `app/`, whose browser tests complete real uploads.

After deploying 13e:
- Upload a small video. `pgboss.job` has one `NORMALIZE` job in state `created`, and the API log has no `worker.wake_failed`.
- About 5 minutes after the last request, Neon shows the compute as idle. Check its CU-hours again after a week.
- Redeploy the worker: the old one ends without a kill.

## Left for later PRs

- **#14 and #15:** work that isn't in the queue, such as a stage whose job was lost, must also keep the worker awake or be found when it wakes. #15's check every minute runs only while it is awake.
- **#15:** add `heartbeatSeconds`. A deploy during a long conversion fails its job after 25 s; recovery must schedule the next attempt.
- **#16:** the first handler. Jobs waiting since 13b start then, and some may belong to deleted videos.
