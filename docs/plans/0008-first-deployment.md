# Plan #8: First deployment

Line 8 of [the MVP plan](0000-plan.md): Docker image, API on Railway, web on Vercel, Neon and R2. Completes no criterion. Follows ADR 0000 (one image with ffmpeg, Node 22), 0001 (Neon, pgvector 0.8.7), 0002 (R2, CORS exposing `ETag`) and 0008 (Clerk).

## Code (one commit each; split into 8a image + CI build and 8b docs + smoke check if over 400 lines, each PR to main)

1. **Dockerfile at the root** (the workspace needs the root lockfile): `node:22-bookworm-slim`, multi-stage. Build stage: `npm ci -w api`, `prisma generate`, `nest build`. Runtime stage: ffmpeg from apt, production dependencies only, the built `dist`, Prisma schema and migrations, non-root user, `CMD node dist/app/main`. No `PORT` baked in.
2. **`.dockerignore`**: `node_modules`, `dist`, `.git`, `app/`, test results, `minio.license` and every env file, so no secret can enter the image.
3. **No Railway config file.** Railway's Config as Code (`railway.json`) is deprecated: services that never used it can't opt in, and existing files stop being read on 2027-01-01. Its replacement (`.railway/railway.ts`) is applied by CLI, not on push, and takes ownership of every service variable. The service is configured in the dashboard instead (step 3 below), and `docs/deploy.md` records each setting.
4. **CI**: a job that builds the image (no push) and runs it with `ffmpeg -version` and a `/health` check against the Compose services, so a broken Dockerfile fails the PR, not the deploy.
5. **Vercel**: no config file; the settings below are made in the dashboard.
6. **`docs/deploy.md`**: every variable, which service holds it and where its value comes from; plus `scripts/smoke.sh <api-url> <web-origin>` (curl: `/health` 200, `/me` 401 without a token, CORS preflight allowed for the web origin and refused for another).

## Setup by hand (in this order: later steps need earlier values)

All three services run in **US East**. No custom domain: the web uses its `*.vercel.app` address, the API its `*.up.railway.app` address, and sign-in uses the **Clerk development instance** (`beloved-anchovy-9467`).

**1. Neon**
- New project: Postgres **17**, cloud **AWS**, region **US East 1 (N. Virginia)**, database name `videos`.
- Restore window (history retention): the shortest you accept (ADR 0001). Scale-to-zero can stay on until the worker (#13).
- Connect → turn **Connection pooling off** and copy that **direct** string (no `-pooler` in the host, with `sslmode=require`) → `DATABASE_URL`. Direct, because migrations and pg-boss (#13) don't work through PgBouncer's transaction mode, and ten users need few connections.
- pgvector: nothing to do; the first migration runs `CREATE EXTENSION vector`.

**2. Cloudflare R2**
- Create bucket `videos`: location **Automatic** with hint **Eastern North America (ENAM)**, storage class **Standard**, public access **off** (no r2.dev URL, no custom domain).
- Keep the default lifecycle rule that aborts incomplete multipart uploads after 7 days.
- R2 → Manage API tokens → Create → permission **Object Read & Write**, applied to bucket `videos` only, no expiry → `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (shown once).
- `S3_ENDPOINT` = `https://<account-id>.r2.cloudflarestorage.com`, `S3_REGION` = `auto`, `S3_BUCKET` = `videos`.
- The CORS policy waits for step 5, when the web address is known.

**3. Railway (API), first pass**
- New project → Deploy from GitHub repo → this repo; service name `api`; root directory `/` (empty); no config file.
- Source: branch `main`, **Wait for CI** on, **Watch Paths** (Settings → Build, one per line, `.gitignore` rules from the repository root): `/api/**`, `/Dockerfile`, `/.dockerignore`, `/package.json`, `/package-lock.json`.
- Build: builder **Dockerfile**, Dockerfile path `Dockerfile` (found automatically at the root).
- Deploy: region **US East (Virginia)**, 1 replica; **Pre-deploy command** `npm run db:deploy -w api` (`prisma migrate deploy`, never `db push`; a failure stops the deploy); **Healthcheck path** `/health`; restart policy **On failure**; serverless (app sleeping) **off**.
- Networking → **Generate Domain** → `https://api-production-xxxx.up.railway.app` (needed by Vercel).
- Variables (mark secrets **sealed**): `NODE_ENV=production`, `DATABASE_URL`, `S3_ENDPOINT`, `S3_REGION`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET`, `CLERK_JWT_KEY` (the development key's PEM, committed in `api/src/lib/settings/settings.ts`; production gets no default). Don't set `PORT`: Railway injects it. `WEB_ORIGIN` comes in step 5.

**4. Vercel (web)**
- Add New → Project → import this repo; project name `video-app` (or the free name you get), which fixes `https://<name>.vercel.app`.
- Framework **Next.js**; root directory **`app`**; "Include files outside the root directory" on (root lockfile); default install and build commands; Node **22.x**; function region **Washington, D.C. (iad1)**.
- Environment variables, Production and Preview: `NEXT_PUBLIC_API_URL` = the Railway address, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` = the development `pk_test_…` (production builds get no default), `CLERK_SECRET_KEY` = the development `sk_test_…`, marked **Sensitive**.
- Previews get other addresses, which `WEB_ORIGIN` won't admit, so they show the page but their API calls fail. Accepted for now.
- Ignored build step: skip when `app/` and the lockfile didn't change.

**5. Close the loop**
- Railway: `WEB_ORIGIN=https://<name>.vercel.app` (exact production address, no trailing slash: CORS and Clerk's `azp` check compare it exactly), then redeploy.
- R2 bucket → Settings → CORS policy: origin `https://<name>.vercel.app`, methods `PUT`, `GET`, `HEAD`; allowed headers `*`; expose `ETag`; max age 3600.

**6. GitHub**: nothing new. Production values live only in Railway, Vercel and your password manager.

## Done when

- Gate and the CI image build pass; `smoke.sh` passes against the deployed API and web.
- By hand: sign in on `https://<name>.vercel.app` as the e2e test user, the library shows "No videos yet", `/me` returned 200; a presigned PUT from the web origin to R2 returns `ETag` (checked once with a short script, object then deleted).

## Decisions

- **Clerk development instance in production for now.** It works on `*.vercel.app` and needs no domain. Costs: a "Development mode" badge, the development user cap, and users shared with local runs and the browser e2e. Moving to a production instance needs a domain you own and changes only the three Clerk variables and `WEB_ORIGIN`; it is a follow-up, not part of #8.
- **US East for all three**, so the API, database and storage sit close together.
- **Direct Neon connection**, not the pooler, for migrations and pg-boss.
- **Railway configured in the dashboard**, not in a file: Config as Code is closed to new services, and Infrastructure as Code is worth adopting only if the setup grows (#13 adds the worker service, which copies these settings with a different start command).
