#!/usr/bin/env bash
# Antigravity / general agent hook wrapper -> Swarm Faces Companion Daemon
# Usage: ./hooks/antigravity-hook.sh <state> [agent] [subtext] [sessionId]
# Strictly fail-open (always exits 0).

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DISABLE_FILE="${SWARM_FACES_DISABLE_FILE:-$SCRIPT_DIR/.disabled}"
[ -f "$DISABLE_FILE" ] && exit 0

STATE="${1:-}"
AGENT="${2:-Antigravity}"
SUBTEXT="${3:-}"
SESSION_ID="${4:-}"

if [[ -z "$STATE" ]]; then
  exit 0
fi

URL="${SWARM_FACES_URL:-http://127.0.0.1:4242}"
URL="${URL%/}/api/agent"

PAYLOAD=""
if command -v node >/dev/null 2>&1; then
  PAYLOAD="$(node -e '
    const [state, agent, subtext, sessionId] = process.argv.slice(1);
    const out = { agent, state };
    if (subtext) out.subtext = subtext;
    if (sessionId) out.sessionId = sessionId;
    process.stdout.write(JSON.stringify(out));
  ' -- "$STATE" "$AGENT" "$SUBTEXT" "$SESSION_ID" 2>/dev/null || true)"
elif command -v python3 >/dev/null 2>&1; then
  PAYLOAD="$(python3 -c '
import json, sys
state, agent, subtext, session_id = sys.argv[1:5]
out = {"agent": agent, "state": state}
if subtext:
    out["subtext"] = subtext
if session_id:
    out["sessionId"] = session_id
sys.stdout.write(json.dumps(out))
' "$STATE" "$AGENT" "$SUBTEXT" "$SESSION_ID" 2>/dev/null || true)"
fi

if [[ -n "$PAYLOAD" ]]; then
  curl -sS --connect-timeout 0.5 --max-time 1.5 \
    -X POST -H "Content-Type: application/json" \
    --data-binary "$PAYLOAD" -- "$URL" >/dev/null 2>&1 || true
fi

exit 0
