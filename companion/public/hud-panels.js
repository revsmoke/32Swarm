/**
 * Secondary HUD panels: Live Activity Feed, Hook Integration Snippets, and Virtual Agent Faces.
 * All dynamic values rendered strictly via .textContent / DOM APIs (zero untrusted innerHTML).
 */

export function initSnippetPanel({ hookSnippetEl, snippetDescEl, copySnippetBtn, snippetTabs }) {
  let activeTab = "cli";

  function getContent(tab) {
    const origin = window.location.origin;
    if (tab === "claude") {
      return {
        desc: "Add to ~/.claude/settings.json (or see hooks/claude-settings.example.json):",
        code: JSON.stringify(
          {
            hooks: {
              UserPromptSubmit: [
                { hooks: [{ type: "command", command: "[ ! -x '/path/to/32Swarm/hooks/claude-hook.sh' ] || '/path/to/32Swarm/hooks/claude-hook.sh'", timeout: 2 }] },
              ],
              PreToolUse: [
                { matcher: "*", hooks: [{ type: "command", command: "[ ! -x '/path/to/32Swarm/hooks/claude-hook.sh' ] || '/path/to/32Swarm/hooks/claude-hook.sh'", timeout: 2 }] },
              ],
              Stop: [
                { hooks: [{ type: "command", command: "[ ! -x '/path/to/32Swarm/hooks/claude-hook.sh' ] || '/path/to/32Swarm/hooks/claude-hook.sh'", timeout: 2 }] },
              ],
            },
          },
          null,
          2,
        ),
      };
    }
    if (tab === "curl") {
      return {
        desc: "POST JSON from any script or agent hook straight into an online board:",
        code:
          `curl -s -X POST ${origin}/api/agent -H 'Content-Type: application/json' ` +
          `-d '{"agent":"Claude","state":"coding","subtext":"Writing tests"}'`,
      };
    }
    return {
      desc: "Wrap any build, test suite, or agent command with automatic coding -> done/error status:",
      code: "./hooks/swarm-face run Build -- npm test",
    };
  }

  function render() {
    const { desc, code } = getContent(activeTab);
    snippetDescEl.textContent = desc;
    hookSnippetEl.textContent = code;
    for (const btn of snippetTabs) {
      btn.setAttribute("aria-selected", String(btn.dataset.snippet === activeTab));
    }
  }

  for (const btn of snippetTabs) {
    btn.addEventListener("click", () => {
      if (btn.dataset.snippet) {
        activeTab = btn.dataset.snippet;
        render();
      }
    });
  }

  copySnippetBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(hookSnippetEl.textContent || "");
      copySnippetBtn.textContent = "Copied!";
      setTimeout(() => {
        copySnippetBtn.textContent = "Copy";
      }, 1400);
    } catch {
      copySnippetBtn.textContent = "Select & Copy";
    }
  });

  render();
}

