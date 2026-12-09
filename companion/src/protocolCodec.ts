import {
  isBoardRole,
  isRemoteAction,
  isSuperNodeRole,
  isSwarmGesture,
  isSwarmMood,
  MAX_LABEL_LEN,
  MAX_SUBTEXT_LEN,
  normalizeMac,
  sanitizeAscii,
  shortWireSid,
  type ConductorMessage,
  type DaemonCommand,
  type QuestionAnswerVia,
} from "./protocol.js";

export function serializeDaemonCommand(command: DaemonCommand): string {
  switch (command.type) {
    case "conductor_hello":
      return `${JSON.stringify({ type: "conductor_hello", tick: Math.max(0, Math.floor(command.tick)) })}\n`;
    case "set_board": {
      const mac = normalizeMac(command.mac) ?? command.mac.trim().toUpperCase();
      return `${JSON.stringify({
        type: "set_board",
        mac,
        slot: Math.max(0, Math.floor(command.slot)),
        mood: command.mood,
        label: sanitizeAscii(command.label, MAX_LABEL_LEN),
        subtext: sanitizeAscii(command.subtext, MAX_SUBTEXT_LEN),
        identify: Boolean(command.identify),
      })}\n`;
    }
    case "broadcast_mood": {
      const payload: Record<string, unknown> = { type: "broadcast_mood", mood: command.mood };
      if (command.label !== undefined) payload.label = sanitizeAscii(command.label, MAX_LABEL_LEN);
      if (command.subtext !== undefined) payload.subtext = sanitizeAscii(command.subtext, MAX_SUBTEXT_LEN);
      return `${JSON.stringify(payload)}\n`;
    }
    case "session_sync": {
      const payload: Record<string, unknown> = {
        type: "session_sync",
        sid: shortWireSid(command.sid),
        slot: Math.max(0, Math.floor(command.slot)),
        mood: command.mood,
        label: sanitizeAscii(command.label, MAX_LABEL_LEN),
        subtext: sanitizeAscii(command.subtext, MAX_SUBTEXT_LEN),
      };
      if (command.hook) payload.hook = sanitizeAscii(command.hook, 24);
      return `${JSON.stringify(payload)}\n`;
    }
    case "session_remove":
      return `${JSON.stringify({ type: "session_remove", sid: shortWireSid(command.sid) })}\n`;
    case "super_identify": {
      const mac = normalizeMac(command.mac) ?? command.mac.trim().toUpperCase();
      return `${JSON.stringify({ type: "super_identify", mac })}\n`;
    }
    case "wifi_config":
      return `${JSON.stringify({
        type: "wifi_config",
        ssid: sanitizeAscii(command.ssid, 64),
        pass: sanitizeAscii(command.pass, 64),
        url: sanitizeAscii(command.url, 128),
        token: sanitizeAscii(command.token, 128),
      })}\n`;
    case "wifi_scan":
      return `${JSON.stringify({ type: "wifi_scan" })}\n`;
    case "conductor_demote":
      return `${JSON.stringify({ type: "conductor_demote" })}\n`;
    case "micro_message": {
      const mac = normalizeMac(command.mac) ?? command.mac.trim().toUpperCase();
      const durationMs = Math.max(1500, Math.min(30000, Math.floor(command.durationMs || 8000)));
      const payload: Record<string, unknown> = {
        type: "micro_message",
        mac,
        title: sanitizeAscii(command.title || "MSG", MAX_LABEL_LEN) || "MSG",
        text: sanitizeAscii(command.text, MAX_SUBTEXT_LEN),
        durationMs,
      };
      if (command.mood) payload.mood = command.mood;
      return `${JSON.stringify(payload)}\n`;
    }
    case "question_ask": {
      const mac = normalizeMac(command.mac) ?? command.mac.trim().toUpperCase();
      const timeoutMs = Math.max(5000, Math.min(300000, Math.floor(command.timeoutMs || 60000)));
      const payload: Record<string, unknown> = {
        type: "question_ask",
        mac,
        qid: Math.max(1, Math.floor(command.qid)),
        prompt: sanitizeAscii(command.prompt || "Question?", MAX_LABEL_LEN) || "Question?",
        options: sanitizeAscii(command.options || "Yes|No", MAX_SUBTEXT_LEN) || "Yes|No",
        timeoutMs,
      };
      if (command.superOnly) payload.superOnly = true;
      return `${JSON.stringify(payload)}\n`;
    }
    case "question_clear":
      return `${JSON.stringify({ type: "question_clear", qid: Math.max(0, Math.floor(command.qid)) })}\n`;
  }
}

