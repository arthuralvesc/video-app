# 0006. Summary, chapters and tags

- **Status:** Accepted
- **Date:** 2026-12-13

## Context

Each video needs a summary, chapters and tags in its own language. They are read-only, and chapter times must be correct.

## Decision

- Use the **Vercel AI SDK 7** with **OpenRouter**. The text model is set by configuration.
- Make **one call per video** that returns summary, chapters and tags together, with the structure defined in **Zod 4**.
- Send the whole transcript as numbered segments. A 2 h transcript fits in a current model's context.
- **The model never writes times.** It gives the segment number where each chapter starts, and the app looks up the time. The first chapter is set to 0:00, and each chapter ends where the next one starts.
- Check the result against the spec's limits (word count, number of chapters and tags, title length) before saving. A result that breaks them counts as a failed attempt and is retried.
- Tags are lowercased and duplicates removed. They are free-form, not from a fixed list.
- Save the model and prompt version with each result.

## Consequences

- Chapter times can't be invented, and changing model is a configuration change.
- If one part of the result is invalid, all three are generated again. At this volume the extra cost is small.
- Free-form tags can vary between videos ("ai", "artificial intelligence"). Tags aren't used for filtering, so this is acceptable.
- Transcript text is sent to OpenRouter and the model's host.

## To settle

- **Which text model.** It must support structured output and handle Portuguese well. Compare two or three on the reference videos against IN-7 and IN-8.

## Alternatives considered

- **Separate calls for each output:** failures are isolated, but the transcript is sent three times.
- **Summarizing in pieces:** only needed when a transcript doesn't fit in one call.
- **Asking the model for times:** models make timestamp mistakes that are hard to detect.

**Spec criteria:** IN-1 to IN-9