export function renderActivityFeed(events, eventFeedEl, eventCountEl) {
  eventCountEl.textContent = String(events.length);

  if (events.length === 0) {
    const emptyLi = document.createElement("li");
    emptyLi.className = "event-empty";
    emptyLi.textContent = "No hook, agent, or physical button events yet.";
    eventFeedEl.replaceChildren(emptyLi);
    return;
  }

  const fragment = document.createDocumentFragment();
  const allowedGestures = new Set(["click", "double", "hold"]);

  for (const ev of events.slice(0, 25)) {
    const li = document.createElement("li");
    li.className = "event-item";
    const time = new Date(ev.timestampMs).toLocaleTimeString([], {
      hour12: false,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });

    const pillSpan = document.createElement("span");
    pillSpan.className = "gesture-pill";

    const mainSpan = document.createElement("span");
    mainSpan.className = "event-main";

    const slotTag = ev.slot > 0 ? `#${ev.slot}` : ev.mac === "VIRTUAL" ? "VIRT" : "#*";
    if (ev.kind === "hook") {
      pillSpan.classList.add("hook");
      pillSpan.textContent = ev.hookEvent || "Hook";
      const sub = ev.subtext ? ` (${ev.subtext})` : "";
      mainSpan.textContent = `${slotTag} ${ev.label ?? ""} → ${ev.mood ?? ""}${sub}`;
    } else if (ev.kind === "agent") {
      pillSpan.classList.add("agent");
      pillSpan.textContent = "AGENT";
      const sub = ev.subtext ? ` (${ev.subtext})` : "";
      mainSpan.textContent = `${slotTag} ${ev.label ?? ""} → ${ev.mood ?? ""}${sub}`;
    } else if (ev.kind === "lora") {
      pillSpan.classList.add("lora");
      const act = typeof ev.action === "string" ? ev.action.toUpperCase() : "ACT";
      pillSpan.textContent = `LORA ${act}`;
      mainSpan.textContent = `${ev.label ?? ""} · ${ev.detail ?? act} (${ev.rssi ?? 0} dBm / ${ev.snr ?? 0} dB)`;
    } else if (ev.kind === "message") {
      pillSpan.classList.add("msg");
      pillSpan.textContent = "MSG";
      mainSpan.textContent = `${ev.target ?? "all"} · ${ev.title ?? "MSG"}: ${ev.text ?? ""}`;
    } else if (ev.kind === "question") {
      pillSpan.classList.add("qa");
      pillSpan.textContent = "Q&A";
      mainSpan.textContent = `"${ev.prompt ?? ""}" · ${ev.detail ?? ev.status ?? ""}`;
    } else {
      const detail =
        ev.gesture === "double"
          ? ev.acked
            ? "ACK"
            : "double"
          : ev.gesture === "hold"
            ? ev.sleeping
              ? "sleep on"
              : "wake"
            : ev.showingLabel
              ? "label view"
              : "face view";
      if (allowedGestures.has(ev.gesture)) pillSpan.classList.add(ev.gesture);
      pillSpan.textContent = `${ev.gesture} · ${detail}`;
      mainSpan.textContent = `${slotTag} ${ev.label ?? ""}`;
    }

    const timeSpan = document.createElement("span");
    timeSpan.className = "mono-meta";
    timeSpan.textContent = time;

    li.append(pillSpan, mainSpan, timeSpan);
    fragment.appendChild(li);
  }
  eventFeedEl.replaceChildren(fragment);
}

export function syncSuperNodeCards({
  superNodes,
  preferredConductorMac,
  superStripEl,
  superCountEl,
  superNodesMap,
  onIdentify,
  onSetPrimary,
  onRemove,
}) {
  superCountEl.textContent = String(superNodes.length);

  if (superNodes.length === 0) {
    superNodesMap.clear();
    const empty = document.createElement("div");
    empty.className = "empty-state empty-compact";
    empty.textContent =
      "No Heltec V4.3 Super-Conductor or Pocket LoRa Super-Satellite detected yet.";
    superStripEl.replaceChildren(empty);
    return;
  }

  const empty = superStripEl.querySelector(".empty-state");
  if (empty) empty.remove();

  const activeMacs = new Set(superNodes.map((n) => n.mac));
  for (const [mac, entry] of superNodesMap.entries()) {
    if (!activeMacs.has(mac)) {
      entry.el.remove();
      superNodesMap.delete(mac);
    }
  }

  for (const node of superNodes) {
    let entry = superNodesMap.get(node.mac);
    if (!entry) {
      entry = createSuperCard(node, onIdentify, onSetPrimary, onRemove);
      superNodesMap.set(node.mac, entry);
      superStripEl.appendChild(entry.el);
    }

    const isCnd = node.role === "super_conductor";
    const isPrimary = Boolean(preferredConductorMac && node.mac === preferredConductorMac);
    const isFailover = Boolean(isCnd && node.online && preferredConductorMac && !isPrimary);
    entry.el.classList.toggle("offline", !node.online);
    entry.badge.classList.toggle("super-cnd", isCnd);
    entry.badge.textContent = isCnd ? "SUPER-CND" : "SUPER-SAT";
    entry.primaryBadge.hidden = !isPrimary;
    entry.primaryBadge.textContent = node.online ? "★ PRIMARY" : "★ PRIMARY · OFFLINE";
    entry.primaryBadge.classList.toggle("offline", !node.online);
    entry.failoverBadge.hidden = !isFailover;
    entry.macSpan.textContent = node.mac.slice(-5);
    entry.dot.classList.toggle("online", Boolean(node.online));

    entry.primaryBtn.disabled = isPrimary;
    entry.primaryBtn.textContent = isPrimary ? "Primary ✓" : "Set Primary";
    entry.removeBtn.hidden = isCnd;
    entry.removeBtn.disabled = isCnd;

    const battText = node.battPct >= 255 ? "USB" : `${node.battPct}%`;
    entry.rssiVal.textContent = `${node.rssi} dBm`;
    entry.snrVal.textContent = `${node.snr} dB`;
    entry.battVal.textContent = battText;
    entry.sesVal.textContent = String(node.sessions ?? 0);
  }
}

