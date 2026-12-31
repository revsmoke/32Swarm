#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPANION_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
PORT="${PORT:-4249}"
BASE_URL="http://127.0.0.1:${PORT}"
SESSION="swarm-hud-${PORT}"
  TEMP_NET_CFG="/tmp/swarm-hud-net-${PORT}.json"
  TEMP_MCP_CFG="/tmp/swarm-hud-mcp-${PORT}.json"
  TEMP_ROSTER_CFG="/tmp/swarm-hud-roster-${PORT}.json"
  SERVER_PID=""

cleanup() {
  playwright-cli -s="$SESSION" close >/dev/null 2>&1 || true
  if [[ -n "$SERVER_PID" ]] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  rm -f "$TEMP_NET_CFG" "$TEMP_MCP_CFG" "$TEMP_ROSTER_CFG"
}
trap cleanup EXIT

echo "[hud-e2e] Starting mock companion daemon on ${BASE_URL}..."
cd "$COMPANION_DIR"
rm -f "$TEMP_NET_CFG" "$TEMP_MCP_CFG" "$TEMP_ROSTER_CFG"
SWARM_ROSTER_PATH="$TEMP_ROSTER_CFG" SWARM_MCP_CLIENTS_PATH="$TEMP_MCP_CFG" SWARM_CONFIG_PATH="$TEMP_NET_CFG" MOCK_SWARM=1 PORT="$PORT" ./node_modules/.bin/tsx src/cli.ts >"/tmp/swarm-hud-${PORT}.log" 2>&1 &
SERVER_PID=$!

for _ in $(seq 1 40); do
  if curl -sf "${BASE_URL}/api/health" >/dev/null 2>&1; then
    break
  fi
  sleep 0.2
done

if ! curl -sf "${BASE_URL}/api/health" >/dev/null 2>&1; then
  echo "[hud-e2e] FAIL: server failed to start"
  cat "/tmp/swarm-hud-${PORT}.log"
  exit 1
fi

echo "[hud-e2e] Opening HUD in playwright-cli..."
playwright-cli -s="$SESSION" open "$BASE_URL" >/dev/null

# Wait briefly for WebSocket snapshot & initial canvas render
sleep 0.6

echo "[hud-e2e] Verifying 4 board cards and 4 OLED canvases..."
CHECK_INITIAL=$(playwright-cli -s="$SESSION" eval "() => {
  const card = document.querySelector('.board-card');
  const swap = card?.querySelector('.swap-select');
  const actions = card?.querySelector('.card-actions');
  return {
    title: document.title,
    h1: document.querySelector('h1')?.textContent?.trim(),
    cards: document.querySelectorAll('.board-card').length,
    canvases: document.querySelectorAll('.board-card canvas.oled-canvas').length,
    canvasDims: Array.from(document.querySelectorAll('.board-card canvas.oled-canvas')).map(c => c.width + 'x' + c.height),
    swapBeforeActions: Boolean(swap && actions && (swap.compareDocumentPosition(actions) & Node.DOCUMENT_POSITION_FOLLOWING)),
    connText: document.getElementById('connection-text')?.textContent?.trim()
  };
}")
echo "$CHECK_INITIAL"
echo "$CHECK_INITIAL" | grep -q '"title": "32Swarm — Mission Control"'
echo "$CHECK_INITIAL" | grep -q '"h1": "32Swarm"'
echo "$CHECK_INITIAL" | grep -q '"cards": 4'
echo "$CHECK_INITIAL" | grep -q '"swapBeforeActions": true'
echo "$CHECK_INITIAL" | grep -q '"canvases": 4'
echo "$CHECK_INITIAL" | grep -q '72x40'
echo "$CHECK_INITIAL" | grep -q 'Live'

echo "[hud-e2e] Clicking 'thinking' and 'needs_input' mood buttons on board #1..."
playwright-cli -s="$SESSION" eval "() => {
  document.querySelector('.board-card .mood-btn[data-mood=\"thinking\"]').click();
}" >/dev/null
sleep 0.3
MOOD_THINKING=$(playwright-cli -s="$SESSION" eval "() => document.querySelector('.board-card')?.dataset.mood")
echo "Mood after thinking click: $MOOD_THINKING"
echo "$MOOD_THINKING" | grep -q "thinking"

