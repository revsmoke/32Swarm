/**
 * 128x64 Heltec V4.3 0.96" OLED virtual renderer (Super-Conductor & Pocket Super-Satellite).
 * Mirrors physical Heltec layout with HUD mood colors matching oled-renderer.js.
 */
import { MOOD_COLORS } from "./oled-renderer.js";

const W = 128;
const H = 64;
const BG = "#030508";

const SHORT_MOOD = {
  idle: "IDLE",
  thinking: "THNK",
  coding: "CODE",
  needs_input: "INPT!",
  done: "DONE",
  error: "ERR!",
  sleep: "Zzz",
};

function fgFor(mood) {
  return MOOD_COLORS[mood] || MOOD_COLORS.idle;
}

function px(ctx, x, y, w = 1, h = 1) {
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

function collectSessions(boards, virtualSessions) {
  const list = [];
  const sortedBoards = [...boards].sort((a, b) => a.slot - b.slot);
  for (const b of sortedBoards) {
    if (b.online || b.sessionId || b.label || b.mood !== "idle") {
      list.push({
        slot: b.slot,
        label: b.label || `Face #${b.slot}`,
        subtext: b.subtext || "Ready",
        mood: b.mood || "idle",
        alert: b.mood === "needs_input" || b.mood === "error",
      });
    }
  }
  for (const v of virtualSessions) {
    list.push({
      slot: 0,
      label: v.label || "Virtual",
      subtext: v.subtext || "",
      mood: v.mood || "idle",
      alert: v.mood === "needs_input" || v.mood === "error",
    });
  }
  return list;
}

function drawIdentifyScreen(ctx, node, nowMs) {
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);

  // Pulsing bright white 3px border on crisp dark OLED background
  const pulseOn = Math.floor(nowMs / 260) % 2 === 0;
  ctx.fillStyle = pulseOn ? MOOD_COLORS.identify : "#94a3b8";
  px(ctx, 0, 0, W, 3);
  px(ctx, 0, H - 3, W, 3);
  px(ctx, 0, 0, 3, H);
  px(ctx, W - 3, 0, 3, H);

  ctx.fillStyle = MOOD_COLORS.identify;
  const roleText = node.role === "super_conductor" ? "SUPER-CND" : "SUPER-SAT";
  ctx.font = "bold 9px ui-monospace, Menlo, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillText(roleText, W / 2, 6);

  const hex4 = (node.mac || "0000").replace(/:/g, "").slice(-4);
  ctx.font = "bold 26px ui-monospace, Menlo, monospace";
  ctx.textBaseline = "middle";
  ctx.fillText(hex4, W / 2, 33);

  ctx.font = "bold 9px ui-monospace, Menlo, monospace";
  ctx.textBaseline = "bottom";
  ctx.fillText("<< IDENTIFY >>", W / 2, H - 6);
}

