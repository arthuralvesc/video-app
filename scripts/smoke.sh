#!/usr/bin/env bash
# scripts/smoke.sh: checks a running API from outside, in CI and after a deploy.
# usage: bash scripts/smoke.sh <api-url> <web-origin>
set -euo pipefail
api=${1:?usage: smoke.sh <api-url> <web-origin>}
web=${2:?usage: smoke.sh <api-url> <web-origin>}
api=${api%/}
other=https://not-the-web-app.example
failed=0

check() {  # $1 = description, $2 = expected, $3 = actual
  if [[ "$3" == "$2" ]]; then echo "ok: $1"
  else echo "FAILED: $1 (expected '$2', got '$3')" >&2; failed=1; fi
}

status() {  # $@ = extra curl arguments; prints the HTTP status
  curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$@" || true
}

allowed_origin() {  # $1 = Origin; prints the preflight's allow-origin header
  curl -s -o /dev/null -D - --max-time 15 -X OPTIONS "$api/me" \
    -H "Origin: $1" \
    -H 'Access-Control-Request-Method: GET' \
    -H 'Access-Control-Request-Headers: authorization' |
    tr -d '\r' | awk -F': ' 'tolower($1) == "access-control-allow-origin" { print $2 }' || true
}

check '/health is 200' 200 "$(status "$api/health")"
check '/me without a token is 401' 401 "$(status "$api/me")"
check "preflight allows $web" "$web" "$(allowed_origin "$web")"
check "preflight refuses $other" '' "$(allowed_origin "$other")"

exit "$failed"
