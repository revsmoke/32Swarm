/**
 * Interactive 320x240 CYD A2UI v0.9 canvas renderer & hit-tester.
 * Mirrors all 5 CYD layouts (face, overview, feed, widgets, card) + 4-tab bar.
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

const TABS = [
  { id: "face", label: "Face" },
  { id: "overview", label: "Swarm" },
  { id: "feed", label: "Feed" },
  { id: "widgets", label: "Deck" },
];

const W = 320;
const H = 240;

function hasTabBar(surface) {
  return Boolean(surface?.activeTab);
}

function drawColorFace(ctx, mood, cx, cy, nowMs, color) {
  ctx.fillStyle = color;
  const blink = mood === "idle" && Math.floor(nowMs / 120) % 36 === 18;
  if (mood === "sleep" || blink) {
    ctx.fillRect(cx - 32, cy - 2, 20, 4);
    ctx.fillRect(cx + 12, cy - 2, 20, 4);
    if (mood === "sleep") {
      ctx.font = "bold 11px ui-monospace, Menlo, monospace";
      ctx.textAlign = "left";
      ctx.fillText("zZ", cx + 36, cy - 10 - (Math.floor(nowMs / 400) % 4));
    }
    return;
  }
  if (mood === "error") {
    const shake = Math.floor(nowMs / 90) % 2 === 0 ? -2 : 2;
    ctx.strokeStyle = color;
    ctx.lineWidth = 3.5;
    for (const ex of [cx - 21 + shake, cx + 21 + shake]) {
      ctx.beginPath();
      ctx.moveTo(ex - 8, cy - 8); ctx.lineTo(ex + 8, cy + 8);
      ctx.moveTo(ex + 8, cy - 8); ctx.lineTo(ex - 8, cy + 8);
      ctx.stroke();
    }
    return;
  }
  if (mood === "done") {
    ctx.strokeStyle = color;
    ctx.lineWidth = 3.5;
    for (const ex of [cx - 21, cx + 21]) {
      ctx.beginPath();
      ctx.arc(ex, cy + 4, 9, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    }
    return;
  }
  const h = mood === "coding" ? 12 : 22;
  const dx = mood === "thinking" ? [-5, 0, 5, 0][Math.floor(nowMs / 350) % 4] : 0;
  ctx.fillRect(cx - 32 + dx, cy - h / 2, 20, h);
  ctx.fillRect(cx + 12 + dx, cy - h / 2, 20, h);
  ctx.fillStyle = "#06090f";
  ctx.fillRect(cx - 27 + dx, cy - h / 2 + 4, 4, 4);
  ctx.fillRect(cx + 17 + dx, cy - h / 2 + 4, 4, 4);
  if (mood === "needs_input") {
    ctx.fillStyle = color;
    const bounce = Math.round(Math.sin(nowMs / 150) * 3);
    ctx.fillRect(cx + 40, cy - 13 + bounce, 5, 16);
    ctx.fillRect(cx + 40, cy + 6 + bounce, 5, 5);
  }
}

function drawMetricsRow(ctx, metrics, y) {
  const list = metrics.slice(0, 3);
  if (!list.length) return;
  const gap = 6;
  const pw = Math.floor((W - 20 - (list.length - 1) * gap) / list.length);
  list.forEach((m, i) => {
    const x = 10 + i * (pw + gap);
    const ac = ACCENT_HEX[m.accent] || ACCENT_HEX.cyan;
    ctx.fillStyle = "#101826";
    ctx.fillRect(x, y, pw, 34);
    ctx.strokeStyle = ac;
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, pw - 1, 33);
    ctx.textAlign = "center";
    ctx.fillStyle = "#94a3b8";
    ctx.font = "bold 9px ui-monospace, Menlo, monospace";
    ctx.fillText((m.label || "").slice(0, 10), x + pw / 2, y + 10);
    ctx.fillStyle = ac;
    ctx.font = "bold 12px ui-monospace, Menlo, monospace";
    ctx.fillText((m.value || "").slice(0, 10), x + pw / 2, y + 24);
  });
}

function getWidgetRows(surface) {
  const maxCount = surface?.layout === "widgets" ? 4 : 2;
  const widgets = Array.isArray(surface?.widgets) ? surface.widgets.slice(0, maxCount) : [];
  if (!widgets.length) return [];
  const tabsOn = hasTabBar(surface);
  const contentTop = tabsOn ? 52 : 30;
  if (surface.layout === "widgets") {
    const top = contentTop + 4;
    const rowH = 29;
    const gap = 4;
    return widgets.map((w, i) => ({ w, x: 10, y: top + i * (rowH + gap), width: W - 20, height: rowH }));
  }
  const hasMetrics = Array.isArray(surface.metrics) && surface.metrics.length > 0;
  const rowH = tabsOn ? 22 : 24;
  const gap = tabsOn ? 3 : 4;
  const top = tabsOn
    ? (hasMetrics ? contentTop + 80 : contentTop + 56)
    : (hasMetrics ? contentTop + 90 : contentTop + 62);
  return widgets.map((w, i) => ({ w, x: 10, y: top + i * (rowH + gap), width: W - 20, height: rowH }));
}

function drawWidgets(ctx, surface) {
  for (const { w, x, y, width, height } of getWidgetRows(surface)) {
    const ac = ACCENT_HEX[w.accent] || ACCENT_HEX.cyan;
    ctx.fillStyle = w.disabled ? "#0a0e16" : "#111a28";
    ctx.fillRect(x, y, width, height);
    ctx.strokeStyle = w.disabled ? "#1e293b" : "#2b3b52";
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1);
    const cy = y + height / 2;
    ctx.font = "bold 10px ui-monospace, Menlo, monospace";
    if (w.kind === "check") {
      const bx = x + 8;
      const by = cy - 7;
      ctx.fillStyle = w.value ? ac : "#0b111c";
      ctx.fillRect(bx, by, 14, 14);
      ctx.strokeStyle = w.value ? ac : "#475569";
      ctx.strokeRect(bx + 0.5, by + 0.5, 13, 13);
      if (w.value) {
        ctx.fillStyle = "#060910";
        ctx.textAlign = "center";
        ctx.fillText("v", bx + 7, cy + 0.5);
      }
      ctx.textAlign = "left";
      ctx.fillStyle = w.disabled ? "#475569" : "#f1f5f9";
      ctx.fillText((w.label || "").slice(0, 22), bx + 22, cy);
    } else if (w.kind === "toggle") {
      ctx.textAlign = "left";
      ctx.fillStyle = w.disabled ? "#475569" : "#f1f5f9";
      ctx.fillText((w.label || "").slice(0, 18), x + 10, cy);
      const tx = x + width - 48;
      const ty = cy - 8;
      ctx.fillStyle = w.value ? ac : "#1e293b";
      ctx.fillRect(tx, ty, 38, 16);
      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(w.value ? tx + 22 : tx + 2, ty + 2, 14, 12);
    } else {
      ctx.textAlign = "left";
      ctx.fillStyle = w.disabled ? "#475569" : "#f1f5f9";
      ctx.fillText((w.label || "").slice(0, 14), x + 10, cy);
      const trackX = x + 132;
      const trackW = width - 178;
      const val = Math.max(0, Math.min(100, Number(w.value) || 0));
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(trackX, cy - 3, trackW, 6);
      ctx.fillStyle = ac;
      ctx.fillRect(trackX, cy - 3, Math.round((trackW * val) / 100), 6);
      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(trackX + Math.round((trackW * val) / 100) - 3, cy - 6, 6, 12);
      ctx.textAlign = "right";
      ctx.fillStyle = ac;
      ctx.fillText(`${val}%`, x + width - 8, cy);
    }
  }
}

export function drawCydCanvas(canvas, surface, nowMs) {
  const ctx = canvas?.getContext("2d");
  if (!ctx || !surface) return;
  const accent = ACCENT_HEX[surface.accent] || ACCENT_HEX.cyan;
  const tabsOn = hasTabBar(surface);
  const contentTop = tabsOn ? 52 : 30;

  ctx.fillStyle = "#060910";
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#0e1522";
  ctx.fillRect(0, 0, W, 25);
  ctx.fillStyle = accent;
  ctx.fillRect(0, 24, W, 2);

  ctx.font = "bold 11px ui-monospace, Menlo, monospace";
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.fillStyle = accent;
  ctx.fillText((surface.title || "32SWARM COMMANDER").slice(0, 22), 10, 12.5);
  if (surface.badge) {
    ctx.textAlign = "right";
    ctx.fillStyle = "#e2e8f0";
    ctx.fillText(surface.badge.slice(0, 12), W - 10, 12.5);
  }

  if (tabsOn) {
    const tw = W / TABS.length;
    TABS.forEach((tab, i) => {
      const tx = i * tw;
      const active = surface.activeTab === tab.id;
      ctx.fillStyle = active ? "#132236" : "#0a101b";
      ctx.fillRect(tx, 26, tw, 22);
      if (active) {
        ctx.fillStyle = ACCENT_HEX.cyan;
        ctx.fillRect(tx + 4, 46, tw - 8, 2);
      }
      ctx.textAlign = "center";
      ctx.font = "bold 10px ui-monospace, Menlo, monospace";
      ctx.fillStyle = active ? "#f8fafc" : "#64748b";
      ctx.fillText(tab.label, tx + tw / 2, 37);
    });
  }

  const tiles = Array.isArray(surface.tiles) ? surface.tiles.slice(0, 8) : [];
  if (surface.layout === "overview") {
    tiles.forEach((t, i) => {
      const x = 10 + (i % 4) * 76;
      const y = contentTop + 6 + Math.floor(i / 4) * 62;
      const c = MOOD_HEX[t.mood] || "#e2e8f0";
      ctx.fillStyle = "#111927";
      ctx.fillRect(x, y, 70, 54);
      ctx.strokeStyle = c;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x + 0.5, y + 0.5, 69, 53);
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
    if (!tiles.length) {
      ctx.textAlign = "center";
      ctx.fillStyle = "#64748b";
      ctx.font = "11px ui-monospace, Menlo, monospace";
      ctx.fillText("No active swarm faces yet.", W / 2, 122);
    }
  } else if (surface.layout === "feed") {
    const items = Array.isArray(surface.feedItems) ? surface.feedItems.slice(0, 5) : [];
    if (!items.length) {
      ctx.textAlign = "center";
      ctx.fillStyle = "#64748b";
      ctx.font = "11px ui-monospace, Menlo, monospace";
      ctx.fillText(surface.body || "No activity events yet.", W / 2, 122);
    } else {
      items.forEach((it, i) => {
        const y = contentTop + 6 + i * 27;
        const ac = ACCENT_HEX[it.accent] || ACCENT_HEX.cyan;
        ctx.fillStyle = "#101826";
        ctx.fillRect(10, y, W - 20, 23);
        ctx.fillStyle = ac;
        ctx.fillRect(10, y, 3, 23);
        ctx.font = "bold 9px ui-monospace, Menlo, monospace";
        ctx.textAlign = "left";
        ctx.fillText(it.tag.slice(0, 5), 18, y + 11.5);
        ctx.fillStyle = "#e2e8f0";
        ctx.font = "10px ui-monospace, Menlo, monospace";
        ctx.fillText((it.text || "").slice(0, 32), 54, y + 11.5);
      });
    }
  } else if (surface.layout === "widgets") {
    drawWidgets(ctx, surface);
  } else if (surface.layout === "face") {
    drawColorFace(ctx, surface.mood || "idle", W / 2, tabsOn ? 84 : 74, nowMs, accent);
    ctx.textAlign = "center";
    ctx.fillStyle = "#f8fafc";
    ctx.font = "bold 13px ui-monospace, Menlo, monospace";
    ctx.fillText((surface.headline || "").slice(0, 28), W / 2, tabsOn ? 118 : 114);
    ctx.fillStyle = "#94a3b8";
    ctx.font = "10.5px ui-monospace, Menlo, monospace";
    ctx.fillText((surface.subtext || "").slice(0, 34), W / 2, tabsOn ? 136 : 134);
    if (Array.isArray(surface.metrics) && surface.metrics.length > 0) {
      drawMetricsRow(ctx, surface.metrics, 156);
    }
  } else {
    ctx.textAlign = "left";
    ctx.fillStyle = accent;
    ctx.font = "bold 14px ui-monospace, Menlo, monospace";
    ctx.fillText((surface.headline || "").slice(0, 26), 12, contentTop + 14);
    ctx.fillStyle = "#cbd5e1";
    ctx.font = "10.5px ui-monospace, Menlo, monospace";
    ctx.fillText((surface.subtext || "").slice(0, 34), 12, contentTop + 32);
    const hasMetrics = Array.isArray(surface.metrics) && surface.metrics.length > 0;
    const hasWidgets = Array.isArray(surface.widgets) && surface.widgets.length > 0;
    if (hasMetrics) drawMetricsRow(ctx, surface.metrics, contentTop + 44);
    if (hasWidgets) {
      drawWidgets(ctx, surface);
    } else if (surface.body) {
      const by = hasMetrics ? contentTop + 92 : contentTop + 56;
      ctx.fillStyle = "#94a3b8";
      ctx.font = "10.5px ui-monospace, Menlo, monospace";
      ctx.fillText(String(surface.body).slice(0, 38), 12, by);
      if (surface.body.length > 38) ctx.fillText(String(surface.body).slice(38, 76), 12, by + 16);
    }
    if (typeof surface.progress === "number" && surface.progress >= 0) {
      ctx.fillStyle = "#162033";
      ctx.fillRect(12, 186, W - 24, 9);
      ctx.fillStyle = accent;
      ctx.fillRect(12, 186, Math.round(((W - 24) * Math.min(100, surface.progress)) / 100), 9);
    }
  }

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

export function hitTestCydCanvas(surface, x, y) {
  if (!surface) return null;
  if (hasTabBar(surface) && y >= 26 && y <= 48) {
    const idx = Math.floor((x / W) * TABS.length);
    if (idx >= 0 && idx < TABS.length) return { actionId: `tab:${TABS[idx].id}` };
  }
  const buttons = Array.isArray(surface.buttons) ? surface.buttons.slice(0, 4) : [];
  if (buttons.length > 0 && y >= H - 36 && y <= H - 10) {
    const gap = 6;
    const bw = Math.floor((W - 20 - (buttons.length - 1) * gap) / buttons.length);
    for (let i = 0; i < buttons.length; i++) {
      const bx = 10 + i * (bw + gap);
      if (x >= bx && x <= bx + bw && !buttons[i].disabled) {
        return { actionId: buttons[i].id };
      }
    }
  }
  if (surface.layout === "overview") {
    const top = (hasTabBar(surface) ? 52 : 30) + 6;
    const tiles = Array.isArray(surface.tiles) ? surface.tiles.slice(0, 8) : [];
    for (let i = 0; i < tiles.length; i++) {
      const tx = 10 + (i % 4) * 76;
      const ty = top + Math.floor(i / 4) * 62;
      if (x >= tx && x <= tx + 70 && y >= ty && y <= ty + 54) return { actionId: `tile:${i}` };
    }
  }
  for (const row of getWidgetRows(surface)) {
    if (row.w.disabled) continue;
    if (x >= row.x && x <= row.x + row.width && y >= row.y && y <= row.y + row.height) {
      if (row.w.kind === "slider") {
        const trackX = row.x + 132;
        const trackW = row.width - 178;
        const pct = Math.max(0, Math.min(100, Math.round(((x - trackX) / trackW) * 100)));
        return { actionId: `widget:${row.w.id}`, payload: { text: String(pct) } };
      }
      return { actionId: `widget:${row.w.id}`, payload: { text: row.w.value ? "0" : "1" } };
    }
  }
  return null;
}
