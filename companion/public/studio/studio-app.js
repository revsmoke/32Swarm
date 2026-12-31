/**
 * 32Swarm Face Studio main entry module.
 * Zero innerHTML; wires API persistence, Live Preview on Orb, Export/Import, and Bake & Flash.
 */

import { createStudioCanvasController } from "./studio-canvas.js";
import { renderInspector, renderLintPanel, renderPalette, renderScreenList } from "./studio-inspector.js";
import { lintStudioScreen } from "./studio-linter.js";
import { createStudioState } from "./studio-state.js";

const store = createStudioState();

const deviceSelect = document.getElementById("studio-device-select");
const moodSelect = document.getElementById("studio-mood-select");
const themeSelect = document.getElementById("studio-theme-select");
const powerSelect = document.getElementById("studio-power-select");
const zoomSelect = document.getElementById("studio-zoom-select");
const snapSelect = document.getElementById("studio-snap-select");
const undoBtn = document.getElementById("studio-undo-btn");
const redoBtn = document.getElementById("studio-redo-btn");
const previewBtn = document.getElementById("studio-preview-btn");
const previewClearBtn = document.getElementById("studio-preview-clear-btn");
const exportJsonBtn = document.getElementById("studio-export-json-btn");
const exportYamlBtn = document.getElementById("studio-export-yaml-btn");
const importBtn = document.getElementById("studio-import-btn");
const importInput = document.getElementById("studio-import-input");
const helpBtn = document.getElementById("studio-help-btn");
const helpDialog = document.getElementById("studio-help-dialog");
const addScreenBtn = document.getElementById("studio-add-screen-btn");
const dupScreenBtn = document.getElementById("studio-dup-screen-btn");
const delScreenBtn = document.getElementById("studio-del-screen-btn");
const resetBtn = document.getElementById("studio-reset-btn");
const screenListEl = document.getElementById("studio-screen-list");
const paletteEl = document.getElementById("studio-palette");
const elCountEl = document.getElementById("studio-el-count");
const projNameInput = document.getElementById("studio-project-name");
const saveStatusEl = document.getElementById("studio-save-status");
const deviceSpecEl = document.getElementById("studio-device-spec");
const selReadoutEl = document.getElementById("studio-selection-readout");
const bezelEl = document.getElementById("studio-bezel");
const canvas = document.getElementById("studio-canvas");
const bannerEl = document.getElementById("studio-status-banner");
const deleteElBtn = document.getElementById("studio-delete-el-btn");
const inspectorBody = document.getElementById("studio-inspector-body");
const lintBadgeEl = document.getElementById("studio-lint-badge");
const lintListEl = document.getElementById("studio-lint-list");
const bakeSection = document.getElementById("studio-bake-section");
const usbSelect = document.getElementById("studio-usb-select");
const refreshUsbBtn = document.getElementById("studio-refresh-usb-btn");
const bakeBtn = document.getElementById("studio-bake-btn");
const bakeFlashBtn = document.getElementById("studio-bake-flash-btn");
const unbakeBtn = document.getElementById("studio-unbake-btn");
const flashProgWrap = document.getElementById("studio-flash-progress");
const flashPhaseEl = document.getElementById("studio-flash-phase");
const flashPctEl = document.getElementById("studio-flash-pct");
const flashBarEl = document.getElementById("studio-flash-bar");
const liveRegion = document.getElementById("studio-live-region");

let saveTimer = null;
let flashPollTimer = null;
let announceTimer = null;

function announce(msg) {
  if (!liveRegion || !msg) return;
  liveRegion.textContent = msg;
  clearTimeout(announceTimer);
  announceTimer = setTimeout(() => { liveRegion.textContent = ""; }, 1200);
}

function setBanner(text, isErr = false) {
  if (!bannerEl) return;
  if (!text) { bannerEl.hidden = true; bannerEl.textContent = ""; return; }
  bannerEl.hidden = false;
  bannerEl.classList.toggle("err", isErr);
  bannerEl.textContent = text;
}

