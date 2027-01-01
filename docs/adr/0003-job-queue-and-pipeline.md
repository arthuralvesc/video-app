# 0003. Job queue and pipeline

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

Processing has five steps with different costs and failure causes. A failure must not repeat finished work, and the owner must see progress and be able to retry.

## Decision

Use **pg-boss 12**, which keeps the queue in PostgreSQL.

Stages run in order, and each one queues the next:

| Stage | Result | ADR |
|---|---|---|
| NORMALIZE | Playable MP4 | [0004](0004-media-processing.md) |
| EXTRACT_AUDIO | Audio file | [0004](0004-media-processing.md) |
| TRANSCRIBE | Timed segments | [0005](0005-transcription.md) |
| ENRICH | Summary, chapters, tags | [0006](0006-ai-insights.md) |
| EMBED | Searchable chunks, then video is ready | [0007](0007-search-and-qa.md) |

- **Queuing:** a stage's results, its state and the next job are saved in one transaction, using pg-boss's Prisma adapter.
- **Retries:** 3 automatic retries, 10 s, 20 s and 30 s after each failure, then the video fails. The app schedules each retry as a delayed job, with pg-boss's own retries turned off. Manual retry starts again at the failed stage.
- **Permanent errors:** too long, unsupported file, no speech, or unsupported language fail at once, without retries.
- **Repeat-safe:** each stage replaces its previous output, so running it twice gives the same result.
- **Crash recovery:** running jobs send heartbeats, and one that sends none for 120 s has stopped. While the worker is awake, a check every 30 s finds stages whose job stopped without finishing and schedules the next attempt.
- **Time limits:** set per stage, since pg-boss's 15 min default is too short. NORMALIZE gets 3 h and runs one at a time.
- **Polling:** every 2 s, so retries start within 5 s of their scheduled time, but only while there is work. Constant polling would keep Neon awake all month (about 183 CU-hours at the smallest size, and the Free plan stops at 100). The worker sleeps, with no database connections, when two checks 30 s apart find no waiting, delayed or running job.
- **Waking:** after queuing a job, the API sends `POST /wake` to the worker over HTTP. A PostgreSQL notification can't do it: the open connection it needs is lost when Neon sleeps. The worker also checks the queue at startup and every 90 minutes, in case a request was lost.

## Consequences

- No Redis to run, and no state where data is saved but its job is lost.
- Neon can scale to zero while there is no work, so compute follows real use.
- If every wake request fails, a job can wait up to 90 minutes.
- A long conversion interrupted by a deploy starts over and uses one of its attempts.
- One conversion at a time means simultaneous uploads wait their turn. A conversion retry can also wait behind another video, so FR-2's 5 s applies only when the worker is free.

## Alternatives considered

- **Redis with BullMQ:** mature, but adds a service and can't share a transaction with the data.
- **pg-boss's built-in backoff:** less code, but it adds random variation and can't wait 10, 20 and 30 s.
- **One job per video:** simpler, but any failure repeats the whole conversion.

**Spec criteria:** PR-1 to PR-3, PR-7, FR-1 to FR-9