playwright-cli -s="$SESSION" eval "() => {
  document.querySelector('.board-card .mood-btn[data-mood=\"needs_input\"]').click();
}" >/dev/null
sleep 0.3
MOOD_INPUT=$(playwright-cli -s="$SESSION" eval "() => document.querySelector('.board-card')?.dataset.mood")
echo "Mood after needs_input click: $MOOD_INPUT"
echo "$MOOD_INPUT" | grep -q "needs_input"

echo "[hud-e2e] Clicking 'Identify Board' on board #1..."
playwright-cli -s="$SESSION" eval "() => {
  document.querySelector('.board-card [data-action=\"identify\"]').click();
}" >/dev/null
sleep 0.25
BOARDS_JSON=$(curl -sf "${BASE_URL}/api/boards")
echo "$BOARDS_JSON" | grep -q "identifyUntilMs"

echo "[hud-e2e] Clicking 'Start Demo' toggle..."
playwright-cli -s="$SESSION" eval "() => {
  document.getElementById('demo-toggle').click();
}" >/dev/null
sleep 0.4
DEMO_STATE=$(playwright-cli -s="$SESSION" eval "() => ({
  pressed: document.getElementById('demo-toggle')?.getAttribute('aria-pressed'),
  text: document.getElementById('demo-toggle')?.textContent?.trim(),
  labels: Array.from(document.querySelectorAll('.board-card input[name=\"label\"]')).map(i => i.value)
})")
echo "$DEMO_STATE"
echo "$DEMO_STATE" | grep -q "true"
echo "$DEMO_STATE" | grep -q "Stop Demo"
echo "$DEMO_STATE" | grep -q "Architect"

echo "[hud-e2e] Stopping Demo..."
playwright-cli -s="$SESSION" eval "() => {
  document.getElementById('demo-toggle').click();
}" >/dev/null
sleep 0.3
DEMO_STOPPED=$(playwright-cli -s="$SESSION" eval "() => document.getElementById('demo-toggle')?.getAttribute('aria-pressed')")
echo "$DEMO_STOPPED" | grep -q "false"

echo "[hud-e2e] Verifying Hook Integration snippet tabs..."
playwright-cli -s="$SESSION" eval "() => {
  document.querySelector('.tab-btn[data-snippet=\"claude\"]').click();
}" >/dev/null
CLAUDE_TAB=$(playwright-cli -s="$SESSION" eval "() => document.getElementById('hook-snippet')?.textContent")
echo "$CLAUDE_TAB" | grep -q "claude-hook.sh"

playwright-cli -s="$SESSION" eval "() => {
  document.querySelector('.tab-btn[data-snippet=\"curl\"]').click();
}" >/dev/null
CURL_TAB=$(playwright-cli -s="$SESSION" eval "() => document.getElementById('hook-snippet')?.textContent")
echo "$CURL_TAB" | grep -q "/api/agent"

echo "[hud-e2e] Posting live /api/hooks/claude event and verifying Live Activity Feed..."
curl -sf -X POST -H "Content-Type: application/json" \
  -d '{"hook_event_name":"PreToolUse","tool_name":"Bash","session_id":"e2e-ses-42","cwd":"/Users/dev/esp32-c3-oled"}' \
  "${BASE_URL}/api/hooks/claude" >/dev/null
sleep 0.35
FEED_CHECK=$(playwright-cli -s="$SESSION" eval "() => ({
  count: document.getElementById('event-count')?.textContent?.trim(),
  text: document.getElementById('event-feed')?.textContent?.trim()
})")
echo "$FEED_CHECK"
echo "$FEED_CHECK" | grep -q "CC:PreToolUse"
echo "$FEED_CHECK" | grep -q "CC:esp32-c3-ole"
echo "$FEED_CHECK" | grep -q "Bash"

