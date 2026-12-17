---
name: review
description: Reviews the current branch's diff against the spec and the ADRs
disable-model-invocation: true
allowed-tools: Read Grep Bash(git diff *)
---

Run `git diff main...HEAD`. For each file, look for:
- a T criterion from docs/spec.md without a test whose name has its ID
- data access that doesn't filter by owner and *ready* status (AC-3, AC-4)
- a stage or worker side effect that isn't idempotent: a rerun that adds
  instead of replacing output (FR-9), results, state and next job not saved in
  one transaction, or a finished file written without checking the video still exists (DE-5)
- user input used without validation (request bodies, route params, title and
  description limits from AC-5, upload sizes)
- a deviation from an ADR in docs/adr/
- swallowed errors that aren't logged with a structured log (video, stage, attempt)
Reply with a list: file:line, problem, severity (blocker/nit).
Don't edit anything.