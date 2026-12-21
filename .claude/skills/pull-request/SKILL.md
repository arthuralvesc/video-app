---
name: pull-request
description: Opens a pull request from the current branch to main using .github/pull-request-template.md.
argument-hint: "[plan-file]"
allowed-tools: Read, Bash(git log *), Bash(git status *), Bash(git push *), Bash(gh pr create *)
---

Open a pull request from the current branch to `main`.

`$ARGUMENTS` is the plan file being built, e.g. `docs/plans/0009-start-upload.md`. If it is missing, stop and ask for it.

1. Read `.github/pull-request-template.md` and `$ARGUMENTS`.
2. Inspect `git log main..HEAD --oneline` to gather the slice commits, criterion IDs, and any review-fix commits.
3. Fill out the PR template completely:
   - Plan: the path of `$ARGUMENTS`, and the row it implements as its Context section states it
   - Acceptance criteria IDs covered
   - Author checklist checked honestly, explaining any exceptions
   - Brief summary of any issues caught and fixed during the automated review cycle
4. Push the branch if it is not yet pushed, and create the PR with `gh pr create`.
5. Return **only** the PR URL and a brief confirmation of the checklist exceptions (if any).