echo "[hud-e2e] Clicking 'Reset Idle' and verifying all boards reset to idle..."
playwright-cli -s="$SESSION" eval "() => {
  document.getElementById('reset-idle-btn').click();
}" >/dev/null
sleep 0.3
AFTER_RESET=$(playwright-cli -s="$SESSION" eval "() => ({
  moods: Array.from(document.querySelectorAll('.board-card')).map(c => c.dataset.mood),
  feedText: document.getElementById('event-feed')?.textContent?.trim()
})")
echo "$AFTER_RESET"
echo "$AFTER_RESET" | grep -q "Cleared"
echo "$AFTER_RESET" | grep -qv "coding"

echo "[hud-e2e] Posting 5 concurrent Claude sessions -> verifying 4 physical + 1 virtual overflow face..."
for i in 1 2 3 4 5; do
  curl -sf -X POST -H "Content-Type: application/json" \
    -d "{\"hook_event_name\":\"PreToolUse\",\"tool_name\":\"Edit\",\"session_id\":\"e2e-s${i}\",\"cwd\":\"/Users/dev/repo-${i}\"}" \
    "${BASE_URL}/api/hooks/claude" >/dev/null
done
sleep 0.4
OVERFLOW_STATE=$(playwright-cli -s="$SESSION" eval "() => ({
  physLabels: Array.from(document.querySelectorAll('.board-card input[name=\"label\"]')).map(i => i.value),
  virtCount: document.getElementById('virtual-count')?.textContent?.trim(),
  virtCards: document.querySelectorAll('.virtual-card').length,
  virtCanvasDims: Array.from(document.querySelectorAll('.virtual-card canvas.oled-canvas')).map(c => c.width + 'x' + c.height),
  virtLabels: Array.from(document.querySelectorAll('.virtual-card .virtual-label')).map(el => el.textContent?.trim())
})")
echo "$OVERFLOW_STATE"
echo "$OVERFLOW_STATE" | grep -q '"virtCount": "1"'
echo "$OVERFLOW_STATE" | grep -q '"virtCards": 1'
echo "$OVERFLOW_STATE" | grep -q '72x40'
echo "$OVERFLOW_STATE" | grep -q 'CC:repo-5'

echo "[hud-e2e] Assigning 5th virtual agent onto Board #1 (displacing repo-1 to Virtual)..."
playwright-cli -s="$SESSION" eval "() => {
  const mac1 = document.querySelector('.board-card').dataset.mac;
  const sel = document.querySelector('.virtual-card [data-action=\"assign-board\"]');
  sel.value = mac1;
  sel.dispatchEvent(new Event('change', { bubbles: true }));
}" >/dev/null
sleep 0.35
AFTER_ASSIGN=$(playwright-cli -s="$SESSION" eval "() => ({
  board1Label: document.querySelectorAll('.board-card input[name=\"label\"]')[0]?.value,
  virtLabels: Array.from(document.querySelectorAll('.virtual-card .virtual-label')).map(el => el.textContent?.trim())
})")
echo "$AFTER_ASSIGN"
echo "$AFTER_ASSIGN" | grep -q '"board1Label": "CC:repo-5"'
echo "$AFTER_ASSIGN" | grep -q 'CC:repo-1'

echo "[hud-e2e] Swapping Board #1 <-> Board #2..."
playwright-cli -s="$SESSION" eval "() => {
  const cards = document.querySelectorAll('.board-card');
  const mac2 = cards[1].dataset.mac;
  const sel = cards[0].querySelector('[data-action=\"swap\"]');
  sel.value = 'board:' + mac2;
  sel.dispatchEvent(new Event('change', { bubbles: true }));
}" >/dev/null
sleep 0.35
AFTER_SWAP=$(playwright-cli -s="$SESSION" eval "() => ({
  board1Label: document.querySelectorAll('.board-card input[name=\"label\"]')[0]?.value,
  board2Label: document.querySelectorAll('.board-card input[name=\"label\"]')[1]?.value
})")
echo "$AFTER_SWAP"
echo "$AFTER_SWAP" | grep -q '"board1Label": "CC:repo-2"'
echo "$AFTER_SWAP" | grep -q '"board2Label": "CC:repo-5"'

