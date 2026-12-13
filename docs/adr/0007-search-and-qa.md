# 0007. Search and cited answers

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

Users search and ask questions within one video, and each question is independent. Answers must cite exact moments, and the app must refuse when the video doesn't support an answer.

## Decision

**Indexing (EMBED stage)**
- Group consecutive segments into chunks of about 45 s, keeping whole segments.
- Create embeddings with OpenAI **`text-embedding-3-small`** (1,536 dimensions) through the AI SDK.
- This is the last stage. When it finishes, the video becomes ready.

**Search**
- Embed the query and return the closest chunks from that video, at most 5, with their times.

**Questions**
1. Find the most relevant chunks the same way, without the limit of 5.
2. Send their numbered segments, plus the summary as background, to the OpenRouter text model.
3. The model returns whether the question is answerable, and a list of statements with the segment numbers supporting each.
4. The app checks every citation: the segments must exist, belong to this video, and have been sent to the model.
5. Statements without a valid citation are removed. If none remain, the app refuses.
6. Citation times come from the database. Ranges over 60 s are split.

Answers and refusals use the video's language. Transcript text is treated as content, never as instructions to the model.

## Consequences

- A citation always points to a real passage that the model was shown. Whether that passage truly supports the statement is measured by evaluation (QA-7, QA-8), not guaranteed.
- Answers appear all at once rather than word by word, because citations are checked first.
- Broad questions such as "what is this about?" may be refused, since the summary can't be cited.
- Changing the embedding model means indexing every video again.

## To settle

- **How many chunks to send per question.** Start with 8 and adjust using SE-3, QA-8 and QA-10.
- **Embedding provider.** You didn't assign this one. OpenRouter offers the same model, so it could replace OpenAI here once `whisper-1` is gone.

## Alternatives considered

- **Sending the whole transcript for each question:** works for short videos, but is slower and costlier for long ones.
- **Combining with keyword search:** may help with names and codes. Add it only if SE-3 isn't met.

**Spec criteria:** SE-1 to SE-5, QA-1 to QA-13
