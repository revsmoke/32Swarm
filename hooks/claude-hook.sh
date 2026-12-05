#!/usr/bin/env bash
# Claude Code hook bridge -> Swarm Faces Companion Daemon
# Reads Claude Code hook JSON from stdin and forwards to /api/hooks/claude.
# Strictly fail-open (always exits 0) so Claude Code never hangs if daemon is offline.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DISABLE_FILE="${SWARM_FACES_DISABLE_FILE:-$SCRIPT_DIR/.disabled}"
[ -f "$DISABLE_FILE" ] && exit 0

URL="${SWARM_FACES_URL:-http://127.0.0.1:4242}"
URL="${URL%/}/api/hooks/claude"

curl -sS --connect-timeout 0.5 --max-time 1.5 \
  -X POST -H "Content-Type: application/json" \
  --data-binary @- -- "$URL" >/dev/null 2>&1 || true

exit 0
