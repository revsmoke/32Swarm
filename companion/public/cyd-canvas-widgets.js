/**
 * A2UI v0.9 CYD canvas theme palettes & rich widget renderers:
 * 270-deg radial arc gauge, oscilloscope sparkline, segmented pills, inbox stack bar.
 */

export const ACCENT_HEX = {
  cyan: "#38bdf8",
  emerald: "#34d399",
  amber: "#fbbf24",
  lime: "#a3e635",
  rose: "#fb7185",
  indigo: "#818cf8",
  white: "#e2e8f0",
};

const DAYLIGHT_ACCENT_HEX = {
  cyan: "#0284c7",
  emerald: "#059669",
  amber: "#b45309",
  lime: "#4d7c0f",
  rose: "#dc2626",
  indigo: "#4f46e5",
  white: "#0f172a",
};

const MOOD_TO_ACCENT = {
  idle: "white",
  thinking: "cyan",
  coding: "emerald",
  needs_input: "amber",
  done: "lime",
  error: "rose",
  sleep: "indigo",
};

export const THEME_PALETTES = {
  console: {
    bg: "#060910", header: "#0e1522", card: "#101826", border: "#2b3b52",
    text: "#f8fafc", muted: "#94a3b8", tabBg: "#0a101b", tabActive: "#132236",
    track: "#1e293b", accent: "#38bdf8", light: false,
  },
  amber: {
    bg: "#0d0904", header: "#1a1106", card: "#181007", border: "#5c3d16",
    text: "#fef3c7", muted: "#d97706", tabBg: "#120c05", tabActive: "#2b1c0a",
    track: "#2c1d0b", accent: "#fbbf24", light: false,
  },
  phosphor: {
    bg: "#040c06", header: "#091b0d", card: "#0a1a0e", border: "#1b4d27",
    text: "#dcfce7", muted: "#4ade80", tabBg: "#061209", tabActive: "#113019",
    track: "#122b18", accent: "#34d399", light: false,
  },
  daylight: {
    bg: "#e8eef5", header: "#d6e0ec", card: "#ffffff", border: "#94a3b8",
    text: "#0f172a", muted: "#475569", tabBg: "#dce5f0", tabActive: "#ffffff",
    track: "#cbd5e1", accent: "#0284c7", light: true,
  },
};

export function getThemePalette(theme) {
  return THEME_PALETTES[theme] || THEME_PALETTES.console;
}

export function resolveAccent(accentKey, pal) {
  if (pal.light) return DAYLIGHT_ACCENT_HEX[accentKey] || pal.accent;
  return ACCENT_HEX[accentKey] || pal.accent;
}

export function resolveMoodColor(mood, pal) {
  return resolveAccent(MOOD_TO_ACCENT[mood] || "white", pal);
}

export function drawStackBar(ctx, surface, W, pal) {
  const count = Number(surface?.stackCount || 0);
  if (count <= 1) return false;
  const idx = Math.max(0, Math.min(count - 1, Number(surface?.stackIndex || 0)));
  ctx.fillStyle = pal.tabBg;
  ctx.fillRect(0, 26, W, 22);
  ctx.fillStyle = pal.border;
  ctx.fillRect(0, 47, W, 1);

  ctx.fillStyle = pal.tabActive;
  ctx.fillRect(8, 29, 36, 16);
  ctx.fillRect(W - 44, 29, 36, 16);
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 1;
  ctx.strokeRect(8.5, 29.5, 35, 15);
  ctx.strokeRect(W - 43.5, 29.5, 35, 15);

  ctx.font = "bold 10px ui-monospace, Menlo, monospace";
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.fillStyle = pal.text;
  ctx.fillText("<", 26, 37);
  ctx.fillText(">", W - 26, 37);
  ctx.fillStyle = pal.accent;
  ctx.fillText(`INBOX ${idx + 1} / ${count}`, W / 2, 37);
  return true;
}

