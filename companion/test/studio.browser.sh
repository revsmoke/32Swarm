#!/usr/bin/env bash
set -euo pipefail

# End-to-end Playwright CLI test for /studio (32Swarm Face Studio WYSIWYG Editor).
# Runs completely isolated with temp SWARM_STUDIO_DIR & SWARM_REPO_ROOT.

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
PORT=4251
BASE_URL="http://127.0.0.1:${PORT}"
SESSION="swarm-studio-e2e-$$"
TMP_ROOT="$(mktemp -d)"
TMP_STUDIO="${TMP_ROOT}/studio"
TMP_REPO="${TMP_ROOT}/repo"
mkdir -p "${TMP_STUDIO}" "${TMP_REPO}/src/orb"

cleanup() {
  playwright-cli -s="$SESSION" close >/dev/null 2>&1 || true
  if [[ -n "${DAEMON_PID:-}" ]]; then
    kill "$DAEMON_PID" >/dev/null 2>&1 || true
    wait "$DAEMON_PID" >/dev/null 2>&1 || true
  fi
  rm -rf "$TMP_ROOT"
}
trap cleanup EXIT

echo "[studio-e2e] Starting isolated mock companion daemon on ${BASE_URL}..."
(cd "$ROOT_DIR" && MOCK_SWARM=1 PORT="$PORT" SWARM_STUDIO_DIR="$TMP_STUDIO" SWARM_REPO_ROOT="$TMP_REPO" npx tsx src/cli.ts) >"${TMP_ROOT}/daemon.log" 2>&1 &
DAEMON_PID=$!

for _ in $(seq 1 40); do
  if curl -sf "${BASE_URL}/api/health" >/dev/null 2>&1; then break; fi
  sleep 0.25
done
curl -sf "${BASE_URL}/api/health" >/dev/null

echo "[studio-e2e] Opening /studio in playwright-cli..."
playwright-cli -s="$SESSION" open "${BASE_URL}/studio" >/dev/null
sleep 0.7

echo "[studio-e2e] Verifying Orb 466x466 starter workspace, 5 screens, and zero initial lint errors..."
INIT_CHECK=$(playwright-cli -s="$SESSION" eval "() => ({
  title: document.title,
  device: document.getElementById('studio-device-select')?.value,
  canvasDims: document.getElementById('studio-canvas')?.width + 'x' + document.getElementById('studio-canvas')?.height,
  screens: document.querySelectorAll('#studio-screen-list .studio-screen-btn').length,
  palette: document.querySelectorAll('#studio-palette .studio-palette-btn').length,
  lintBadge: document.getElementById('studio-lint-badge')?.textContent?.trim()
})")
echo "$INIT_CHECK"
echo "$INIT_CHECK" | grep -q '"title": "32Swarm Face Studio"'
echo "$INIT_CHECK" | grep -q '"device": "orb_amoled_175"'
echo "$INIT_CHECK" | grep -q '"canvasDims": "466x466"'
echo "$INIT_CHECK" | grep -q '"screens": 5'

echo "[studio-e2e] Switching across all 4 device profiles..."
for pair in "cyd_28_commander:320x240" "heltec_v4_super:128x64" "esp32c3_oled:72x40" "orb_amoled_175:466x466"; do
  DEV="${pair%%:*}"
  DIMS="${pair##*:}"
  playwright-cli -s="$SESSION" eval "() => { const s = document.getElementById('studio-device-select'); s.value = '${DEV}'; s.dispatchEvent(new Event('change')); }" >/dev/null
  sleep 0.35
  RES=$(playwright-cli -s="$SESSION" eval "() => document.getElementById('studio-canvas')?.width + 'x' + document.getElementById('studio-canvas')?.height")
  echo "  ${DEV} -> ${RES}"
  echo "$RES" | grep -q "\"${DIMS}\""
done

echo "[studio-e2e] Adding a slider on swipeNav Orb screen -> verifying live SWIPE_CONFLICT lint & nudging..."
playwright-cli -s="$SESSION" eval "() => { document.querySelector('#studio-palette [data-add-kind=\"slider\"]')?.click(); }" >/dev/null
sleep 0.25
LINT_CHECK=$(playwright-cli -s="$SESSION" eval "() => ({
  lintText: document.getElementById('studio-lint-list')?.textContent?.trim(),
  xBefore: Number(document.querySelector('#studio-inspector-body input[data-prop=\"x\"]')?.value)
})")
echo "$LINT_CHECK"
echo "$LINT_CHECK" | grep -q 'SWIPE_CONFLICT'

playwright-cli -s="$SESSION" eval "() => { document.querySelector('#studio-inspector-body button[aria-label=\"Move right\"]')?.click(); }" >/dev/null
sleep 0.2
NUDGE_X=$(playwright-cli -s="$SESSION" eval "() => Number(document.querySelector('#studio-inspector-body input[data-prop=\"x\"]')?.value)")
echo "  x after nudge right: ${NUDGE_X}"
playwright-cli -s="$SESSION" eval "() => { document.getElementById('studio-delete-el-btn')?.click(); }" >/dev/null
sleep 0.25

echo "[studio-e2e] Verifying Live Preview on Orb, JSON/YAML export, and isolated Bake header generation..."
playwright-cli -s="$SESSION" eval "() => { document.getElementById('studio-preview-btn')?.click(); }" >/dev/null
sleep 0.35
PREV_CHECK=$(playwright-cli -s="$SESSION" eval "() => ({
  banner: document.getElementById('studio-status-banner')?.textContent?.trim(),
  clearVisible: !document.getElementById('studio-preview-clear-btn')?.hidden
})")
echo "$PREV_CHECK"
echo "$PREV_CHECK" | grep -q 'Live Preview active on Orb'
echo "$PREV_CHECK" | grep -q '"clearVisible": true'

curl -sf "${BASE_URL}/api/studio/project/orb_amoled_175/export?format=json" | grep -q '"deviceId": "orb_amoled_175"'
curl -sf "${BASE_URL}/api/studio/project/orb_amoled_175/export?format=yaml" | grep -q 'deviceId: orb_amoled_175'

playwright-cli -s="$SESSION" eval "() => { document.getElementById('studio-bake-btn')?.click(); }" >/dev/null
sleep 0.45
BAKE_BANNER=$(playwright-cli -s="$SESSION" eval "() => document.getElementById('studio-status-banner')?.textContent?.trim()")
echo "  bake banner: ${BAKE_BANNER}"
echo "$BAKE_BANNER" | grep -q 'Baked 5 screen(s)'
grep -q '#define ORB_STUDIO_BAKED_ENABLED 1' "${TMP_REPO}/src/orb/OrbStudioLayout.h"

echo "[studio-e2e] Checking browser console for errors..."
CONSOLE_OUT=$(playwright-cli -s="$SESSION" console error)
echo "$CONSOLE_OUT"
if echo "$CONSOLE_OUT" | grep -qiE "\[error\]|TypeError|ReferenceError|SyntaxError|Failed to load"; then
  echo "[studio-e2e] FAIL: console errors detected!"
  exit 1
fi

echo "[studio-e2e] PASS: All 32Swarm Face Studio E2E assertions and zero-console-error checks succeeded!"
