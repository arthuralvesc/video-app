# Plan #15: Manual retry and crash recovery

## Context

Line 15 of `docs/plans/0000-plan.md`. Completes FR-4, FR-5 and FR-8. Follows ADR 0003 and ADR 0008.

Today, if the worker dies during a stage, the stage stays `RUNNING` forever. If the database fails while a job starts, the job is lost and its stage stays `PENDING`, or has no row yet. A video that failed for good can't be restarted. After this, the worker finds and restarts stopped stages by itself, and the owner can retry a failed video through the API.

**Not here:** the retry button (#21); real stage handlers (#16 on). Production still has no handlers, so recovery doesn't run there until #16.

## Two PRs, in order

Each targets `main`, stays under 400 lines, and merges before the next starts. This plan goes first, in its own docs PR, as `docs/plans/0015-retry-and-recovery.md`.

| Part | Branch | Content | Completes |
|---|---|---|---|
| 15a | `0015a-crash-recovery` | Heartbeats; find and restart stopped stages | FR-8 |
| 15b | `0015b-manual-retry` | `POST /videos/:id/retry` | FR-4, FR-5 |

## Decisions

- **No migration.** pg-boss's tables already have the heartbeat columns.
- **A stage is stopped when its video is `UPLOADED` or `PROCESSING` and its current stage has no live job.** The current stage is the first one not `SUCCEEDED`, or `NORMALIZE` if there are no rows. A live job is waiting, delayed, or active with a recent heartbeat.
- **A `RUNNING` stage uses up its attempt** (ADR 0003): the same 10, 20, 30 s retries, and `FAILED` after the 4th. A video that crashes the worker every time can't loop forever.
- **A `PENDING` stage is queued at once** and uses no attempt, because none started.
- **A job is dead after 120 s without a heartbeat; the worker sends one every 20 s.** A shorter limit could kill a 2 h conversion over a brief database outage.
- **The check runs in the worker's existing idle check, every 30 s**, and again before it sleeps. ADR 0003 says every minute; 15a updates that sentence. Worst case after a restart: 120 s + 30 s + a 30 s retry + a 2 s poll, about 3 of FR-8's 5 minutes. As with FR-2, this assumes the worker is free.
- **The check doesn't wait for pg-boss** to mark the dead job as failed; it reads the heartbeat itself. pg-boss does that later, and until then the dead job keeps the worker awake.
- **Any failed stage can be retried by hand, permanent errors included.** The spec makes no exception. A video that is too long just fails again after 1 attempt.
- **A manual retry sets `attempts` to 0.** An abandoned handler from the first set could then match a new attempt's number. Accepted: its signal was aborted, and it would save the same stage of the same video.
- **Accepted:** jobs queued before 15a have no heartbeat. If one crashes, it is recovered only after its time limit (3 h for `NORMALIZE`). These are test uploads.

## 15a: crash recovery

**`api/src/lib/queue/queues.ts`:** add `heartbeatSeconds: 120` to every queue.

**`api/src/app/worker/stage-runner.ts`:**
- Make `fail` public and export `StageSkipped`, so recovery reuses the retry rules and the attempt-number check.
- Export `RECORD_TIMEOUT_MS`.

**New `api/src/app/worker/stage-recovery.ts`:** `StageRecovery.recover()`:

1. One query lists the stopped stages: `videoId`, `stage`, `state`, `attempts`. It joins each video to its first stage that isn't `SUCCEEDED` (the enum sorts in run order), and keeps those with no live row in `pgboss.job` for that stage and `data->>'videoId'`. An active job is live if `heartbeat_seconds` is null or `heartbeat_on + heartbeat_seconds` is still ahead.
2. `RUNNING`: call `runner.fail(stage, videoId, attempts, new StageInterrupted())`. It logs `stage.failed` with the error `StageInterrupted`. Ignore `StageSkipped`: the attempt ended meanwhile.
3. `PENDING` or no row: in one transaction with the 30 s limit, lock the video row (`FOR UPDATE`), run the query again for that video, and call `queue.send` only if it is still stopped. Without the lock, two workers overlapping in a deploy could both queue it. Log `{ event: 'stage.requeued', videoId, stage }`.

**`api/src/app/worker/worker.service.ts`:**
- `hasWork()` calls `recovery.recover()` before its own query, inside the same `try` and the same race against shutdown. So a recovered stage counts as work, a database error is logged as `worker.check_failed` and keeps the worker awake, and shutdown never waits for it.
- `boss.work` gets `heartbeatRefreshSeconds`, from a new `workerTiming` field set to 20.

**`worker.module.ts`:** provide `StageRecovery`.

**`docs/adr/0003-job-queue-and-pipeline.md`:** in "Crash recovery", change "every minute" to every 30 s while the worker is awake, and add the 120 s limit.

**Tests**, new `api/test/stage-recovery.int.spec.ts`, through the real worker with fake `STAGE_HANDLERS`. To imitate a crash, claim the job with `sender.fetch`, set the stage to `RUNNING`, and move `heartbeat_on` 121 s back:
- **FR-8**, for each of the 5 stages: after a crash, starting the worker schedules attempt 2 after 10 s. Once that retry is made due, the video reaches `READY`, and no earlier stage runs again.
- **FR-8:** a crash during the 4th attempt leaves the stage and video `FAILED` with `processing failed`, and no job.
- **FR-8:** a job lost before its attempt started is queued again with no attempt used. Two cases: a `PENDING` row, and an `UPLOADED` video with no rows.
- **FR-8:** the time limits as literals: heartbeat 120 s, idle check at most 30 s.
- Left alone: a waiting job, a delayed retry, an active job with a recent heartbeat, and videos in `PENDING_UPLOAD`, `READY` or `FAILED`.
- A handler that runs for 12 s on a job with `heartbeatSeconds: 10` and a refresh of 1 s runs once and succeeds.
- Two `recover()` calls at the same time queue one job.
- The logs hold only the documented fields (US-6).

**Existing tests that must change**, in the test commit, because tests are locked after it:
- `stage-runner.int.spec.ts`: `start()` replaces `StageRecovery` with one that does nothing. Three tests leave a stage without a live job on purpose, and recovery would restart it.
- `queue.int.spec.ts`: add `heartbeatSeconds: 120` to the expected options.

## 15b: manual retry

**New `api/src/app/videos/retry.service.ts`:** `RetryService.retry(userId, id)`:

1. `library.get(userId, id)`: 404 if the caller may not see the video. If they aren't the owner, 403.
2. `queue.ready()`, before the transaction, as in `UploadService.complete`.
3. One transaction, video first:
   - Video `FAILED`, with this owner → `PROCESSING`. No row changed: stop.
   - Its `FAILED` stage → `PENDING`, `attempts` 0, `error` null. None found: throw, which rolls back.
   - `queue.send` for that stage.
4. If the video didn't change: `library.get` again (404 if it was deleted), then 409 "The video has not failed".
5. `void waker.wake(id, stage)`, then return `library.get(userId, id)`.

Succeeded stages aren't touched, so none of them runs again.

**`videos.controller.ts`:** `POST :id/retry`, status 200, no body, returns `VideoDetails`. **`videos.module.ts`:** provide `RetryService`.

**Tests:**
- New `api/test/retry.int.spec.ts`, over HTTP:
  - **FR-4:** with `NORMALIZE` succeeded and `EXTRACT_AUDIO` failed, retry returns 200 with `PROCESSING` and `failure: null`. The only job is one for `EXTRACT_AUDIO`, and `NORMALIZE`'s row and results are unchanged.
  - **AC-4** (completed by #18): someone else gets 404 for a failed video and 403 for a ready one, and nothing changes. No sign-in: 401. Unknown or malformed ID: 404.
  - The owner gets 409 in each of the other 4 states, and nothing is queued.
  - Two retries at once: one 200, one 409, one job.
  - If `send` fails: 500, the video is still `FAILED` with its reason, and a second try works.
  - `/wake` is called once, after the commit.
- `stage-runner.int.spec.ts`, using the real `RetryService` with a stub waker:
  - **FR-4:** `NORMALIZE` succeeds and `EXTRACT_AUDIO` fails for good. After the retry, `NORMALIZE`'s handler has still run once, and the video goes on to `READY`.
  - **FR-5:** after 4 failed attempts, a retry gives exactly 4 more, again 10, 20 and 30 s apart, then `FAILED`.
- `app.routes.spec.ts`: add `POST /videos/:id/retry` to the expected routes.

## Verification

From the root, `docker compose up -d --wait`. For each PR, from `api/`: `npm run check`, `npm run test:int`, `npm run test:e2e`. Check the test counts.

After deploying 15a and completing an upload: every row in `pgboss.queue` has `heartbeat_seconds` 120, the new `NORMALIZE` job has it too, and the worker still sleeps.

A real kill can't be tried until a real handler exists, so #16 does it: kill the worker during a conversion, restart it, and check that the video recovers within 5 min.

## Left for later PRs

- **#16:** the real kill test above. Once it deploys, recovery also queues old `UPLOADED` videos that never had a job. A recovered attempt can overlap an abandoned one, so output files must be safe to overwrite.
- **#18:** deletion must lock the video row first, as here.
- **#21:** the retry button. On a 409, reload the video.
