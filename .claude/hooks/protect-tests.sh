#!/usr/bin/env bash
# .claude/hooks/protect-tests.sh: PreToolUse for Edit|Write
set -euo pipefail
input=$(cat)
file=$(jq -r '.tool_input.file_path // empty' <<<"$input")

if [[ -f "$CLAUDE_PROJECT_DIR/.claude/tests-locked" && "$file" =~ (\.(spec|test|e2e)\.(ts|tsx)|/(vitest|playwright)\.config\.ts)$ ]]; then
  echo "Tests are locked in this phase. Implement the code to pass the existing tests. If a test is wrong, stop and explain why." >&2
  exit 2   # 2 blocks the action and shows the message to the model
fi
exit 0