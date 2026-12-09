import {
  isSwarmMood,
  normalizeMac,
  type BoardRecord,
  type BoardRole,
  type BoardTransport,
  type SwarmMood,
} from "./protocol.js";

export interface BoardSeenInput {
  mac: string;
  role?: BoardRole;
  isConductor?: boolean;
  slot: number;
  mood: SwarmMood;
  showingLabel: boolean;
  sleeping: boolean;
  rssi: number;
  uptime: number;
  transport?: BoardTransport;
}

export interface ParsedRemoteBoardQuery {
  mac: string;
  slot: number;
  mood: SwarmMood;
  showLabel: boolean;
  sleeping: boolean;
  rssi: number;
  uptime: number;
}

import type { QuestionRecord } from "./questionManager.js";

export interface RemoteBoardSyncPayload {
  ok: true;
  tick: number;
  slot: number;
  mood: SwarmMood;
  label: string;
  subtext: string;
  identifySeq: number;
  identifyActive: boolean;
  microMsgSeq: number;
  microMsgTitle: string;
  microMsgText: string;
  microMsgMood: SwarmMood;
  microMsgMs: number;
  qid: number;
  qPrompt: string;
  qOptions: string;
  qMs: number;
}

function parseBoolParam(raw: string | null): boolean {
  if (!raw) return false;
  const v = raw.trim().toLowerCase();
  return v === "1" || v === "true";
}

function parseIntParam(raw: string | null, def: number, min: number, max: number): number {
  if (raw === null) return def;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : def;
}

export function parseRemoteBoardQuery(url: URL): ParsedRemoteBoardQuery | null {
  const mac = normalizeMac(url.searchParams.get("mac"));
  if (!mac) return null;
  const rawMood = url.searchParams.get("mood");
  const mood: SwarmMood = isSwarmMood(rawMood) ? rawMood : "idle";
  return {
    mac,
    slot: parseIntParam(url.searchParams.get("slot"), 0, 0, 255),
    mood,
    showLabel: parseBoolParam(url.searchParams.get("showLabel")),
    sleeping: parseBoolParam(url.searchParams.get("sleeping")),
    rssi: parseIntParam(url.searchParams.get("rssi"), 0, -127, 0),
    uptime: parseIntParam(url.searchParams.get("uptime"), 0, 0, Number.MAX_SAFE_INTEGER),
  };
}

export function applyBoardSeen(
  boards: Map<string, BoardRecord>,
  msg: BoardSeenInput,
  nowMs: number,
  allocateSlot: (role: BoardRole, reportedSlot: number, mac: string) => number,
): BoardRecord {
  const mac = normalizeMac(msg.mac) ?? msg.mac.trim().toUpperCase();
  const role: BoardRole = msg.role ?? (msg.isConductor ? "conductor" : "satellite");
  const transport: BoardTransport = msg.transport ?? (role === "conductor" ? "usb" : "espnow");
  const existing = boards.get(mac);

  if (existing) {
    if (
      role === "conductor" &&
      existing.slot !== 1 &&
      !Array.from(boards.values()).some((b) => b.slot === 1)
    ) {
      existing.slot = 1;
    }
    existing.role = role;
    existing.transport = transport;
    if (transport !== "wifi") {
      existing.mood = msg.mood;
    }
    existing.showingLabel = msg.showingLabel;
    existing.sleeping = msg.sleeping;
    existing.rssi = msg.rssi;
    existing.uptime = msg.uptime;
    existing.lastSeenMs = nowMs;
    existing.online = true;
    if (existing.microMessage && existing.microMessage.expiresAtMs <= nowMs) {
      delete existing.microMessage;
    }
    return { ...existing };
  }

  const created: BoardRecord = {
    mac,
    role,
    transport,
    slot: allocateSlot(role, msg.slot, mac),
    mood: msg.mood,
    label: "",
    subtext: "",
    showingLabel: msg.showingLabel,
    sleeping: msg.sleeping,
    rssi: msg.rssi,
    uptime: msg.uptime,
    lastSeenMs: nowMs,
    online: true,
    identifySeq: 0,
  };
  boards.set(mac, created);
  return { ...created };
}

export function buildRemoteBoardPayload(
  board: BoardRecord,
  tick: number,
  nowMs: number,
  activeQuestion?: QuestionRecord,
): RemoteBoardSyncPayload {
  const identifyActive = Boolean(board.identifyUntilMs && board.identifyUntilMs > nowMs);
  const activeMsg =
    board.microMessage && board.microMessage.expiresAtMs > nowMs ? board.microMessage : undefined;
  const activeQ =
    activeQuestion && activeQuestion.status === "pending" && activeQuestion.expiresAtMs > nowMs
      ? activeQuestion
      : undefined;

  return {
    ok: true,
    tick,
    slot: board.slot,
    mood: board.mood,
    label: board.label,
    subtext: board.subtext,
    identifySeq: board.identifySeq ?? 0,
    identifyActive,
    microMsgSeq: activeMsg ? (activeMsg.seq ?? 0) : 0,
    microMsgTitle: activeMsg ? activeMsg.title : "",
    microMsgText: activeMsg ? activeMsg.text : "",
    microMsgMood: activeMsg?.mood ?? "done",
    microMsgMs: activeMsg
      ? Math.max(1000, Math.min(30000, Math.floor(activeMsg.expiresAtMs - nowMs)))
      : 0,
    qid: activeQ ? activeQ.id : 0,
    qPrompt: activeQ ? activeQ.wirePrompt : "",
    qOptions: activeQ ? activeQ.wireOptions : "",
    qMs: activeQ ? Math.max(1000, Math.min(300000, Math.floor(activeQ.expiresAtMs - nowMs))) : 0,
  };
}
