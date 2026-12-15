# 0000. System architecture and deployment

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

The app described in [the spec](../spec.md) has three kinds of work: a web interface, short API requests, and long media jobs of up to 2 h. Expected load is 10 users and 5 video hours per month, so fewer moving parts matter more than scale.

## Decision

- **One repository** with npm workspaces: `video-app/app` and `video-app/api`.
- **Web:** Next.js 16 and Tailwind CSS, deployed on Vercel.
- **API and worker:** one NestJS 12 (ESM, TypeScript) codebase with two entrypoints, one for HTTP and one for background jobs. They share one Docker image, which includes ffmpeg, and run as two Railway services.
- **Data:** PostgreSQL 17 on Neon, files on Cloudflare R2.
- **Runtime:** Node.js 22, pinned in the repository and the Docker image.
- **Local development:** Docker Compose for the database and file storage, with pinned image tags.
- The browser calls the API directly. Next.js holds no business logic and never accesses the database.

## Decision records

| ADR | Covers |
|---|---|
| [0001](0001-database-and-data-model.md) | Database and data model |
| [0002](0002-upload-and-storage.md) | Upload, storage and deletion |
| [0003](0003-job-queue-and-pipeline.md) | Job queue, stages and retries |
| [0004](0004-media-processing.md) | Video and audio conversion |
| [0005](0005-transcription.md) | Transcription |
| [0006](0006-ai-insights.md) | Summary, chapters and tags |
| [0007](0007-search-and-qa.md) | Search and cited answers |
| [0008](0008-auth-and-access.md) | Sign-in and permissions |
| [0009](0009-observability-and-testing.md) | Monitoring, usage and testing |

## Build order

1. Foundation: workspaces, local services, database, sign-in, health check, CI
2. Upload, storage and deletion
3. Worker, retries, video and audio conversion
4. Transcription
5. Insights, embeddings, monitoring and usage
6. Search and Q&A
7. Web app and production deployment
8. Replace `whisper-1` by 31 January 2027 (see [0005](0005-transcription.md))

## Consequences

- Sharing code between API and worker is simple, and media jobs can't slow down API requests.
- Both services deploy together, so a deploy can interrupt a running job. ADR 0003 covers recovery.
- The API image carries ffmpeg without using it.

## Alternatives considered

- **Separate codebases for API and worker:** duplicates the data model and configuration for no benefit at this size.
- **Processing inside the API:** long conversions would compete with user requests.
- **Next.js as the backend:** long jobs don't suit serverless functions.
