import { computeLedIntensity, renderOledFace } from "./oled-renderer.js";
import { renderSuperOled } from "./super-oled-renderer.js";
import { initNetworkPanel } from "./network-panel.js";
import { initFlashPanel } from "./flash-panel.js";
import { initMicroMessageBar } from "./message-bar.js";
import { initQuestionBanner } from "./question-bar.js";
import { initRosterPanel } from "./roster-panel.js";
import { initCydPanel } from "./cyd-panel.js";
import { initOrbPanel } from "./orb-panel.js";
import { initMcpPanel } from "./mcp-panel.js";
import {
  initSnippetPanel,
  renderActivityFeed,
  syncSuperNodeCards,
  syncVirtualAgentCards,
} from "./hud-panels.js";

const MOODS = [
  { id: "idle", label: "Idle" },
  { id: "thinking", label: "Thinking" },
  { id: "coding", label: "Coding" },
  { id: "needs_input", label: "Needs Input" },
  { id: "done", label: "Done" },
  { id: "error", label: "Error" },
  { id: "sleep", label: "Sleep" },
];

const state = {
  boards: [],
  virtualSessions: [],
  superNodes: [],
  removedNodes: [],
  preferredConductorMac: "",
  activeQuestion: null,
  events: [],
  demoRunning: false,
  transport: { mode: "serial", connected: false, port: "" },
  wsConnected: false,
};

const boardGrid = document.getElementById("board-grid");
const boardCountEl = document.getElementById("board-count");
const superStripEl = document.getElementById("super-strip");
const superCountEl = document.getElementById("super-count");
const virtualGrid = document.getElementById("virtual-grid");
const virtualCountEl = document.getElementById("virtual-count");
const eventFeedEl = document.getElementById("event-feed");
const eventCountEl = document.getElementById("event-count");
const demoToggleBtn = document.getElementById("demo-toggle");
const resetIdleBtn = document.getElementById("reset-idle-btn");
const connBadgeEl = document.getElementById("connection-badge");
const connTextEl = document.getElementById("connection-text");

const cardNodes = new Map();
const virtualNodes = new Map();
const superNodesMap = new Map();
const localSuperIdentifyUntil = new Map();

