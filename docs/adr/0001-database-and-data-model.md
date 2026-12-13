# 0001. Database and data model

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

The app stores videos, transcripts, generated content, embeddings and job state. Search is always within one video, and deletion must be permanent.

## Decision

Use **PostgreSQL 17** for everything, with **pgvector** for embeddings and **Prisma 7** (pg adapter) for access.

| Table | Holds |
|---|---|
| Video | Owner, title, description, state, language, duration, size, file keys |
| VideoStage | One row per video and stage: state, attempts, error |
| TranscriptSegment | Ordered text with start and end in milliseconds |
| TranscriptChunk | Group of segments with its 1,536-dimension embedding |
| VideoInsight | Summary, tags, model and prompt version |
| Chapter | Ordered title, start and end |
| UsageEvent | User, video ID, action, quantity, model, tokens |

- The owner is stored as a Clerk user ID. There is no tenant or organization table.
- Every table except UsageEvent is deleted along with its video.
- UsageEvent has no link enforced by the database and holds no content, so totals survive deletion.
- Vector queries use raw SQL and always filter by video. **There is no vector index.**
- Pin `prisma`, `@prisma/client` and `@prisma/adapter-pg` to 7.10.1.

## Consequences

- One system to run and back up, and job creation can share a transaction with data changes.
- Exact vector search gives the best possible matches. A 2 h video has only a few hundred chunks, so speed isn't a concern.
- Searching across all videos later would need a vector index.
- Prisma doesn't support vector columns natively, so those queries aren't type-checked.
- Unpinned, `npm install prisma` installs an 8.0 release candidate.

## To settle

- **Neon restore window:** deleted rows remain recoverable by an administrator until it expires. Choose the shortest window you can accept.
- **pgvector version:** pin the local image to the version Neon provides.

## Alternatives considered

- **Separate vector database:** another service to pay for and keep in sync with deletions.
- **Approximate vector index:** adds tuning and can miss matches, for no gain at this size.

**Spec criteria:** SE-2, DE-1, DE-3, US-5
