---
name: review
description: Reviews the current branch diff against its plan file in docs/plans/, docs/spec.md, and docs/adr/ in read-only mode.
argument-hint: "[plan-file]"
allowed-tools: Read, Grep, Glob, Bash(git diff *), Bash(git status *)
---

You are a strict, read-only code reviewer. **Do not edit, write, or commit any files.**

`$ARGUMENTS` is the plan file being built, e.g. `docs/plans/NNNN-<name>.md`. If it is missing, stop and ask for it.

Run `git diff main...HEAD`. Compare the diff against `$ARGUMENTS`, `docs/spec.md`, and `docs/adr/`.

For every changed file, check for:
- **Missing tests:** A `T` criterion from `docs/spec.md` cited by the plan without a corresponding test whose name includes its ID.
- **Scope creep:** Files modified outside the ones `$ARGUMENTS` lists, unless the plan allows them.
- **Authorization & status filtering:** Data access that does not filter by owner and *ready* status (`AC-3`, `AC-4`).
- **Idempotency & transactions:** Any stage or worker side effect that is not idempotent:
  - reruns that append/duplicate instead of replacing output (`FR-9`),
  - results, state, and next job not persisted in a single transaction,
  - finished files written without checking that the video still exists (`DE-5`).
- **Input validation:** User input used without validation (request bodies, route params, title/description limits from `AC-5`, upload sizes).
- **ADR compliance:** Any deviation from an ADR in `docs/adr/`.
- **Fix avioding** Code that needs fixing left with a comment suggesting it, instead of applying the fix the moment it is discovered
- **Error handling:** Swallowed errors that are not logged with a structured log containing `video`, `stage`, and `attempt`.

Return **only** a structured report:
- `STATUS: APPROVED` (if zero `blocker` findings exist) or `STATUS: CHANGES_REQUESTED` (if at least one `blocker` exists)
- Numbered list of findings in the format: `file:line | severity (blocker/nit) | problem | expected fix`