function drawCompactFace(ctx, mood, nowMs, cx, cy) {
  const fg = fgFor(mood);
  ctx.fillStyle = fg;
  const lx = cx - 12;
  const rx = cx + 12;
  const tick = Math.floor(nowMs / 100);

  switch (mood) {
    case "thinking": {
      const p = Math.floor(nowMs / 340) % 4;
      const ox = [-3, 0, 3, 0][p];
      const oy = [0, -2, 0, 1][p];
      px(ctx, lx - 4 + ox, cy - 6 + oy, 8, 9);
      px(ctx, rx - 4 + ox, cy - 6 + oy, 8, 9);
      const active = Math.floor(nowMs / 260) % 3;
      for (let i = 0; i < 3; i++) {
        px(ctx, cx - 8 + i * 7, cy + 11, i === active ? 3 : 2, i === active ? 3 : 2);
      }
      break;
    }
    case "coding": {
      px(ctx, lx - 5, cy - 4, 10, 5);
      px(ctx, rx - 5, cy - 4, 10, 5);
      const scroll = Math.floor(nowMs / 110);
      for (let i = 0; i < 4; i++) {
        const sx = 4 + ((i * 14 + scroll * 3) % 48);
        px(ctx, sx, cy + 9 + (i % 2) * 3, 5, 2);
      }
      break;
    }
    case "needs_input": {
      px(ctx, lx - 6, cy - 7, 9, 13);
      px(ctx, rx - 6, cy - 7, 9, 13);
      ctx.fillStyle = BG;
      px(ctx, lx - 3, cy - 3, 2, 2);
      px(ctx, rx - 3, cy - 3, 2, 2);
      ctx.fillStyle = fg;
      const b = Math.round(Math.sin(nowMs / 140) * 2);
      px(ctx, cx + 22, cy - 9 + b, 3, 10);
      px(ctx, cx + 22, cy + 3 + b, 3, 3);
      break;
    }
    case "done": {
      for (let dx = -5; dx <= 5; dx++) {
        const dy = Math.round((dx * dx) / 6) - 3;
        px(ctx, lx + dx, cy + dy, 2, 2);
        px(ctx, rx + dx, cy + dy, 2, 2);
      }
      const tw = Math.floor(nowMs / 220) % 2 === 0;
      px(ctx, tw ? 8 : 50, cy - 12, 3, 1);
      px(ctx, tw ? 9 : 51, cy - 13, 1, 3);
      break;
    }
    case "error": {
      const sh = Math.floor(nowMs / 80) % 2 === 0 ? -1 : 1;
      for (let i = -4; i <= 4; i++) {
        px(ctx, lx + i + sh, cy + i, 2, 2);
        px(ctx, lx + i + sh, cy - i, 2, 2);
        px(ctx, rx + i + sh, cy + i, 2, 2);
        px(ctx, rx + i + sh, cy - i, 2, 2);
      }
      break;
    }
    case "sleep": {
      px(ctx, lx - 5, cy + 1, 10, 2);
      px(ctx, rx - 5, cy + 1, 10, 2);
      const dr = Math.floor(nowMs / 400) % 3;
      ctx.font = "bold 8px ui-monospace, Menlo, monospace";
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText("zZ", cx + 14, cy - 12 - dr);
      break;
    }
    default: {
      const cycle = tick % 42;
      const blink = cycle === 20 || cycle === 21;
      const gl = cycle >= 28 && cycle <= 34 ? -3 : cycle >= 6 && cycle <= 12 ? 3 : 0;
      if (blink) {
        px(ctx, lx - 5 + gl, cy, 10, 2);
        px(ctx, rx - 5 + gl, cy, 10, 2);
      } else {
        px(ctx, lx - 5 + gl, cy - 6, 9, 12);
        px(ctx, rx - 5 + gl, cy - 6, 9, 12);
        ctx.fillStyle = BG;
        px(ctx, lx - 3 + gl, cy - 4, 2, 2);
        px(ctx, rx - 3 + gl, cy - 4, 2, 2);
      }
      break;
    }
  }
}

function drawSuperConductor(ctx, node, boards, sessions, nowMs) {
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);

  // Top telemetry bar
  ctx.fillStyle = "#7dd3fc";
  ctx.font = "bold 8px ui-monospace, Menlo, monospace";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  const satCount = boards.filter((b) => b.role === "satellite" && b.online).length;
  ctx.fillText(`SUPER-CND USB C3:${satCount} LR:${sessions.length}`, 2, 2);

  ctx.fillStyle = "#334155";
  px(ctx, 0, 11, W, 1);

  const pageCount = Math.max(1, Math.ceil(sessions.length / 4));
  const pageIdx = Math.floor(nowMs / 3500) % pageCount;

  if (sessions.length === 0) {
    ctx.fillStyle = "#94a3b8";
    ctx.font = "8px ui-monospace, Menlo, monospace";
    ctx.fillText("Swarm ready - standby", 8, 28);
  } else {
    ctx.font = "8px ui-monospace, Menlo, monospace";
    const start = pageIdx * 4;
    const end = Math.min(sessions.length, start + 4);
    for (let i = start; i < end; i++) {
      const s = sessions[i];
      const y = 14 + (i - start) * 10;
      ctx.fillStyle = fgFor(s.mood);
      const prefix = s.slot > 0 ? `#${s.slot}` : "V";
      const label = s.label.slice(0, 10).padEnd(10, " ");
      const tag = SHORT_MOOD[s.mood] || "IDLE";
      ctx.fillText(`${prefix} ${label} ${tag}`, 2, y);
    }
  }

  // Bottom bar
  ctx.fillStyle = "#334155";
  px(ctx, 0, 53, W, 1);
  const hasAlert = sessions.some((s) => s.alert);
  const batt = node.battPct >= 255 ? "USB" : `${node.battPct}%`;
  ctx.fillStyle = hasAlert && Math.floor(nowMs / 350) % 2 === 0 ? "#fbbf24" : "#94a3b8";
  ctx.font = "bold 8px ui-monospace, Menlo, monospace";
  ctx.textAlign = "left";
  ctx.fillText(`BATT:${batt}`, 2, 55);
  if (pageCount > 1) {
    ctx.fillStyle = "#7dd3fc";
    ctx.textAlign = "center";
    ctx.fillText(`P${pageIdx + 1}/${pageCount}`, W / 2, 55);
  }
  ctx.fillStyle = hasAlert && Math.floor(nowMs / 350) % 2 === 0 ? "#fbbf24" : "#94a3b8";
  ctx.textAlign = "right";
  ctx.fillText(hasAlert ? "! ALERT" : node.online ? "ONLINE" : "OFFLINE", W - 2, 55);
}

