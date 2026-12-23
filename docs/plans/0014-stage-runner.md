# Plan #14: Stage runner

## Context

Line 14 of `docs/plans/0000-plan.md`: order, states, automatic retries, permanent errors. Completes FR-1, FR-2, FR-3 and FR-6. Follows ADR 0003.

Today the worker (#13) can run a job, but nothing records what happened: no `VideoStage` row is ever written, a video stays `UPLOADED`, no stage queues the next one, and a job that throws is lost. After this, a runner sits between the worker and each stage's code. It keeps the states, queues the next stage, and handles failures. Later PRs only write the stage's own work.

**Not here:** manual retry and crash recovery (#15); real stage handlers and the checks that raise permanent errors (#16, #23); showing failures on the web page (#21). Production still has no handlers, so nothing changes for users yet.

## Three PRs, in order

Each targets `main`, stays under 400 lines, and merges before the next starts.

| Part | Branch | Content | Completes |
|---|---|---|---|
| 14a | `0014a-stage-order` | Queues for all stages; runner: states, results, next stage | – |
| 14b | `0014b-stage-failures` | Retries, permanent errors, failed videos | FR-1, FR-2, FR-6 |
| 14c | `0014c-failure-reason` | The failed stage and reason in the video API | FR-3 |

Between 14a and 14b, a failing stage stays `RUNNING`. This is harmless, because production has no handlers.

## Decisions

- **No migration.** `VideoStage` already has `state`, `attempts` and `error`.
- **The runner creates the 5 stage rows** when it starts a video's first stage (`createMany` with `skipDuplicates`), not the upload. This also covers jobs waiting since 13b, which have no rows.
- **A handler does its slow work first, then returns a function that saves its results.** The runner calls that function inside its own transaction, so results, state and next job are always saved together, and no transaction stays open during a conversion.
- **The save function only writes to the database, only through `tx`.** No ffmpeg, AI, storage or other network calls: they would hold locks, and a rollback can't undo them. The handler gets no `tx`, so it can't do slow work in the transaction by accident; the comment on `SaveResults` states the rule for the save function.
- **The finish transaction gets a 30 s limit** instead of Prisma's 5 s, because saving a long transcript or waiting for a lock must not throw away a 2 h conversion. If it still fails or times out, everything in it rolls back and the whole attempt counts as a temporary failure.
- **Between attempts a stage is `PENDING`** with `attempts` above 0. `FAILED` means it won't run again by itself.
- **Every transaction updates the `Video` row first**, then the stage. The same lock order everywhere avoids deadlocks with a deletion (#18).
- **A job that no longer applies ends quietly:** the video is gone, or the stage isn't `PENDING`. Log `stage.skipped`; change nothing.
- **A recorded failure ends the pg-boss job normally.** `VideoStage` is the truth; `job.failed` is left for failures the runner couldn't record.
- **The reason is a fixed text, never the error's message** (US-6): `too long`, `unsupported file`, `no speech`, `unsupported language`, or `processing failed` once retries run out. #16 adds one for a video without audio.
- **An interrupted or expired job is a temporary failure** and uses an attempt (ADR 0003).
- **FR-3 is met by the API here.** The page that shows it is #21, as in the plan index.

## 14a: order and states

**`api/src/lib/queue/queues.ts`:** add the other 4 stages, with the same `retryLimit: 0` and 90-day retention. A finished stage must be able to queue the next one before that one's handler exists; the job then waits, as `NORMALIZE` does now. `expireInSeconds`: 1 h for `EXTRACT_AUDIO` and `TRANSCRIBE`, 15 min for `ENRICH` and `EMBED`; the PR that writes each stage can change it. `QueueName` becomes all of `Stage`.

**New `api/src/app/worker/stage-runner.ts`:**

```ts
/** Database writes only, through `tx`: it runs inside the runner's transaction. */
export type SaveResults = (tx: Prisma.TransactionClient) => Promise<void>;
/** Its save must replace earlier output (FR-9). */
export type StageHandler = (
  job: StageJob & { signal: AbortSignal },
) => Promise<SaveResults | void>;
export const STAGE_HANDLERS = Symbol('STAGE_HANDLERS'); // Map<Stage, StageHandler>
```

`StageRunner.run(stage, handler, job)`:

1. **Start**, one transaction:
   - Video `UPLOADED` or `PROCESSING` → `PROCESSING`. No row changed: skip.
   - Create missing stage rows.
   - Stage `PENDING` → `RUNNING`, `attempts` + 1, `error` null. No row changed: skip.
   - Keep the attempt number.
2. **Work:** call the handler, outside any transaction.
3. **Finish**, one transaction with a 30 s limit:
   - Video still `PROCESSING` → `READY` after `EMBED`, otherwise unchanged. No row changed: discard the results.
   - Stage → `SUCCEEDED`, only where it is `RUNNING` with this attempt number, so a late, abandoned attempt can't overwrite a newer one. No row changed: throw a private error that rolls back, then log `stage.skipped`.
   - Call the handler's save function, then `queue.send` for the next stage.

The stage order comes from the `Stage` enum, which is declared in run order.

**`api/src/app/worker/worker.module.ts`:** provide `StageRunner` and an empty `STAGE_HANDLERS`. `JOB_HANDLERS` becomes a factory that wraps each stage handler in `runner.run`. `WorkerService` doesn't change, and neither do its tests, which override `JOB_HANDLERS`.

**Tests**, new `api/test/stage-runner.int.spec.ts`, through the real worker with fake `STAGE_HANDLERS` and short timings:
- The 5 stages run in ADR 0003 order, each once. While one runs, it is `RUNNING` and the video `PROCESSING`; at the end all are `SUCCEEDED` and the video `READY`.
- Before the last stage succeeds, the video isn't `READY`.
- With only a `NORMALIZE` handler, one `EXTRACT_AUDIO` job waits in its queue.
- While the handler runs, another connection can update the video row at once: no transaction is open.
- If the save function throws, its writes, the stage's success and the next job are all absent.
- A second job for a succeeded stage doesn't call the handler and queues nothing.
- A video deleted before the job, or while the handler runs: nothing is saved or queued, and no error escapes.
- `queue.int.spec.ts`: every stage has its queue, with the expected options as literals.

## 14b: failures

**New `api/src/app/worker/stage-errors.ts`:** `PermanentError`, whose `reason` is one of the four fixed texts, and `PROCESSING_FAILED`.

**`queue.service.ts`:** `send` takes an optional `{ startAfter: seconds }`. The delay counts from the transaction that records the failure.

**`stage-runner.ts`:** an error from the handler, the save function or the finish transaction goes to **fail**, one transaction with the same video and attempt-number checks:

| Error | Stage | Video | Queue |
|---|---|---|---|
| Temporary, attempt 1, 2 or 3 | `PENDING` | unchanged | same stage, after 10, 20 or 30 s |
| Temporary, attempt 4 | `FAILED`, `processing failed` | `FAILED` | nothing |
| `PermanentError`, any attempt | `FAILED`, its reason | `FAILED` | nothing |

- After it commits, log `{ event: 'stage.failed', videoId, stage, attempt, error: <name>, retryInSeconds }`, with `retryInSeconds: null` when it is final. Names only.
- If the finish transaction committed but its answer was lost, **fail** finds the stage no longer `RUNNING` and changes nothing, so finished work isn't repeated.
- A handler that runs past `expireInSeconds` has its signal aborted. It must then stop and throw, which is recorded as a temporary failure. One that ignores the signal blocks its queue until it returns, so #16 must stop ffmpeg on it.
- If the failure can't be recorded, rethrow: `WorkerService` logs `job.failed` and the stage stays `RUNNING` for #15.

**Tests**, same file. A helper sets the waiting job's `start_after` to now in `pgboss.job`, so only one test waits for real:
- **FR-1:** a handler that always fails runs exactly 4 times. One that fails 3 times and then works ends `SUCCEEDED`, with `attempts` 4 and the next stage queued.
- **FR-2:** the 3 retries are scheduled 10, 20 and 30 s after each failure.
- **FR-2:** with the production timings, the first retry starts between 10 and 15 s after the failure (one real wait).
- After the 4th failure, the stage and the video are `FAILED` and no job is left.
- A `PermanentError` runs once, keeps its reason and queues nothing, for each of the 4 reasons. The name cites plan #14, not FR-7, which #23 completes.
- **FR-6:** `NORMALIZE` saves a playback key and duration; `EXTRACT_AUDIO` then fails for good. The saved values and `NORMALIZE`'s `SUCCEEDED` are still there.
- **US-6:** an error with a "secret title" message leaves it in neither the logs nor the database.
- A finish transaction that fails after the save function's writes: none of them remain, and a retry is scheduled.
- A finish that commits and then reports an error: the stage stays `SUCCEEDED`, with one next job and no retry.
- A handler that throws when its signal aborts gets a retry.
- A video deleted while its handler fails: no retry and no error.
- If recording the failure fails, `job.failed` is logged and the worker still runs the next job.

## 14c: reason in the API

**`api/src/app/videos/library.service.ts`:** `VideoDetails` gains `failure: { stage, reason } | null`, for the list, the details and the edit answer. `videoFields` selects the stage rows in state `FAILED`; `toDetails` turns them into `failure` and leaves `stages` out. It is null unless the video is `FAILED`. Only the owner can see a failed video (`visibleTo`), so no new access rule is needed.

**Tests:**
- **FR-3**, `stage-runner.int.spec.ts`: from the 4th failed attempt to the owner's answer with `FAILED`, the stage and the reason takes less than 10 s. Read through `LibraryService`.
- **FR-3**, `library.int.spec.ts`: over HTTP, the owner sees `failure` in the list and the details; someone else gets 404. It is null for a video that is processing between retries.
- **One existing test must change:** "AC-2: … only the documented fields" compares the whole answer, so add `failure: null`. Do it in the test commit, because tests are locked after it.

The web needs no change: it already shows "Failed" and ignores fields it doesn't know.

## Verification

From the root, `docker compose up -d --wait`. For each PR, from `api/`: `npm run check`, `npm run test:int`, `npm run test:e2e`. Check the test counts. For 14c, also `npm run test:e2e` from `app/`.

After deploying 14a, once an upload completes: `pgboss.queue` has the 5 stage queues, the new job is still `created`, and the worker still sleeps.

## Left for later PRs

- **#15:** recovery must look for stages without a live job, not only `RUNNING` ones. If the database fails during **start**, the job is lost while the stage is still `PENDING`, or has no row yet and the video is `UPLOADED`. Recovery sets the stage to `PENDING` and queues it; manual retry also sets `attempts` to 0.
- **#16, #17:** a file written for a video that was then deleted must be removed. The runner discards the results but doesn't know about files, so #16 adds a cleanup step to the handler contract.
- **#21:** the 5 stage states for the owner (PR-2). Before the first stage starts there are no rows, so show all 5 as pending.
- **#27:** PR-3 and FR-9 with the real stages.
