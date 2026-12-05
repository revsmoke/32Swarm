#!/usr/bin/env bash
# OpenAI Codex CLI & Codex Desktop hook -> Swarm Faces Companion Daemon
# Strictly fail-open: uses explicit /usr/bin/curl (launchd-safe), prints zero stdout, always exits 0.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DISABLE_FILE="${SWARM_FACES_DISABLE_FILE:-$SCRIPT_DIR/.disabled}"
[ -f "$DISABLE_FILE" ] && exit 0

URL="${SWARM_FACES_URL:-http://127.0.0.1:4242}/api/hooks/codex"

/usr/bin/curl -sS --connect-timeout 0.4 --max-time 1.2 \
  -X POST \
  -H "Content-Type: application/json" \
  --data-binary @- \
  -- "$URL" >/dev/null 2>&1 || true

exit 0
