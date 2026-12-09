/**
 * 72x40 1-bit virtual OLED renderer mirroring ESP32-C3 Swarm Faces PROTOCOL.md.
 */

const W = 72;
const H = 40;
const BG = "#030508";

export const MOOD_COLORS = {
  idle: "#e8f1ff",
  thinking: "#38bdf8",
  coding: "#34d399",
  needs_input: "#fbbf24",
  done: "#a3e635",
  error: "#fb7185",
  sleep: "#818cf8",
  identify: "#ffffff",
};

function fgForMood(mood) {
  return MOOD_COLORS[mood] || MOOD_COLORS.idle;
}

function px(ctx, x, y, w = 1, h = 1) {
  ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
}

function drawRoundedEye(ctx, cx, cy, rw, rh) {
  const x0 = Math.round(cx - rw / 2);
  const y0 = Math.round(cy - rh / 2);
  ctx.fillRect(x0 + 1, y0, rw - 2, rh);
  ctx.fillRect(x0, y0 + 1, rw, rh - 2);
}

function drawDiagonalX(ctx, cx, cy, size) {
  for (let i = -size; i <= size; i++) {
    px(ctx, cx + i, cy + i, 2, 2);
    px(ctx, cx + i, cy - i, 2, 2);
  }
}

function drawHappyArc(ctx, cx, cy) {
  for (let dx = -6; dx <= 6; dx++) {
    const dy = Math.round((dx * dx) / 7) - 4;
    px(ctx, cx + dx, cy + dy, 2, 2);
  }
}

function drawIdentifyScreen(ctx, board, nowMs) {
  const flash = Math.floor(nowMs / 180) % 2 === 0;
  ctx.fillStyle = flash ? MOOD_COLORS.identify : BG;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = flash ? BG : MOOD_COLORS.identify;

  ctx.font = "bold 16px ui-monospace, Menlo, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(`#${board.slot}`, W / 2, 14);

  const macSuffix = board.mac.replace(/:/g, "").slice(-4);
  ctx.font = "bold 10px ui-monospace, Menlo, monospace";
  ctx.fillText(macSuffix, W / 2, 30);
}

function drawLabelView(ctx, board) {
  const fg = fgForMood(board.mood);
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = fg;
  ctx.fillRect(0, 0, W, 11);

  ctx.fillStyle = BG;
  ctx.font = "bold 8px ui-monospace, Menlo, monospace";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(`#${board.slot} ${board.mood.toUpperCase().slice(0, 8)}`, 3, 2);

  ctx.fillStyle = fg;
  ctx.font = "bold 9px ui-monospace, Menlo, monospace";
  ctx.fillText((board.label || `Board #${board.slot}`).slice(0, 11), 3, 15);

  ctx.font = "8px ui-monospace, Menlo, monospace";
  ctx.fillText((board.subtext || (board.mac || "").slice(-5)).slice(0, 12), 3, 28);
}

function drawMicroMessageView(ctx, msg, fallbackMood) {
  const fg = fgForMood(msg.mood || fallbackMood || "coding");
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = fg;
  ctx.fillRect(0, 0, W, 11);

  ctx.fillStyle = BG;
  ctx.font = "bold 8px ui-monospace, Menlo, monospace";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText((msg.title || "MSG").slice(0, 11), 3, 2);

  ctx.fillStyle = fg;
  ctx.font = "8px ui-monospace, Menlo, monospace";
  const text = String(msg.text || "");
  ctx.fillText(text.slice(0, 12), 3, 14);
  if (text.length > 12) {
    ctx.fillText(text.slice(12, 24), 3, 26);
  }
}

function questionTargetsBoard(q, board, nowMs) {
  if (!q || q.status !== "pending" || q.expiresAtMs <= nowMs || q.superOnly) return false;
  const targets = Array.isArray(q.targetMacs) ? q.targetMacs : [];
  return targets.includes("*") || targets.includes(board.mac);
}

function drawQuestionView(ctx, q, nowMs) {
  const fg = MOOD_COLORS.needs_input;
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = fg;
  ctx.fillRect(0, 0, W, 11);

  ctx.fillStyle = BG;
  ctx.font = "bold 8px ui-monospace, Menlo, monospace";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(`? ${(q.wirePrompt || q.prompt || "").slice(0, 10)}`, 2, 2);

  const opts = (q.wireOptions || "Yes|No").split("|").filter(Boolean).slice(0, 4);
  const activeIdx = Math.floor(nowMs / 1200) % Math.max(1, opts.length);
  const label = opts[activeIdx] || "Yes";
  ctx.fillStyle = fg;
  ctx.fillRect(3, 15, W - 6, 12);
  ctx.fillStyle = BG;
  ctx.font = "bold 8px ui-monospace, Menlo, monospace";
  ctx.textAlign = "center";
  ctx.fillText(`> ${label.slice(0, 9)}`, W / 2, 17);

  ctx.fillStyle = "#94a3b8";
  ctx.font = "7px ui-monospace, Menlo, monospace";
  ctx.textAlign = "left";
  ctx.fillText(`${activeIdx + 1}/${opts.length} H:OK`, 3, 30);
  const remSec = Math.max(1, Math.ceil((q.expiresAtMs - nowMs) / 1000));
  ctx.textAlign = "right";
  ctx.fillText(`${remSec}s`, W - 3, 30);
}

