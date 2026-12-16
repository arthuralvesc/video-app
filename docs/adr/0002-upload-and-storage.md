# 0002. Upload, storage and deletion

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

Files reach 10 GB. R2 limits a single upload request to about 5 GB, so larger files must be sent in parts. Uploads must survive interruptions, and deletion must be immediate and permanent.

## Decision

**Storage:** any S3-compatible service, accessed through the AWS S3 client. Production uses Cloudflare R2. Local development and integration tests use **AIStor Free**, MinIO's successor, as a single container (`quay.io/minio/aistor/minio`) with a pinned tag. All of a video's files share one prefix, `videos/{id}/`.

**Upload:**
1. The API checks the declared size and type, then opens a multipart upload.
2. The browser sends equal 32 MiB parts straight to storage using presigned URLs.
3. To resume, the API lists the parts already stored and the browser sends only the missing ones.
4. On completion, the API checks the real size and starts processing.
5. A scheduled job removes uploads that have been inactive for 7 days.

**Playback:** presigned URLs valid for 3 h.

**Retention:** the original, the playable MP4 and the extracted audio are kept until the video is deleted.

**Deletion:** one transaction deletes the database rows and queues a file purge. The purge aborts any open upload, deletes everything under the prefix, and retries until nothing remains. A worker that finishes a file after deletion checks that the video still exists and removes the file if not.

## Consequences

- Video data never passes through the API.
- A deleted video disappears at once, while its files follow within seconds.
- Keeping originals uses the most storage but allows re-encoding later.
- Storage must allow browser uploads from the web app's address and expose the `ETag` header.
- The S3 client must calculate checksums only when required, or presigned uploads to R2 can fail.
- R2 also aborts incomplete uploads after 7 days by default, which matches our cleanup.
- AIStor Free needs a license to be usable. It is free, but every developer machine and CI must have one, supplied as `minio.license` in the repository root and never committed.
- AIStor Free runs on a single node and comes without support, which is enough because production doesn't use it.

## To settle

**AIStor Free compatibility.** Before relying on it, confirm that it passes a test of multipart upload, listing parts, presigned URLs and browser access rules, including the exposed `ETag` header. If it fails, try Garage, then SeaweedFS. Production isn't affected.

**Result (2026-12-16): passed.** `api/test/storage-compat.int.spec.ts` passes against `RELEASE.2026-09-19T17-05-25Z`: presigned multipart parts, CORS preflight and exposed `ETag` for the web origin, none for other origins, `ListParts` for resume, real size on completion, presigned `GET` and abort. AIStor Free stays. Observed: a `DeleteObjects` waited until an unread presigned `GET` of the same object was closed; deletion (#18) should allow for downloads in progress.

## Alternatives considered

- **Upload through the API:** ties up the server for hours on large files.
- **Single presigned upload:** can't reach 10 GB or resume.
- **Deleting the original after processing:** cheaper, but you chose to keep it.
- **MinIO for local storage:** the original choice, but its repository is archived as unmaintained and its Docker Hub image is gone.
- **Garage or SeaweedFS for local storage:** need no license, and remain the fallback if AIStor Free fails the compatibility test.

**Spec criteria:** UP-1 to UP-8, AC-6, DE-1 to DE-8
