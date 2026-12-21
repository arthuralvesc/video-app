---
name: ship-plan
description: Runs the full pipeline for one plan file (slice -> review -> fix loop -> PR), each step in its own fresh subagent.
argument-hint: "[plan-file]"
disable-model-invocation: true
---

You are the orchestrator. **Do not write or edit code yourself**, and do not read whole diffs in this conversation. Hand each step to a new instance of its agent from `.claude/agents/` so this context stays clean. Pass each one only what it needs; never fork this conversation.

Argument: the plan file path, e.g. `docs/plans/0009-start-upload.md`. If it is missing or the file does not exist, stop and ask for it.

Before starting, check `git status`: if there are uncommitted changes outside `.claude/`, stop and report them.

Then bring local `main` up to date (`git fetch origin`, then `git switch main` and `git merge --ff-only origin/main`). `/review` and `/pull-request` compare against the local `main`; if it is behind, other merged work shows up in the diff as scope creep. If the fast-forward fails, stop and report it.

Run these steps strictly in order:

1. **Implement (`slicer` agent):**
   Start the `slicer` agent with the plan path. Tell it to work on the branch the plan names, created from the updated local `main` (if the plan was split, e.g. `9a`/`9b`, each part gets its own branch from `main`, never stacked). Wait for its summary.
   - If it returns `STATUS: BLOCKED`, **stop** and report its question or failure. Do not review or open a PR.
   - Otherwise keep its branch name, commit list, and any decisions not covered by the plan.

2. **Review and fix loop (at most 2 fix rounds):**
   - Start a **new** `reviewer` agent with the plan path and base branch `main`.
   - If it returns `STATUS: APPROVED`, go to step 3. `nit` findings do not block; pass them along to the PR step.
   - If it returns `STATUS: CHANGES_REQUESTED`:
     - Start a **new** `fixer` agent with only the reviewer's `blocker` findings and the plan path.
     - If the fixer returns `STATUS: BLOCKED`, **stop** and report the findings it left and why.
     - Otherwise start a **new** `reviewer` agent to check the updated diff.
   - If the status is still not `APPROVED` after 2 fixer rounds, **stop**: do not open a PR, and report the open findings for a human to resolve.

3. **Open the PR (`pr-opener` agent):**
   Start the `pr-opener` agent with the plan path and a short summary of the slice commits, the decisions from step 1, and what each review round found and fixed. It pushes the branch and opens the PR against `main`.

At the end, reply with only: the PR URL, the list of commits, what the review cycle changed (or "approved on the first review"), and the checklist exceptions the pr-opener reported.
