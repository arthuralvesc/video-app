---
name: slice
description: Implements one slice of docs/plans/0000-plan.md from its plan file in docs/plans/ using strict TDD (test commit, then implementation commit).
argument-hint: "[plan-file]"
---

Implement the plan in `$ARGUMENTS` following `AGENTS.md`.

1. Read `$ARGUMENTS` and every acceptance criterion it cites in `docs/spec.md`.
   - If a requirement or acceptance criterion is genuinely ambiguous or contradictory, **stop immediately** and return `STATUS: BLOCKED` with the exact question. Do not guess or edit files.
2. For each task in the plan:
   - Write the failing test(s) first, citing the criterion ID in the test name.
   - Run the test to confirm it fails.
   - Commit **only** the test files with the criterion ID in the commit message.
   - Implement the minimal code to pass the test.
   - Re-run the test to confirm it passes.
   - Commit the implementation with the criterion ID in the commit message.
3. After all tasks are complete, run `npm run check` inside `api/` and/or `app/` (whichever exist and were touched).
4. Return a concise final summary containing:
   - `STATUS: DONE` (or `STATUS: BLOCKED` if checks failed or ambiguity occurred)
   - Branch name
   - Files touched
   - Any decisions not explicitly covered by the plan
   - Anything you could not verify locally