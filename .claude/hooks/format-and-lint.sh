#!/usr/bin/env bash
# .claude/hooks/format-and-lint.sh  (PostToolUse on Edit|Write)
set -uo pipefail
FILE=$(jq -r '.tool_input.file_path // empty')
PKG_DIR=""
for DIR in api app; do
  case "$FILE" in
    "$CLAUDE_PROJECT_DIR/$DIR"/*.ts|"$CLAUDE_PROJECT_DIR/$DIR"/*.tsx)
      PKG_DIR="$CLAUDE_PROJECT_DIR/$DIR"
      break
      ;;
  esac
done
[ -n "$PKG_DIR" ] || exit 0
cd "$PKG_DIR" || exit 0
npx prettier --write "$FILE" >/dev/null 2>&1
if ! OUT=$(npx oxlint --type-aware --max-warnings=0 "$FILE" 2>&1); then
  echo "oxlint failed on $FILE. Fix it before continuing:" >&2
  echo "$OUT" >&2
  exit 2
fi
exit 0