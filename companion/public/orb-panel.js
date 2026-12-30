/**
 * 32Swarm Orb 1.75" Round AMOLED Companion HUD console bay.
 * Strictly uses .textContent / DOM APIs (zero innerHTML).
 */

import { drawOrbCanvas, hitTestOrbCanvas } from "./orb-canvas-renderer.js";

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

export function initOrbPanel() {
  const statusBadge = document.getElementById("orb-status-badge");
  const batteryPill = document.getElementById("orb-battery-pill");
  const linkPill = document.getElementById("orb-link-pill");
  const powerPill = document.getElementById("orb-power-pill");
  const canvas = document.getElementById("orb-canvas");
  const touchActionsEl = document.getElementById("orb-touch-actions");
  const commentaryEl = document.getElementById("orb-commentary");
  const viewRow = document.getElementById("orb-view-row");
  const speakForm = document.getElementById("orb-speak-form");
  const speakInput = document.getElementById("orb-speak-input");
  const speakBtn = document.getElementById("orb-speak-btn");
  const briefBtn = document.getElementById("orb-brief-btn");
  const chimeBtn = document.getElementById("orb-chime-btn");
  const clearBtn = document.getElementById("orb-clear-a2ui-btn");
  const brightSlider = document.getElementById("orb-brightness-slider");
  const brightValEl = document.getElementById("orb-brightness-val");
  const presetRow = document.getElementById("orb-preset-row");
  const targetBothEl = document.getElementById("orb-target-both");
  const themeRow = document.getElementById("orb-theme-row");
  const healthMeta = document.getElementById("orb-health-meta");
  const feedbackEl = document.getElementById("orb-feedback");

  if (!canvas || !touchActionsEl) return { sync() {}, draw() {} };

  let current = null;
  let renderedButtonsKey = "";
  let sliderDragging = false;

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

  function syncSliderVisuals(val) {
    if (!brightSlider) return;
    const clamped = Math.max(25, Math.min(100, Math.round(Number(val) || 85)));
    brightSlider.value = String(clamped);
    brightSlider.setAttribute("aria-valuetext", `${clamped}% brightness`);
    brightSlider.style.setProperty("--attr-min", brightSlider.min || "25");
    brightSlider.style.setProperty("--attr-max", brightSlider.max || "100");
    brightSlider.style.setProperty("--control-value", String(clamped));
    if (brightValEl) brightValEl.textContent = `${clamped}%`;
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

  function sync(orbStatus) {
    if (!orbStatus) return;
    current = orbStatus;

    if (statusBadge) {
      statusBadge.textContent = orbStatus.online
        ? `LIVE · ${(orbStatus.mac || "ORB").slice(-5)}`
        : "STANDBY (OFFLINE)";
      statusBadge.classList.toggle("conductor", Boolean(orbStatus.online));
    }
    if (batteryPill) {
      const b = orbStatus.battery || { pct: 0, charging: false, usb: false };
      if (b.pct > 0) {
        batteryPill.textContent = `${b.pct}%${b.charging ? " · CHG" : b.usb ? " · USB" : ""}`;
      } else {
        batteryPill.textContent = b.usb ? "USB" : "BAT --";
      }
      batteryPill.classList.toggle("warn", b.pct > 0 && b.pct <= 15 && !b.usb);
    }
    if (linkPill) {
      linkPill.textContent = orbStatus.online ? `WIFI LIVE · ${orbStatus.rssi} dBm` : "ESP-NOW";
      linkPill.classList.toggle("live", Boolean(orbStatus.online));
    }
    if (powerPill) {
      powerPill.textContent = String(orbStatus.powerState || "ACTIVE").toUpperCase();
    }

    if (viewRow) {
      const activeView = orbStatus.view || "orb";
      for (const btn of viewRow.querySelectorAll("[data-orb-view]")) {
        const match = btn.dataset.orbView === activeView;
        btn.setAttribute("aria-pressed", String(match));
        btn.classList.toggle("btn-primary", match);
        btn.classList.toggle("btn-ghost", !match);
      }
    }
    if (themeRow) {
      const activeTheme = orbStatus.theme || "console";
      for (const btn of themeRow.querySelectorAll("[data-orb-theme]")) {
        const match = btn.dataset.orbTheme === activeTheme;
        btn.setAttribute("aria-pressed", String(match));
        btn.classList.toggle("btn-primary", match);
        btn.classList.toggle("btn-ghost", !match);
      }
    }
    if (!sliderDragging && typeof orbStatus.brightness === "number") {
      syncSliderVisuals(orbStatus.brightness);
    }

    if (healthMeta) {
      const d = orbStatus.diagnostics;
      const hasHealth = Boolean(d && (d.bootCount > 0 || d.freeHeap > 0 || d.psramFree > 0));
      healthMeta.hidden = !hasHealth;
      if (hasHealth) {
        const rst = (d.resetReason || "").trim();
        const heapKb = Math.round((d.freeHeap || 0) / 1024);
        const psramMb = ((d.psramFree || 0) / (1024 * 1024)).toFixed(1);
        const reboots = Number(d.rebootsObserved) || 0;
        healthMeta.textContent =
          `Up ${formatUptime(d.uptimeSec)} · Boot #${d.bootCount}${rst ? ` (${rst})` : ""} · Heap ${heapKb}KB · PSRAM ${psramMb}MB · Reboots: ${reboots}`;
        healthMeta.classList.toggle("warn", reboots > 0 || CRASH_RESET_REASONS.has(rst.toUpperCase()));
      } else {
        healthMeta.textContent = "";
        healthMeta.classList.remove("warn");
      }
    }

    const surf = orbStatus.activeSurface;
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
        btn.dataset.orbAction = b.id;
        btn.textContent = b.label;
        btn.addEventListener("click", () => {
          if (btn.disabled) return;
          void postJson("/api/orb/action", { surfaceId: surf.surfaceId, actionId: b.id })
            .then(() => setFeedback(`Orb tapped "${b.label}"`, "ok"))
            .catch((e) => setFeedback(e.message, "err"));
        });
        frag.appendChild(btn);
      }
      touchActionsEl.replaceChildren(frag);
    }

    if (commentaryEl) {
      const items = Array.isArray(orbStatus.commentary) ? orbStatus.commentary.slice(0, 3) : [];
      const frag = document.createDocumentFragment();
      if (items.length === 0) {
        const li = document.createElement("li");
        li.className = "mono-meta";
        li.textContent = "Pocket Orb is ready for live telemetry, chimes & A2UI cards…";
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
    if (!current) return;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const cx = ((ev.clientX - rect.left) / rect.width) * canvas.width;
    const cy = ((ev.clientY - rect.top) / rect.height) * canvas.height;
    const hit = hitTestOrbCanvas(current, cx, cy);
    if (!hit) return;
    void postJson("/api/orb/action", {
      surfaceId: current.activeSurface?.surfaceId || "orb_core",
      actionId: hit.actionId,
      ...(hit.payload ? { payload: hit.payload } : {}),
    })
      .then(() => setFeedback(`Orb preview tapped ${hit.actionId}`, "ok"))
      .catch((err) => setFeedback(err.message, "err"));
  });

  viewRow?.addEventListener("click", (e) => {
    const btn = e.target instanceof Element ? e.target.closest("[data-orb-view]") : null;
    if (!(btn instanceof HTMLElement) || !btn.dataset.orbView) return;
    void postJson("/api/orb/settings", { view: btn.dataset.orbView })
      .then(() => setFeedback(`Switched Orb view to ${btn.dataset.orbView}`, "ok"))
      .catch((err) => setFeedback(err.message, "err"));
  });

  themeRow?.addEventListener("click", (e) => {
    const btn = e.target instanceof Element ? e.target.closest("[data-orb-theme]") : null;
    if (!(btn instanceof HTMLElement) || !btn.dataset.orbTheme) return;
    void postJson("/api/orb/settings", { theme: btn.dataset.orbTheme })
      .then(() => setFeedback(`Switched Orb theme to ${btn.dataset.orbTheme}`, "ok"))
      .catch((err) => setFeedback(err.message, "err"));
  });

  briefBtn?.addEventListener("click", () => {
    void postJson("/api/orb/speak", {})
      .then((d) => setFeedback(`Queued Orb briefing #${d.audioId || 0}`, "ok"))
      .catch((err) => setFeedback(err.message, "err"));
  });

  chimeBtn?.addEventListener("click", () => {
    void postJson("/api/orb/speak", { chime: "done" })
      .then(() => setFeedback("Sent test chime to Swarm Orb", "ok"))
      .catch((err) => setFeedback(err.message, "err"));
  });

  clearBtn?.addEventListener("click", () => {
    const target = targetBothEl?.checked ? "all" : "orb";
    void postJson("/api/orb/a2ui", { clear: true, target })
      .then(() => setFeedback(target === "all" ? "Cleared A2UI override on CYD + Orb" : "Cleared Orb A2UI override", "ok"))
      .catch((err) => setFeedback(err.message, "err"));
  });

  speakForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = (speakInput?.value || "").trim();
    if (speakBtn) speakBtn.disabled = true;
    void postJson("/api/orb/speak", text ? { text, chime: "chime" } : {})
      .then((d) => {
        if (speakInput) speakInput.value = "";
        setFeedback(`Queued Orb speech #${d.audioId || 0} (${d.audioLen || 0} B PCM)`, "ok");
      })
      .catch((err) => setFeedback(err.message, "err"))
      .finally(() => { if (speakBtn) speakBtn.disabled = false; });
  });

  presetRow?.addEventListener("click", (e) => {
    const btn = e.target instanceof Element ? e.target.closest("[data-orb-preset]") : null;
    if (!(btn instanceof HTMLElement) || !btn.dataset.orbPreset) return;
    const target = targetBothEl?.checked ? "all" : "orb";
    const presetId = btn.dataset.orbPreset;
    void postJson("/api/orb/preset", { presetId, target })
      .then(() => setFeedback(`Pushed "${btn.textContent?.trim() || presetId}" to ${target === "all" ? "CYD + Orb" : "Orb"}`, "ok"))
      .catch((err) => setFeedback(err.message, "err"));
  });

  if (brightSlider) {
    syncSliderVisuals(brightSlider.value || 85);
    brightSlider.addEventListener("pointerdown", () => { sliderDragging = true; });
    brightSlider.addEventListener("input", () => { syncSliderVisuals(brightSlider.value); });
    brightSlider.addEventListener("change", () => {
      sliderDragging = false;
      const brightness = Number.parseInt(brightSlider.value, 10) || 85;
      void postJson("/api/orb/settings", { brightness })
        .then(() => setFeedback(`Orb brightness set to ${brightness}%`, "ok"))
        .catch((err) => setFeedback(err.message, "err"));
    });
  }

  return {
    sync,
    draw(nowMs) {
      if (current) drawOrbCanvas(canvas, current, nowMs);
    },
  };
}