export function parseConductorObject(raw: unknown): ConductorMessage | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;

  if (obj.type === "board_seen") {
    const mac = normalizeMac(obj.mac);
    if (!mac || !isBoardRole(obj.role) || !isSwarmMood(obj.mood)) return null;
    return {
      type: "board_seen",
      mac,
      role: obj.role,
      slot: typeof obj.slot === "number" && Number.isFinite(obj.slot) ? Math.floor(obj.slot) : 0,
      mood: obj.mood,
      showingLabel: Boolean(obj.showingLabel),
      sleeping: Boolean(obj.sleeping),
      rssi: typeof obj.rssi === "number" && Number.isFinite(obj.rssi) ? Math.floor(obj.rssi) : 0,
      uptime: typeof obj.uptime === "number" && Number.isFinite(obj.uptime) ? Math.floor(obj.uptime) : 0,
    };
  }

  if (obj.type === "button" || obj.type === "button_event") {
    const mac = normalizeMac(obj.mac);
    if (!mac || !isSwarmGesture(obj.gesture)) return null;
    return {
      type: "button",
      mac,
      gesture: obj.gesture,
      showingLabel: Boolean(obj.showingLabel ?? obj.showLabel),
      sleeping: Boolean(obj.sleeping),
      acked: Boolean(obj.acked),
    };
  }

  if (obj.type === "super_seen") {
    const mac = normalizeMac(obj.mac);
    if (!mac || !isSuperNodeRole(obj.role)) return null;
    const num = (v: unknown, def = 0) => (typeof v === "number" && Number.isFinite(v) ? v : def);
    return {
      type: "super_seen",
      mac,
      role: obj.role,
      rssi: Math.round(num(obj.rssi)),
      snr: Math.round(num(obj.snr) * 10) / 10,
      battPct: Math.max(0, Math.min(255, Math.floor(num(obj.battPct, 255)))),
      battMv: Math.max(0, Math.floor(num(obj.battMv))),
      sessions: Math.max(0, Math.floor(num(obj.sessions))),
      uptime: Math.max(0, Math.floor(num(obj.uptime))),
    };
  }

  if (obj.type === "remote_action") {
    const mac = normalizeMac(obj.mac);
    const sid = typeof obj.sid === "string" ? obj.sid.trim().slice(0, 64) : "";
    if (!mac || !isRemoteAction(obj.action)) return null;
    if (!sid && obj.action !== "ping") return null;
    const num = (v: unknown, def = 0) => (typeof v === "number" && Number.isFinite(v) ? v : def);
    return {
      type: "remote_action",
      mac,
      sid,
      action: obj.action,
      rssi: Math.round(num(obj.rssi)),
      snr: Math.round(num(obj.snr) * 10) / 10,
    };
  }

  if (obj.type === "wifi_ap") {
    const ssid = typeof obj.ssid === "string" ? obj.ssid.trim().slice(0, 64) : "";
    if (!ssid) return null;
    const num = (v: unknown, def = 0) => (typeof v === "number" && Number.isFinite(v) ? v : def);
    const auth = typeof obj.auth === "string" ? sanitizeAscii(obj.auth.trim(), 32) : "UNKNOWN";
    return {
      type: "wifi_ap",
      ssid,
      rssi: Math.round(num(obj.rssi, -100)),
      ch: Math.max(0, Math.min(200, Math.floor(num(obj.ch, 0)))),
      auth: auth || "UNKNOWN",
    };
  }

  if (obj.type === "wifi_scan_done") {
    const count =
      typeof obj.count === "number" && Number.isFinite(obj.count)
        ? Math.max(0, Math.floor(obj.count))
        : 0;
    return { type: "wifi_scan_done", count };
  }

  if (obj.type === "question_answer") {
    const mac = normalizeMac(obj.mac);
    const qid = typeof obj.qid === "number" && Number.isFinite(obj.qid) ? Math.floor(obj.qid) : 0;
    if (!mac || qid <= 0) return null;
    const rawVia = typeof obj.via === "string" ? obj.via.trim().toLowerCase() : "espnow";
    const via: QuestionAnswerVia =
      rawVia === "lora" || rawVia === "usb" || rawVia === "wifi" ? rawVia : "espnow";
    const index =
      typeof obj.index === "number" && Number.isFinite(obj.index) ? Math.max(0, Math.floor(obj.index)) : 0;
    const option = typeof obj.option === "string" ? sanitizeAscii(obj.option.trim(), MAX_SUBTEXT_LEN) : "";
    const out: Extract<ConductorMessage, { type: "question_answer" }> = {
      type: "question_answer",
      mac,
      qid,
      index,
      option,
      cancelled: Boolean(obj.cancelled),
      via,
    };
    if (typeof obj.rssi === "number" && Number.isFinite(obj.rssi)) out.rssi = Math.round(obj.rssi);
    if (typeof obj.snr === "number" && Number.isFinite(obj.snr)) out.snr = Math.round(obj.snr * 10) / 10;
    return out;
  }

  return null;
}

export function parseConductorLine(rawLine: string): ConductorMessage | null {
  const line = rawLine.trim();
  if (!line || line.startsWith("#")) return null;
  try {
    return parseConductorObject(JSON.parse(line));
  } catch {
    return null;
  }
}
