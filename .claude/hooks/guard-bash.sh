#!/usr/bin/env bash
# .claude/hooks/guard-bash.sh  (PreToolUse on Bash)
CMD=$(jq -r '.tool_input.command // empty')
if echo "$CMD" | grep -Eq 'prisma (db push|migrate reset)|git push .*(--force|-f)( |$)|\.env'; then
  echo "Blocked by the harness: '$CMD'. See AGENTS.md, section Forbidden." >&2
  echo "Migrations: from api/, run npx prisma migrate dev and npx prisma migrate deploy." >&2
  exit 2
fi
exit 0