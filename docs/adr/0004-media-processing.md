# 0004. Video and audio conversion

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

Uploads arrive in many formats, some of which don't play in every browser. Transcription needs small audio files. Originals can be 10 GB.

## Decision

Use **ffmpeg** and **ffprobe** in the worker.

**NORMALIZE**
- Check first: is it a video, is it within 2 h, does it have audio? If not, fail permanently with a specific reason.
- Always convert to one MP4: H.264 video and AAC audio, at most 1080p, never enlarged, aspect ratio kept.
- Put the file index at the start, so playback begins before the download ends.
- Read the original through a presigned URL instead of downloading it. Only the output uses the worker's disk.

**EXTRACT_AUDIO**
- Produce mono, 16 kHz compressed speech audio at about 48 kbps, and save it to storage.

Temporary files are removed after every attempt, whether it succeeds or fails.

## Consequences

- Playback behaves the same for every video, with one file to store and delete.
- There is no quality switching on slow connections.
- Converting every file costs compute even when the original was already compatible, but keeps a single path to test.
- A 2 h video becomes about 43 MB of audio, which is over the transcription limit. ADR 0005 handles splitting.
- The worker needs a paid Railway plan: Free and Trial provide 1 GB of temporary disk, Hobby and Pro provide 100 GB.

## To settle

- **Processing time:** PR-6 allows 2 h for a 2 h video. Measure on Railway with a 10 GB file before fixing the ffmpeg speed setting and CPU size.

## Alternatives considered

- **Serving the original:** some formats wouldn't play in every browser.
- **Adaptive streaming (HLS):** several renditions per video, which isn't justified for 10 users.
- **Managed video service:** less work, but adds a vendor and a per-minute cost.

**Spec criteria:** UP-3, UP-4, PR-4 to PR-6, FR-7, SP-4