function createSuperCard(node, onIdentify, onSetPrimary, onRemove) {
  const card = document.createElement("article");
  card.className = "super-card";
  card.dataset.mac = node.mac;

  const head = document.createElement("div");
  head.className = "card-head";

  const idGroup = document.createElement("div");
  idGroup.className = "card-id";
  const badge = document.createElement("span");
  badge.className = "super-badge";
  const primaryBadge = document.createElement("span");
  primaryBadge.className = "primary-badge";
  primaryBadge.textContent = "★ PRIMARY";
  primaryBadge.hidden = true;
  const failoverBadge = document.createElement("span");
  failoverBadge.className = "failover-badge";
  failoverBadge.textContent = "ACTIVE FAILOVER";
  failoverBadge.hidden = true;
  const macSpan = document.createElement("span");
  macSpan.className = "mono-meta";
  idGroup.append(badge, primaryBadge, failoverBadge, macSpan);

  const dot = document.createElement("span");
  dot.className = "online-dot";
  head.append(idGroup, dot);

  const bezel = document.createElement("div");
  bezel.className = "oled-bezel super-oled-bezel";

  const canvas = document.createElement("canvas");
  canvas.className = "oled-canvas super-oled-canvas";
  canvas.width = 128;
  canvas.height = 64;
  canvas.setAttribute("aria-label", "128 by 64 Heltec Super-Node OLED preview");

  const side = document.createElement("div");
  side.className = "hw-side";
  const led = document.createElement("span");
  led.className = "led-dot white-led";
  led.title = "Heltec White LED (GPIO 35)";
  const hwLabel = document.createElement("span");
  hwLabel.className = "hw-label";
  hwLabel.textContent = "LED";
  const rfTag = document.createElement("span");
  rfTag.className = "mood-tag";
  rfTag.textContent = "915M";
  side.append(led, hwLabel, rfTag);
  bezel.append(canvas, side);

  const metrics = document.createElement("div");
  metrics.className = "super-metrics";
  const makeMetric = (k) => {
    const m = document.createElement("span");
    m.className = "super-metric";
    m.textContent = `${k} `;
    const strong = document.createElement("strong");
    m.appendChild(strong);
    metrics.appendChild(m);
    return strong;
  };
  const rssiVal = makeMetric("RSSI");
  const snrVal = makeMetric("SNR");
  const battVal = makeMetric("BATT");
  const sesVal = makeMetric("SES");

  const actions = document.createElement("div");
  actions.className = "super-actions";
  const identifyBtn = document.createElement("button");
  identifyBtn.type = "button";
  identifyBtn.className = "btn btn-primary";
  identifyBtn.dataset.action = "identify-super";
  identifyBtn.textContent = "Identify";
  identifyBtn.addEventListener("click", () => onIdentify(node.mac));

  const primaryBtn = document.createElement("button");
  primaryBtn.type = "button";
  primaryBtn.className = "btn btn-ghost";
  primaryBtn.dataset.action = "set-primary-super";
  primaryBtn.textContent = "Set Primary";
  primaryBtn.addEventListener("click", () => onSetPrimary?.(node.mac));

  const removeBtn = document.createElement("button");
  removeBtn.type = "button";
  removeBtn.className = "btn btn-ghost";
  removeBtn.dataset.action = "remove-super";
  removeBtn.textContent = "Remove";
  removeBtn.addEventListener("click", () => onRemove?.(node.mac));
  actions.append(identifyBtn, primaryBtn, removeBtn);

  card.append(head, bezel, metrics, actions);
  return { el: card, badge, primaryBadge, failoverBadge, primaryBtn, removeBtn, macSpan, dot, canvas, led, rssiVal, snrVal, battVal, sesVal };
}

