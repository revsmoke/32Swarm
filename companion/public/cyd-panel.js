/**
 * CYD 2.8" Mobile AI Commander (A2UI v0.9 + Audio) HUD console bay.
 * Strictly uses .textContent / DOM APIs (zero innerHTML).
 */

import { drawCydCanvas, hitTestCydCanvas } from "./cyd-canvas-renderer.js";

const CRASH_RESET_REASONS = new Set(["BROWNOUT", "PANIC", "TASK_WDT", "INT_WDT", "WDT"]);

function formatUptime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h${String(m).padStart(2, "0")}m`;
  if (m > 0) return `${m}m${String(rem).padStart(2, "0")}s`;
  return `${rem}s`;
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
  const presetRow = document.getElementById("cyd-preset-row");
  const themeRow = document.getElementById("cyd-theme-row");
  const healthMeta = document.getElementById("cyd-health-meta");
  const wifiHintEl = document.getElementById("cyd-wifi-hint");
  const jumpWifiEl = document.getElementById("cyd-jump-wifi");
  const feedbackEl = document.getElementById("cyd-feedback");

  if (!canvas || !touchActionsEl) return { sync() {}, draw() {} };

  let current = null;
  let renderedButtonsKey = "";
  let wifiScrollId = 0;

  function setFeedback(text, kind = "info") {
    if (!feedbackEl) return;
    if (!text) {
      feedbackEl.hidden = true;
      feedbackEl.textContent = "";
      return;
    }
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
      const inboxTag = cydStatus.stackCount > 0 ? ` · INBOX ${cydStatus.stackCount}` : "";
      rssiMeta.textContent = cydStatus.online
        ? `${cydStatus.rssi} dBm · ${cydStatus.view.toUpperCase()} · ${audioTag}${inboxTag}`
        : `Preview Ready · ${audioTag}${inboxTag}`;
    }
    if (themeRow) {
      const activeTheme = cydStatus.theme || "console";
      for (const btn of themeRow.querySelectorAll("[data-cyd-theme]")) {
        const match = btn.dataset.cydTheme === activeTheme;
        btn.setAttribute("aria-pressed", String(match));
        btn.classList.toggle("btn-primary", match);
        btn.classList.toggle("btn-ghost", !match);
      }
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
    if (healthMeta) {
      const d = cydStatus.diagnostics;
      const hasHealth = Boolean(d && (d.bootCount > 0 || d.freeHeap > 0));
      healthMeta.hidden = !hasHealth;
      if (hasHealth) {
        const rst = (d.resetReason || "").trim();
        const bootPart = `Boot #${d.bootCount}${rst ? ` (${rst})` : ""}`;
        const heapKb = Math.round((d.freeHeap || 0) / 1024);
        const minKb = Math.round((d.minFreeHeap || 0) / 1024);
        const stackKb = ((d.stackFree || 0) / 1024).toFixed(1);
        const reboots = Number(d.rebootsObserved) || 0;
        healthMeta.textContent =
          `Up ${formatUptime(d.uptimeSec)} · ${bootPart} · Heap ${heapKb}KB (min ${minKb}KB) · Stack ${stackKb}KB · Reboots: ${reboots}`;
        healthMeta.classList.toggle("warn", reboots > 0 || CRASH_RESET_REASONS.has(rst.toUpperCase()));
      } else {
        healthMeta.textContent = "";
        healthMeta.classList.remove("warn");
      }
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

  canvas.addEventListener("click", (ev) => {
    const surf = current?.activeSurface;
    if (!surf) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const cx = ((ev.clientX - rect.left) / rect.width) * canvas.width;
    const cy = ((ev.clientY - rect.top) / rect.height) * canvas.height;
    const hit = hitTestCydCanvas(surf, cx, cy);
    if (!hit) return;
    void postJson("/api/cyd/action", {
      surfaceId: surf.surfaceId,
      actionId: hit.actionId,
      ...(hit.payload ? { payload: hit.payload } : {}),
    })
      .then(() => setFeedback(`Tapped ${hit.actionId} on preview`, "ok"))
      .catch((err) => setFeedback(err.message, "err"));
  });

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
      title: "DEPLOY GATE",
      badge: "A2UI v0.9",
      headline: "Release v3.0 Ready",
      subtext: "Check pre-flight items & tap Ship",
      metrics: [
        { label: "TESTS", value: "100%", accent: "emerald" },
        { label: "NODES", value: "7 LIVE", accent: "cyan" },
        { label: "RISK", value: "LOW", accent: "lime" },
      ],
      widgets: [
        { id: "qa_ok", kind: "check", label: "QA Sign-Off Verified", value: 1, accent: "emerald" },
        { id: "backup_ok", kind: "check", label: "Snapshot Created", value: 0, accent: "amber" },
      ],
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

  presetRow?.addEventListener("click", (e) => {
    const btn = e.target instanceof Element ? e.target.closest("[data-cyd-preset]") : null;
    if (!(btn instanceof HTMLElement) || !btn.dataset.cydPreset) return;
    const presetId = btn.dataset.cydPreset;
    void postJson("/api/cyd/preset", { presetId })
      .then(() => setFeedback(`Pushed A2UI preset "${btn.textContent?.trim() || presetId}"`, "ok"))
      .catch((err) => setFeedback(err.message, "err"));
  });

  themeRow?.addEventListener("click", (e) => {
    const btn = e.target instanceof Element ? e.target.closest("[data-cyd-theme]") : null;
    if (!(btn instanceof HTMLElement) || !btn.dataset.cydTheme) return;
    const theme = btn.dataset.cydTheme;
    void postJson("/api/cyd/settings", { theme })
      .then(() => setFeedback(`Switched CYD theme to ${theme}`, "ok"))
      .catch((err) => setFeedback(err.message, "err"));
  });

  return {
    sync,
    draw(nowMs) {
      if (current?.activeSurface) drawCydCanvas(canvas, current.activeSurface, nowMs);
    },
  };
}