echo "[hud-e2e] Verifying LoRa Super-Node 128x64 OLED bezel, Identify button, & LORA feed entry..."
SUPER_CHECK=$(playwright-cli -s="$SESSION" eval "() => ({
  count: document.getElementById('super-count')?.textContent?.trim(),
  bezels: document.querySelectorAll('.super-card .oled-bezel').length,
  canvasDims: Array.from(document.querySelectorAll('.super-card canvas.oled-canvas')).map(c => c.width + 'x' + c.height),
  whiteLeds: document.querySelectorAll('.super-card .led-dot.white-led').length,
  text: document.getElementById('super-strip')?.textContent?.trim()
})")
echo "$SUPER_CHECK"
echo "$SUPER_CHECK" | grep -q '"count": "1"'
echo "$SUPER_CHECK" | grep -q '"bezels": 1'
echo "$SUPER_CHECK" | grep -q '128x64'
echo "$SUPER_CHECK" | grep -q '"whiteLeds": 1'
echo "$SUPER_CHECK" | grep -q 'SUPER-SAT'
echo "$SUPER_CHECK" | grep -q '77:A8'
echo "$SUPER_CHECK" | grep -q -- '-42 dBm'
echo "$SUPER_CHECK" | grep -q '88%'

echo "[hud-e2e] Clicking Identify and Set Primary on Super-Node card..."
playwright-cli -s="$SESSION" eval "() => {
  document.querySelector('.super-card [data-action=\"identify-super\"]').click();
  document.querySelector('.super-card [data-action=\"set-primary-super\"]').click();
}" >/dev/null
sleep 0.4
SUPER_ID_FEED=$(playwright-cli -s="$SESSION" eval "() => ({
  feed: document.getElementById('event-feed')?.textContent?.trim(),
  primaryVisible: !document.querySelector('.super-card .primary-badge')?.hidden,
  primaryBtnText: document.querySelector('.super-card [data-action=\"set-primary-super\"]')?.textContent?.trim()
})")
echo "$SUPER_ID_FEED"
echo "$SUPER_ID_FEED" | grep -q 'LORA IDENTIFY'
echo "$SUPER_ID_FEED" | grep -q '"primaryVisible": true'
echo "$SUPER_ID_FEED" | grep -q '"primaryBtnText": "Primary ✓"'

curl -sf -X POST -H "Content-Type: application/json" \
  -d '{"type":"remote_action","mac":"90:70:69:83:77:A8","sid":"e2e-s5","action":"ack","rssi":-45,"snr":9.5}' \
  "${BASE_URL}/api/remote/event" >/dev/null
sleep 0.35
LORA_FEED=$(playwright-cli -s="$SESSION" eval "() => document.getElementById('event-feed')?.textContent?.trim()")
echo "$LORA_FEED"
echo "$LORA_FEED" | grep -q 'LORA ACK'
echo "$LORA_FEED" | grep -q 'CC:repo-5'

