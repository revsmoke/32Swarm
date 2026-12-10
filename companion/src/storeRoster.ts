import {
  MAX_LABEL_LEN,
  normalizeMac,
  sanitizeAscii,
  type ActivityEventInput,
  type AgentSessionRecord,
  type BoardRecord,
  type BoardRole,
  type SuperNodeRecord,
  type SuperNodeRole,
} from "./protocol.js";

export interface StoreRosterContext {
  readonly boards: Map<string, BoardRecord>;
  readonly superNodes: Map<string, SuperNodeRecord>;
  readonly boardUpdatedMs: Map<string, number>;
  now(): number;
  allocateSlot(role: BoardRole, reportedSlot: number, mac: string): number;
  demoteBoardSessionToVirtual(board: BoardRecord): AgentSessionRecord | undefined;
  recordEvent(input: ActivityEventInput): void;
  emitBoards(): void;
}

export function enrollBoardInStore(
  ctx: StoreRosterContext,
  mac: string,
  opts?: { slot?: number; label?: string },
): BoardRecord {
  const norm = normalizeMac(mac);
  if (!norm) throw new Error("Invalid MAC address");
  const nowMs = ctx.now();
  const cleanLabel = opts?.label !== undefined ? sanitizeAscii(opts.label, MAX_LABEL_LEN) : undefined;
  const reqSlot =
    typeof opts?.slot === "number" && Number.isInteger(opts.slot) && opts.slot > 0 ? opts.slot : 0;

  const existing = ctx.boards.get(norm);
  if (existing) {
    existing.online = true;
    existing.lastSeenMs = nowMs;
    if (cleanLabel !== undefined) existing.label = cleanLabel;
    if (
      reqSlot > 0 &&
      !Array.from(ctx.boards.values()).some((b) => b.mac !== norm && b.slot === reqSlot)
    ) {
      existing.slot = reqSlot;
    }
    ctx.emitBoards();
    ctx.recordEvent({
      kind: "agent",
      mac: existing.mac,
      slot: existing.slot,
      label: existing.label || `Face #${existing.slot}`,
      mood: existing.mood,
      subtext: "Enrolled in swarm",
    });
    return { ...existing };
  }

  const slot = ctx.allocateSlot("satellite", reqSlot, norm);
  const created: BoardRecord = {
    mac: norm,
    role: "satellite",
    transport: "espnow",
    slot,
    mood: "idle",
    label: cleanLabel ?? "",
    subtext: "",
    showingLabel: false,
    sleeping: false,
    rssi: 0,
    uptime: 0,
    lastSeenMs: nowMs,
    online: true,
    identifySeq: 0,
  };
  ctx.boards.set(norm, created);
  ctx.emitBoards();
  ctx.recordEvent({
    kind: "agent",
    mac: created.mac,
    slot: created.slot,
    label: created.label || `Face #${created.slot}`,
    mood: "idle",
    subtext: "Added to swarm",
  });
  return { ...created };
}

export function enrollSuperNodeInStore(
  ctx: StoreRosterContext,
  mac: string,
  role: SuperNodeRole = "super_satellite",
): SuperNodeRecord {
  const norm = normalizeMac(mac);
  if (!norm) throw new Error("Invalid MAC address");
  const nowMs = ctx.now();
  const existing = ctx.superNodes.get(norm);
  if (existing) {
    existing.lastSeenMs = nowMs;
    existing.online = true;
    ctx.emitBoards();
    return { ...existing };
  }
  const created: SuperNodeRecord = {
    mac: norm,
    role,
    rssi: 0,
    snr: 0,
    battPct: 255,
    battMv: 0,
    sessions: 0,
    uptime: 0,
    lastSeenMs: nowMs,
    online: true,
  };
  ctx.superNodes.set(norm, created);
  ctx.emitBoards();
  ctx.recordEvent({
    kind: "agent",
    mac: created.mac,
    slot: 0,
    label: role === "super_conductor" ? "SUPER-CND" : "SUPER-SAT",
    mood: "idle",
    subtext: `Added ${norm.slice(-5)}`,
  });
  return { ...created };
}

export function removeBoardFromStore(
  ctx: StoreRosterContext,
  mac: string,
): { board: BoardRecord; releasedSession?: AgentSessionRecord } | null {
  const norm = normalizeMac(mac);
  if (!norm) return null;
  const board = ctx.boards.get(norm);
  if (!board) return null;
  const snapshot = { ...board };
  const releasedSession = ctx.demoteBoardSessionToVirtual(board);
  ctx.boards.delete(norm);
  ctx.boardUpdatedMs.delete(norm);
  ctx.emitBoards();
  ctx.recordEvent({
    kind: "agent",
    mac: snapshot.mac,
    slot: snapshot.slot,
    label: snapshot.label || `Face #${snapshot.slot}`,
    mood: "idle",
    subtext: "Removed from swarm",
  });
  return { board: snapshot, ...(releasedSession ? { releasedSession } : {}) };
}

export function removeSuperNodeFromStore(
  ctx: StoreRosterContext,
  mac: string,
): SuperNodeRecord | null {
  const norm = normalizeMac(mac);
  if (!norm) return null;
  const node = ctx.superNodes.get(norm);
  if (!node) return null;
  const snapshot = { ...node };
  ctx.superNodes.delete(norm);
  ctx.emitBoards();
  ctx.recordEvent({
    kind: "agent",
    mac: snapshot.mac,
    slot: 0,
    label: snapshot.role === "super_conductor" ? "SUPER-CND" : "SUPER-SAT",
    mood: "idle",
    subtext: `Removed ${snapshot.mac.slice(-5)}`,
  });
  return snapshot;
}
