/**
 * CYD 2.8" Mobile AI Commander (A2UI + Audio) HUD console bay.
 * Strictly uses .textContent / DOM APIs (zero innerHTML).
 */

const ACCENT_HEX = {
  cyan: "#38bdf8",
  emerald: "#34d399",
  amber: "#fbbf24",
  lime: "#a3e635",
  rose: "#fb7185",
  indigo: "#818cf8",
  white: "#e2e8f0",
};

const BTN_PALETTE = {
  disabled: { fill: "#0a0e16", stroke: "#1e293b", text: "#475569" },
  primary: { fill: "#0e2a3f", stroke: "#38bdf8", text: "#f8fafc" },
  secondary: { fill: "#162032", stroke: "#475569", text: "#f8fafc" },
  success: { fill: "#0f3d2e", stroke: "#34d399", text: "#f8fafc" },
  danger: { fill: "#3f1420", stroke: "#fb7185", text: "#f8fafc" },
  ghost: { fill: "#0d131f", stroke: "#334155", text: "#cbd5e1" },
};

const MOOD_HEX = {
  idle: "#e2e8f0",
  thinking: "#38bdf8",
  coding: "#34d399",
  needs_input: "#fbbf24",
  done: "#a3e635",
  error: "#fb7185",
  sleep: "#818cf8",
};