echo "[hud-e2e] Verifying Wi-Fi & Tailscale Admin panel, 2.4 GHz scan, compatibility banner, & Push to USB Boards..."
NET_INIT=$(playwright-cli -s="$SESSION" eval "() => ({
  panelVisible: Boolean(document.getElementById('network-panel')),
  ssidSelectVisible: Boolean(document.getElementById('net-ssid-select')),
  autoUrl: /^https?:\/\//i.test(document.getElementById('net-url')?.value || ''),
  guardVisible: !document.getElementById('net-url-guard')?.hidden,
  refreshText: document.getElementById('net-refresh-btn')?.textContent?.trim(),
  rotateText: document.getElementById('net-gen-token')?.textContent?.trim(),
  usbCheckboxes: document.querySelectorAll('#net-usb-list input[type=\"checkbox\"]').length,
  usbLabels: Array.from(document.querySelectorAll('#net-usb-list .net-usb-item')).map(el => el.textContent?.trim())
})")
echo "$NET_INIT"
echo "$NET_INIT" | grep -q '"panelVisible": true' && echo "$NET_INIT" | grep -q '"ssidSelectVisible": true' && echo "$NET_INIT" | grep -q '"autoUrl": true' && echo "$NET_INIT" | grep -q '"guardVisible": true'
echo "$NET_INIT" | grep -q '"refreshText": "Refresh USB Boards"' && echo "$NET_INIT" | grep -q '"rotateText": "Rotate"' && echo "$NET_INIT" | grep -q '"usbCheckboxes": 2' && echo "$NET_INIT" | grep -q 'USB Board (usbmodem11301)'
playwright-cli -s="$SESSION" eval "() => { document.getElementById('net-toggle-funnel')?.click(); }" >/dev/null && sleep 0.35
FUNNEL_ON=$(playwright-cli -s="$SESSION" eval "() => ({ p: document.getElementById('net-toggle-funnel')?.getAttribute('aria-pressed'), t: document.getElementById('net-toggle-funnel')?.textContent?.trim() })")
echo "$FUNNEL_ON" | grep -q '"p": "true"' && echo "$FUNNEL_ON" | grep -q '"t": "Turn Off Funnel"'
playwright-cli -s="$SESSION" eval "() => { document.getElementById('net-toggle-funnel')?.click(); }" >/dev/null && sleep 0.35 && playwright-cli -s="$SESSION" eval "() => document.getElementById('net-toggle-funnel')?.getAttribute('aria-pressed')" | grep -q '"false"'

playwright-cli -s="$SESSION" eval "() => { document.getElementById('net-scan-wifi').click(); }" >/dev/null && sleep 0.6
SCAN_STATE=$(playwright-cli -s="$SESSION" eval "() => ({
  options: Array.from(document.querySelectorAll('#net-ssid-select option')).map(o => o.value)
})")
echo "$SCAN_STATE"
echo "$SCAN_STATE" | grep -q '"Home-2.4G"'
echo "$SCAN_STATE" | grep -q '"Corp-Secure"'
echo "$SCAN_STATE" | grep -q '"Guest-Open"'

playwright-cli -s="$SESSION" eval "() => {
  const sel = document.getElementById('net-ssid-select');
  sel.value = 'Corp-Secure';
  sel.dispatchEvent(new Event('change', { bubbles: true }));
}" >/dev/null
sleep 0.25
INCOMPAT_CHECK=$(playwright-cli -s="$SESSION" eval "() => ({
  isIncompatible: document.getElementById('net-wifi-compat')?.classList.contains('incompatible'),
  text: document.getElementById('net-wifi-compat')?.textContent?.trim(),
  hasSwitchBtn: Boolean(document.querySelector('[data-action=\"switch-wifi-rec\"]'))
})")
echo "$INCOMPAT_CHECK"
echo "$INCOMPAT_CHECK" | grep -q '"isIncompatible": true'
echo "$INCOMPAT_CHECK" | grep -q '"hasSwitchBtn": true'

playwright-cli -s="$SESSION" eval "() => {
  document.querySelector('[data-action=\"switch-wifi-rec\"]').click();
  document.getElementById('net-url').value = 'http://127.0.0.1:4249';
  document.getElementById('net-push-btn').click();
}" >/dev/null
sleep 0.45
NET_FEEDBACK=$(playwright-cli -s="$SESSION" eval "() => ({
  selectedSsid: document.getElementById('net-ssid-select')?.value,
  isOk: document.getElementById('net-wifi-compat')?.classList.contains('ok'),
  tokenPlaceholder: document.getElementById('net-token')?.placeholder,
  feedback: document.getElementById('net-feedback')?.textContent?.trim()
})")
echo "$NET_FEEDBACK"
echo "$NET_FEEDBACK" | grep -q '"selectedSsid": "Home-2.4G"'
echo "$NET_FEEDBACK" | grep -q '"isOk": true'
echo "$NET_FEEDBACK" | grep -q 'auto-managed'
echo "$NET_FEEDBACK" | grep -q 'usbmodem11301) ✓'
echo "$NET_FEEDBACK" | grep -q 'usbmodem11401) ✓'

