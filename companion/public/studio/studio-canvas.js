/**
 * 32Swarm Face Studio Interactive Canvas Controller + Pointer-Capture Drag/Resize.
 * Redraws on state changes only (no idle RAF loop).
 */

import { getThemePalette } from "../cyd-canvas-widgets.js";
import { drawRounded, drawStudioElement } from "./studio-elements.js";

const HANDLE_SIZE = 8;
const DRAG_THRESHOLD_PX = 4;
const CENTER_SNAP_PX = 6;

function getHandles(el) {
  const mx = el.x + el.w / 2;
  const my = el.y + el.h / 2;
  return [
    { id: "nw", x: el.x, y: el.y },
    { id: "n", x: mx, y: el.y },
    { id: "ne", x: el.x + el.w, y: el.y },
    { id: "e", x: el.x + el.w, y: my },
    { id: "se", x: el.x + el.w, y: el.y + el.h },
    { id: "s", x: mx, y: el.y + el.h },
    { id: "sw", x: el.x, y: el.y + el.h },
    { id: "w", x: el.x, y: my },
  ];
}

export function createStudioCanvasController({ canvas, bezelEl, store, getLintIssues, onAnnounce }) {
  let drag = null;
  let snapGuides = { v: null, h: null };

  function toDeviceCoords(ev) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: 0, y: 0 };
    return {
      x: ((ev.clientX - rect.left) / rect.width) * canvas.width,
      y: ((ev.clientY - rect.top) / rect.height) * canvas.height,
    };
  }

  function applySnap(val, centerTarget, snapGrid) {
    if (Math.abs(val - centerTarget) <= CENTER_SNAP_PX) return { val: Math.round(centerTarget), snappedCenter: true };
    if (snapGrid > 0) return { val: Math.round(val / snapGrid) * snapGrid, snappedCenter: false };
    return { val: Math.round(val), snappedCenter: false };
  }

  function hitTestElement(scr, x, y) {
    for (let i = scr.elements.length - 1; i >= 0; i -= 1) {
      const el = scr.elements[i];
      if (x >= el.x && x <= el.x + el.w && y >= el.y && y <= el.y + el.h) return el;
    }
    return null;
  }

  function hitTestHandle(el, x, y) {
    if (!el) return null;
    for (const h of getHandles(el)) {
      if (Math.abs(x - h.x) <= HANDLE_SIZE && Math.abs(y - h.y) <= HANDLE_SIZE) return h.id;
    }
    return null;
  }

  function updateCanvasDisplaySize(profile) {
    canvas.width = profile.width;
    canvas.height = profile.height;
    bezelEl.classList.toggle("circle", profile.shape === "circle");
    bezelEl.classList.toggle("rect", profile.shape !== "circle");
    const zoom = store.state.zoom;
    let scale = 1;
    if (zoom === "physical") {
      scale = ((profile.width / profile.pxPerMm) * 3.7795) / profile.width;
    } else {
      scale = Number(zoom) || 1.25;
      if (profile.width <= 128) scale *= 2.5;
    }
    canvas.style.width = `${Math.round(profile.width * scale)}px`;
    canvas.style.height = `${Math.round(profile.height * scale)}px`;
  }

  function render() {
    const profile = store.getProfile();
    const project = store.state.project;
    const scr = store.getActiveScreen();
    if (!profile || !project || !scr) return;
    updateCanvasDisplaySize(profile);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const palette = getThemePalette(project.previewTheme || "console");
    const isDim = project.previewPower === "dim_watch";
    const bg = profile.colorMode === "mono_1bit" || scr.bg === "black" || isDim ? "#000000" : palette.bg;

    ctx.save();
    ctx.clearRect(0, 0, profile.width, profile.height);
    if (profile.shape === "circle") {
      ctx.beginPath();
      ctx.arc(profile.width / 2, profile.height / 2, profile.width / 2, 0, Math.PI * 2);
      ctx.clip();
    }
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, profile.width, profile.height);

    if (store.state.snapGrid > 0 && profile.width >= 128) {
      const step = store.state.snapGrid * 4;
      ctx.strokeStyle = "rgba(148,163,184,0.06)";
      ctx.lineWidth = 1;
      for (let gx = step; gx < profile.width; gx += step) {
        ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, profile.height); ctx.stroke();
      }
      for (let gy = step; gy < profile.height; gy += step) {
        ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(profile.width, gy); ctx.stroke();
      }
    }

    ctx.save();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = "rgba(251, 191, 36, 0.35)";
    ctx.lineWidth = 1;
    if (profile.shape === "circle" && profile.safeRadius) {
      ctx.beginPath();
      ctx.arc(profile.width / 2, profile.height / 2, profile.safeRadius, 0, Math.PI * 2);
      ctx.stroke();
    } else if (profile.safePad > 0) {
      ctx.strokeRect(profile.safePad, profile.safePad, profile.width - profile.safePad * 2, profile.height - profile.safePad * 2);
    }
    ctx.restore();

    ctx.save();
    if (isDim) ctx.globalAlpha = 0.48;
    for (const el of scr.elements) drawStudioElement(ctx, el, project, profile, palette);
    ctx.restore();

    const issueByEl = new Map();
    for (const iss of getLintIssues()) {
      const prev = issueByEl.get(iss.elementId);
      if (!prev || iss.severity === "error") issueByEl.set(iss.elementId, iss.severity);
    }
    for (const el of scr.elements) {
      const sev = issueByEl.get(el.id);
      if (!sev) continue;
      ctx.save();
      ctx.strokeStyle = sev === "error" ? "#fb7185" : "#fbbf24";
      ctx.lineWidth = 2;
      ctx.setLineDash(sev === "error" ? [] : [4, 3]);
      ctx.strokeRect(el.x - 1, el.y - 1, el.w + 2, el.h + 2);
      ctx.restore();
    }

    if (snapGuides.v !== null || snapGuides.h !== null) {
      ctx.save();
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      if (snapGuides.v !== null) {
        ctx.beginPath(); ctx.moveTo(snapGuides.v, 0); ctx.lineTo(snapGuides.v, profile.height); ctx.stroke();
      }
      if (snapGuides.h !== null) {
        ctx.beginPath(); ctx.moveTo(0, snapGuides.h); ctx.lineTo(profile.width, snapGuides.h); ctx.stroke();
      }
      ctx.restore();
    }

    const sel = store.getSelectedElement();
    if (sel) {
      ctx.save();
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(sel.x, sel.y, sel.w, sel.h);
      for (const h of getHandles(sel)) {
        ctx.fillStyle = "#f8fafc";
        ctx.strokeStyle = "#0284c7";
        ctx.lineWidth = 1.5;
        ctx.fillRect(h.x - HANDLE_SIZE / 2, h.y - HANDLE_SIZE / 2, HANDLE_SIZE, HANDLE_SIZE);
        ctx.strokeRect(h.x - HANDLE_SIZE / 2, h.y - HANDLE_SIZE / 2, HANDLE_SIZE, HANDLE_SIZE);
      }
      const tag = `${sel.w}×${sel.h}px (${(sel.w / profile.pxPerMm).toFixed(1)}×${(sel.h / profile.pxPerMm).toFixed(1)}mm)`;
      ctx.font = "600 11px ui-monospace, Menlo, monospace";
      const tw = ctx.measureText(tag).width + 10;
      const tx = Math.max(8, Math.min(profile.width - tw - 8, sel.x));
      const ty = sel.y > 24 ? sel.y - 20 : Math.min(profile.height - 20, sel.y + sel.h + 6);
      drawRounded(ctx, tx, ty, tw, 17, 4, "rgba(7,10,16,0.92)", "#38bdf8", 1);
      ctx.fillStyle = "#e0f2fe";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(tag, tx + 5, ty + 9);
      ctx.restore();
    }
    ctx.restore();
  }

  canvas.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0) return;
    const scr = store.getActiveScreen();
    if (!scr) return;
    const pt = toDeviceCoords(ev);
    const currentSel = store.getSelectedElement();
    const handle = hitTestHandle(currentSel, pt.x, pt.y);
    const target = handle ? currentSel : hitTestElement(scr, pt.x, pt.y);
    if (!target) { store.selectElement(null); return; }
    store.selectElement(target.id);
    canvas.focus({ preventScroll: true });
    drag = {
      pointerId: ev.pointerId,
      mode: handle ? "resize" : "move",
      handle,
      elId: target.id,
      startClientX: ev.clientX,
      startClientY: ev.clientY,
      startX: pt.x,
      startY: pt.y,
      orig: { x: target.x, y: target.y, w: target.w, h: target.h },
      active: false,
      undoSaved: false,
    };
    canvas.setPointerCapture(ev.pointerId);
  });

  canvas.addEventListener("pointermove", (ev) => {
    if (!drag || !canvas.hasPointerCapture(ev.pointerId)) return;
    if (!drag.active && Math.hypot(ev.clientX - drag.startClientX, ev.clientY - drag.startClientY) < DRAG_THRESHOLD_PX) return;
    if (!drag.active) {
      drag.active = true;
      canvas.classList.add("dragging");
      if (!drag.undoSaved) { store.pushUndo(); drag.undoSaved = true; }
    }
    const profile = store.getProfile();
    const el = store.getSelectedElement();
    if (!profile || !el || el.id !== drag.elId) return;
    const pt = toDeviceCoords(ev);
    const dx = pt.x - drag.startX;
    const dy = pt.y - drag.startY;
    const g = store.state.snapGrid;
    snapGuides = { v: null, h: null };

    if (drag.mode === "move") {
      const sx = applySnap(drag.orig.x + dx, profile.width / 2 - drag.orig.w / 2, g);
      const sy = applySnap(drag.orig.y + dy, profile.height / 2 - drag.orig.h / 2, g);
      el.x = sx.val; el.y = sy.val;
      if (sx.snappedCenter) snapGuides.v = profile.width / 2;
      if (sy.snappedCenter) snapGuides.h = profile.height / 2;
    } else {
      let { x, y, w, h } = drag.orig;
      if (drag.handle.includes("e")) w = Math.max(12, Math.round((w + dx) / (g || 1)) * (g || 1));
      if (drag.handle.includes("s")) h = Math.max(12, Math.round((h + dy) / (g || 1)) * (g || 1));
      if (drag.handle.includes("w")) { const nw = Math.max(12, Math.round((w - dx) / (g || 1)) * (g || 1)); x += w - nw; w = nw; }
      if (drag.handle.includes("n")) { const nh = Math.max(12, Math.round((h - dy) / (g || 1)) * (g || 1)); y += h - nh; h = nh; }
      el.x = x; el.y = y; el.w = w; el.h = h;
    }
    store.state.dirty = true;
    store.emit("drag");
  });

  function finishDrag(cancelled) {
    if (!drag) return;
    if (cancelled && drag.active) {
      const el = store.getSelectedElement();
      if (el && el.id === drag.elId) Object.assign(el, drag.orig);
      if (drag.undoSaved) store.state.undoStack.pop();
      onAnnounce?.("Drag cancelled");
    } else if (drag.active) {
      onAnnounce?.(`${drag.elId} ${drag.mode === "move" ? "moved" : "resized"}`);
    }
    drag = null;
    snapGuides = { v: null, h: null };
    canvas.classList.remove("dragging");
    store.emit("drag-end");
  }

  canvas.addEventListener("pointerup", () => finishDrag(false));
  canvas.addEventListener("lostpointercapture", () => finishDrag(false));

  return {
    render,
    cancelActiveDrag() {
      if (!drag) return false;
      const pid = drag.pointerId;
      finishDrag(true);
      if (canvas.hasPointerCapture(pid)) canvas.releasePointerCapture(pid);
      return true;
    },
  };
}
