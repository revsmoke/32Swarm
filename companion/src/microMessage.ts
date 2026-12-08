import {
  MAX_LABEL_LEN,
  normalizeMac,
  sanitizeAscii,
  type ActivityEventInput,
  type BoardRecord,
  type DaemonCommand,
  type MessageEventRecord,
  type MicroMessageState,
  type SuperNodeRecord,
  type SwarmMood,
} from "./protocol.js";

export interface SendMicroMessageInput {
  target?: string | number;
  title?: string;
  text: string;
  mood?: SwarmMood;
  durationMs?: number;
}

export interface MicroMessageResult {
  target: string;
  title: string;
  text: string;
  mood?: SwarmMood;
  durationMs: number;
  expiresAtMs: number;
  command: DaemonCommand;
  event: MessageEventRecord;
}

export interface MicroMessageContext {
  readonly boards: Map<string, BoardRecord>;
  readonly superNodes: Map<string, SuperNodeRecord>;
  now(): number;
  nextSeq?: () => number;
  recordEvent(ev: ActivityEventInput): MessageEventRecord;
  emitBoards(): void;
}

const BROADCAST_MAC = "FF:FF:FF:FF:FF:FF";
const MIN_DURATION_MS = 1500;
const MAX_DURATION_MS = 30000;
const DEFAULT_DURATION_MS = 8000;

export function applyMicroMessage(
  ctx: MicroMessageContext,
  input: SendMicroMessageInput,
): MicroMessageResult | null {
  const cleanText = sanitizeAscii(input.text.trim(), 60);
  if (!cleanText) return null;

  const cleanTitle = sanitizeAscii((input.title ?? "").trim(), MAX_LABEL_LEN) || "MSG";
  const rawDur =
    typeof input.durationMs === "number" && Number.isFinite(input.durationMs)
      ? Math.floor(input.durationMs)
      : DEFAULT_DURATION_MS;
  const durationMs = Math.max(MIN_DURATION_MS, Math.min(MAX_DURATION_MS, rawDur));
  const expiresAtMs = ctx.now() + durationMs;

  const msgState: MicroMessageState = {
    ...(ctx.nextSeq ? { seq: ctx.nextSeq() } : {}),
    title: cleanTitle,
    text: cleanText,
    ...(input.mood ? { mood: input.mood } : {}),
    expiresAtMs,
  };

  const rawTarget = input.target ?? "all";
  let targetLabel = "all";
  let wireMac = BROADCAST_MAC;
  let eventMac = BROADCAST_MAC;
  let eventSlot = 0;

  if (typeof rawTarget === "number" || /^\d+$/.test(String(rawTarget).trim())) {
    const slotNum = Number.parseInt(String(rawTarget).trim(), 10);
    const board = Array.from(ctx.boards.values()).find((b) => b.slot === slotNum);
    if (!board) return null;
    board.microMessage = { ...msgState };
    const matchingSuper = ctx.superNodes.get(board.mac);
    if (matchingSuper) matchingSuper.microMessage = { ...msgState };
    wireMac = board.mac;
    eventMac = board.mac;
    eventSlot = board.slot;
    targetLabel = `#${board.slot}`;
  } else {
    const strTarget = String(rawTarget).trim();
    const lower = strTarget.toLowerCase();
    if (!lower || lower === "all") {
      for (const b of ctx.boards.values()) b.microMessage = { ...msgState };
      for (const n of ctx.superNodes.values()) n.microMessage = { ...msgState };
      targetLabel = "all";
      wireMac = BROADCAST_MAC;
    } else if (lower === "super") {
      for (const n of ctx.superNodes.values()) n.microMessage = { ...msgState };
      targetLabel = "super";
      wireMac = BROADCAST_MAC;
      eventMac = "SUPER";
    } else {
      const norm = normalizeMac(strTarget);
      if (!norm) return null;
      const board = ctx.boards.get(norm);
      const sup = ctx.superNodes.get(norm);
      if (!board && !sup) return null;
      if (board) {
        board.microMessage = { ...msgState };
        eventSlot = board.slot;
      }
      if (sup) sup.microMessage = { ...msgState };
      wireMac = norm;
      eventMac = norm;
      targetLabel = board ? `#${board.slot}` : norm.slice(-5);
    }
  }

  const command: DaemonCommand = {
    type: "micro_message",
    mac: wireMac,
    title: cleanTitle,
    text: cleanText,
    ...(input.mood ? { mood: input.mood } : {}),
    durationMs,
  };

  const event = ctx.recordEvent({
    kind: "message",
    mac: eventMac,
    slot: eventSlot,
    target: targetLabel,
    title: cleanTitle,
    text: cleanText,
    durationMs,
  });
  ctx.emitBoards();

  return {
    target: targetLabel,
    title: cleanTitle,
    text: cleanText,
    ...(input.mood ? { mood: input.mood } : {}),
    durationMs,
    expiresAtMs,
    command,
    event,
  };
}