function drawSuperSatellite(ctx, node, sessions, nowMs) {
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);

  const alertIdx = sessions.findIndex((s) => s.alert);
  const activeIdx = alertIdx !== -1 ? alertIdx : 0;
  const active = sessions[activeIdx] || {
    slot: 0,
    label: "Standby",
    subtext: "915 MHz Ready",
    mood: "idle",
    alert: false,
  };

  // Top bar: sliding 4-pill window matching SuperOledRenderer.cpp + RSSI + Battery
  ctx.font = "bold 8px ui-monospace, Menlo, monospace";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  const pillStart = Math.floor(activeIdx / 4) * 4;
  const pillCount = Math.max(1, Math.min(4, sessions.length - pillStart));
  for (let i = 0; i < pillCount; i++) {
    const idx = pillStart + i;
    const x = 2 + i * 13;
    const isSel = idx === activeIdx;
    const isAlert = Boolean(sessions[idx]?.alert);
    ctx.fillStyle = isSel ? fgFor(active.mood) : isAlert ? "#fbbf24" : "#1e293b";
    px(ctx, x, 1, 11, 9);
    ctx.fillStyle = isSel ? BG : "#cbd5e1";
    ctx.fillText(isAlert && !isSel ? "!" : String(idx + 1), x + 3, 2);
  }
  if (pillStart === 0 && sessions.length > 4) {
    ctx.fillStyle = "#7dd3fc";
    ctx.textAlign = "left";
    ctx.fillText(`+${sessions.length - 4}`, 2 + pillCount * 13 + 1, 2);
  } else if (pillStart > 0) {
    ctx.fillStyle = "#7dd3fc";
    ctx.textAlign = "left";
    ctx.fillText(`p${Math.floor(pillStart / 4) + 1}`, 2 + pillCount * 13 + 1, 2);
  }

  const batt = node.battPct >= 255 ? "USB" : `${node.battPct}%`;
  ctx.fillStyle = "#fde68a";
  ctx.textAlign = "right";
  ctx.fillText(`${node.rssi}dB ${batt}`, W - 2, 2);

  ctx.fillStyle = "#334155";
  px(ctx, 0, 11, W, 1);

  // Left half: animated face
  drawCompactFace(ctx, active.mood, nowMs, 31, 32);

  // Divider
  ctx.fillStyle = "#1e293b";
  px(ctx, 63, 13, 1, 39);

  // Right half: label, subtext, mood, slot/VRT
  const fg = fgFor(active.mood);
  ctx.fillStyle = fg;
  ctx.font = "bold 9px ui-monospace, Menlo, monospace";
  ctx.textAlign = "left";
  ctx.fillText(active.label.slice(0, 10), 66, 15);

  ctx.fillStyle = "#cbd5e1";
  ctx.font = "8px ui-monospace, Menlo, monospace";
  ctx.fillText((active.subtext || "Active").slice(0, 11), 66, 27);

  ctx.fillStyle = fg;
  ctx.font = "bold 8px ui-monospace, Menlo, monospace";
  const slotTag = active.slot > 0 ? `#${active.slot}` : "VRT";
  ctx.fillText(`${SHORT_MOOD[active.mood] || "IDLE"} ${slotTag}`, 66, 40);

  // Bottom hint strip
  ctx.fillStyle = "#334155";
  px(ctx, 0, 53, W, 1);
  ctx.fillStyle = "#94a3b8";
  ctx.font = "7px ui-monospace, Menlo, monospace";
  ctx.fillText("1x:Next 2x:ACK Hold:Act", 3, 55);
}

