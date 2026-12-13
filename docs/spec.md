# Video platform: specification

## 1. Purpose

A signed-in user uploads a video in Portuguese or English. The app makes it playable and produces a summary, chapters and tags. Any signed-in user can then search inside that video and ask questions about it, getting answers that cite the exact moments they come from.

## 2. How to read this document

- Each criterion has an ID, such as `UP-1`, for tests to reference.
- **** marks a number proposed in this draft rather than given by the product owner. Confirm or change it before writing its test.
- The **Check** column says how a criterion is verified:
  - **T**: automated test, must pass every time.
  - **E**: evaluation against the reference set in section 4.
  - **M**: measurement on the deployed app.
- 1 GB is 1,000,000,000 bytes.

## 3. Terms

- **Owner**: the user who uploaded the video.
- **Stage**: one of five processing steps, in order: prepare video, extract audio, transcribe, generate insights (summary, chapters, tags), index for search.
- **Video states**: *pending_upload*, *uploaded*, *processing*, *ready*, *failed*.
- **Segment**: a piece of transcript with a start and end time.
- **Citation**: a start–end time range in the video that supports a statement.

## 4. Reference set

Used by every **E** criterion. People prepare it before the evaluations run.

- 10 videos: 5 in Portuguese and 5 in English, 5–15 min each, with a human-checked transcript.
- 50 answerable questions, 5 per video, each with the expected answer and time range.
- 20 unanswerable questions, 2 per video, on topics the video doesn't cover.
- 50 search queries, 5 per video, each with the expected time range. 20 of them share no significant word with the matching passage.

## 5. Acceptance criteria

### Upload

| ID | Criterion | Check |
|---|---|---|
| UP-1 | A file of exactly 10 GB is accepted; a file one byte larger is rejected before any video data is uploaded. | T |
| UP-2 | If the stored file is larger than 10 GB, the upload is rejected even when the declared size was smaller, and the file is removed immediately. | T |
| UP-3 | A video of 2 h 00 min 00 s is accepted; one longer than 2 h 00 min 01 s fails with the reason "too long". | T |
| UP-4 | A file that isn't a video fails with the reason "unsupported file". | T |
| UP-5 | An upload interrupted at 50% and resumed within 7 days re-sends at most 5% of the file or 100 MB, whichever is larger. | T |
| UP-6 | A resumed upload produces a stored file identical, byte for byte, to the original. | T |
| UP-7 | An upload with no activity for 7 days is removed, with its stored data, within the following 24 h. | T |
| UP-8 | Upload progress updates at least once every 5 s while data is being sent. | T |

### Processing

| ID | Criterion | Check |
|---|---|---|
| PR-1 | Processing starts within 30 s of upload completion when no other video is being processed. | M |
| PR-2 | The owner sees the state of each of the 5 stages, at most 10 s behind the actual state. | T |
| PR-3 | A video becomes *ready* only when all 5 stages have succeeded; with any 4 of 5 complete, it can't be played, searched or questioned. | T |
| PR-4 | The playable video is an MP4 no taller than 1080 pixels, never larger than the original's dimensions, and with the same aspect ratio within 1%. | T |
| PR-5 | The playable video's duration differs from the original's by at most 1 s. | T |
| PR-6 | A 15 min video is *ready* within 15 min of upload completion, and a 2 h video within 2 h, when no other video is being processed. | M |
| PR-7 | When 3 videos are uploaded at the same time, all 3 reach *ready* without manual action. | T |

### Failures and retries

| ID | Criterion | Check |
|---|---|---|
| FR-1 | A stage that fails temporarily is retried automatically up to 3 times, for at most 4 attempts in total. | T |
| FR-2 | Retries are scheduled 10 s, 20 s and 30 s after each failure, and start within 5 s of that time. | T |
| FR-3 | After the 4th failed attempt, the video is *failed* and the owner sees the failed stage and a reason within 10 s. | T |
| FR-4 | A manual retry starts at the failed stage and reruns 0 of the stages that already succeeded. | T |
| FR-5 | A manual retry gives the failed stage a new set of 4 attempts. | T |
| FR-6 | Results of completed stages are still stored after a later stage fails. | T |
| FR-7 | Videos that are too long, unsupported, without speech, or in another language fail after 1 attempt with a specific reason. | T |
| FR-8 | If processing is abruptly stopped during any stage, it resumes without user action within 5 min of the service returning. | T |
| FR-9 | Running a stage twice leaves the same number of segments, chapters, tags and summaries as running it once. | T |

### Transcript

| ID | Criterion | Check |
|---|---|---|
| TR-1 | Every segment satisfies 0 ≤ start < end ≤ video duration, and segments are in order of start time. | T |
| TR-2 | The word error rate is at most 15% on each reference video. | E |
| TR-3 | At least 95% of sampled segments start within 1 s of when the words are spoken, measured on 20 segments per video. | E |
| TR-4 | In a 2 h video, timing error in the last 5 min is at most 1 s. | E |
| TR-5 | The language is identified correctly for 10 of 10 reference videos. | E |

### Summary, chapters and tags

| ID | Criterion | Check |
|---|---|---|
| IN-1 | Every *ready* video has exactly 1 summary, at least 1 chapter, and 3 to 10 tags. | T |
| IN-2 | The summary has 50 to 200 words. | T |
| IN-3 | The first chapter starts at 0:00, each chapter starts where the previous one ends, and the last ends within 1 s of the video's end. | T |
| IN-4 | A video of 5 min or longer has 2 to 10 chapters. | T |
| IN-5 | Each chapter title has 1 to 60 characters. | T |
| IN-6 | Tags are lowercase, at most 30 characters each, with 0 duplicates in a video. | T |
| IN-7 | Summary, chapter titles and tags are in the video's language for 10 of 10 reference videos. | E |
| IN-8 | A human reviewer finds 0 statements in the summary that contradict the video, for at least 9 of 10 reference videos. | E |
| IN-9 | Every attempt to edit or regenerate the transcript, summary, chapters or tags of a *ready* video is refused and changes nothing. | T |

