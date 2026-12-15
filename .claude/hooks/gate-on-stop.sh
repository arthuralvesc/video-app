#!/usr/bin/env bash
# .claude/hooks/gate-on-stop.sh  (Stop)
INPUT=$(cat)
if [ "$(echo "$INPUT" | jq -r '.stop_hook_active')" = "true" ]; then
  exit 0   # we already insisted once; let it stop and you take a look
fi
FAILED=0
for DIR in api app; do
  PKG_DIR="$CLAUDE_PROJECT_DIR/$DIR"
  [ -f "$PKG_DIR/package.json" ] || continue
  if ! OUT=$(cd "$PKG_DIR" && npm run -s check 2>&1); then
    echo "The gate (npm run check in $DIR/) failed. Fix it before finishing:" >&2
    echo "$OUT" | tail -40 >&2
    FAILED=1
  fi
done
[ "$FAILED" -eq 0 ] || exit 2
exit 0