export function drawRadialGauge(ctx, gauge, cx, cy, r, pal) {
  if (!gauge) return;
  const pct = Math.max(0, Math.min(100, Number(gauge.pct) || 0));
  const ac = resolveAccent(gauge.accent, pal);
  const start = Math.PI * 0.75;
  const sweep = Math.PI * 1.5;

  ctx.lineCap = "round";
  ctx.lineWidth = 8;
  ctx.strokeStyle = pal.track;
  ctx.beginPath();
  ctx.arc(cx, cy, r, start, start + sweep);
  ctx.stroke();

  if (pct > 0) {
    ctx.strokeStyle = ac;
    ctx.beginPath();
    ctx.arc(cx, cy, r, start, start + (sweep * pct) / 100);
    ctx.stroke();
  }
  ctx.lineCap = "butt";

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = pal.text;
  ctx.font = "bold 14px ui-monospace, Menlo, monospace";
  ctx.fillText((gauge.valueText || `${pct}%`).slice(0, 8), cx, cy - 2);
  ctx.fillStyle = pal.muted;
  ctx.font = "bold 8.5px ui-monospace, Menlo, monospace";
  ctx.fillText((gauge.label || "STAT").slice(0, 10), cx, cy + 20);
}

export function drawSparkline(ctx, sp, x, y, w, h, pal) {
  if (!sp || !Array.isArray(sp.points) || sp.points.length === 0) return;
  const ac = resolveAccent(sp.accent, pal);
  ctx.fillStyle = pal.card;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = pal.border;
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);

  ctx.font = "bold 9px ui-monospace, Menlo, monospace";
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillStyle = pal.muted;
  ctx.fillText((sp.label || "TREND").slice(0, 14), x + 7, y + 10);

  const last = sp.points[sp.points.length - 1];
  ctx.textAlign = "right";
  ctx.fillStyle = ac;
  ctx.fillText(`${last}${sp.unit ? ` ${sp.unit}` : ""}`, x + w - 7, y + 10);

  // Subtle horizontal gridlines
  const gx = x + 6;
  const gy = y + 20;
  const gw = w - 12;
  const gh = h - 26;
  ctx.strokeStyle = pal.track;
  ctx.beginPath();
  ctx.moveTo(gx, gy + gh / 2);
  ctx.lineTo(gx + gw, gy + gh / 2);
  ctx.stroke();

  const pts = sp.points.slice(-20);
  const step = pts.length > 1 ? gw / (pts.length - 1) : gw;
  ctx.strokeStyle = ac;
  ctx.lineWidth = 2;
  ctx.beginPath();
  pts.forEach((v, i) => {
    const px = gx + i * step;
    const py = gy + gh - (Math.max(0, Math.min(100, Number(v) || 0)) / 100) * gh;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.stroke();
}

export function drawSegmentedWidget(ctx, w, x, y, width, height, pal) {
  const cy = y + height / 2;
  const ac = resolveAccent(w.accent, pal);
  const opts = (w.options || "A|B|C|D").split("|").filter(Boolean).slice(0, 4);
  ctx.textAlign = "left";
  ctx.fillStyle = w.disabled ? pal.muted : pal.text;
  ctx.fillText((w.label || "").slice(0, 10), x + 8, cy);

  const segX = x + 94;
  const segW = width - 100;
  const cellW = Math.floor(segW / Math.max(1, opts.length));
  opts.forEach((opt, i) => {
    const ox = segX + i * cellW;
    const active = Number(w.value) === i;
    ctx.fillStyle = active ? ac : pal.track;
    ctx.fillRect(ox + 1, y + 4, cellW - 2, height - 8);
    ctx.textAlign = "center";
    ctx.font = "bold 9px ui-monospace, Menlo, monospace";
    ctx.fillStyle = active ? (pal.light ? "#ffffff" : "#060910") : pal.text;
    ctx.fillText(opt.slice(0, 6), ox + cellW / 2, cy);
  });
}