async function apiJson(path, method = "GET", body = undefined) {
  const res = await fetch(path, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function getCurrentLint() {
  const scr = store.getActiveScreen();
  const prof = store.getProfile();
  return scr && prof ? lintStudioScreen(scr, prof) : [];
}

const canvasCtrl = createStudioCanvasController({
  canvas,
  bezelEl,
  store,
  getLintIssues: getCurrentLint,
  onAnnounce: announce,
});

function scheduleAutoSave() {
  if (!store.state.dirty || !store.state.project) return;
  if (saveStatusEl) saveStatusEl.textContent = "Saving…";
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    if (!store.state.project) return;
    try {
      await apiJson(`/api/studio/project/${encodeURIComponent(store.state.deviceId)}`, "PUT", store.state.project);
      store.state.dirty = false;
      if (saveStatusEl) saveStatusEl.textContent = "Saved";
    } catch (err) {
      if (saveStatusEl) saveStatusEl.textContent = `Save failed: ${err.message}`;
    }
  }, 350);
}

function renderAll(reason) {
  const prof = store.getProfile();
  const proj = store.state.project;
  const scr = store.getActiveScreen();
  if (!prof || !proj || !scr) return;

  if (deviceSelect) deviceSelect.value = prof.deviceId;
  if (moodSelect) moodSelect.value = proj.previewMood;
  if (themeSelect) themeSelect.value = proj.previewTheme;
  if (powerSelect) powerSelect.value = proj.previewPower;
  if (projNameInput && document.activeElement !== projNameInput) projNameInput.value = proj.name;
  if (elCountEl) elCountEl.textContent = `${scr.elements.length}/16`;
  if (deviceSpecEl) deviceSpecEl.textContent = `${prof.width}×${prof.height} · ${prof.ppi} PPI · ${prof.pxPerMm} px/mm`;
  if (undoBtn) undoBtn.disabled = store.state.undoStack.length === 0;
  if (redoBtn) redoBtn.disabled = store.state.redoStack.length === 0;
  if (delScreenBtn) delScreenBtn.disabled = proj.screens.length <= 1;
  if (previewBtn) previewBtn.disabled = !prof.supportsLivePreview;
  if (previewClearBtn) previewClearBtn.hidden = !prof.supportsLivePreview || store.state.previewRev <= 0;
  if (bakeSection) bakeSection.hidden = !prof.supportsBake;

  const sel = store.getSelectedElement();
  if (selReadoutEl) {
    selReadoutEl.textContent = sel
      ? `${sel.id} (${sel.x}, ${sel.y}) · ${sel.w}×${sel.h}px (${(sel.w / prof.pxPerMm).toFixed(1)}×${(sel.h / prof.pxPerMm).toFixed(1)}mm)`
      : "Select an element to edit";
  }

  const issues = getCurrentLint();
  renderScreenList(screenListEl, store);
  if (reason === "load" || reason === "profiles") renderPalette(paletteEl, store, announce);
  if (reason !== "drag") renderInspector(inspectorBody, deleteElBtn, store, announce);
  renderLintPanel(lintListEl, lintBadgeEl, issues, store);
  canvasCtrl.render();
  if (store.state.dirty && reason !== "drag") scheduleAutoSave();
}

store.subscribe((_s, reason) => renderAll(reason));

async function loadDeviceProject(deviceId) {
  const data = await apiJson(`/api/studio/project/${encodeURIComponent(deviceId)}`);
  store.loadProject(data.project, data.preview?.studioRev || 0);
  setBanner("");
}

async function refreshUsbPorts() {
  if (!usbSelect) return;
  try {
    const net = await apiJson("/api/network/status");
    const boards = Array.isArray(net.usbBoards) ? net.usbBoards : [];
    const frag = document.createDocumentFragment();
    if (boards.length === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "No USB boards detected";
      frag.appendChild(opt);
    } else {
      let picked = "";
      for (const b of boards) {
        const opt = document.createElement("option");
        opt.value = b.path;
        opt.textContent = `${b.displayName || b.path} (${b.path.replace(/^\/dev\/cu\./, "")})`;
        if (!picked && b.boardKind === "orb") picked = b.path;
        frag.appendChild(opt);
      }
      usbSelect.replaceChildren(frag);
      if (picked) usbSelect.value = picked;
      return;
    }
    usbSelect.replaceChildren(frag);
  } catch { /* ignore */ }
}

