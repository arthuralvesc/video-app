---
name: fix-issue
description: Fixes a GitHub issue by its number. Use when asked to resolve a specific issue.
argument-hint: "[issue-number]"
disable-model-invocation: true
allowed-tools: Bash(gh issue view *), Bash(npm run *)
---

## Issue
!`gh issue view $ARGUMENTS --json title,body,labels`

Follow this order and stop to show me the plan after step 2:
1. Find the code involved and explain the cause in 3 sentences.
2. Write the plan: project (`api/` or `app/`), files, new tests, risks, and the
   spec criterion the bug breaks, if any.
3. First write the test that reproduces the bug (with the criterion ID in its name,
   if there is one), confirm it fails, and commit only the test.
4. Fix it, then run `npm run check` in that project.
5. Commit the fix with `Fixes #$ARGUMENTS` in the message. Don't push.