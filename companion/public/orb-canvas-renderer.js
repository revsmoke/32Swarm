/**
 * Interactive 466x466 circular AMOLED Swarm Orb canvas renderer & hit-tester.
 * Mirrors the 5 circular Orb views (orb, swarm, watch, deck, card/question).
 */

import { getThemePalette, resolveAccent, resolveMoodColor } from "./cyd-canvas-widgets.js";

const SIZE = 466;
const CX = 233;
const CY = 233;
const RADIUS = 233;
const ORBIT_R = 188;

const BTN_STYLE = {
  disabled: { fill: "#0a0e16", stroke: "#1e293b", text: "#475569" },
  primary: { fill: "#0e2a3f", stroke: "#38bdf8", text: "#f8fafc" },
  secondary: { fill: "#162032", stroke: "#475569", text: "#f8fafc" },
  success: { fill: "#0f3d2e", stroke: "#34d399", text: "#f8fafc" },
  danger: { fill: "#3f1420", stroke: "#fb7185", text: "#f8fafc" },
  ghost: { fill: "#0d131f", stroke: "#334155", text: "#cbd5e1" },
};

function getOrbitalPositions(tiles, ringR = ORBIT_R) {
  const list = Array.isArray(tiles) ? tiles.slice(0, 8) : [];
  return list.map((tile, idx) => {
    const angle = -Math.PI / 2 + (idx / Math.max(1, list.length)) * Math.PI * 2;
    return {
      idx,
      tile,
      x: CX + Math.cos(angle) * ringR,
      y: CY + Math.sin(angle) * ringR,
    };
  });
}

function getButtonRects(surface) {
  const btns = Array.isArray(surface?.buttons) ? surface.buttons.slice(0, 4) : [];
  if (btns.length === 0) return [];
  const gap = 10;
  const h = 38;
  const y = 342;
  const totalW = Math.min(286, btns.length * 124 + (btns.length - 1) * gap);
  const w = (totalW - (btns.length - 1) * gap) / btns.length;
  const startX = CX - totalW / 2;
  return btns.map((b, i) => ({ btn: b, x: startX + i * (w + gap), y, w, h }));
}

function drawRoundedPill(ctx, x, y, w, h, r, fill, stroke) {
  const rr = Math.min(r, h / 2, w / 2);
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, rr);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

