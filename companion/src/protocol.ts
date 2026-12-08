export const SWARM_MOODS = [
  "idle",
  "thinking",
  "coding",
  "needs_input",
  "done",
  "error",
  "sleep",
] as const;

export type SwarmMood = (typeof SWARM_MOODS)[number];

export const SWARM_GESTURES = ["click", "double", "hold"] as const;
export type SwarmGesture = (typeof SWARM_GESTURES)[number];

export const REMOTE_ACTIONS = ["ack", "ping", "promote", "sleep"] as const;
export type RemoteActionType = (typeof REMOTE_ACTIONS)[number];

export type BoardRole = "conductor" | "satellite";
export type BoardTransport = "espnow" | "wifi" | "usb";
export type SuperNodeRole = "super_conductor" | "super_satellite";

export const MAX_LABEL_LEN = 15;
export const MAX_SUBTEXT_LEN = 19;
export const MAX_WIRE_SID_LEN = 12;

export interface MicroMessageState {
  seq?: number;
  title: string;
  text: string;
  mood?: SwarmMood;
  expiresAtMs: number;
}

export interface BoardRecord {
  mac: string;
  role: BoardRole;
  transport?: BoardTransport;
  slot: number;
  mood: SwarmMood;
  label: string;
  subtext: string;
  showingLabel: boolean;
  sleeping: boolean;
  rssi: number;
  uptime: number;
  lastSeenMs: number;
  online: boolean;
  identifySeq?: number;
  identifyUntilMs?: number;
  sessionId?: string;
  microMessage?: MicroMessageState;
}

export interface AgentSessionRecord {
  sessionId: string;
  label: string;
  mood: SwarmMood;
  subtext: string;
  lastEvent?: string;
  assignedMac: string | null;
  updatedMs: number;
}

export interface SuperNodeRecord {
  mac: string;
  role: SuperNodeRole;
  rssi: number;
  snr: number;
  battPct: number;
  battMv: number;
  sessions: number;
  uptime: number;
  lastSeenMs: number;
  online: boolean;
  identifyUntilMs?: number;
  microMessage?: MicroMessageState;
}

export interface ButtonEventRecord {
  id: string;
  kind: "button";
  mac: string;
  slot: number;
  label: string;
  gesture: SwarmGesture;
  showingLabel: boolean;
  sleeping: boolean;
  acked: boolean;
  timestampMs: number;
}

export interface HookEventRecord {
  id: string;
  kind: "hook";
  mac: string;
  slot: number;
  label: string;
  hookEvent: string;
  mood: SwarmMood;
  subtext: string;
  sessionId?: string;
  timestampMs: number;
}

export interface AgentEventRecord {
  id: string;
  kind: "agent";
  mac: string;
  slot: number;
  label: string;
  mood: SwarmMood;
  subtext: string;
  sessionId?: string;
  timestampMs: number;
}

export interface LoraEventRecord {
  id: string;
  kind: "lora";
  mac: string;
  slot: number;
  sid: string;
  label: string;
  action: RemoteActionType | "identify";
  rssi: number;
  snr: number;
  detail: string;
  timestampMs: number;
}

export interface MessageEventRecord {
  id: string;
  kind: "message";
  mac: string;
  slot: number;
  target: string;
  title: string;
  text: string;
  durationMs: number;
  timestampMs: number;
}

export type ActivityEvent =
  | ButtonEventRecord
  | HookEventRecord
  | AgentEventRecord
  | LoraEventRecord
  | MessageEventRecord;

export type ActivityEventInput =
  | Omit<ButtonEventRecord, "id" | "timestampMs">
  | Omit<HookEventRecord, "id" | "timestampMs">
  | Omit<AgentEventRecord, "id" | "timestampMs">
  | Omit<LoraEventRecord, "id" | "timestampMs">
  | Omit<MessageEventRecord, "id" | "timestampMs">;

export type DaemonCommand =
  | { type: "conductor_hello"; tick: number }
  | {
      type: "set_board";
      mac: string;
      slot: number;
      mood: SwarmMood;
      label: string;
      subtext: string;
      identify: boolean;
    }
  | { type: "broadcast_mood"; mood: SwarmMood; label?: string; subtext?: string }
  | {
      type: "session_sync";
      sid: string;
      slot: number;
      mood: SwarmMood;
      label: string;
      subtext: string;
      hook?: string;
    }
  | { type: "session_remove"; sid: string }
  | { type: "super_identify"; mac: string }
  | { type: "wifi_config"; ssid: string; pass: string; url: string; token: string }
  | { type: "wifi_scan" }
  | { type: "conductor_demote" }
  | {
      type: "micro_message";
      mac: string;
      title: string;
      text: string;
      mood?: SwarmMood;
      durationMs: number;
    };

export type ConductorMessage =
  | {
      type: "board_seen";
      mac: string;
      role: BoardRole;
      slot: number;
      mood: SwarmMood;
      showingLabel: boolean;
      sleeping: boolean;
      rssi: number;
      uptime: number;
      transport?: BoardTransport;
    }
  | {
      type: "button";
      mac: string;
      gesture: SwarmGesture;
      showingLabel: boolean;
      sleeping: boolean;
      acked: boolean;
    }
  | {
      type: "super_seen";
      mac: string;
      role: SuperNodeRole;
      rssi: number;
      snr: number;
      battPct: number;
      battMv: number;
      sessions: number;
      uptime: number;
    }
  | {
      type: "remote_action";
      mac: string;
      sid: string;
      action: RemoteActionType;
      rssi: number;
      snr: number;
    }
  | {
      type: "wifi_ap";
      ssid: string;
      rssi: number;
      ch: number;
      auth: string;
    }
  | {
      type: "wifi_scan_done";
      count: number;
    };

const MAC_REGEX = /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/;

export function isSwarmMood(value: unknown): value is SwarmMood {
  return typeof value === "string" && (SWARM_MOODS as readonly string[]).includes(value);
}

export function isSwarmGesture(value: unknown): value is SwarmGesture {
  return typeof value === "string" && (SWARM_GESTURES as readonly string[]).includes(value);
}

export function isRemoteAction(value: unknown): value is RemoteActionType {
  return typeof value === "string" && (REMOTE_ACTIONS as readonly string[]).includes(value);
}

export function isBoardRole(value: unknown): value is BoardRole {
  return value === "conductor" || value === "satellite";
}

export function isSuperNodeRole(value: unknown): value is SuperNodeRole {
  return value === "super_conductor" || value === "super_satellite";
}

export function normalizeMac(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().toUpperCase();
  return MAC_REGEX.test(cleaned) ? cleaned : null;
}

export function sanitizeAscii(value: string, maxLen: number): string {
  return value.replace(/[^\x20-\x7E]/g, "").slice(0, maxLen);
}

export function shortWireSid(sid: string): string {
  const clean = sid.replace(/[^\x20-\x7E]/g, "").trim();
  return clean.length > MAX_WIRE_SID_LEN ? clean.slice(-MAX_WIRE_SID_LEN) : clean;
}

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