async function apiRequest(method, path, body = undefined) {
  try {
    const res = await fetch(path, {
      method,
      headers: body !== undefined ? { "Content-Type": "application/json" } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function apiPost(path, body = undefined) {
  return apiRequest("POST", path, body);
}

function triggerPulse(el) {
  if (!el) return;
  el.classList.remove("hook-pulse");
  void el.offsetWidth;
  el.classList.add("hook-pulse");
  setTimeout(() => el.classList.remove("hook-pulse"), 660);
}

function pulseForEvent(ev) {
  if (!ev || (ev.kind !== "hook" && ev.kind !== "agent")) return;
  if (ev.mac && ev.mac !== "VIRTUAL" && cardNodes.has(ev.mac)) {
    triggerPulse(cardNodes.get(ev.mac).el);
  } else if (ev.sessionId && virtualNodes.has(ev.sessionId)) {
    triggerPulse(virtualNodes.get(ev.sessionId).el);
  }
}

function formatConductorLabel() {
  const activeSuper = state.superNodes.find((n) => n.role === "super_conductor" && n.online);
  if (activeSuper?.mac) return activeSuper.mac.slice(-5);
  const activeBoard = state.boards.find((b) => b.role === "conductor" && b.online);
  if (activeBoard?.mac) return activeBoard.mac.slice(-5);
  const shortPort = (state.transport.port || "").replace(/^\/dev\/(?:cu|tty)\./, "");
  return shortPort || "USB";
}

function renderStatusHeader() {
  boardCountEl.textContent = `${state.boards.length} board${state.boards.length === 1 ? "" : "s"}`;
  demoToggleBtn.setAttribute("aria-pressed", String(state.demoRunning));
  demoToggleBtn.textContent = state.demoRunning ? "Stop Demo" : "Start Demo";

  connBadgeEl.classList.remove("status-online", "status-warn", "status-offline");
  connBadgeEl.title = state.transport.port || "";
  const isFailover =
    state.transport.connected &&
    Boolean(state.preferredConductorMac) &&
    (state.transport.connectedReason === "super_fallback" ||
      state.transport.connectedReason === "auto_first");
  if (!state.wsConnected) {
    connBadgeEl.classList.add("status-offline");
    connTextEl.textContent = "Daemon Disconnected";
  } else if (isFailover) {
    connBadgeEl.classList.add("status-warn");
    connTextEl.textContent = `Failover · ${formatConductorLabel()} (waiting ${state.preferredConductorMac.slice(-5)})`;
  } else if (state.transport.connected) {
    connBadgeEl.classList.add("status-online");
    const modeLabel = state.transport.mode === "mock" ? "MOCK SWARM" : formatConductorLabel();
    connTextEl.textContent = `Live · ${modeLabel}`;
  } else {
    connBadgeEl.classList.add("status-warn");
    const shortPort = (state.transport.port || "").replace(/^\/dev\/(?:cu|tty)\./, "");
    connTextEl.textContent =
      shortPort && shortPort !== "auto" ? `Waiting USB · ${shortPort}` : "Waiting for USB Board";
  }
}

function createBoardCard(board) {
  const article = document.createElement("article");
  article.className = "board-card";
  article.dataset.mac = board.mac;

  const moodButtonsHtml = MOODS.map(
    (m) =>
      `<button type="button" class="mood-btn" data-mood="${m.id}" aria-pressed="false">${m.label}</button>`,
  ).join("");

  article.innerHTML = `
    <div class="card-head">
      <div class="card-id">
        <span class="slot-badge" data-field="slot"></span>
        <span class="role-badge" data-field="role"></span>
        <span class="wifi-badge" data-field="transport" hidden></span>
        <span class="session-badge" data-field="session" hidden></span>
      </div>
      <div class="card-telemetry">
        <span data-field="mac"></span>
        <span data-field="rssi"></span>
        <span class="online-dot" data-field="online" title="Board connection"></span>
        <button type="button" class="btn-icon-remove" data-action="remove" title="Remove this Swarm Face from the swarm" aria-label="Remove Swarm Face">×</button>
      </div>
    </div>

    <div class="oled-bezel">
      <canvas class="oled-canvas" width="72" height="40" aria-label="72 by 40 OLED preview"></canvas>
      <div class="hw-side">
        <span class="gpio-led" data-field="led" title="GPIO 8 onboard LED"></span>
        <span class="hw-label">GPIO 8</span>
        <span class="mood-tag" data-field="mood-tag"></span>
      </div>
    </div>

    <div class="mood-grid" role="group" aria-label="Select mood">
      ${moodButtonsHtml}
    </div>

    <form class="meta-form">
      <input class="meta-input" name="label" maxlength="15" placeholder="Agent label" aria-label="Agent label" />
      <input class="meta-input" name="subtext" maxlength="19" placeholder="Subtext" aria-label="Subtext" />
    </form>

    <select class="swap-select" data-action="swap" aria-label="Swap board session"></select>

    <div class="card-actions">
      <button type="button" class="btn btn-primary" data-action="apply">Apply</button>
      <button type="button" class="btn" data-action="identify">Identify Board</button>
    </div>
  `;

  const mac = board.mac;
  const labelInput = article.querySelector('input[name="label"]');
  const subtextInput = article.querySelector('input[name="subtext"]');
  const swapSelect = article.querySelector('[data-action="swap"]');

  article.querySelectorAll(".mood-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mood = btn.dataset.mood;
      if (mood) void apiPost(`/api/boards/${encodeURIComponent(mac)}/state`, { mood });
    });
  });

  const applyMeta = () => {
    void apiPost(`/api/boards/${encodeURIComponent(mac)}/state`, {
      label: labelInput.value,
      subtext: subtextInput.value,
    });
  };
  article.querySelector('[data-action="apply"]').addEventListener("click", applyMeta);
  article.querySelector(".meta-form").addEventListener("submit", (e) => {
    e.preventDefault();
    applyMeta();
  });
  article.querySelector('[data-action="identify"]').addEventListener("click", () => {
    void apiPost(`/api/boards/${encodeURIComponent(mac)}/state`, { identify: true });
  });
  const removeBtn = article.querySelector('[data-action="remove"]');
  removeBtn.addEventListener("click", () => {
    void apiRequest("DELETE", `/api/swarm/nodes/${encodeURIComponent(mac)}`);
  });

  swapSelect.addEventListener("change", () => {
    const val = swapSelect.value;
    swapSelect.value = "";
    if (val.startsWith("board:")) {
      void apiPost("/api/boards/swap", { macA: mac, macB: val.slice(6) });
    } else if (val.startsWith("virtual:")) {
      void apiPost("/api/sessions/assign", { sessionId: val.slice(8), targetMac: mac });
    }
  });

  return {
    el: article, canvas: article.querySelector("canvas"), ctx: article.querySelector("canvas").getContext("2d"),
    led: article.querySelector('[data-field="led"]'), slot: article.querySelector('[data-field="slot"]'),
    role: article.querySelector('[data-field="role"]'), transport: article.querySelector('[data-field="transport"]'),
    session: article.querySelector('[data-field="session"]'), mac: article.querySelector('[data-field="mac"]'),
    rssi: article.querySelector('[data-field="rssi"]'), online: article.querySelector('[data-field="online"]'),
    moodTag: article.querySelector('[data-field="mood-tag"]'),
    moodButtons: Array.from(article.querySelectorAll(".mood-btn")),
    labelInput, subtextInput, swapSelect, removeBtn,
  };
}

function rebuildSwapOptions(selectEl, selfBoard) {
  const frag = document.createDocumentFragment();
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "Swap with…";
  frag.appendChild(placeholder);

  for (const other of state.boards) {
    if (other.mac === selfBoard.mac) continue;
    const opt = document.createElement("option");
    opt.value = `board:${other.mac}`;
    const tag = other.label ? ` (${other.label})` : "";
    opt.textContent = `Swap ↔ Board #${other.slot}${tag}`;
    frag.appendChild(opt);
  }

  for (const virt of state.virtualSessions) {
    const opt = document.createElement("option");
    opt.value = `virtual:${virt.sessionId}`;
    opt.textContent = `Pull Virtual: ${virt.label} (${virt.mood})`;
    frag.appendChild(opt);
  }

  selectEl.replaceChildren(frag);
  selectEl.value = "";
}

function syncBoardCards() {
  if (state.boards.length === 0) {
    cardNodes.clear();
    const emptyDiv = document.createElement("div");
    emptyDiv.className = "empty-state";
    emptyDiv.textContent = "Waiting for Conductor USB or ESP-NOW beacons…";
    boardGrid.replaceChildren(emptyDiv);
    return;
  }

  const empty = boardGrid.querySelector(".empty-state");
  if (empty) empty.remove();

  const activeMacs = new Set(state.boards.map((b) => b.mac));
  for (const [mac, node] of cardNodes.entries()) {
    if (!activeMacs.has(mac)) {
      node.el.remove();
      cardNodes.delete(mac);
    }
  }

  for (const board of state.boards) {
    let node = cardNodes.get(board.mac);
    if (!node) {
      node = createBoardCard(board);
      cardNodes.set(board.mac, node);
      boardGrid.appendChild(node.el);
    }

    node.el.dataset.mood = board.mood;
    node.el.classList.toggle("offline", !board.online);
    node.slot.textContent = `#${board.slot}`;
    node.role.textContent = board.role.toUpperCase();
    node.role.classList.toggle("conductor", board.role === "conductor");
    const isWifi = board.transport === "wifi";
    node.transport.hidden = !isWifi;
    node.transport.textContent = isWifi ? "WI-FI" : "";
    node.transport.title = isWifi ? "Connected over Wi-Fi / Tailscale fallback" : "";
    if (board.sessionId) {
      node.session.hidden = false;
      node.session.textContent = `SES ${board.sessionId.slice(-6)}`;
      node.session.title = `Session: ${board.sessionId}`;
    } else {
      node.session.hidden = true;
      node.session.textContent = "";
      node.session.title = "";
    }
    node.mac.textContent = board.mac.slice(-5);
    node.rssi.textContent = board.role === "conductor" ? "USB" : `${board.rssi} dBm`;
    node.online.classList.toggle("online", board.online);
    node.removeBtn.hidden = board.role === "conductor" && board.online;
    node.moodTag.textContent = board.mood.replace("_", " ");

    for (const btn of node.moodButtons) {
      btn.setAttribute("aria-pressed", String(btn.dataset.mood === board.mood));
    }
    if (document.activeElement !== node.labelInput) node.labelInput.value = board.label || "";
    if (document.activeElement !== node.subtextInput) node.subtextInput.value = board.subtext || "";
    if (document.activeElement !== node.swapSelect) rebuildSwapOptions(node.swapSelect, board);
  }
}

function applySnapshot(snap) {
  state.boards = Array.isArray(snap.boards) ? snap.boards : [];
  state.virtualSessions = Array.isArray(snap.virtualSessions) ? snap.virtualSessions : [];
  state.superNodes = Array.isArray(snap.superNodes) ? snap.superNodes : [];
  state.removedNodes = Array.isArray(snap.removedNodes) ? snap.removedNodes : [];
  state.preferredConductorMac = typeof snap.preferredConductorMac === "string" ? snap.preferredConductorMac : "";
  state.activeQuestion = snap.activeQuestion || null;
  state.events = Array.isArray(snap.events) ? snap.events : [];
  state.demoRunning = Boolean(snap.demoRunning);
  if (snap.transport) state.transport = snap.transport;

  renderStatusHeader();
  syncBoardCards();
  syncSuperNodeCards({
    superNodes: state.superNodes,
    preferredConductorMac: state.preferredConductorMac,
    superStripEl,
    superCountEl,
    superNodesMap,
    onIdentify: (mac) => {
      localSuperIdentifyUntil.set(mac, Date.now() + 6000);
      void apiPost(`/api/super/${encodeURIComponent(mac)}/identify`);
    },
    onSetPrimary: (mac) => {
      void apiPost(`/api/super/${encodeURIComponent(mac)}/primary`, {});
    },
    onRemove: (mac) => {
      void apiRequest("DELETE", `/api/swarm/nodes/${encodeURIComponent(mac)}`);
    },
  });
  syncVirtualAgentCards({
    virtualSessions: state.virtualSessions,
    boards: state.boards,
    virtualGrid,
    virtualCountEl,
    virtualNodes,
    onAssign: (sessionId, targetMac) => {
      void apiPost("/api/sessions/assign", { sessionId, targetMac });
    },
    onDismiss: (sessionId) => {
      void apiRequest("DELETE", `/api/sessions/${encodeURIComponent(sessionId)}`);
    },
  });
  renderActivityFeed(state.events, eventFeedEl, eventCountEl);
  messageBar.syncBoards(state.boards);
  questionBanner.sync(state.activeQuestion);
  rosterPanel.sync(state.removedNodes);
  cydPanel.sync(snap.cyd);
  orbPanel.sync(snap.orb);
}

function connectWebSocket() {
  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
  ws.addEventListener("open", () => {
    state.wsConnected = true;
    renderStatusHeader();
  });
  ws.addEventListener("message", (event) => {
    try {
      const msg = JSON.parse(event.data);
      if (msg.type === "snapshot") {
        applySnapshot(msg);
      } else if (msg.type === "event" && msg.event) {
        if (!state.events.some((e) => e.id === msg.event.id)) {
          state.events = [msg.event, ...state.events].slice(0, 50);
          renderActivityFeed(state.events, eventFeedEl, eventCountEl);
        }
        pulseForEvent(msg.event);
      }
    } catch {
      // Ignore malformed frame
    }
  });
  ws.addEventListener("close", () => {
    state.wsConnected = false;
    renderStatusHeader();
    setTimeout(connectWebSocket, 1500);
  });
}

function applyLedStyle(ledEl, mood, nowMs) {
  const intensity = computeLedIntensity(mood, nowMs);
  if (intensity > 0.05) {
    ledEl.style.background = `rgba(59, 130, 246, ${0.35 + intensity * 0.65})`;
    ledEl.style.boxShadow = `0 0 ${Math.round(4 + intensity * 10)}px rgba(59, 130, 246, ${intensity})`;
  } else {
    ledEl.style.background = "#132036";
    ledEl.style.boxShadow = "none";
  }
}

let lastFrameMs = 0;
function animateLoop(nowMs) {
  if (nowMs - lastFrameMs >= 42) {
    lastFrameMs = nowMs;
    const wallNow = Date.now();
    questionBanner.tick(wallNow);
    cydPanel.draw(wallNow);
    orbPanel.draw(wallNow);
    for (const board of state.boards) {
      const node = cardNodes.get(board.mac);
      if (!node || !node.ctx) continue;
      renderOledFace(node.ctx, board, wallNow, state.activeQuestion);
      applyLedStyle(node.led, board.mood, wallNow);
    }
    for (const session of state.virtualSessions) {
      const node = virtualNodes.get(session.sessionId);
      if (!node || !node.ctx) continue;
      renderOledFace(node.ctx, { ...session, slot: 0, mac: "VIRTUAL", showingLabel: false }, wallNow);
      applyLedStyle(node.led, session.mood, wallNow);
    }
    const anyAlert =
      state.boards.some((b) => b.mood === "needs_input" || b.mood === "error") ||
      state.virtualSessions.some((s) => s.mood === "needs_input" || s.mood === "error");
    for (const node of state.superNodes) {
      const entry = superNodesMap.get(node.mac);
      if (!entry) continue;
      const localUntil = localSuperIdentifyUntil.get(node.mac) ?? 0;
      const identifyActive =
        Math.max(node.identifyUntilMs ?? 0, localUntil) > wallNow;
      renderSuperOled(
        entry.canvas,
        node,
        state.boards,
        state.virtualSessions,
        wallNow,
        identifyActive,
        state.activeQuestion,
      );
      const ledOn = identifyActive || (anyAlert && Math.floor(wallNow / 350) % 2 === 0);
      entry.led.classList.toggle("lit", ledOn);
    }
  }
  requestAnimationFrame(animateLoop);
}

demoToggleBtn.addEventListener("click", () => {
  void apiPost(state.demoRunning ? "/api/demo/stop" : "/api/demo/start");
});
resetIdleBtn.addEventListener("click", () => {
  void apiPost("/api/boards/clear");
});
document.querySelectorAll("[data-broadcast]").forEach((btn) => {
  btn.addEventListener("click", () => {
    if (btn.dataset.broadcast) void apiPost("/api/swarm/broadcast", { mood: btn.dataset.broadcast });
  });
});

initSnippetPanel({
  hookSnippetEl: document.getElementById("hook-snippet"),
  snippetDescEl: document.getElementById("snippet-desc"),
  copySnippetBtn: document.getElementById("copy-snippet-btn"),
  snippetTabs: Array.from(document.querySelectorAll(".tab-btn[data-snippet]")),
});
initFlashPanel();
initNetworkPanel();
initMcpPanel();
const messageBar = initMicroMessageBar();
const questionBanner = initQuestionBanner();
const rosterPanel = initRosterPanel();
const cydPanel = initCydPanel();
const orbPanel = initOrbPanel();
connectWebSocket();
fetch("/api/boards").then((r) => (r.ok ? r.json() : null)).then((snap) => { if (snap) applySnapshot(snap); }).catch(() => {});
requestAnimationFrame(animateLoop);
