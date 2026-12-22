# Deployment

The API and the worker run on Railway from the same image, built from the root `Dockerfile`; the web runs on Vercel from `app/`; Postgres is Neon and storage is Cloudflare R2. All of them are in **US East**, with no custom domain. Sign-in uses the **Clerk development instance** (`beloved-anchovy-9467`) for now ([plan #8](plans/0008-first-deployment.md)).

Railway and Vercel are configured in their dashboards, not in files: Railway's `railway.json` is closed to new services and stops being read on 2027-01-01. This page records every setting. Production values live only in Railway, Vercel and the password manager, never in GitHub.

## Variables

"Railway" means both services, `api` and `worker`, with the same values except `PORT`. `worker` has one more, for its draining time (step 3b).

| Variable | Service | Value comes from |
|---|---|---|
| `NODE_ENV` | Railway | `production` |
| `DATABASE_URL` | Railway | Neon → Connect, **connection pooling off**: the direct string (no `-pooler` in the host, `sslmode=require`). Migrations and pg-boss don't work through PgBouncer. |
| `S3_ENDPOINT` | Railway | `https://<account-id>.r2.cloudflarestorage.com` |
| `S3_REGION` | Railway | `auto` |
| `S3_BUCKET` | Railway | `videos` |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | Railway, sealed | R2 → Manage API tokens: **Object Read & Write** on bucket `videos` only, no expiry (shown once) |
| `CLERK_JWT_KEY` | Railway | The development instance's PEM, `developmentJwtKey` in `api/src/lib/settings/settings.ts`. Production has no default. |
| `WEB_ORIGIN` | Railway | `https://<name>.vercel.app`, exact, no trailing slash: CORS and Clerk's `azp` check compare it exactly |
| `WORKER_URL` | Railway | `http://worker.railway.internal:4001`, the worker's private address. The API refuses to start without it. |
| `PORT` | Railway | `api`: not set, Railway injects it. `worker`: `4001`, to match `WORKER_URL`. |
| `NEXT_PUBLIC_API_URL` | Vercel (Production, Preview) | The Railway domain, `https://api-production-xxxx.up.railway.app` |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Vercel (Production, Preview) | Clerk development `pk_test_…`; production builds get no default |
| `CLERK_SECRET_KEY` | Vercel (Production, Preview), Sensitive | Clerk development `sk_test_…` |

## Setup, in order

**1. Neon.** Postgres 17, AWS **US East 1 (N. Virginia)**, database `videos`. Restore window: the shortest acceptable (ADR 0001). Scale-to-zero stays on: the worker closes its connections while it has no work (ADR 0003). pgvector needs nothing: the first migration runs `CREATE EXTENSION vector`.

**2. R2.** Bucket `videos`, location Automatic with hint **ENAM**, Standard class, public access off (no r2.dev URL, no custom domain). Keep the default rule aborting incomplete multipart uploads after 7 days. Create the API token above. CORS waits for step 5.

**3. Railway (`api` service).**
- Deploy from GitHub repo, root directory empty (`/`), no config file.
- Source: branch `main`, **Wait for CI** on. Watch Paths, one per line: `/api/**`, `/Dockerfile`, `/.dockerignore`, `/package.json`, `/package-lock.json`.
- Build: builder **Dockerfile**, path `Dockerfile`.
- Deploy: region **US East (Virginia)**, 1 replica, **Pre-deploy command** `npm run db:deploy -w api` (`prisma migrate deploy`; a failure stops the deploy), **Healthcheck path** `/health`, restart **On failure**, serverless **off**.
- Networking → Generate Domain. Then the variables above, except `WEB_ORIGIN`.

**3b. Railway (`worker` service).** The same source, build, deploy settings and variables as `api` (enter the sealed ones again), except:
- **Start command** `node dist/app/worker`. Not through npm, which may not pass on the stop signal.
- **Draining time 30 s**, with the variable `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` = `30` (only on `worker`). The default of 0 kills the worker without a clean stop.
- **No public domain**: `/wake` has no sign-in.
- `PORT` = `4001`.
- For the existing deployment: set `WORKER_URL` on `api` before merging 13e, and create `worker` only after the merge.

**4. Vercel.** Import the repo, project `video-app` (this fixes `https://<name>.vercel.app`). Framework Next.js, root directory **`app`**, "Include files outside the root directory" **on** (root lockfile), default install and build commands, Node **22.x**, function region **Washington, D.C. (iad1)**. Ignored build step: skip when neither `app/` nor `package-lock.json` changed. Preview deployments get other addresses, which `WEB_ORIGIN` refuses: their pages load but API calls fail (accepted for now).

**5. Close the loop.**
- Railway: set `WEB_ORIGIN` on both services, redeploy.
- R2 bucket → Settings → CORS policy:

```json
[
  {
    "AllowedOrigins": ["https://<name>.vercel.app"],
    "AllowedMethods": ["PUT", "GET", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

## Checking a deploy

```bash
bash scripts/smoke.sh https://api-production-xxxx.up.railway.app https://<name>.vercel.app
```

It checks `/health` is 200, `/me` without a token is 401, and the CORS preflight allows the web origin and refuses another. CI runs the same script against the image it builds.

By hand, once: sign in on the web as the e2e test user, see the library load (`GET /videos` returned 200; it lists every ready video, so it may not be empty), and check that a presigned PUT from the web origin to R2 returns `ETag`, then delete the object.

After deploying the worker:
- Upload a small video. `pgboss.job` has one `NORMALIZE` job in state `created`, and the API log has no `worker.wake_failed`.
- About 5 minutes after the last request, Neon shows the compute as idle. Check its CU-hours again after a week.
- Redeploy the worker: the old one ends without a kill.

## Moving to a Clerk production instance

Needs a domain you own. It changes only `CLERK_JWT_KEY`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` and `WEB_ORIGIN`.