function drawColorFace(ctx, mood, cx, cy, nowMs, color) {
  ctx.fillStyle = color;
  const blink = mood === "idle" && Math.floor(nowMs / 120) % 36 === 18;
  if (mood === "sleep" || blink) {
    ctx.fillRect(cx - 34, cy - 2, 22, 5);
    ctx.fillRect(cx + 12, cy - 2, 22, 5);
    if (mood === "sleep") {
      ctx.font = "bold 12px ui-monospace, Menlo, monospace";
      ctx.textAlign = "left";
      ctx.fillText("zZ", cx + 38, cy - 12 - (Math.floor(nowMs / 400) % 4));
    }
    return;
  }
  if (mood === "error") {
    const shake = Math.floor(nowMs / 90) % 2 === 0 ? -2 : 2;
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    for (const ex of [cx - 22 + shake, cx + 22 + shake]) {
      ctx.beginPath();
      ctx.moveTo(ex - 9, cy - 9); ctx.lineTo(ex + 9, cy + 9);
      ctx.moveTo(ex + 9, cy - 9); ctx.lineTo(ex - 9, cy + 9);
      ctx.stroke();
    }
    return;
  }
  if (mood === "done") {
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    for (const ex of [cx - 22, cx + 22]) {
      ctx.beginPath();
      ctx.arc(ex, cy + 4, 10, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    }
    return;
  }
  const h = mood === "coding" ? 13 : 24;
  const dx = mood === "thinking" ? [-5, 0, 5, 0][Math.floor(nowMs / 350) % 4] : 0;
  ctx.fillRect(cx - 34 + dx, cy - h / 2, 22, h);
  ctx.fillRect(cx + 12 + dx, cy - h / 2, 22, h);
  ctx.fillStyle = "#06090f";
  ctx.fillRect(cx - 29 + dx, cy - h / 2 + 4, 5, 5);
  ctx.fillRect(cx + 17 + dx, cy - h / 2 + 4, 5, 5);
  if (mood === "needs_input") {
    ctx.fillStyle = color;
    const bounce = Math.round(Math.sin(nowMs / 150) * 3);
    ctx.fillRect(cx + 44, cy - 15 + bounce, 6, 18);
    ctx.fillRect(cx + 44, cy + 7 + bounce, 6, 6);
  }
}

function drawCydCanvas(canvas, surface, nowMs) {
  const ctx = canvas?.getContext("2d");
  if (!ctx || !surface) return;
  const W = canvas.width;
  const H = canvas.height;
  const accent = ACCENT_HEX[surface.accent] || ACCENT_HEX.cyan;

  ctx.fillStyle = "#060910";
  ctx.fillRect(0, 0, W, H);

  // Header strip
  ctx.fillStyle = "#0e1522";
  ctx.fillRect(0, 0, W, 26);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 25, W, 2);

  ctx.font = "bold 11px ui-monospace, Menlo, monospace";
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillStyle = accent;
  ctx.fillText((surface.title || "32SWARM COMMANDER").slice(0, 22), 10, 13);

  if (surface.badge) {
    ctx.textAlign = "right";
    ctx.fillStyle = "#e2e8f0";
    ctx.fillText(surface.badge.slice(0, 12), W - 10, 13);
  }

  const tiles = Array.isArray(surface.tiles) ? surface.tiles.slice(0, 8) : [];
  if (surface.layout === "overview") {
    const cols = 4;
    const tileW = 70;
    const tileH = 54;
    tiles.forEach((t, i) => {
      const x = 10 + (i % cols) * (tileW + 6);
      const y = 38 + Math.floor(i / cols) * (tileH + 8);
      const c = MOOD_HEX[t.mood] || "#e2e8f0";
      ctx.fillStyle = "#111927";
      ctx.fillRect(x, y, tileW, tileH);
      ctx.strokeStyle = c;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x + 0.5, y + 0.5, tileW - 1, tileH - 1);
      ctx.fillStyle = c;
      ctx.font = "bold 10px ui-monospace, Menlo, monospace";
      ctx.textAlign = "left";
      ctx.fillText(t.slot > 0 ? `#${t.slot}` : "VRT", x + 6, y + 14);
      ctx.fillStyle = "#f1f5f9";
      ctx.fillText((t.label || "").slice(0, 9), x + 6, y + 30);
      ctx.fillStyle = "#94a3b8";
      ctx.font = "9px ui-monospace, Menlo, monospace";
      ctx.fillText((t.mood || "idle").replace("_", " ").slice(0, 9), x + 6, y + 44);
    });
  } else if (surface.layout === "face") {
    drawColorFace(ctx, surface.mood || "idle", W / 2, 76, nowMs, accent);
    ctx.textAlign = "center";
    ctx.fillStyle = "#f8fafc";
    ctx.font = "bold 13px ui-monospace, Menlo, monospace";
    ctx.fillText((surface.headline || "").slice(0, 28), W / 2, 124);
    ctx.fillStyle = "#94a3b8";
    ctx.font = "11px ui-monospace, Menlo, monospace";
    ctx.fillText((surface.subtext || "").slice(0, 34), W / 2, 144);
    if (tiles.length > 0) {
      const stripY = 166;
      const chipW = Math.floor((W - 20 - (Math.min(tiles.length, 6) - 1) * 4) / Math.min(tiles.length, 6));
      tiles.slice(0, 6).forEach((t, i) => {
        const x = 10 + i * (chipW + 4);
        const c = MOOD_HEX[t.mood] || "#e2e8f0";
        ctx.fillStyle = "#111927";
        ctx.fillRect(x, stripY, chipW, 24);
        ctx.fillStyle = c;
        ctx.fillRect(x, stripY, chipW, 3);
        ctx.font = "bold 9px ui-monospace, Menlo, monospace";
        ctx.textAlign = "center";
        ctx.fillText((t.slot > 0 ? `#${t.slot}` : "VRT"), x + chipW / 2, stripY + 15);
      });
    }
  } else {
    ctx.textAlign = "left";
    ctx.fillStyle = accent;
    ctx.font = "bold 15px ui-monospace, Menlo, monospace";
    ctx.fillText((surface.headline || "").slice(0, 26), 14, 54);
    ctx.fillStyle = "#cbd5e1";
    ctx.font = "11px ui-monospace, Menlo, monospace";
    ctx.fillText((surface.subtext || "").slice(0, 34), 14, 78);
    ctx.fillStyle = "#94a3b8";
    ctx.font = "11px ui-monospace, Menlo, monospace";
    const body = String(surface.body || "");
    ctx.fillText(body.slice(0, 38), 14, 106);
    if (body.length > 38) ctx.fillText(body.slice(38, 76), 14, 124);

    if (typeof surface.progress === "number" && surface.progress >= 0) {
      ctx.fillStyle = "#162033";
      ctx.fillRect(14, 144, W - 28, 12);
      ctx.fillStyle = accent;
      ctx.fillRect(14, 144, Math.round(((W - 28) * Math.min(100, surface.progress)) / 100), 12);
    }
  }

  // Footer button bar preview
  const buttons = Array.isArray(surface.buttons) ? surface.buttons.slice(0, 4) : [];
  if (buttons.length > 0) {
    const gap = 6;
    const bw = Math.floor((W - 20 - (buttons.length - 1) * gap) / buttons.length);
    buttons.forEach((b, i) => {
      const x = 10 + i * (bw + gap);
      const y = H - 36;
      const pal = b.disabled ? BTN_PALETTE.disabled : BTN_PALETTE[b.style] || BTN_PALETTE.secondary;
      ctx.fillStyle = pal.fill;
      ctx.fillRect(x, y, bw, 26);
      ctx.strokeStyle = pal.stroke;
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, bw - 1, 25);
      ctx.fillStyle = pal.text;
      ctx.font = "bold 10px ui-monospace, Menlo, monospace";
      ctx.textAlign = "center";
      ctx.fillText((b.label || "").slice(0, 10), x + bw / 2, y + 13);
    });
  }
}