echo "[hud-e2e] Sending Micro-Message via HUD bar and verifying MSG feed entry..."
playwright-cli -s="$SESSION" eval "() => {
  document.getElementById('msg-title').value = 'DemoMsg';
  document.getElementById('msg-text').value = 'OLED popup live!';
  document.getElementById('msg-send-btn').click();
}" >/dev/null
sleep 0.4
MSG_CHECK=$(playwright-cli -s="$SESSION" eval "() => ({
  status: document.getElementById('msg-status')?.textContent?.trim(),
  feed: document.getElementById('event-feed')?.textContent?.trim()
})")
echo "$MSG_CHECK"
echo "$MSG_CHECK" | grep -q 'DemoMsg'
echo "$MSG_CHECK" | grep -q 'OLED popup live!'

echo "[hud-e2e] Verifying External MCP Servers panel (add self /mcp, connect, discover tools)..."
playwright-cli -s="$SESSION" eval "() => {
  document.getElementById('mcp-srv-name').value = 'SelfMCP';
  document.getElementById('mcp-srv-url').value = window.location.origin + '/mcp';
  document.getElementById('mcp-add-btn').click();
}" >/dev/null
sleep 0.45
playwright-cli -s="$SESSION" eval "() => {
  document.querySelector('[data-action=\"mcp-connect\"]')?.click();
}" >/dev/null
sleep 0.65
MCP_CHECK=$(playwright-cli -s="$SESSION" eval "() => ({
  endpoint: document.getElementById('mcp-endpoint-url')?.textContent?.trim(),
  listText: document.getElementById('mcp-server-list')?.textContent?.trim(),
  toolCount: document.querySelectorAll('#mcp-tool-select option').length
})")
echo "$MCP_CHECK"
echo "$MCP_CHECK" | grep -q '/mcp'
echo "$MCP_CHECK" | grep -q 'CONNECTED (25 tools)'
echo "$MCP_CHECK" | grep -q '"toolCount": 25'

echo "[hud-e2e] Verifying Phase 19 remote Wi-Fi C3 card & teal WI-FI badge (using auto-generated Bearer token)..."
AUTO_TOKEN=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).token || "")' "$TEMP_NET_CFG")
[[ -n "$AUTO_TOKEN" ]]
curl -sf -H "Authorization: Bearer ${AUTO_TOKEN}" "${BASE_URL}/api/remote/board?mac=AA:BB:CC:DD:EE:19&slot=5&mood=coding&rssi=-55&uptime=9000" >/dev/null
sleep 0.35
WIFI_C3_CHECK=$(playwright-cli -s="$SESSION" eval "() => {
  const card = document.querySelector('.board-card[data-mac=\"AA:BB:CC:DD:EE:19\"]');
  const badge = card?.querySelector('.wifi-badge');
  return {
    cardFound: Boolean(card),
    wifiVisible: Boolean(badge && !badge.hidden),
    wifiText: badge?.textContent?.trim(),
    netNote: document.querySelector('.net-security-note')?.textContent?.trim()
  };
}")
echo "$WIFI_C3_CHECK"
echo "$WIFI_C3_CHECK" | grep -q '"cardFound": true'
echo "$WIFI_C3_CHECK" | grep -q '"wifiVisible": true'
echo "$WIFI_C3_CHECK" | grep -q '"wifiText": "WI-FI"'
echo "$WIFI_C3_CHECK" | grep -q 'ESP32-C3 Desk Faces'

echo "[hud-e2e] Verifying Phase 21 One-Click USB Firmware Flasher bay in Mock Mode..."
FLASH_INIT=$(playwright-cli -s="$SESSION" eval "() => ({
  panelVisible: Boolean(document.getElementById('flash-panel')),
  pioBadge: document.getElementById('flash-pio-badge')?.textContent?.trim(),
  newBoardText: document.getElementById('flash-new-list')?.textContent?.trim(),
  selectedPort: document.getElementById('flash-port-select')?.value
})")
echo "$FLASH_INIT"
echo "$FLASH_INIT" | grep -q '"panelVisible": true'
echo "$FLASH_INIT" | grep -q '"pioBadge": "pio ready"'
echo "$FLASH_INIT" | grep -q 'NEW BOARD'
echo "$FLASH_INIT" | grep -q '/dev/cu.usbmodem11401'

