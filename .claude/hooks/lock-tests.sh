#!/usr/bin/env bash
# .claude/hooks/lock-tests.sh: PostToolUse for Bash
set -euo pipefail
input=$(cat)
cmd=$(jq -r '.tool_input.command // empty' <<<"$input")
[[ "$cmd" == *"git commit"* ]] || exit 0

lock="$CLAUDE_PROJECT_DIR/.claude/tests-locked"
head=$(git -C "$CLAUDE_PROJECT_DIR" rev-parse HEAD 2>/dev/null) || exit 0
msg=""

if [[ -f "$lock" ]]; then
  # a new commit after the tests one is the implementation: unlock
  if [[ "$(cat "$lock")" != "$head" ]]; then
    rm -f "$lock"
    msg="Tests unlocked: the implementation was committed."
  fi
else
  files=$(git -C "$CLAUDE_PROJECT_DIR" diff-tree --no-commit-id --name-only -r "$head")
  others=$(grep -Ev '\.(spec|test|e2e)\.(ts|tsx)$' <<<"$files" || true)
  if [[ -n "$files" && -z "$others" ]]; then
    echo "$head" > "$lock"
    msg="Tests locked: the last commit has only test files. Implement the code to pass them; tests unlock after the next commit."
  fi
fi

if [[ -n "$msg" ]]; then
  jq -n --arg m "$msg" '{hookSpecificOutput: {hookEventName: "PostToolUse", additionalContext: $m}}'
fi
exit 0