function scrollIntoViewAsync(element, options, scroller = window) {
  const result = element.scrollIntoView(options);
  if (result instanceof Promise) return result;
  return new Promise((resolve) => {
    let timeoutId;
    const finish = () => {
      clearTimeout(timeoutId);
      scroller.removeEventListener("scrollend", finish);
      scroller.removeEventListener("scroll", onScroll);
      resolve();
    };
    const onScroll = () => {
      clearTimeout(timeoutId);
      timeoutId = setTimeout(finish, 100);
    };
    scroller.addEventListener("scrollend", finish, { once: true });
    scroller.addEventListener("scroll", onScroll, { passive: true });
    timeoutId = setTimeout(finish, 100);
  });
}

export function initCydPanel() {
  const statusBadge = document.getElementById("cyd-status-badge");
  const rssiMeta = document.getElementById("cyd-rssi-meta");
  const canvas = document.getElementById("cyd-canvas");
  const touchActionsEl = document.getElementById("cyd-touch-actions");
  const commentaryEl = document.getElementById("cyd-commentary");
  const speakForm = document.getElementById("cyd-speak-form");
  const speakInput = document.getElementById("cyd-speak-input");
  const speakBtn = document.getElementById("cyd-speak-btn");
  const chimeBtn = document.getElementById("cyd-chime-btn");
  const voiceBtn = document.getElementById("cyd-voice-btn");
  const chimesBtn = document.getElementById("cyd-chimes-btn");
  const calibrateBtn = document.getElementById("cyd-calibrate-btn");
  const demoBtn = document.getElementById("cyd-demo-a2ui-btn");
  const clearBtn = document.getElementById("cyd-clear-a2ui-btn");
  const wifiHintEl = document.getElementById("cyd-wifi-hint");
  const jumpWifiEl = document.getElementById("cyd-jump-wifi");
  const feedbackEl = document.getElementById("cyd-feedback");

  if (!canvas || !touchActionsEl) return { sync() {}, draw() {} };

  let current = null;
  let renderedButtonsKey = "";
  let wifiScrollId = 0;

  function setFeedback(text, kind = "info") {
    if (!feedbackEl) return;
    if (!text) { feedbackEl.hidden = true; feedbackEl.textContent = ""; return; }
    feedbackEl.hidden = false;
    feedbackEl.classList.toggle("ok", kind === "ok");
    feedbackEl.classList.toggle("err", kind === "err");
    feedbackEl.textContent = text;
  }

  async function postJson(path, body) {
    const res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function sync(cydStatus) {
    if (!cydStatus) return;
    current = cydStatus;
    if (statusBadge) {
      statusBadge.textContent = cydStatus.online
        ? `LIVE · ${(cydStatus.mac || "CYD").slice(-5)}`
        : "STANDBY (OFFLINE)";
      statusBadge.classList.toggle("conductor", Boolean(cydStatus.online));
    }
    if (rssiMeta) {
      const audioTag = cydStatus.muted ? "Muted" : `Audio #${cydStatus.audioId || 0}`;
      rssiMeta.textContent = cydStatus.online
        ? `${cydStatus.rssi} dBm · ${cydStatus.view.toUpperCase()} · ${audioTag}`
        : `Preview Ready · ${audioTag}`;
    }
    if (voiceBtn) {
      voiceBtn.textContent = cydStatus.voiceEnabled ? "Voice: On" : "Voice: Off";
      voiceBtn.setAttribute("aria-pressed", String(Boolean(cydStatus.voiceEnabled)));
    }
    if (chimesBtn) {
      chimesBtn.textContent = cydStatus.chimesEnabled ? "Chimes: On" : "Chimes: Off";
      chimesBtn.setAttribute("aria-pressed", String(Boolean(cydStatus.chimesEnabled)));
    }
    if (wifiHintEl) {
      wifiHintEl.hidden = Boolean(cydStatus.online);
    }

    const surf = cydStatus.activeSurface;
    const btns = Array.isArray(surf?.buttons) ? surf.buttons : [];
    const btnKey = `${surf?.surfaceId || ""}:${btns.map((b) => `${b.id}:${b.label}:${b.style}:${b.disabled ? "1" : "0"}`).join("|")}`;
    if (btnKey !== renderedButtonsKey) {
      renderedButtonsKey = btnKey;
      const frag = document.createDocumentFragment();
      for (const b of btns) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.disabled = Boolean(b.disabled);
        btn.className = !b.disabled && (b.style === "primary" || b.style === "success") ? "btn btn-primary btn-sm" : "btn btn-sm";
        btn.dataset.cydAction = b.id;
        btn.textContent = b.label;
        btn.addEventListener("click", () => {
          if (btn.disabled) return;
          void postJson("/api/cyd/action", { surfaceId: surf.surfaceId, actionId: b.id })
            .then(() => setFeedback(`Tapped "${b.label}" on ${surf.surfaceId}`, "ok"))
            .catch((e) => setFeedback(e.message, "err"));
        });
        frag.appendChild(btn);
      }
      touchActionsEl.replaceChildren(frag);
    }

    if (commentaryEl) {
      const items = Array.isArray(cydStatus.commentary) ? cydStatus.commentary.slice(0, 4) : [];
      const frag = document.createDocumentFragment();
      if (items.length === 0) {
        const li = document.createElement("li");
        li.className = "mono-meta";
        li.textContent = "Commander is monitoring all Swarm Faces and hooks…";
        frag.appendChild(li);
      } else {
        for (const item of items) {
          const li = document.createElement("li");
          li.className = "mono-meta";
          li.textContent = item.text;
          frag.appendChild(li);
        }
      }
      commentaryEl.replaceChildren(frag);
    }
  }

  speakForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = (speakInput?.value || "").trim();
    if (speakBtn) speakBtn.disabled = true;
    void postJson("/api/cyd/speak", text ? { text, chime: "chime" } : { chime: "chime" })
      .then((d) => {
        if (speakInput) speakInput.value = "";
        const online = d.online ?? Boolean(current?.online);
        const msg = online
          ? `Playing speech #${d.audioId || 0} on CYD speaker (${d.audioLen || 0} B PCM)`
          : `Queued speech #${d.audioId || 0} (${d.audioLen || 0} B PCM) — CYD is offline on Wi-Fi; push Wi-Fi credentials in Wi-Fi & Tailscale Admin below so it plays aloud.`;
        setFeedback(msg, "ok");
      })
      .catch((err) => setFeedback(err.message, "err"))
      .finally(() => { if (speakBtn) speakBtn.disabled = false; });
  });

  chimeBtn?.addEventListener("click", () => {
    void postJson("/api/cyd/speak", { chime: "done" })
      .then((d) => {
        const online = d.online ?? Boolean(current?.online);
        const msg = online
          ? "Sent test chime to CYD speaker"
          : "Queued test chime — CYD is offline on Wi-Fi; push Wi-Fi credentials in Wi-Fi & Tailscale Admin below to hear it on the speaker.";
        setFeedback(msg, "ok");
      })
      .catch((err) => setFeedback(err.message, "err"));
  });

  jumpWifiEl?.addEventListener("click", async (e) => {
    const netPanel = document.getElementById("network-panel");
    if (!netPanel) return;
    e.preventDefault();
    const scrollId = ++wifiScrollId;
    await scrollIntoViewAsync(netPanel, { behavior: "smooth", block: "start" });
    if (scrollId !== wifiScrollId) return;
    const netHeading = netPanel.querySelector("h2");
    if (netHeading instanceof HTMLElement) netHeading.focus({ preventScroll: true });
  });

  voiceBtn?.addEventListener("click", () => {
    void postJson("/api/cyd/settings", { voiceEnabled: !(current?.voiceEnabled ?? true) });
  });

  chimesBtn?.addEventListener("click", () => {
    void postJson("/api/cyd/settings", { chimesEnabled: !(current?.chimesEnabled ?? true) });
  });

  calibrateBtn?.addEventListener("click", () => {
    calibrateBtn.disabled = true;
    void postJson("/api/cyd/calibrate", {})
      .then((d) => {
        const online = d.online ?? Boolean(current?.online);
        setFeedback(
          online
            ? "Touch calibration started on CYD — tap the 4 corner crosshairs!"
            : "Calibration queued — connect CYD Wi-Fi first",
          "ok",
        );
      })
      .catch((err) => setFeedback(err.message, "err"))
      .finally(() => { calibrateBtn.disabled = false; });
  });

  demoBtn?.addEventListener("click", () => {
    void postJson("/api/cyd/a2ui", {
      surfaceId: "hud_a2ui_demo",
      layout: "card",
      accent: "cyan",
      title: "A2UI DEMO",
      badge: "v1.0",
      headline: "CYD Commander Ready",
      subtext: "Declarative A2UI surface live",
      body: "Tap any touch action below or from the CYD 2.8\" screen.",
      progress: 82,
      chime: "done",
      buttons: [
        { id: "ship", label: "Ship", style: "success" },
        { id: "dry_run", label: "Dry Run", style: "secondary" },
        { id: "dismiss", label: "Dismiss", style: "ghost" },
      ],
    })
      .then(() => setFeedback("Pushed A2UI demo surface to CYD", "ok"))
      .catch((err) => setFeedback(err.message, "err"));
  });

  clearBtn?.addEventListener("click", () => {
    void postJson("/api/cyd/a2ui", { clear: true })
      .then(() => setFeedback("Cleared custom A2UI override", "ok"))
      .catch((err) => setFeedback(err.message, "err"));
  });

  return {
    sync,
    draw(nowMs) {
      if (current?.activeSurface) drawCydCanvas(canvas, current.activeSurface, nowMs);
    },
  };
}