playwright-cli -s="$SESSION" eval "() => {
  document.getElementById('flash-start-btn').click();
}" >/dev/null
sleep 1.1
FLASH_DONE=$(playwright-cli -s="$SESSION" eval "() => ({
  pct: document.getElementById('flash-pct-text')?.textContent?.trim(),
  phase: document.getElementById('flash-phase-text')?.textContent?.trim(),
  feedback: document.getElementById('flash-feedback')?.textContent?.trim(),
  logLines: (document.getElementById('flash-log')?.textContent || '').trim().split('\n').length
})")
echo "$FLASH_DONE"
echo "$FLASH_DONE" | grep -q '"pct": "100%"'
echo "$FLASH_DONE" | grep -q 'Flash complete'
echo "$FLASH_DONE" | grep -q 'Flashed! New Swarm Face is booting'

echo "[hud-e2e] Verifying Phase 23 Interactive Hardware Questions (Ask mode -> Banner -> Answer -> Q&A feed)..."
playwright-cli -s="$SESSION" eval "() => {
  document.getElementById('cmd-mode-ask').click();
  document.getElementById('ask-prompt').value = 'Deploy v2.4?';
  document.getElementById('ask-options').value = 'Yes, No, Skip';
  document.getElementById('ask-send-btn').click();
}" >/dev/null
sleep 0.4
QA_BANNER=$(playwright-cli -s="$SESSION" eval "() => ({
  visible: !document.getElementById('question-banner')?.hidden,
  prompt: document.getElementById('question-banner-prompt')?.textContent?.trim(),
  options: Array.from(document.querySelectorAll('#question-banner-actions .qa-opt-btn')).map(b => b.textContent?.trim())
})")
echo "$QA_BANNER"
echo "$QA_BANNER" | grep -q '"visible": true'
echo "$QA_BANNER" | grep -q 'Deploy v2.4?'
echo "$QA_BANNER" | grep -q '"Yes"'
echo "$QA_BANNER" | grep -q '"No"'
echo "$QA_BANNER" | grep -q '"Skip"'

playwright-cli -s="$SESSION" eval "() => {
  document.querySelector('#question-banner-actions .qa-opt-btn[data-qa-index=\"0\"]')?.click();
}" >/dev/null
sleep 0.4
QA_DONE=$(playwright-cli -s="$SESSION" eval "() => ({
  bannerHidden: Boolean(document.getElementById('question-banner')?.hidden),
  feed: document.getElementById('event-feed')?.textContent?.trim()
})")
echo "$QA_DONE"
echo "$QA_DONE" | grep -q '"bannerHidden": true' && echo "$QA_DONE" | grep -q 'Q&A'
echo "$QA_DONE" | grep -q 'Deploy v2.4?' && echo "$QA_DONE" | grep -q 'Yes (via Mission Control HUD)'

echo "[hud-e2e] Verifying Phase 24 Dynamic Swarm Roster (Remove Face -> Removed Nodes -> Restore)..."
ROSTER_BEFORE=$(playwright-cli -s="$SESSION" eval "() => document.querySelectorAll('.board-card').length")
playwright-cli -s="$SESSION" eval "() => { Array.from(document.querySelectorAll('.board-card [data-action=\"remove\"]')).find(b => !b.hidden)?.click(); }" >/dev/null
sleep 0.45
ROSTER_REMOVED=$(playwright-cli -s="$SESSION" eval "() => ({ cards: document.querySelectorAll('.board-card').length, removedVisible: !document.getElementById('roster-removed-wrap')?.hidden, removedRows: document.querySelectorAll('#roster-removed-list .roster-removed-row').length })")
echo "$ROSTER_REMOVED"
echo "$ROSTER_REMOVED" | grep -q '"removedVisible": true' && echo "$ROSTER_REMOVED" | grep -q '"removedRows": 1'