function pollFlashProgress() {
  clearInterval(flashPollTimer);
  flashPollTimer = setInterval(async () => {
    try {
      const st = await apiJson("/api/flash/status");
      const job = st.job;
      if (!job) return;
      if (flashProgWrap) flashProgWrap.hidden = false;
      if (flashPhaseEl) flashPhaseEl.textContent = `${job.phase} · ${job.displayName || job.port}`;
      if (flashPctEl) flashPctEl.textContent = `${job.progressPct || 0}%`;
      if (flashBarEl) flashBarEl.style.width = `${job.progressPct || 0}%`;
      if (job.status === "succeeded" || job.status === "failed") {
        clearInterval(flashPollTimer);
        setBanner(job.status === "succeeded" ? "Baked & flashed Swarm Orb firmware!" : `Flash failed: ${job.error}`, job.status !== "succeeded");
      }
    } catch { clearInterval(flashPollTimer); }
  }, 450);
}

// Declarative <dialog> fallback for browsers without Invoker Commands (`commandForElement`)
if (helpDialog && !("commandForElement" in HTMLButtonElement.prototype)) {
  helpBtn?.addEventListener("click", () => { if (!helpDialog.open) helpDialog.showModal(); });
  helpDialog.querySelector('[command="close"]')?.addEventListener("click", () => helpDialog.close());
}

deviceSelect?.addEventListener("change", () => void loadDeviceProject(deviceSelect.value).catch((e) => setBanner(e.message, true)));
moodSelect?.addEventListener("change", () => store.mutateProject((p) => { p.previewMood = moodSelect.value; }, { recordUndo: false }));
themeSelect?.addEventListener("change", () => store.mutateProject((p) => { p.previewTheme = themeSelect.value; }, { recordUndo: false }));
powerSelect?.addEventListener("change", () => store.mutateProject((p) => { p.previewPower = powerSelect.value; }, { recordUndo: false }));
zoomSelect?.addEventListener("change", () => { store.state.zoom = zoomSelect.value; store.emit("zoom"); });
snapSelect?.addEventListener("change", () => { store.state.snapGrid = Number(snapSelect.value) || 0; store.emit("snap"); });
projNameInput?.addEventListener("change", () => store.mutateProject((p) => { p.name = projNameInput.value.trim() || p.name; }));
undoBtn?.addEventListener("click", () => { if (store.undo()) announce("Undid change"); });
redoBtn?.addEventListener("click", () => { if (store.redo()) announce("Redid change"); });
addScreenBtn?.addEventListener("click", () => store.addScreen());
dupScreenBtn?.addEventListener("click", () => store.duplicateScreen());
delScreenBtn?.addEventListener("click", () => store.deleteScreen());
deleteElBtn?.addEventListener("click", () => store.deleteSelectedElement());
refreshUsbBtn?.addEventListener("click", () => void refreshUsbPorts());

resetBtn?.addEventListener("click", async () => {
  try {
    const res = await apiJson(`/api/studio/project/${encodeURIComponent(store.state.deviceId)}/reset`, "POST", {});
    store.loadProject(res.project, store.state.previewRev);
    setBanner("Restored starter templates");
  } catch (err) { setBanner(err.message, true); }
});

previewBtn?.addEventListener("click", async () => {
  const scr = store.getActiveScreen();
  if (!scr) return;
  try {
    const res = await apiJson("/api/studio/preview/orb", "POST", { screen: scr });
    store.state.previewRev = res.studioRev;
    renderAll("preview");
    setBanner(`Live Preview active on Orb (rev #${res.studioRev}) — swipe Orb to exit`);
  } catch (err) { setBanner(err.message, true); }
});

previewClearBtn?.addEventListener("click", async () => {
  try {
    await apiJson("/api/studio/preview/orb", "POST", { clear: true });
    store.state.previewRev = 0;
    renderAll("preview");
    setBanner("Cleared live preview on Orb");
  } catch (err) { setBanner(err.message, true); }
});