function drawSuperMicroMessage(ctx, msg, nowMs) {
  const fg = fgFor(msg.mood || "coding");
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = fg;
  ctx.fillRect(0, 0, W, 13);

  ctx.fillStyle = BG;
  ctx.font = "bold 9px ui-monospace, Menlo, monospace";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText((msg.title || "MSG").slice(0, 15), 4, 2);

  const remSec = Math.max(1, Math.ceil((msg.expiresAtMs - nowMs) / 1000));
  ctx.textAlign = "right";
  ctx.fillText(`${remSec}s`, W - 4, 2);

  ctx.fillStyle = fg;
  ctx.font = "9px ui-monospace, Menlo, monospace";
  ctx.textAlign = "left";
  const text = String(msg.text || "");
  for (let i = 0; i < 3; i++) {
    const slice = text.slice(i * 19, (i + 1) * 19).trim();
    if (!slice) break;
    ctx.fillText(slice, 4, 18 + i * 13);
  }
}

function drawSuperQuestion(ctx, q, nowMs) {
  const fg = fgFor("needs_input");
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = fg;
  ctx.fillRect(0, 0, W, 13);

  ctx.fillStyle = BG;
  ctx.font = "bold 9px ui-monospace, Menlo, monospace";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(`? ${(q.wirePrompt || q.prompt || "").slice(0, 14)}`, 4, 2);

  const remSec = Math.max(1, Math.ceil((q.expiresAtMs - nowMs) / 1000));
  ctx.textAlign = "right";
  ctx.fillText(`${remSec}s`, W - 4, 2);

  const opts = (q.wireOptions || "Yes|No").split("|").filter(Boolean).slice(0, 4);
  const sel = Math.floor(nowMs / 1500) % Math.max(1, opts.length);
  const pillW = Math.floor((W - 8 - (opts.length - 1) * 4) / Math.max(1, opts.length));
  opts.forEach((opt, i) => {
    const x = 4 + i * (pillW + 4);
    const isSel = i === sel;
    ctx.fillStyle = isSel ? fg : "#1e293b";
    px(ctx, x, 22, pillW, 18);
    ctx.fillStyle = isSel ? BG : "#e2e8f0";
    ctx.font = "bold 8px ui-monospace, Menlo, monospace";
    ctx.textAlign = "center";
    ctx.fillText(opt.slice(0, Math.max(3, Math.floor(pillW / 5))), x + pillW / 2, 27);
  });

  ctx.fillStyle = "#334155";
  px(ctx, 0, 53, W, 1);
  ctx.fillStyle = "#94a3b8";
  ctx.font = "7px ui-monospace, Menlo, monospace";
  ctx.textAlign = "left";
  ctx.fillText("1x:Pick Hold:OK 2x:X", 3, 55);
}

function questionTargetsSuperNode(q, node, nowMs) {
  if (!q || q.status !== "pending" || q.expiresAtMs <= nowMs) return false;
  const targets = Array.isArray(q.targetMacs) ? q.targetMacs : [];
  return targets.includes("*") || targets.includes("super") || targets.includes(node.mac);
}

export function renderSuperOled(
  canvas,
  node,
  boards,
  virtualSessions,
  nowMs,
  identifyActive,
  activeQuestion = null,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  if (identifyActive) {
    drawIdentifyScreen(ctx, node, nowMs);
    return;
  }

  if (questionTargetsSuperNode(activeQuestion, node, nowMs)) {
    drawSuperQuestion(ctx, activeQuestion, nowMs);
    return;
  }

  if (node.microMessage && node.microMessage.expiresAtMs > nowMs) {
    drawSuperMicroMessage(ctx, node.microMessage, nowMs);
    return;
  }

  const sessions = collectSessions(boards, virtualSessions);
  if (node.role === "super_conductor") {
    drawSuperConductor(ctx, node, boards, sessions, nowMs);
  } else {
    drawSuperSatellite(ctx, node, sessions, nowMs);
  }
}
