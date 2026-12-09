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
export type QuestionAnswerVia = "espnow" | "lora" | "usb" | "wifi";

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

export interface QuestionEventRecord {
  id: string;
  kind: "question";
  mac: string;
  slot: number;
  qid: number;
  prompt: string;
  status: "pending" | "answered" | "cancelled" | "expired";
  detail: string;
  timestampMs: number;
}

export type ActivityEvent =
  | ButtonEventRecord
  | HookEventRecord
  | AgentEventRecord
  | LoraEventRecord
  | MessageEventRecord
  | QuestionEventRecord;

export type ActivityEventInput =
  | Omit<ButtonEventRecord, "id" | "timestampMs">
  | Omit<HookEventRecord, "id" | "timestampMs">
  | Omit<AgentEventRecord, "id" | "timestampMs">
  | Omit<LoraEventRecord, "id" | "timestampMs">
  | Omit<MessageEventRecord, "id" | "timestampMs">
  | Omit<QuestionEventRecord, "id" | "timestampMs">;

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
    }
  | {
      type: "question_ask";
      mac: string;
      qid: number;
      prompt: string;
      options: string;
      timeoutMs: number;
      superOnly?: boolean;
    }
  | { type: "question_clear"; qid: number };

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
    }
  | {
      type: "question_answer";
      mac: string;
      qid: number;
      index: number;
      option: string;
      cancelled: boolean;
      via: QuestionAnswerVia;
      rssi?: number;
      snr?: number;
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

export {
  parseConductorLine,
  parseConductorObject,
  serializeDaemonCommand,
} from "./protocolCodec.js";