async function triggerExport(fmt) {
  try {
    const res = await fetch(`/api/studio/project/${encodeURIComponent(store.state.deviceId)}/export?format=${fmt}`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const blob = new Blob([text], { type: fmt === "yaml" ? "text/yaml" : "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `32swarm-${store.state.deviceId}.${fmt}`;
    a.click();
    URL.revokeObjectURL(a.href);
    setBanner(`Exported ${a.download}`);
  } catch (err) { setBanner(err.message, true); }
}
exportJsonBtn?.addEventListener("click", () => void triggerExport("json"));
exportYamlBtn?.addEventListener("click", () => void triggerExport("yaml"));
importBtn?.addEventListener("click", () => importInput?.click());
importInput?.addEventListener("change", async () => {
  const file = importInput.files?.[0];
  importInput.value = "";
  if (!file) return;
  try {
    const parsed = JSON.parse(await file.text());
    const saved = await apiJson(`/api/studio/project/${encodeURIComponent(store.state.deviceId)}`, "PUT", parsed);
    store.loadProject(saved.project, store.state.previewRev);
    setBanner(`Imported ${file.name}`);
  } catch (err) { setBanner(`Import failed: ${err.message}`, true); }
});

async function runBake(andFlash) {
  try {
    if (store.state.dirty && store.state.project) {
      await apiJson(`/api/studio/project/${encodeURIComponent(store.state.deviceId)}`, "PUT", store.state.project);
      store.state.dirty = false;
    }
    const baked = await apiJson(`/api/studio/bake/${encodeURIComponent(store.state.deviceId)}`, "POST", {});
    setBanner(`Baked ${baked.screenCount} screen(s) to ${baked.path}`);
    if (!andFlash) return;
    const port = usbSelect?.value;
    if (!port) { setBanner("Baked header, but no USB port selected to flash.", true); return; }
    await apiJson("/api/flash/start", "POST", { port, env: "orb_amoled_175" });
    setBanner(`Flashing baked firmware to ${port}…`);
    pollFlashProgress();
  } catch (err) { setBanner(err.message, true); }
}
bakeBtn?.addEventListener("click", () => void runBake(false));
bakeFlashBtn?.addEventListener("click", () => void runBake(true));
unbakeBtn?.addEventListener("click", async () => {
  try {
    await apiJson(`/api/studio/bake/${encodeURIComponent(store.state.deviceId)}`, "POST", { reset: true });
    setBanner("Restored src/orb/OrbStudioLayout.h to disabled stub (ORB_STUDIO_BAKED_ENABLED 0)");
  } catch (err) { setBanner(err.message, true); }
});

document.addEventListener("keydown", (ev) => {
  const tag = ev.target instanceof Element ? ev.target.tagName : "";
  const inInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
  if (ev.key === "Escape") {
    if (canvasCtrl.cancelActiveDrag()) { ev.preventDefault(); return; }
    if (!inInput) store.selectElement(null);
    return;
  }
  if ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === "z") {
    if (inInput) return;
    ev.preventDefault();
    if (ev.shiftKey) store.redo(); else store.undo();
    return;
  }
  if (inInput) return;
  if (ev.key === "?") {
    ev.preventDefault();
    if (helpDialog && !helpDialog.open) helpDialog.showModal();
    return;
  }
  const sel = store.getSelectedElement();
  if (!sel) return;
  if (ev.key === "Delete" || ev.key === "Backspace") {
    ev.preventDefault();
    store.deleteSelectedElement();
    announce(`Deleted ${sel.id}`);
    return;
  }
  const step = ev.shiftKey ? 10 : 1;
  const moves = { ArrowLeft: [-step, 0, "left"], ArrowRight: [step, 0, "right"], ArrowUp: [0, -step, "up"], ArrowDown: [0, step, "down"] };
  const mv = moves[ev.key];
  if (mv) {
    ev.preventDefault();
    store.mutateProject(() => { sel.x += mv[0]; sel.y += mv[1]; }, { reason: "nudge" });
    announce(`${sel.id} moved ${mv[2]}`);
  }
});

async function boot() {
  const { devices } = await apiJson("/api/studio/devices");
  store.setProfiles(devices);
  if (deviceSelect) {
    const frag = document.createDocumentFragment();
    for (const d of devices) {
      const opt = document.createElement("option");
      opt.value = d.deviceId;
      opt.textContent = `${d.name} (${d.width}×${d.height})`;
      frag.appendChild(opt);
    }
    deviceSelect.replaceChildren(frag);
  }
  const reqDev = new URLSearchParams(window.location.search).get("device");
  const initial = devices.some((d) => d.deviceId === reqDev) ? reqDev : "orb_amoled_175";
  await loadDeviceProject(initial);
  await refreshUsbPorts();
}

void boot().catch((err) => setBanner(`Studio boot failed: ${err.message}`, true));