export function renderOledFace(ctx, board, nowMs, activeQuestion = null) {
  if (board.identifyUntilMs && board.identifyUntilMs > nowMs) {
    drawIdentifyScreen(ctx, board, nowMs);
    return;
  }

  if (questionTargetsBoard(activeQuestion, board, nowMs)) {
    drawQuestionView(ctx, activeQuestion, nowMs);
    return;
  }

  if (board.microMessage && board.microMessage.expiresAtMs > nowMs) {
    drawMicroMessageView(ctx, board.microMessage, board.mood);
    return;
  }

  if (board.showingLabel) {
    drawLabelView(ctx, board);
    return;
  }

  const fg = fgForMood(board.mood);
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = fg;

  const swarmTick = Math.floor(nowMs / 100);
  const leftX = 22;
  const rightX = 50;
  const eyeY = 18;

  switch (board.mood) {
    case "idle": {
      const cycle = swarmTick % 42;
      const isBlink = cycle === 20 || cycle === 21;
      const glance =
        cycle >= 28 && cycle <= 34 ? -4 : cycle >= 6 && cycle <= 12 ? 4 : 0;
      if (isBlink) {
        px(ctx, leftX - 6 + glance, eyeY, 12, 2);
        px(ctx, rightX - 6 + glance, eyeY, 12, 2);
      } else {
        drawRoundedEye(ctx, leftX + glance, eyeY, 11, 14);
        drawRoundedEye(ctx, rightX + glance, eyeY, 11, 14);
        ctx.fillStyle = BG;
        px(ctx, leftX + glance - 2, eyeY - 4, 2, 2);
        px(ctx, rightX + glance - 2, eyeY - 4, 2, 2);
      }
      break;
    }

    case "thinking": {
      const phase = Math.floor(nowMs / 360) % 4;
      const offsetX = [-4, 0, 4, 0][phase];
      const offsetY = [0, -2, 0, 1][phase];
      drawRoundedEye(ctx, leftX + offsetX, eyeY - 2 + offsetY, 10, 11);
      drawRoundedEye(ctx, rightX + offsetX, eyeY - 2 + offsetY, 10, 11);

      // 3-dot progress bar
      const activeDot = Math.floor(nowMs / 280) % 3;
      for (let i = 0; i < 3; i++) {
        const dx = 26 + i * 10;
        const size = i === activeDot ? 4 : 2;
        const dy = i === activeDot ? 32 : 33;
        px(ctx, dx - size / 2, dy, size, size);
      }
      break;
    }

    case "coding": {
      // Focused squinted eyes
      drawRoundedEye(ctx, leftX, eyeY - 3, 13, 6);
      drawRoundedEye(ctx, rightX, eyeY - 3, 13, 6);
      ctx.fillStyle = BG;
      px(ctx, leftX - 2, eyeY - 4, 3, 2);
      px(ctx, rightX + 1, eyeY - 4, 3, 2);

      // Animated code sparks along bottom
      ctx.fillStyle = fg;
      const scroll = Math.floor(nowMs / 110);
      for (let i = 0; i < 6; i++) {
        const sx = ((i * 13 + scroll * 3) % (W - 6)) + 2;
        const sw = 3 + ((i + scroll) % 5);
        px(ctx, sx, 31 + (i % 2) * 3, sw, 2);
      }
      break;
    }

    case "needs_input": {
      // Wide alert eyes + bouncing ! badge
      drawRoundedEye(ctx, 18, eyeY, 12, 16);
      drawRoundedEye(ctx, 42, eyeY, 12, 16);
      ctx.fillStyle = BG;
      px(ctx, 17, eyeY - 2, 3, 3);
      px(ctx, 41, eyeY - 2, 3, 3);

      ctx.fillStyle = fg;
      const bounce = Math.round(Math.sin(nowMs / 140) * 3);
      px(ctx, 60, 8 + bounce, 4, 13);
      px(ctx, 60, 24 + bounce, 4, 4);
      break;
    }

    case "done": {
      drawHappyArc(ctx, leftX, eyeY + 2);
      drawHappyArc(ctx, rightX, eyeY + 2);

      // Twinkling sparkles
      const twinkle = Math.floor(nowMs / 220) % 2 === 0;
      const pts = twinkle
        ? [
            [8, 8],
            [63, 10],
            [36, 33],
          ]
        : [
            [11, 31],
            [61, 30],
            [36, 7],
          ];
      for (const [sx, sy] of pts) {
        px(ctx, sx - 2, sy, 5, 1);
        px(ctx, sx, sy - 2, 1, 5);
      }
      break;
    }

    case "error": {
      const shake = Math.floor(nowMs / 80) % 2 === 0 ? -2 : 2;
      drawDiagonalX(ctx, leftX + shake, eyeY, 5);
      drawDiagonalX(ctx, rightX + shake, eyeY, 5);
      // Jagged mouth
      for (let i = 0; i < 6; i++) {
        px(ctx, 24 + i * 4 + shake, 32 + (i % 2 === 0 ? 0 : 2), 3, 2);
      }
      break;
    }

    case "sleep": {
      // Closed - - eyes + floating z Z
      px(ctx, leftX - 6, eyeY + 2, 12, 2);
      px(ctx, rightX - 6, eyeY + 2, 12, 2);
      const drift = Math.floor(nowMs / 400) % 4;
      ctx.font = "bold 8px ui-monospace, Menlo, monospace";
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText("z", 54, 12 - drift);
      ctx.font = "bold 10px ui-monospace, Menlo, monospace";
      ctx.fillText("Z", 60, 4 - (drift % 3));
      break;
    }
  }
}

export function computeLedIntensity(mood, nowMs) {
  switch (mood) {
    case "thinking":
      return 0.5 + 0.5 * Math.sin(nowMs / 450);
    case "needs_input":
      return Math.floor(nowMs / 320) % 2 === 0 ? 1 : 0.12;
    case "done":
      return (nowMs % 2400) < 420 ? 0.95 : 0;
    case "error":
      return Math.floor(nowMs / 130) % 2 === 0 ? 1 : 0;
    default:
      return 0;
  }
}