export function syncVirtualAgentCards({
  virtualSessions,
  boards,
  virtualGrid,
  virtualCountEl,
  virtualNodes,
  onAssign,
  onDismiss,
}) {
  virtualCountEl.textContent = String(virtualSessions.length);

  if (virtualSessions.length === 0) {
    virtualNodes.clear();
    const empty = document.createElement("div");
    empty.className = "empty-state empty-compact";
    empty.textContent =
      "Sessions beyond your 4 physical boards appear here as live virtual faces you can swap onto any board.";
    virtualGrid.replaceChildren(empty);
    return;
  }

  const empty = virtualGrid.querySelector(".empty-state");
  if (empty) empty.remove();

  const activeIds = new Set(virtualSessions.map((s) => s.sessionId));
  for (const [id, node] of virtualNodes.entries()) {
    if (!activeIds.has(id)) {
      node.el.remove();
      virtualNodes.delete(id);
    }
  }

  for (const session of virtualSessions) {
    let node = virtualNodes.get(session.sessionId);
    if (!node) {
      node = createVirtualCard(session, onAssign, onDismiss);
      virtualNodes.set(session.sessionId, node);
      virtualGrid.appendChild(node.el);
    }

    node.el.dataset.mood = session.mood;
    node.sesBadge.textContent = `SES ${session.sessionId.slice(-6)}`;
    node.sesBadge.title = `Session: ${session.sessionId}`;
    node.moodTag.textContent = session.mood.replace("_", " ");
    node.labelEl.textContent = session.label || "Agent";
    node.subEl.textContent = session.subtext || session.lastEvent || "Waiting";

    if (document.activeElement !== node.assignSelect) {
      rebuildBoardOptions(node.assignSelect, boards);
    }
  }
}

function createVirtualCard(session, onAssign, onDismiss) {
  const article = document.createElement("article");
  article.className = "virtual-card";
  article.dataset.sessionId = session.sessionId;

  const head = document.createElement("div");
  head.className = "card-head";

  const idGroup = document.createElement("div");
  idGroup.className = "card-id";

  const vBadge = document.createElement("span");
  vBadge.className = "virtual-badge";
  vBadge.textContent = "VIRTUAL";

  const sesBadge = document.createElement("span");
  sesBadge.className = "session-badge";

  idGroup.append(vBadge, sesBadge);

  const dismissBtn = document.createElement("button");
  dismissBtn.type = "button";
  dismissBtn.className = "dismiss-btn";
  dismissBtn.title = "Dismiss virtual session";
  dismissBtn.setAttribute("aria-label", "Dismiss virtual session");
  dismissBtn.textContent = "×";
  dismissBtn.addEventListener("click", () => onDismiss(session.sessionId));

  head.append(idGroup, dismissBtn);

  const bezel = document.createElement("div");
  bezel.className = "oled-bezel";

  const canvas = document.createElement("canvas");
  canvas.className = "oled-canvas";
  canvas.width = 72;
  canvas.height = 40;
  canvas.setAttribute("aria-label", "72 by 40 virtual OLED preview");

  const side = document.createElement("div");
  side.className = "hw-side";
  const led = document.createElement("span");
  led.className = "gpio-led";
  const hwLabel = document.createElement("span");
  hwLabel.className = "hw-label";
  hwLabel.textContent = "VIRT";
  const moodTag = document.createElement("span");
  moodTag.className = "mood-tag";
  side.append(led, hwLabel, moodTag);
  bezel.append(canvas, side);

  const meta = document.createElement("div");
  meta.className = "virtual-meta";
  const labelEl = document.createElement("span");
  labelEl.className = "virtual-label";
  const subEl = document.createElement("span");
  subEl.className = "virtual-sub";
  meta.append(labelEl, subEl);

  const controls = document.createElement("div");
  controls.className = "virtual-controls";
  const assignSelect = document.createElement("select");
  assignSelect.className = "swap-select";
  assignSelect.dataset.action = "assign-board";
  assignSelect.setAttribute("aria-label", "Send virtual agent to physical board");
  assignSelect.addEventListener("change", () => {
    const targetMac = assignSelect.value;
    assignSelect.value = "";
    if (targetMac) onAssign(session.sessionId, targetMac);
  });
  controls.append(assignSelect);

  article.append(head, bezel, meta, controls);

  return {
    el: article,
    canvas,
    ctx: canvas.getContext("2d"),
    led,
    sesBadge,
    moodTag,
    labelEl,
    subEl,
    assignSelect,
  };
}

function rebuildBoardOptions(selectEl, boards) {
  const frag = document.createDocumentFragment();
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Send to Board…";
  frag.appendChild(placeholder);

  for (const b of boards) {
    const opt = document.createElement("option");
    opt.value = b.mac;
    const tag = b.label ? ` (${b.label})` : " (idle)";
    opt.textContent = `Board #${b.slot}${tag}`;
    frag.appendChild(opt);
  }
  selectEl.replaceChildren(frag);
  selectEl.value = "";
}