playwright-cli -s="$SESSION" eval "() => { document.querySelector('#roster-removed-list [data-action=\"restore-node\"]')?.click(); }" >/dev/null
sleep 0.45
ROSTER_RESTORED=$(playwright-cli -s="$SESSION" eval "() => ({ cards: document.querySelectorAll('.board-card').length, removedHidden: Boolean(document.getElementById('roster-removed-wrap')?.hidden) })")
echo "$ROSTER_RESTORED"
echo "$ROSTER_RESTORED" | grep -q '"removedHidden": true'
[[ "$(echo "$ROSTER_BEFORE" | grep -oE '^[0-9]+$')" == "$(echo "$ROSTER_RESTORED" | grep -oE '"cards": [0-9]+' | grep -oE '[0-9]+')" ]]

echo "[hud-e2e] Verifying Phase 25/25.1 CYD Mobile Commander placement, Speak Aloud & Push A2UI Demo..."
playwright-cli -s="$SESSION" eval "() => { document.getElementById('cyd-demo-a2ui-btn')?.click(); }" >/dev/null
sleep 0.4
CYD_CHECK=$(playwright-cli -s="$SESSION" eval "() => { const cyd = document.getElementById('cyd-panel'), ops = document.querySelector('.ops-grid'); return { beforeOps: Boolean(cyd && ops && (cyd.compareDocumentPosition(ops) & Node.DOCUMENT_POSITION_FOLLOWING)), speakBtn: document.getElementById('cyd-speak-btn')?.textContent?.trim(), jumpVisible: Boolean(document.getElementById('cyd-jump-wifi') && !document.getElementById('cyd-wifi-hint')?.hidden), cydOpt: Boolean(document.querySelector('#flash-env-select option[value=\"cyd_28_commander\"]')), btns: Array.from(document.querySelectorAll('#cyd-touch-actions button')).map(b => b.textContent?.trim()), feedback: document.getElementById('cyd-feedback')?.textContent?.trim() }; }")
echo "$CYD_CHECK"
echo "$CYD_CHECK" | grep -q '"beforeOps": true' && echo "$CYD_CHECK" | grep -q '"speakBtn": "Speak Aloud"'
echo "$CYD_CHECK" | grep -q '"jumpVisible": true' && echo "$CYD_CHECK" | grep -q '"cydOpt": true'
echo "$CYD_CHECK" | grep -q '"Ship"' && echo "$CYD_CHECK" | grep -q 'Pushed A2UI demo surface'

echo "[hud-e2e] Verifying 32Swarm Orb circular AMOLED panel, canvas & preset push..."
playwright-cli -s="$SESSION" eval "() => { document.querySelector('#orb-preset-row [data-orb-preset=\"deploy_gate\"]')?.click(); }" >/dev/null
sleep 0.35
ORB_CHECK=$(playwright-cli -s="$SESSION" eval "() => { const c = document.getElementById('orb-canvas'); return { panel: Boolean(document.getElementById('orb-panel')), dims: c ? c.width + 'x' + c.height : '', orbOpt: Boolean(document.querySelector('#flash-env-select option[value=\"orb_amoled_175\"]')), fb: document.getElementById('orb-feedback')?.textContent?.trim() }; }")
echo "$ORB_CHECK"
echo "$ORB_CHECK" | grep -q '"panel": true' && echo "$ORB_CHECK" | grep -q '"dims": "466x466"'
echo "$ORB_CHECK" | grep -q '"orbOpt": true' && echo "$ORB_CHECK" | grep -q 'Deploy Gate'

echo "[hud-e2e] Checking browser console for errors..."
CONSOLE_OUT=$(playwright-cli -s="$SESSION" console error)
echo "$CONSOLE_OUT"
if echo "$CONSOLE_OUT" | grep -qiE "\[error\]|TypeError|ReferenceError|SyntaxError|Failed to load"; then
  echo "[hud-e2e] FAIL: console errors detected!"
  exit 1
fi

echo "[hud-e2e] PASS: All HUD assertions and zero-console-error checks succeeded!"
