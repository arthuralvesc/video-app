# 0005. Transcription

- **Status:** Accepted, temporary. Must be replaced by 31 January 2027
- **Date:** 2026-12-13

## Context

Citations, chapters and search all depend on accurate timestamps. Videos are in Portuguese or English and last up to 2 h. OpenAI accepts audio files of up to 25 MB.

**OpenAI shuts down `whisper-1` on 26 February 2027.** Its replacement, `gpt-transcribe`, has no documented timestamps.

## Decision

Use OpenAI **`whisper-1`** through the AI SDK (`@ai-sdk/openai`), with timestamps per segment.

- Our own `TranscriptionProvider` interface sits between the pipeline and the vendor. It takes audio and returns language and timed segments. The provider is chosen by configuration.
- Audio is split at silences into parts of about 20 min (roughly 7 MB). Each part's start time is added to its timestamps.
- The language is detected on the first part, then fixed for the others. Anything other than Portuguese or English fails permanently, as does a video with no speech.
- Times are stored in whole milliseconds, with the model name recorded on each video.

## Replacement plan

1. By 15 January 2027: add a second provider. The leading candidate is Groq `whisper-large-v3-turbo`, which returns segment timestamps and has an AI SDK package.
2. Compare both on the spec's reference videos against TR-2 to TR-5.
3. By 31 January 2027: switch through configuration.

## Consequences

- Work can start now with the chosen provider, but the replacement is scheduled work with a fixed deadline. If it's missed, new videos stop processing on 26 February.
- Existing transcripts are unaffected, and saved audio allows transcribing again if needed.
- Splitting could shift timestamps, so TR-4 checks the end of a 2 h video.
- Audio is sent to an outside company. Confirm its data terms are acceptable.

## Alternatives considered

- **Starting with Groq:** avoids the migration. Recommended, but not chosen.
- **Whisper through OpenRouter:** timestamps are documented for Whisper in general, but not confirmed for the turbo model.
- **Running Whisper ourselves:** needs GPU hosting, which 5 h a month doesn't justify.
- **Timestamps per word:** more data than second-level citations need.

**Spec criteria:** TR-1 to TR-5, FR-7
