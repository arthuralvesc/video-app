# MVP plan

How the app in [the spec](spec.md) gets built, following the [ADRs](adr/0000-system-architecture.md).

**Rules**

- One line per pull request, merged in order unless the line says otherwise.
- At most 400 changed lines each, tests included. Lockfiles and generated files don't count. Split a PR that would go over.
- #1 is the only exception, because it contains only documents.
- A PR is done when the gate passes and each criterion listed for it has a passing check.
- A criterion that spans several PRs is listed on the one that completes it. IDs such as `PR-3` are spec criteria, not pull requests.

## Foundation

| # | Pull request | Completes |
|---|---|---|
| 1 | Docs: spec, ADRs and this plan | – |
| 2 | Harness: AGENTS.md, gate, hooks, skills, empty CI skeleton | – |
| 3 | API skeleton: npm workspaces, NestJS app, validated settings, health check, first tests in CI | – |
| 4 | Local services: PostgreSQL with pgvector, and the storage server chosen by the test in ADR 0002 | – |
| 5 | Database: Prisma, video and stage tables, first migration, test database setup | – |
| 6 | API sign-in: Clerk check on every route except health | AC-1 |
| 7 | Web skeleton: Next.js, Tailwind, Clerk sign-in, API client, empty library page | – |
| 8 | First deployment: Docker image, API on Railway, web on Vercel, Neon and R2 | – |

## Upload

| # | Pull request | Completes |
|---|---|---|
| 9 | Start an upload: create the video, check limits, issue part URLs | UP-1 |
| 10 | Resume and complete an upload: list stored parts, check the real size | UP-2, UP-5, UP-6 |
| 11 | Library API: list, details, visibility rules, edit title and description | AC-3, AC-5 |
| 12 | Upload page: file picker, progress, resume | UP-8 |

## Processing

| # | Pull request | Completes |
|---|---|---|
| 13 | Worker: pg-boss, jobs queued in the same transaction as data, deployed to Railway | – |
| 14 | Stage runner: order, states, automatic retries, permanent errors | FR-1, FR-2, FR-3, FR-6 |
| 15 | Manual retry and crash recovery | FR-4, FR-5, FR-8 |
| 16 | Prepare video: file checks and MP4 conversion | UP-3, UP-4, PR-4, PR-5 |
| 17 | Extract audio: compressed speech audio saved to storage | DE-8 |
| 18 | Delete a video: rows, files, running jobs and open uploads | AC-4, DE-1, DE-2, DE-5, DE-6, DE-7 |
| 19 | Clean up abandoned uploads | UP-7 |
| 20 | Playback: signed links and player page | AC-6, DE-4 |
| 21 | Owner controls: stage progress, failure reason, retry, edit, delete | PR-2 |

## Transcript and insights

| # | Pull request | Completes |
|---|---|---|
| 22 | Audio splitting at silences and timestamp alignment | – |
| 23 | Transcribe: provider interface, `whisper-1`, segments, language and speech checks | TR-1, FR-7 |
| 24 | Monitoring: Langfuse and structured logs, without content | – |
| 25 | Generate insights: summary, chapters and tags, with limits checked | IN-2, IN-3, IN-4, IN-5, IN-6 |
| 26 | Insights on the video page: summary, tags, chapters that jump to their time | IN-9 |

## Search and answers

| # | Pull request | Completes |
|---|---|---|
| 27 | Index for search: chunks and embeddings, then mark the video ready | PR-3, PR-7, FR-9, IN-1, DE-3 |
| 28 | Search API within one video | SE-1, SE-2, SE-5 |
| 29 | Search on the video page, with results that jump to their time | – |
| 30 | Questions API: cited answers, citation checks, refusals | AC-2, QA-1, QA-2, QA-3, QA-4, QA-6, QA-12, QA-13 |
| 31 | Questions on the video page, with clickable citations | QA-5 |

## Usage

| # | Pull request | Completes |
|---|---|---|
| 32 | Record usage for processed videos, searches and questions | US-1, US-2, US-4, US-5, US-6 |
| 33 | Monthly usage: API and page showing only your own totals | US-3 |

## Quality and launch

| # | Pull request | Completes |
|---|---|---|
| 34 | Evaluation command, with transcript and insights checks | TR-2, TR-3, TR-4, TR-5, IN-7, IN-8 |
| 35 | Search and answer evaluations | SE-3, SE-4, QA-7, QA-8, QA-9, QA-10, QA-11 |
| 36 | Replace `whisper-1`: second provider, compared using #34, then switched on | – |
| 37 | Measurements on the deployed app | PR-1, PR-6, SP-1, SP-2, SP-3, SP-4, SP-5 |

## Dates and dependencies

- **31 January 2027: #36 merged.** OpenAI shuts down `whisper-1` on 26 February 2027. If the work runs late, do #34 and #36 straight after #25.
- **Before #8:** accounts for Clerk, Neon, R2, Railway and Vercel.
- **Before #23 and #25:** OpenAI, OpenRouter and Langfuse keys, with spending limits set at OpenAI and OpenRouter.
- **Before #34:** the reference set from section 4 of the spec, prepared by people.
