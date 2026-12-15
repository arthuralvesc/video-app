---
name: slice
description: Implements one slice of docs/plan.md from its plan in docs/plans/
argument-hint: "[plan-file]"
disable-model-invocation: true
---

Implement the plan in $ARGUMENTS following AGENTS.md.

1. Read the plan and the acceptance criteria it cites in docs/spec.md. If anything
   is ambiguous, stop and ask before editing.
2. For each task in the plan: write the test (failing), run it, and commit only
   the test files. Then implement, run it again, and commit. Both commits cite
   the criterion ID.
3. At the end, run `npm run check` from `api/` and `app/` (each one that exists)
   and show the output.
4. Write a summary: files touched, decisions that weren't in the plan,
   and what you couldn't verify.