### Search within a video

| ID | Criterion | Check |
|---|---|---|
| SE-1 | A search returns 1 to 5 results, most relevant first, each with its text, start time and end time. | T |
| SE-2 | 100% of results come from the video being searched, even when another video contains an exact match. | T |
| SE-3 | The expected moment is in the first 5 results for at least 45 of 50 reference queries. | E |
| SE-4 | The expected moment is in the first 5 results for at least 16 of the 20 queries that share no significant word with the passage. | E |
| SE-5 | An empty query, or one over 250 characters, is refused with a reason. | T |

### Questions and cited answers

| ID | Criterion | Check |
|---|---|---|
| QA-1 | Every statement in an answer has at least 1 citation. | T |
| QA-2 | Every citation satisfies 0 ≤ start < end ≤ video duration and matches existing segments of that video. | T |
| QA-3 | A citation to a non-existent segment is never shown; a statement left with no valid citation is removed. | T |
| QA-4 | If no statement has a valid citation, the user gets a refusal with 0 citations. | T |
| QA-5 | Citations show times to the second, and selecting one starts playback within 1 s of the cited start. | T |
| QA-6 | A single citation covers at most 60 s. | T |
| QA-7 | At least 45 of 50 answerable questions get an answer a human reviewer judges correct. | E |
| QA-8 | At least 45 of 50 answerable questions get a citation that overlaps the expected time range. | E |
| QA-9 | At least 19 of 20 unanswerable questions are refused. | E |
| QA-10 | At most 3 of 50 answerable questions are refused. | E |
| QA-11 | Answers and refusals are in the video's language for 70 of 70 reference questions. | E |
| QA-12 | A question is answered using 0 content from earlier questions. | T |
| QA-13 | An empty question, or one over 250 characters, is refused with a reason. | T |

### Access and ownership

| ID | Criterion | Check |
|---|---|---|
| AC-1 | Without signing in, 100% of actions on videos and usage are refused. | T |
| AC-2 | Any signed-in user can list, play, search and question every *ready* video. | T |
| AC-3 | A video that isn't *ready* is visible only to its owner; to anyone else it is indistinguishable from one that doesn't exist. | T |
| AC-4 | Only the owner can edit, delete or retry a video; attempts by others are refused and change nothing. | T |
| AC-5 | The owner can edit the title (1 to 100 characters) and description (0 to 1,000 characters), and nothing else. | T |
| AC-6 | A playback link works for at least 2 h and stops working at most 24 h after it is issued. | T |

### Deletion

| ID | Criterion | Check |
|---|---|---|
| DE-1 | Within 10 s of confirmed deletion, the video is absent from every list, search and question, for all users. | T |
| DE-2 | Within 60 s of deletion, 0 stored files remain: original, playable video and audio. | T |
| DE-3 | Within 60 s of deletion, 0 records remain of its transcript, summary, chapters, tags or search data. | T |
| DE-4 | Playback links issued before deletion stop working within 30 s. | T |
| DE-5 | Deleting a video during any of the 5 stages, or while uploading, meets DE-1 to DE-4 and leaves nothing behind 5 min later. | T |
| DE-6 | If file removal fails temporarily, it is retried until 0 files remain. | T |
| DE-7 | A deleted video can't be restored through the app by any user. | T |
| DE-8 | The original and extracted audio remain stored until the video is deleted. | T |

### Usage tracking

| ID | Criterion | Check |
|---|---|---|
| US-1 | Each processed video, search and question is recorded once, against the user who triggered it, within 10 s. | T |
| US-2 | Recorded video minutes differ from the actual duration by at most 1%. | T |
| US-3 | A user can see their own monthly totals and 0 data about other users' usage. | T |
| US-4 | Usage never blocks an action, even at 10 times the expected monthly volume. | T |
| US-5 | Usage totals are unchanged after a video is deleted. | T |
| US-6 | Usage records, logs and monitoring data contain 0 titles, transcripts, questions or answers. | T |

### Speed and capacity

Measured with 10 users active at once and 100 *ready* videos in the library.

| ID | Criterion | Check |
|---|---|---|
| SP-1 | 95% of video list and detail requests finish within 1 s. | M |
| SP-2 | 95% of searches finish within 2 s. | M |
| SP-3 | 95% of answers finish within 15 s. | M |
| SP-4 | 95% of playbacks start within 3 s on a 20 Mbps connection. | M |
| SP-5 | The app processes 5 h of video in a month with 0 videos stuck in *processing* for more than 6 h. | M |

## 6. Out of scope

- Search or questions across several videos
- Conversations with follow-up questions
- Editing or regenerating generated content
- Private videos, public links, organizations and roles
- Languages other than Portuguese and English
- Answers based on what is shown on screen rather than spoken
- Usage limits and billing

## 7. Definition of done

The app is done when:

1. 100% of **T** criteria pass in one run, with at least 1 test referencing each ID.
2. 100% of **E** criteria meet their thresholds in one evaluation run on the full reference set.
3. 100% of **M** criteria are met on the deployed app, with the measurements recorded.
4. No **** remains: every proposed number has been confirmed or changed.
