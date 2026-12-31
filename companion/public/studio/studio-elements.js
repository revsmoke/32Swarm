/**
 * 32Swarm Face Studio element drawing primitives (all 13 StudioElementKinds).
 */

import { resolveAccent, resolveMoodColor } from "../cyd-canvas-widgets.js";

const BTN_PAL = {
  primary: { fill: "#0e2a3f", stroke: "#38bdf8", text: "#f8fafc" },
  secondary: { fill: "#162032", stroke: "#475569", text: "#f8fafc" },
  success: { fill: "#0f3d2e", stroke: "#34d399", text: "#f8fafc" },
  danger: { fill: "#3f1420", stroke: "#fb7185", text: "#f8fafc" },
  ghost: { fill: "#0d131f", stroke: "#334155", text: "#cbd5e1" },
};

export function drawRounded(ctx, x, y, w, h, r, fill, stroke, lineWidth = 2) {
  const rr = Math.max(0, Math.min(r || 0, w / 2, h / 2));
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, rr);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth; ctx.stroke(); }
}

function drawFaceArt(ctx, el, mood, color) {
  const cx = el.x + el.w / 2;
  const cy = el.y + el.h / 2;
  const eyeW = Math.max(6, Math.round(el.w * 0.2));
  const gap = Math.max(6, Math.round(el.w * 0.14));
  const eyeH = mood === "coding" ? Math.max(5, Math.round(el.h * 0.2)) : Math.max(8, Math.round(el.h * 0.36));
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  if (mood === "sleep") {
    ctx.fillRect(cx - gap - eyeW, cy - 2, eyeW, Math.max(2, Math.round(el.h * 0.06)));
    ctx.fillRect(cx + gap, cy - 2, eyeW, Math.max(2, Math.round(el.h * 0.06)));
    return;
  }
  if (mood === "error") {
    const r = Math.max(4, Math.round(eyeW * 0.4));
    ctx.lineWidth = Math.max(2, Math.round(el.w * 0.035));
    for (const ex of [cx - gap - eyeW / 2, cx + gap + eyeW / 2]) {
      ctx.beginPath();
      ctx.moveTo(ex - r, cy - r); ctx.lineTo(ex + r, cy + r);
      ctx.moveTo(ex + r, cy - r); ctx.lineTo(ex - r, cy + r);
      ctx.stroke();
    }
    return;
  }
  if (mood === "done") {
    ctx.lineWidth = Math.max(2, Math.round(el.w * 0.035));
    for (const ex of [cx - gap - eyeW / 2, cx + gap + eyeW / 2]) {
      ctx.beginPath();
      ctx.arc(ex, cy + 4, Math.max(4, eyeW * 0.45), Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    }
    return;
  }
  ctx.beginPath();
  ctx.roundRect(cx - gap - eyeW, cy - eyeH / 2, eyeW, eyeH, Math.min(8, eyeW / 3));
  ctx.roundRect(cx + gap, cy - eyeH / 2, eyeW, eyeH, Math.min(8, eyeW / 3));
  ctx.fill();
}

export function drawStudioElement(ctx, el, project, profile, palette) {
  const isMono = profile.colorMode === "mono_1bit";
  const accent = isMono ? "#ffffff" : resolveAccent(el.accent || "cyan", palette);
  const moodColor = isMono ? "#ffffff" : resolveMoodColor(project.previewMood || "idle", palette);
  const textCol = isMono ? "#ffffff" : palette.text;
  const mutedCol = isMono ? "#cbd5e1" : palette.muted;
  const cardCol = isMono ? "#05070a" : palette.card;
  const borderCol = isMono ? "#ffffff" : palette.border;
  const fontPx = Math.max(8, (el.textSize || 1) * 9 + 2);
  const cx = el.x + el.w / 2;
  const cy = el.y + el.h / 2;

  ctx.save();
  if (el.visibleInMoods && el.visibleInMoods.length > 0 && !el.visibleInMoods.includes(project.previewMood)) {
    ctx.globalAlpha = 0.22;
  }

  switch (el.kind) {
    case "face":
      drawFaceArt(ctx, el, project.previewMood || "idle", moodColor);
      break;
    case "arc": {
      const r = el.radius || Math.min(el.w, el.h) / 2;
      ctx.lineWidth = el.thickness || 6;
      ctx.lineCap = "round";
      ctx.strokeStyle = "rgba(148,163,184,0.22)";
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = accent;
      ctx.beginPath();
      ctx.arc(cx, cy, r, ((el.startDeg ?? 210) * Math.PI) / 180, ((el.endDeg ?? 330) * Math.PI) / 180);
      ctx.stroke();
      break;
    }
    case "orbital_ring": {
      const r = el.radius || Math.min(el.w, el.h) / 2;
      ctx.strokeStyle = "rgba(148,163,184,0.24)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
      for (let i = 0; i < 4; i += 1) {
        const a = -Math.PI / 2 + (i * Math.PI) / 2;
        const px = cx + Math.cos(a) * r;
        const py = cy + Math.sin(a) * r;
        ctx.beginPath();
        ctx.arc(px, py, 16, 0, Math.PI * 2);
        ctx.fillStyle = cardCol;
        ctx.fill();
        ctx.strokeStyle = accent;
        ctx.lineWidth = 2.5;
        ctx.stroke();
        ctx.fillStyle = textCol;
        ctx.font = "700 12px ui-monospace, Menlo, monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(`#${i + 1}`, px, py + 1);
      }
      break;
    }
    case "radar": {
      const r = el.radius || Math.min(el.w, el.h) / 2;
      ctx.strokeStyle = "rgba(148,163,184,0.26)";
      ctx.lineWidth = 1.5;
      for (const f of [0.45, 0.78, 1]) {
        ctx.beginPath();
        ctx.arc(cx, cy, r * f, 0, Math.PI * 2);
        ctx.stroke();
      }
      for (let i = 0; i < 4; i += 1) {
        const a = -Math.PI / 4 + (i * Math.PI) / 2;
        const px = cx + Math.cos(a) * (r * 0.78);
        const py = cy + Math.sin(a) * (r * 0.78);
        drawRounded(ctx, px - 28, py - 15, 56, 30, 15, cardCol, accent, 2);
        ctx.fillStyle = textCol;
        ctx.font = "700 12px ui-monospace, Menlo, monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(`Face${i + 1}`, px, py + 1);
      }
      break;
    }
    case "pill_button": {
      const pal = isMono ? { fill: "#05070a", stroke: "#ffffff", text: "#ffffff" } : (BTN_PAL[el.style || "secondary"] || BTN_PAL.secondary);
      drawRounded(ctx, el.x, el.y, el.w, el.h, el.radius ?? Math.round(el.h / 2), pal.fill, pal.stroke, 2);
      ctx.fillStyle = pal.text;
      ctx.font = `700 ${fontPx}px system-ui, -apple-system, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(el.label || el.id, cx, cy + 1);
      break;
    }
    case "stepper": {
      const segW = Math.min(72, Math.round(el.w * 0.24));
      const midW = Math.max(24, el.w - segW * 2 - 12);
      drawRounded(ctx, el.x, el.y, segW, el.h, el.radius ?? 16, cardCol, borderCol, 2);
      drawRounded(ctx, el.x + segW + 6, el.y, midW, el.h, el.radius ?? 16, cardCol, accent, 2);
      drawRounded(ctx, el.x + el.w - segW, el.y, segW, el.h, el.radius ?? 16, cardCol, borderCol, 2);
      ctx.fillStyle = textCol;
      ctx.font = "700 24px ui-monospace, Menlo, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("−", el.x + segW / 2, cy + 1);
      ctx.fillText("+", el.x + el.w - segW / 2, cy + 1);
      ctx.font = `700 ${Math.max(14, fontPx - 1)}px ui-monospace, Menlo, monospace`;
      ctx.fillText(`${el.label || "VAL"} 85%`, cx, cy + 1);
      break;
    }
    case "toggle": {
      drawRounded(ctx, el.x, el.y, el.w, el.h, el.radius ?? 14, cardCol, borderCol, 2);
      ctx.fillStyle = textCol;
      ctx.font = `600 ${fontPx - 2}px system-ui, -apple-system, sans-serif`;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(el.label || el.id, el.x + 14, cy + 1);
      drawRounded(ctx, el.x + el.w - 58, cy - 13, 46, 26, 13, accent, null);
      ctx.beginPath();
      ctx.arc(el.x + el.w - 25, cy, 9, 0, Math.PI * 2);
      ctx.fillStyle = "#070a10";
      ctx.fill();
      break;
    }
    case "slider": {
      drawRounded(ctx, el.x, el.y, el.w, el.h, el.radius ?? 12, cardCol, borderCol, 2);
      ctx.fillStyle = mutedCol;
      ctx.font = "600 12px ui-monospace, Menlo, monospace";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(el.label || "SLIDER", el.x + 12, cy);
      const tx = el.x + Math.round(el.w * 0.36);
      const tw = Math.max(20, el.w - (tx - el.x) - 16);
      drawRounded(ctx, tx, cy - 4, tw, 8, 4, "#1e293b", null);
      drawRounded(ctx, tx, cy - 4, Math.round(tw * 0.65), 8, 4, accent, null);
      break;
    }
    case "metric": {
      drawRounded(ctx, el.x, el.y, el.w, el.h, el.radius ?? 10, cardCol, accent, 2);
      ctx.fillStyle = mutedCol;
      ctx.font = "600 11px ui-monospace, Menlo, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(el.label || "KPI", cx, el.y + el.h * 0.32);
      ctx.fillStyle = textCol;
      ctx.font = `700 ${Math.max(12, fontPx - 2)}px ui-monospace, Menlo, monospace`;
      ctx.fillText(el.sublabel || "100%", cx, el.y + el.h * 0.68);
      break;
    }
    case "clock": {
      ctx.fillStyle = textCol;
      ctx.font = `700 ${Math.min(76, Math.round(el.h * 0.92))}px ui-monospace, Menlo, monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(el.label || "12:00", cx, cy + 2);
      break;
    }
    case "dots": {
      for (let i = 0; i < 5; i += 1) {
        const dx = el.x + (el.w / 6) * (i + 1);
        ctx.beginPath();
        ctx.arc(dx, cy, i === 0 ? 4.5 : 3, 0, Math.PI * 2);
        ctx.fillStyle = i === 0 ? accent : borderCol;
        ctx.fill();
      }
      break;
    }
    case "panel":
      drawRounded(ctx, el.x, el.y, el.w, el.h, el.radius ?? 10, cardCol, borderCol, 1.5);
      break;
    default:
      ctx.fillStyle = accent;
      ctx.font = `700 ${fontPx}px ui-monospace, Menlo, monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(el.label || el.id, cx, cy + 1);
      break;
  }
  ctx.restore();
}