function drawOrbFace(ctx, mood, cx, cy, nowMs, color) {
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  const blink = mood === "idle" && Math.floor(nowMs / 120) % 36 === 18;
  if (mood === "sleep" || blink) {
    ctx.fillRect(cx - 52, cy - 4, 34, 7);
    ctx.fillRect(cx + 18, cy - 4, 34, 7);
    if (mood === "sleep") {
      ctx.font = "bold 18px ui-monospace, Menlo, monospace";
      ctx.textAlign = "left";
      ctx.fillText("zZ", cx + 56, cy - 16 - (Math.floor(nowMs / 400) % 6));
    }
    return;
  }
  if (mood === "error") {
    const shake = Math.floor(nowMs / 90) % 2 === 0 ? -3 : 3;
    ctx.lineWidth = 6;
    for (const ex of [cx - 34 + shake, cx + 34 + shake]) {
      ctx.beginPath();
      ctx.moveTo(ex - 13, cy - 13); ctx.lineTo(ex + 13, cy + 13);
      ctx.moveTo(ex + 13, cy - 13); ctx.lineTo(ex - 13, cy + 13);
      ctx.stroke();
    }
    return;
  }
  if (mood === "done") {
    ctx.lineWidth = 6;
    for (const ex of [cx - 34, cx + 34]) {
      ctx.beginPath();
      ctx.arc(ex, cy + 8, 16, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    }
    return;
  }
  const h = mood === "coding" ? 20 : 38;
  const dx = mood === "thinking" ? [-8, 0, 8, 0][Math.floor(nowMs / 350) % 4] : 0;
  ctx.beginPath();
  ctx.roundRect(cx - 54 + dx, cy - h / 2, 34, h, 8);
  ctx.roundRect(cx + 20 + dx, cy - h / 2, 34, h, 8);
  ctx.fill();
}

function drawPerimeterArcs(ctx, orbStatus, accent, nowMs) {
  const battPct = Math.max(0, Math.min(100, Number(orbStatus?.battery?.pct ?? 100)));
  const charging = Boolean(orbStatus?.battery?.charging);
  const battColor = battPct <= 15 ? "#fb7185" : battPct <= 35 ? "#fbbf24" : "#34d399";

  // Subtle full track
  ctx.lineWidth = 8;
  ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(148, 163, 184, 0.16)";
  ctx.beginPath();
  ctx.arc(CX, CY, 224, 0, Math.PI * 2);
  ctx.stroke();

  // Top battery arc (-150deg to -30deg)
  const topStart = (-150 * Math.PI) / 180;
  const topSpan = ((120 * Math.PI) / 180) * (battPct / 100);
  ctx.strokeStyle = battColor;
  ctx.globalAlpha = charging ? 0.7 + 0.3 * Math.sin(nowMs / 380) : 0.92;
  ctx.beginPath();
  ctx.arc(CX, CY, 224, topStart, topStart + Math.max(0.06, topSpan));
  ctx.stroke();

  // Bottom swarm progress/pulse arc (30deg to 150deg)
  const prog = Number(orbStatus?.activeSurface?.progress ?? -1);
  const frac = prog >= 0 ? Math.min(100, prog) / 100 : 0.45 + 0.2 * Math.sin(nowMs / 900);
  const botCenter = Math.PI / 2;
  const halfSpan = ((55 * Math.PI) / 180) * Math.max(0.12, frac);
  ctx.globalAlpha = 0.85;
  ctx.strokeStyle = accent;
  ctx.beginPath();
  ctx.arc(CX, CY, 224, botCenter - halfSpan, botCenter + halfSpan);
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function drawButtons(ctx, surface) {
  for (const r of getButtonRects(surface)) {
    const pal = r.btn.disabled ? BTN_STYLE.disabled : (BTN_STYLE[r.btn.style] ?? BTN_STYLE.secondary);
    drawRoundedPill(ctx, r.x, r.y, r.w, r.h, 19, pal.fill, pal.stroke);
    ctx.fillStyle = pal.text;
    ctx.font = "600 15px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(r.btn.label || "").slice(0, 12), r.x + r.w / 2, r.y + r.h / 2 + 1);
  }
}

export function drawOrbCanvas(canvas, orbStatus, nowMs) {
  if (!canvas || !orbStatus) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const surface = orbStatus.activeSurface || {};
  const palette = getThemePalette(surface.theme || orbStatus.theme || "console");
  const isDaylight = (surface.theme || orbStatus.theme) === "daylight";
  const bg = isDaylight ? palette.bg : "#000000";
  const accent = resolveAccent(surface.accent || "cyan", palette);
  const moodColor = resolveMoodColor(surface.mood || "idle", palette);
  const view = surface.surfaceId === "orb_core"
    ? "orb"
    : surface.surfaceId === "orb_swarm"
      ? "swarm"
      : surface.surfaceId === "orb_watch"
        ? "watch"
        : surface.surfaceId === "orb_deck"
          ? "deck"
          : "card";

  ctx.save();
  ctx.clearRect(0, 0, SIZE, SIZE);
  ctx.beginPath();
  ctx.arc(CX, CY, RADIUS, 0, Math.PI * 2);
  ctx.clip();

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, SIZE, SIZE);
  drawPerimeterArcs(ctx, orbStatus, accent, nowMs);

  const tiles = Array.isArray(orbStatus.tiles) ? orbStatus.tiles : (surface.tiles || []);

  if (view === "watch") {
    const d = new Date(nowMs);
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    const dateStr = d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
    ctx.fillStyle = palette.text;
    ctx.font = "700 84px ui-monospace, Menlo, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(`${hh}:${mm}`, CX, CY - 14);
    ctx.fillStyle = palette.muted;
    ctx.font = "600 18px system-ui, -apple-system, sans-serif";
    ctx.fillText(dateStr.toUpperCase(), CX, CY + 42);
    ctx.fillStyle = accent;
    ctx.font = "600 14px ui-monospace, Menlo, monospace";
    ctx.fillText(
      `${orbStatus.online ? "WIFI" : "STANDBY"} · ${orbStatus.battery?.usb ? "USB" : `${orbStatus.battery?.pct ?? 0}%`}`,
      CX,
      CY + 78,
    );
  } else if (view === "swarm") {
    for (const rr of [72, 134, 192]) {
      ctx.strokeStyle = "rgba(148, 163, 184, 0.2)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(CX, CY, rr, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.fillStyle = palette.muted;
    ctx.font = "700 14px ui-monospace, Menlo, monospace";
    ctx.textAlign = "center";
    ctx.fillText("SWARM RADAR", CX, 68);
    const nodes = getOrbitalPositions(tiles, 134);
    for (const n of nodes) {
      const col = resolveMoodColor(n.tile.mood || "idle", palette);
      drawRoundedPill(ctx, n.x - 34, n.y - 20, 68, 40, 20, palette.card, col);
      ctx.fillStyle = palette.text;
      ctx.font = "700 13px ui-monospace, Menlo, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(n.tile.label || `#${n.tile.slot}`).slice(0, 7), n.x, n.y);
    }
    drawButtons(ctx, surface);
  } else if (view === "orb") {
    // Subtle core ring
    ctx.strokeStyle = "rgba(148, 163, 184, 0.16)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(CX, CY, 132, 0, Math.PI * 2);
    ctx.stroke();

    for (const n of getOrbitalPositions(tiles, ORBIT_R)) {
      const col = resolveMoodColor(n.tile.mood || "idle", palette);
      ctx.beginPath();
      ctx.arc(n.x, n.y, 17, 0, Math.PI * 2);
      ctx.fillStyle = palette.card;
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = palette.text;
      ctx.font = "700 12px ui-monospace, Menlo, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(n.tile.slot > 0 ? `#${n.tile.slot}` : "V", n.x, n.y + 1);
    }

    drawOrbFace(ctx, surface.mood || "idle", CX, CY - 26, nowMs, moodColor);
    ctx.fillStyle = palette.text;
    ctx.font = "700 22px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(surface.headline || "Swarm Ready").slice(0, 22), CX, CY + 42);
    ctx.fillStyle = palette.muted;
    ctx.font = "500 14px ui-monospace, Menlo, monospace";
    ctx.fillText(String(surface.subtext || "Tap orbital pip or Brief Me").slice(0, 30), CX, CY + 70);
    drawButtons(ctx, surface);
  } else {
    // Card / Deck / Question / Alert circular chord view
    drawRoundedPill(ctx, CX - 78, 52, 156, 28, 14, palette.card, accent);
    ctx.fillStyle = accent;
    ctx.font = "700 13px ui-monospace, Menlo, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(surface.title || "SWARM ORB").slice(0, 16), CX, 66);

    if (Number(surface.stackCount || 0) > 1) {
      ctx.fillStyle = palette.muted;
      ctx.font = "600 13px ui-monospace, Menlo, monospace";
      ctx.fillText(`< ${(surface.stackIndex ?? 0) + 1}/${surface.stackCount} >`, CX, 96);
    }

    ctx.fillStyle = palette.text;
    ctx.font = "700 24px system-ui, -apple-system, sans-serif";
    ctx.fillText(String(surface.headline || surface.title || "").slice(0, 24), CX, 154);
    ctx.fillStyle = palette.muted;
    ctx.font = "500 15px system-ui, -apple-system, sans-serif";
    ctx.fillText(String(surface.subtext || surface.body || "").slice(0, 36), CX, 188);

    const metrics = Array.isArray(surface.metrics) ? surface.metrics.slice(0, 3) : [];
    const widgets = Array.isArray(surface.widgets) ? surface.widgets.slice(0, 3) : [];
    if (metrics.length > 0) {
      const mw = 96;
      const startX = CX - ((metrics.length * mw + (metrics.length - 1) * 10) / 2);
      metrics.forEach((m, i) => {
        const mx = startX + i * (mw + 10);
        drawRoundedPill(ctx, mx, 222, mw, 58, 12, palette.card, resolveAccent(m.accent || "cyan", palette));
        ctx.fillStyle = palette.muted;
        ctx.font = "600 11px ui-monospace, Menlo, monospace";
        ctx.fillText(String(m.label || "").slice(0, 9), mx + mw / 2, 240);
        ctx.fillStyle = palette.text;
        ctx.font = "700 16px ui-monospace, Menlo, monospace";
        ctx.fillText(String(m.value ?? "").slice(0, 9), mx + mw / 2, 262);
      });
    } else if (widgets.length > 0) {
      widgets.forEach((w, i) => {
        const wy = 216 + i * 36;
        drawRoundedPill(ctx, CX - 135, wy, 270, 28, 10, palette.card, "rgba(148, 163, 184, 0.28)");
        ctx.fillStyle = palette.text;
        ctx.font = "600 13px ui-monospace, Menlo, monospace";
        ctx.textAlign = "left";
        ctx.fillText(String(w.label || "").slice(0, 16), CX - 122, wy + 14);
        ctx.fillStyle = accent;
        ctx.textAlign = "right";
        ctx.fillText(String(w.value ?? ""), CX + 122, wy + 14);
      });
      ctx.textAlign = "center";
    }
    drawButtons(ctx, surface);
  }
  ctx.restore();
}

export function hitTestOrbCanvas(orbStatus, cx, cy) {
  if (!orbStatus) return null;
  const dx = cx - CX;
  const dy = cy - CY;
  if (dx * dx + dy * dy > RADIUS * RADIUS) return null;

  const surface = orbStatus.activeSurface || {};
  if (Number(surface.stackCount || 0) > 1 && cy >= 80 && cy <= 112) {
    if (cx < CX - 12) return { actionId: "stack:prev" };
    if (cx > CX + 12) return { actionId: "stack:next" };
  }

  for (const r of getButtonRects(surface)) {
    if (!r.btn.disabled && cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h) {
      return { actionId: r.btn.id };
    }
  }

  const tiles = Array.isArray(orbStatus.tiles) ? orbStatus.tiles : (surface.tiles || []);
  if (surface.surfaceId === "orb_core" || surface.surfaceId === "orb_swarm") {
    const ringR = surface.surfaceId === "orb_swarm" ? 134 : ORBIT_R;
    const hitR = surface.surfaceId === "orb_swarm" ? 32 : 24;
    for (const n of getOrbitalPositions(tiles, ringR)) {
      const ndx = cx - n.x;
      const ndy = cy - n.y;
      if (ndx * ndx + ndy * ndy <= hitR * hitR) return { actionId: `tile:${n.idx}` };
    }
  }

  if (surface.surfaceId === "orb_watch") return { actionId: "view:orb" };
  return null;
}
