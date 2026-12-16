#!/usr/bin/env bash
# scripts/check-tests.sh: runs in CI, compares the branch against main
# usage: bash scripts/check-tests.sh <project folder>   (api, later app)
set -euo pipefail
base=${BASE_REF:-origin/main}
project=${1:-api}
tests=("$project/*.spec.ts" "$project/*.spec.tsx" "$project/*.test.ts" "$project/*.test.tsx" "$project/*.e2e.ts")

# 1. no new skip or only
if git diff "$base"...HEAD -U0 -- "${tests[@]}" | grep -E '^\+.*\b(it|test|describe)\.(skip|only|fixme|skipIf)\b|^\+.*\bx(it|describe)\('; then
  echo "Skipped or isolated test added." >&2; exit 1
fi

# 2. no test file deleted without the label
deleted=$(git diff "$base"...HEAD --diff-filter=D --name-only -- "${tests[@]}")
if [[ -n "$deleted" && "${ALLOW_TEST_DELETE:-}" != "1" ]]; then
  echo "Test files deleted: $deleted" >&2; exit 1
fi

# 3. the number of tests can't drop (counts main in a separate worktree)
count() {  # $1 = project folder; prints unit + e2e test count
  local dir=$1 unit=0 e2e=0
  [[ -f "$dir/package.json" ]] || { echo 0; return; }
  unit=$(cd "$dir" && npx vitest list --json --passWithNoTests | jq 'length')
  if [[ -f "$dir/playwright.config.ts" ]]; then
    e2e=$(cd "$dir" && npx playwright test --list --reporter=json | jq '[.. | objects | .specs? // empty | .[]] | length')
  fi
  echo $((unit + e2e))
}
git worktree add -q --detach ../base "$base"
trap 'git worktree remove --force ../base' EXIT
if [[ -f "../base/$project/package.json" ]]; then
  (cd "../base/$project" && npm ci --silent)
fi
before=$(count "../base/$project")
now=$(count "$project")
if (( now < before )); then echo "Tests in $project: $before to $now." >&2; exit 1; fi