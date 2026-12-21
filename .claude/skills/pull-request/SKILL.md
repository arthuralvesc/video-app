---
name: pull-request
description: Opens a pull request from the current branch to main using .github/pull-request-template.md.
argument-hint: "[plan-file]"
allowed-tools: Read, Bash(git log *), Bash(git status *), Bash(git push *), Bash(gh pr create *)
---

Open a pull request from the current branch to `main`.

1. Read `.github/pull-request-template.md` and `$ARGUMENTS` (if provided).
2. Inspect `git log main..HEAD --oneline` to gather the slice commits, criterion IDs, and any review-fix commits.
3. Fill out the PR template completely:
   - Plan file path and line/row number from `docs/plans/0000-plan.md`
   - Acceptance criteria IDs covered
   - Author checklist checked honestly, explaining any exceptions
   - Brief summary of any issues caught and fixed during the automated review cycle
4. Push the branch if it is not yet pushed, and create the PR with `gh pr create`.
5. Return **only** the PR URL and a brief confirmation of the checklist exceptions (if any).