/**
 * Local-only One-Click USB Firmware Flasher bay controller.
 * All dynamic content rendered strictly via .textContent / DOM APIs (zero innerHTML).
 */

const PHASE_LABELS = {
  idle: "Ready",
  building: "Building firmware",
  connecting: "Connecting to USB board",
  writing: "Writing flash",
  verifying: "Verifying & resetting",
  done: "Flash complete",
  error: "Flash failed",
};

export function initFlashPanel() {
  const pioBadgeEl = document.getElementById("flash-pio-badge");
  const refreshBtn = document.getElementById("flash-refresh-btn");
  const newListEl = document.getElementById("flash-new-list");
  const formEl = document.getElementById("flash-form");
  const portSelect = document.getElementById("flash-port-select");
  const envSelect = document.getElementById("flash-env-select");
  const startBtn = document.getElementById("flash-start-btn");
  const progressWrap = document.getElementById("flash-progress-wrap");
  const phaseTextEl = document.getElementById("flash-phase-text");
  const pctTextEl = document.getElementById("flash-pct-text");
  const progressTrackEl = document.getElementById("flash-progress-track");
  const progressBarEl = document.getElementById("flash-progress-bar");
  const logEl = document.getElementById("flash-log");
  const feedbackEl = document.getElementById("flash-feedback");

  if (!formEl || !portSelect || !envSelect || !startBtn) return;

  let pioAvailable = false;
  let currentUsbBoards = [];
  let currentJob = null;
  let pollTimer = null;
  let wasRunning = false;

  function showFeedback(text, kind = "info") {
    if (!feedbackEl) return;
    if (!text) {
      feedbackEl.hidden = true;
      feedbackEl.textContent = "";
      return;
    }
    feedbackEl.hidden = false;
    feedbackEl.classList.toggle("err", kind === "err");
    feedbackEl.classList.toggle("ok", kind === "ok");
    feedbackEl.textContent = text;
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(() => {
      void fetchFlashStatus();
    }, 500);
  }

  function shortUsbName(path) {
    return String(path || "").replace(/^\/dev\/(?:cu|tty)\./, "");
  }

  function updateControlsEnabled() {
    const running = currentJob?.status === "running";
    const hasSelected = Boolean(portSelect.value);
    startBtn.disabled = running || !pioAvailable || !hasSelected;
    startBtn.textContent = running ? "Flashing…" : "Flash Firmware";
    if (newListEl) {
      newListEl.querySelectorAll('[data-action="quick-flash-c3"]').forEach((btn) => {
        btn.disabled = running || !pioAvailable;
      });
    }
  }

  function renderNewBoardsBanner(usbBoards) {
    if (!newListEl) return;
    const newBoards = usbBoards.filter((b) => b.boardKind === "usb" && !b.isConductor);
    if (newBoards.length === 0) {
      newListEl.hidden = true;
      newListEl.replaceChildren();
      return;
    }

    const frag = document.createDocumentFragment();
    for (const board of newBoards) {
      const row = document.createElement("div");
      row.className = "flash-new-row";
      row.title = board.path;

      const info = document.createElement("div");
      info.className = "flash-new-info";

      const badge = document.createElement("span");
      badge.className = "new-board-badge";
      badge.textContent = "NEW BOARD";

      const title = document.createElement("span");
      title.className = "flash-new-title";
      const macTail = board.mac ? ` · ${board.mac.slice(-5)}` : "";
      title.textContent = `${board.displayName || shortUsbName(board.path)}${macTail}`;

      const sub = document.createElement("span");
      sub.className = "mono-meta";
      sub.textContent = shortUsbName(board.path);

      info.append(badge, title, sub);

      const quickBtn = document.createElement("button");
      quickBtn.type = "button";
      quickBtn.className = "btn btn-primary btn-sm";
      quickBtn.dataset.action = "quick-flash-c3";
      quickBtn.textContent = "Flash as Swarm Face (C3)";
      quickBtn.addEventListener("click", () => {
        portSelect.value = board.path;
        envSelect.value = "esp32c3_oled";
        void startFlash(board.path, "esp32c3_oled");
      });

      row.append(info, quickBtn);
      frag.appendChild(row);
    }

    newListEl.hidden = false;
    newListEl.replaceChildren(frag);
  }

  function renderPortOptions(usbBoards) {
    const prevValue = portSelect.value;
    const frag = document.createDocumentFragment();

    if (!Array.isArray(usbBoards) || usbBoards.length === 0) {
      const emptyOpt = document.createElement("option");
      emptyOpt.value = "";
      emptyOpt.disabled = true;
      emptyOpt.selected = true;
      emptyOpt.textContent = "No Espressif USB boards detected";
      frag.appendChild(emptyOpt);
      portSelect.replaceChildren(frag);
      return;
    }

    const firstNew = usbBoards.find((b) => b.boardKind === "usb" && !b.isConductor);
    const firstFlashable = firstNew || usbBoards.find((b) => !b.isConductor);

    for (const board of usbBoards) {
      const opt = document.createElement("option");
      opt.value = board.path;
      const shortName = shortUsbName(board.path);
      const baseLabel = board.displayName || `USB Board (${shortName})`;
      if (board.isConductor) {
        opt.disabled = true;
        opt.textContent = `${baseLabel} (Active Conductor — disabled)`;
      } else if (board.boardKind === "usb") {
        const macTail = board.mac ? ` · ${board.mac.slice(-5)}` : "";
        opt.textContent = `NEW · ${baseLabel}${macTail}`;
      } else {
        opt.textContent = `${baseLabel} (${shortName})`;
      }
      frag.appendChild(opt);
    }

    portSelect.replaceChildren(frag);

    const canKeepPrev =
      prevValue && usbBoards.some((b) => b.path === prevValue && !b.isConductor);
    if (canKeepPrev) {
      portSelect.value = prevValue;
    } else if (firstFlashable) {
      portSelect.value = firstFlashable.path;
    } else {
      portSelect.value = "";
    }
  }

  function applyFlashStatus(data) {
    pioAvailable = Boolean(data.pioAvailable);
    if (pioBadgeEl) {
      pioBadgeEl.textContent = pioAvailable ? "pio ready" : "pio missing";
      pioBadgeEl.classList.toggle("conductor", pioAvailable);
    }

    if (Array.isArray(data.targets) && data.targets.length > 0 && envSelect.options.length === 0) {
      const frag = document.createDocumentFragment();
      for (const t of data.targets) {
        const opt = document.createElement("option");
        opt.value = t.env;
        opt.textContent = t.label;
        frag.appendChild(opt);
      }
      envSelect.replaceChildren(frag);
    }

    const job = data.job;
    currentJob = job;

    if (!job || job.status === "idle") {
      if (progressWrap) progressWrap.hidden = true;
      stopPolling();
      wasRunning = false;
      updateControlsEnabled();
      return;
    }

    if (progressWrap) progressWrap.hidden = false;
    const pct = Math.max(0, Math.min(100, Number(job.progressPct) || 0));
    const phaseLabel = PHASE_LABELS[job.phase] || job.phase;
    if (phaseTextEl) {
      phaseTextEl.textContent = `${phaseLabel} · ${job.env} → ${job.displayName || shortUsbName(job.port)}`;
    }
    if (pctTextEl) pctTextEl.textContent = `${pct}%`;
    if (progressTrackEl) progressTrackEl.setAttribute("aria-valuenow", String(pct));
    if (progressBarEl) {
      progressBarEl.style.width = `${pct}%`;
      progressBarEl.classList.toggle("ok", job.status === "succeeded");
      progressBarEl.classList.toggle("err", job.status === "failed");
    }
    if (logEl) {
      logEl.textContent = Array.isArray(job.logs) ? job.logs.join("\n") : "";
      logEl.scrollTop = logEl.scrollHeight;
    }

    if (job.status === "running") {
      wasRunning = true;
      showFeedback("");
      startPolling();
    } else {
      stopPolling();
      if (job.status === "succeeded") {
        showFeedback(
          "Flashed! New Swarm Face is booting and will join Active Swarm Nodes shortly.",
          "ok",
        );
        if (wasRunning) {
          wasRunning = false;
          void refreshUsbBoards();
        }
      } else if (job.status === "failed") {
        wasRunning = false;
        showFeedback(job.error || "Firmware flash failed.", "err");
      }
    }

    updateControlsEnabled();
  }

  async function fetchFlashStatus() {
    try {
      const res = await fetch("/api/flash/status");
      if (!res.ok) return;
      applyFlashStatus(await res.json());
    } catch {
      // Ignore transient poll errors
    }
  }

  async function refreshUsbBoards() {
    try {
      const res = await fetch("/api/network/status");
      if (!res.ok) return;
      const data = await res.json();
      currentUsbBoards = Array.isArray(data.usbBoards) ? data.usbBoards : [];
      renderNewBoardsBanner(currentUsbBoards);
      renderPortOptions(currentUsbBoards);
      updateControlsEnabled();
    } catch {
      // Ignore network errors
    }
  }

  async function startFlash(port, env) {
    if (!port || !env) {
      showFeedback("Select a flashable USB board first.", "err");
      return;
    }
    showFeedback("");
    try {
      const res = await fetch("/api/flash/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ port, env }),
      });
      const data = await res.json();
      if (!res.ok) {
        showFeedback(data.error || `Flash failed (HTTP ${res.status})`, "err");
        return;
      }
      wasRunning = true;
      applyFlashStatus({ pioAvailable: true, job: data.job });
      startPolling();
    } catch (err) {
      showFeedback(err instanceof Error ? err.message : "Failed to start flash", "err");
    }
  }

  formEl.addEventListener("submit", (e) => {
    e.preventDefault();
    void startFlash(portSelect.value, envSelect.value);
  });

  refreshBtn?.addEventListener("click", () => {
    void refreshUsbBoards();
    void fetchFlashStatus();
  });

  void Promise.all([refreshUsbBoards(), fetchFlashStatus()]);
  return { refresh: () => Promise.all([refreshUsbBoards(), fetchFlashStatus()]) };
}
