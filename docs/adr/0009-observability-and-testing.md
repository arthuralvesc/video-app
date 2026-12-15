# 0009. Monitoring, usage and testing

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

We need to see AI cost, speed and failures, and track usage per user without blocking anyone. Deleting a video must be permanent, so its content can't remain in monitoring tools. Each spec criterion is an automated test (T), an evaluation (E) or a measurement (M).

## Decision

**AI monitoring:** **Langfuse Cloud**, through its AI SDK 7 integration and OpenTelemetry.
- In production, recording of inputs and outputs is turned off. Langfuse receives only model, tokens, cost, duration, stage, and video and user IDs.
- Content recording may be turned on locally and for the reference videos.
- Pending data is sent before the API or worker shuts down.

**Logs:** structured, with video, stage and attempt. Never titles, transcripts, questions or answers.

**Usage:** stored in our own database, not in Langfuse. One event per processed video, search and question. Nothing is blocked.

**Testing**

| Level | Tools | Scope |
|---|---|---|
| Unit | Vitest | Timestamps, citation checks, limits, permissions |
| Integration (T) | Vitest, Playwright (end-to-end, through the running API) | Real PostgreSQL, storage and ffmpeg; AI models mocked |
| Evaluation (E) | Separate command | Real AI providers on the reference set |
| Measurement (M) | Run on the deployed app | Speed and processing time |

- Test names include the criterion ID, such as `QA-3`, and CI fails if a T criterion has no test.
- CI runs unit and integration tests on every change, without AI keys or cost.
- Evaluations run on demand, and whenever a model, prompt or chunk setting changes.

## Consequences

- Deleting a video leaves no content behind in Langfuse.
- Bad answers in production are harder to investigate: reproduce them locally, since the original question isn't recorded.
- Mocked models prove the app's rules, not answer quality. Only the evaluations do that.
- People must prepare the reference set before any E criterion can be checked.

## Alternatives considered

- **Recording content and deleting it per video:** easier debugging, but permanent deletion would then depend on a third party.
- **Langfuse as the usage record:** totals shown to users would depend on an outside service.

**Spec criteria:** US-1 to US-6, SP-1 to SP-5, and the definition of done
