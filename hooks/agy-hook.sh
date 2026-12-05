#!/usr/bin/env bash
# Antigravity native lifecycle hook bridge -> Swarm Faces Companion Daemon
# Reads Antigravity protojson from stdin and forwards to /api/hooks/antigravity.
# Strictly fail-open: ALWAYS prints '{}' on stdout and ALWAYS exits 0.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DISABLE_FILE="${SWARM_FACES_DISABLE_FILE:-$SCRIPT_DIR/.disabled}"
if [ -f "$DISABLE_FILE" ]; then
  printf '{}\n'
  exit 0
fi

URL="${SWARM_FACES_URL:-http://127.0.0.1:4242}"
URL="${URL%/}/api/hooks/antigravity"

curl -sS --connect-timeout 0.4 --max-time 1.2 \
  -X POST -H "Content-Type: application/json" \
  --data-binary @- -- "$URL" >/dev/null 2>&1 || true

printf '{}\n'
exit 0
