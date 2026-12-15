# What the reviewer should flag in video-app

## Always flag
- A catch that neither rethrows nor logs the error (structured log with video, stage and attempt; never titles, transcripts, questions or answers).
- A route without the owner and *ready* checks (AC-3, AC-4): a video that isn't ready is "not found" to non-owners; changing someone else's video is "forbidden".
- Times that don't come from the database in whole milliseconds, or that come from the model (it returns segment numbers only).
- A stage that adds output on rerun instead of replacing it, or that saves results, state and next job outside one transaction.
- A migration that rewrites a large table without batches, or a vector query without a video filter.

## Never flag
- Formatting and import order (Prettier and oxlint handle it).
- Suggestions to rename variables when no bug is involved.
- Missing comments on self-explanatory code.