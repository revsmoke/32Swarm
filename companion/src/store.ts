import { applyMicroMessage, type MicroMessageResult, type SendMicroMessageInput } from "./microMessage.js";
import { applyBoardSeen, type BoardSeenInput } from "./remoteBoardSync.js";
import {
  MAX_LABEL_LEN, MAX_SUBTEXT_LEN, normalizeMac, sanitizeAscii,
  type ActivityEvent, type ActivityEventInput, type AgentSessionRecord, type BoardRecord,
  type BoardRole, type ConductorMessage, type DaemonCommand, type LoraEventRecord,
  type MessageEventRecord, type SuperNodeRecord, type SwarmMood,
} from "./protocol.js";
import {
  assignSessionToTarget, resolveLegacyBoard, routeSessionedUpdate, swapTwoBoards,
  type SessionRouterContext, type SessionUpdateArgs, type SessionUpdateResult,
} from "./sessionRouter.js";
import {
  buildSessionRemoveCmd, buildSessionSyncCmd, handleRemoteAction, performSuperIdentify,
  SUPER_IDENTIFY_MS, type RemoteActionMsg, type SuperSeenMsg,
} from "./superNodes.js";
import {
  enrollBoardInStore, enrollSuperNodeInStore, removeBoardFromStore, removeSuperNodeFromStore,
  type StoreRosterContext,
} from "./storeRoster.js";

export type AgentUpdateInput = SessionUpdateArgs;
export type AgentUpdateResult = SessionUpdateResult;

export interface BoardStatePatch {
  mood?: SwarmMood;
  label?: string;
  subtext?: string;
  slot?: number;
  identify?: boolean;
  lastEvent?: string;
}

export interface StoreChangeEvent {
  kind: "boards" | "event";
  activityEvent?: ActivityEvent;
}

const MAX_EVENTS = 50;
const IDENTIFY_DURATION_MS = 2500;
const DEFAULT_OFFLINE_TIMEOUT_MS = 15000;

export class SwarmStore {
  private readonly boards = new Map<string, BoardRecord>();
  private readonly sessions = new Map<string, AgentSessionRecord>();
  private readonly superNodes = new Map<string, SuperNodeRecord>();
  private readonly boardUpdatedMs = new Map<string, number>();
  private readonly events: ActivityEvent[] = [];
  private readonly listeners = new Set<(ev: StoreChangeEvent) => void>();
  private readonly now: () => number;
  private eventSeq = 0;
  private microMsgSeq = 0;

  constructor(now: () => number = () => Date.now()) { this.now = now; }
  nowMs(): number { return this.now(); }
  subscribe(listener: (ev: StoreChangeEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  private emit(ev: StoreChangeEvent): void { for (const listener of this.listeners) listener(ev); }

  getBoards(): BoardRecord[] {
    return Array.from(this.boards.values()).map((b) => ({ ...b })).sort((a, b) => a.slot - b.slot || a.mac.localeCompare(b.mac));
  }
  getBoard(mac: string): BoardRecord | undefined {
    const norm = normalizeMac(mac);
    const found = norm ? this.boards.get(norm) : undefined;
    return found ? { ...found } : undefined;
  }

  getVirtualSessions(): AgentSessionRecord[] {
    return Array.from(this.sessions.values()).filter((s) => s.assignedMac === null).map((s) => ({ ...s }))
      .sort((a, b) => b.updatedMs - a.updatedMs || a.sessionId.localeCompare(b.sessionId));
  }
  getAllSessions(): AgentSessionRecord[] {
    return Array.from(this.sessions.values()).map((s) => ({ ...s }))
      .sort((a, b) => b.updatedMs - a.updatedMs || a.sessionId.localeCompare(b.sessionId));
  }
  getSession(sessionId: string): AgentSessionRecord | undefined {
    const found = this.sessions.get(sessionId);
    return found ? { ...found } : undefined;
  }
  getSuperNodes(): SuperNodeRecord[] {
    return Array.from(this.superNodes.values()).map((n) => ({ ...n }))
      .sort((a, b) => a.role.localeCompare(b.role) || a.mac.localeCompare(b.mac));
  }
  buildSessionSyncCommand(session: AgentSessionRecord): DaemonCommand { return buildSessionSyncCmd(session, this.boards); }
  buildSessionRemoveCommand(sid: string): DaemonCommand { return buildSessionRemoveCmd(sid); }
  getEvents(): ActivityEvent[] { return this.events.map((e) => ({ ...e })); }

  recordActivityEvent(input: ActivityEventInput): ActivityEvent {
    const eventRecord = {
      ...input,
      id: `evt-${++this.eventSeq}`,
      timestampMs: this.now(),
    } as ActivityEvent;
    this.events.unshift(eventRecord);
    if (this.events.length > MAX_EVENTS) this.events.length = MAX_EVENTS;
    this.emit({ kind: "event", activityEvent: eventRecord });
    return { ...eventRecord };
  }

  pruneOffline(timeoutMs = DEFAULT_OFFLINE_TIMEOUT_MS): boolean {
    const cutoff = this.now() - timeoutMs;
    let changed = false;
    for (const board of this.boards.values()) {
      if (board.online && board.lastSeenMs < cutoff) {
        board.online = false;
        changed = true;
      }
    }
    const superCutoff = this.now() - Math.max(timeoutMs, 14000);
    for (const node of this.superNodes.values()) {
      if (node.online && node.lastSeenMs < superCutoff) {
        node.online = false;
        changed = true;
      }
    }
    if (changed) this.emit({ kind: "boards" });
    return changed;
  }

  handleMessage(msg: ConductorMessage): void {
    if (msg.type === "board_seen") this.onBoardSeen(msg);
    else if (msg.type === "button") this.handleButton(msg);
    else if (msg.type === "super_seen") this.onSuperSeen(msg);
    else if (msg.type === "remote_action") this.onRemoteAction(msg);
  }

  onBoardSeen(msg: BoardSeenInput): BoardRecord {
    const rec = applyBoardSeen(this.boards, msg, this.now(), (r, s, m) => this.allocateSlot(r, s, m));
    this.emit({ kind: "boards" });
    return rec;
  }

  onSuperSeen(msg: SuperSeenMsg): SuperNodeRecord {
    const { type: _t, ...fields } = msg;
    const prev = this.superNodes.get(msg.mac);
    const nowMs = this.now();
    if (msg.role === "super_conductor") {
      for (const other of this.superNodes.values()) {
        if (other.mac !== msg.mac && other.role === "super_conductor" && other.online) {
          other.online = false;
        }
      }
    }
    const rec: SuperNodeRecord = {
      ...fields,
      lastSeenMs: nowMs,
      online: true,
      ...(prev?.identifyUntilMs && prev.identifyUntilMs > nowMs
        ? { identifyUntilMs: prev.identifyUntilMs }
        : {}),
      ...(prev?.microMessage && prev.microMessage.expiresAtMs > nowMs
        ? { microMessage: prev.microMessage }
        : {}),
    };
    this.superNodes.set(msg.mac, rec);
    this.emit({ kind: "boards" });
    return { ...rec };
  }

  sendMicroMessage(input: SendMicroMessageInput): MicroMessageResult | null {
    return applyMicroMessage(
      {
        boards: this.boards,
        superNodes: this.superNodes,
        now: this.now,
        nextSeq: () => ++this.microMsgSeq,
        recordEvent: (ev) => this.recordActivityEvent(ev) as MessageEventRecord,
        emitBoards: () => this.emit({ kind: "boards" }),
      },
      input,
    );
  }

  identifySuperNode(
    mac: string,
  ): { node: SuperNodeRecord; command: DaemonCommand; event: LoraEventRecord } | null {
    return performSuperIdentify(
      this.superNodes,
      normalizeMac(mac),
      this.now() + SUPER_IDENTIFY_MS,
      (ev) => this.recordActivityEvent({ kind: "lora", ...ev }) as LoraEventRecord,
    );
  }

  onRemoteAction(
    msg: RemoteActionMsg,
  ): { event: LoraEventRecord; commands: DaemonCommand[]; matchedSession?: AgentSessionRecord } {
    return handleRemoteAction(
      {
        boards: this.boards,
        sessions: this.sessions,
        superNodes: this.superNodes,
        now: this.now,
        buildSessionSyncCommand: (s) => this.buildSessionSyncCommand(s),
        setBoardState: (m, p) => this.setBoardState(m, p),
        assignSessionToBoard: (sid, mac) => this.assignSessionToBoard(sid, mac),
        recordLoraEvent: (ev) =>
          this.recordActivityEvent({ kind: "lora", ...ev }) as LoraEventRecord,
        emitBoards: () => this.emit({ kind: "boards" }),
      },
      msg,
    );
  }

  private allocateSlot(role: BoardRole, reportedSlot: number, mac: string): number {
    const used = new Set<number>();
    for (const b of this.boards.values()) {
      if (b.mac !== mac && b.slot > 0) used.add(b.slot);
    }
    if (role === "conductor") {
      if (!used.has(1)) return 1;
      if (reportedSlot > 0 && !used.has(reportedSlot)) return reportedSlot;
      let c = 1;
      while (used.has(c)) c++;
      return c;
    }
    if (reportedSlot > 0 && !used.has(reportedSlot)) return reportedSlot;
    let c = 2;
    while (used.has(c)) c++;
    return c;
  }

  private handleButton(msg: Extract<ConductorMessage, { type: "button" }>): void {
    const nowMs = this.now();
    let board = this.boards.get(msg.mac);
    if (!board) {
      board = {
        mac: msg.mac, role: "satellite", slot: this.allocateSlot("satellite", 0, msg.mac),
        mood: "idle", label: "", subtext: "", showingLabel: msg.showingLabel,
        sleeping: msg.sleeping, rssi: 0, uptime: 0, lastSeenMs: nowMs, online: true,
      };
      this.boards.set(msg.mac, board);
    }
    Object.assign(board, { showingLabel: msg.showingLabel, sleeping: msg.sleeping, lastSeenMs: nowMs, online: true });

    let acked = msg.acked;
    if ((msg.gesture === "double" || msg.acked) && (board.mood === "needs_input" || board.mood === "error")) {
      board.mood = "idle";
      acked = true;
    } else if (msg.gesture === "hold") {
      if (msg.sleeping) board.mood = "sleep";
      else if (board.mood === "sleep") board.mood = "idle";
    }
    this.syncSessionFromBoard(board);

    this.recordActivityEvent({
      kind: "button",
      mac: board.mac,
      slot: board.slot,
      label: board.label || `Board #${board.slot}`,
      gesture: msg.gesture,
      showingLabel: msg.showingLabel,
      sleeping: msg.sleeping,
      acked,
    });
  }

  private syncSessionFromBoard(board: BoardRecord, lastEvent?: string): void {
    if (!board.sessionId) return;
    const prev = this.sessions.get(board.sessionId);
    this.sessions.set(board.sessionId, {
      sessionId: board.sessionId,
      label: board.label || prev?.label || "Agent",
      mood: board.mood,
      subtext: board.subtext,
      ...(lastEvent ?? prev?.lastEvent ? { lastEvent: lastEvent ?? prev?.lastEvent } : {}),
      assignedMac: board.mac,
      updatedMs: this.now(),
    });
  }

  private demoteBoardSessionToVirtual(board: BoardRecord): AgentSessionRecord | undefined {
    if (!board.sessionId) return undefined;
    const oldId = board.sessionId;
    const prev = this.sessions.get(oldId);
    const demoted: AgentSessionRecord = {
      sessionId: oldId,
      label: board.label || prev?.label || "Agent",
      mood: board.mood,
      subtext: board.subtext,
      ...(prev?.lastEvent ? { lastEvent: prev.lastEvent } : {}),
      assignedMac: null,
      updatedMs: this.now(),
    };
    this.sessions.set(oldId, demoted);
    delete board.sessionId;
    return { ...demoted };
  }

  private buildSetCommand(board: BoardRecord, identify = false): DaemonCommand {
    return {
      type: "set_board",
      mac: board.mac,
      slot: board.slot,
      mood: board.mood,
      label: board.label,
      subtext: board.subtext,
      identify,
    };
  }

  private routerContext(): SessionRouterContext {
    return {
      boards: this.boards,
      sessions: this.sessions,
      boardUpdatedMs: this.boardUpdatedMs,
      now: this.now,
      buildSetCommand: (b, id) => this.buildSetCommand(b, id),
      syncSessionFromBoard: (b, ev) => this.syncSessionFromBoard(b, ev),
      demoteBoardSessionToVirtual: (b) => this.demoteBoardSessionToVirtual(b),
      setBoardState: (m, p) => this.setBoardState(m, p),
      emitBoards: () => this.emit({ kind: "boards" }),
    };
  }

  setBoardState(mac: string, patch: BoardStatePatch): { board: BoardRecord; command: DaemonCommand } | null {
    const norm = normalizeMac(mac);
    if (!norm) return null;
    const board = this.boards.get(norm);
    if (!board) return null;

    if (patch.mood !== undefined) {
      board.mood = patch.mood;
      board.sleeping = patch.mood === "sleep";
    }
    if (patch.label !== undefined) board.label = sanitizeAscii(patch.label, MAX_LABEL_LEN);
    if (patch.subtext !== undefined) board.subtext = sanitizeAscii(patch.subtext, MAX_SUBTEXT_LEN);
    if (patch.slot !== undefined && Number.isInteger(patch.slot) && patch.slot > 0) {
      board.slot = patch.slot;
    }
    const identify = Boolean(patch.identify);
    if (identify) {
      board.identifySeq = (board.identifySeq ?? 0) + 1;
      board.identifyUntilMs = this.now() + IDENTIFY_DURATION_MS;
      const superNode = this.superNodes.get(board.mac);
      if (superNode) superNode.identifyUntilMs = this.now() + SUPER_IDENTIFY_MS;
    }
    this.syncSessionFromBoard(board, patch.lastEvent);

    const command = this.buildSetCommand(board, identify);
    this.emit({ kind: "boards" });
    return { board: { ...board }, command };
  }

  applyAgentUpdate(input: AgentUpdateInput): AgentUpdateResult | null {
    const cleanSessionId =
      typeof input.sessionId === "string" && input.sessionId.trim()
        ? input.sessionId.trim().slice(0, 64)
        : undefined;
    const cleanLabel = sanitizeAscii(input.agent, MAX_LABEL_LEN);
    const cleanSubtext =
      input.subtext !== undefined ? sanitizeAscii(input.subtext, MAX_SUBTEXT_LEN) : undefined;
    const ctx = this.routerContext();

    if (cleanSessionId) {
      return routeSessionedUpdate(ctx, input, cleanSessionId, cleanLabel, cleanSubtext);
    }

    const target = resolveLegacyBoard(ctx, input, cleanLabel);
    if (!target) return null;
    this.boardUpdatedMs.set(target.mac, this.now());
    const updated = this.setBoardState(target.mac, {
      mood: input.state,
      label: cleanLabel,
      subtext: cleanSubtext ?? target.subtext,
    });
    return updated ? { virtual: false, ...updated } : null;
  }

  swapBoards(macA: string, macB: string): { boardA: BoardRecord; boardB: BoardRecord; commands: DaemonCommand[] } | null {
    return swapTwoBoards(
      {
        ...this.routerContext(),
        recordSwapEvent: (boardA, boardB) => {
          this.recordActivityEvent({
            kind: "agent",
            mac: boardA.mac,
            slot: boardA.slot,
            label: "Swap",
            mood: boardA.mood,
            subtext: `Swapped #${boardA.slot} <-> #${boardB.slot}`,
          });
        },
      },
      macA,
      macB,
    );
  }

  assignSessionToBoard(
    sessionId: string,
    targetMac: string,
  ): { board: BoardRecord; displacedSession?: AgentSessionRecord; commands: DaemonCommand[] } | null {
    return assignSessionToTarget(
      {
        ...this.routerContext(),
        swapBoards: (a, b) => this.swapBoards(a, b),
        recordAssignEvent: (targetBoard) => {
          this.recordActivityEvent({
            kind: "agent",
            mac: targetBoard.mac,
            slot: targetBoard.slot,
            label: targetBoard.label,
            mood: targetBoard.mood,
            subtext: `Assigned to #${targetBoard.slot}`,
            sessionId: targetBoard.sessionId,
          });
        },
      },
      sessionId,
      targetMac,
    );
  }

  removeVirtualSession(sessionId: string): boolean {
    const cleanId = sessionId.trim();
    const session = this.sessions.get(cleanId);
    if (!session || session.assignedMac !== null) return false;
    this.sessions.delete(cleanId);
    this.emit({ kind: "boards" });
    return true;
  }

  broadcastMood(mood: SwarmMood, label?: string, subtext?: string): DaemonCommand {
    const cleanLabel = label !== undefined ? sanitizeAscii(label, MAX_LABEL_LEN) : undefined;
    const cleanSubtext = subtext !== undefined ? sanitizeAscii(subtext, MAX_SUBTEXT_LEN) : undefined;
    for (const board of this.boards.values()) {
      board.mood = mood;
      board.sleeping = mood === "sleep";
      if (cleanLabel !== undefined) board.label = cleanLabel;
      if (cleanSubtext !== undefined) board.subtext = cleanSubtext;
      this.syncSessionFromBoard(board);
    }
    this.emit({ kind: "boards" });
    return {
      type: "broadcast_mood",
      mood,
      ...(cleanLabel !== undefined ? { label: cleanLabel } : {}),
      ...(cleanSubtext !== undefined ? { subtext: cleanSubtext } : {}),
    };
  }

  clearAllBoards(): DaemonCommand {
    for (const board of this.boards.values()) {
      delete board.sessionId;
      board.label = "";
      board.subtext = "";
      board.mood = "idle";
      board.sleeping = false;
    }
    this.sessions.clear();
    this.boardUpdatedMs.clear();
    this.recordActivityEvent({
      kind: "agent",
      mac: "FF:FF:FF:FF:FF:FF",
      slot: 0,
      label: "Swarm",
      mood: "idle",
      subtext: "Cleared",
    });
    return { type: "broadcast_mood", mood: "idle", label: "", subtext: "" };
  }

  identifyBoard(mac: string): DaemonCommand | null { return this.setBoardState(mac, { identify: true })?.command ?? null; }
  private rosterContext(): StoreRosterContext {
    return {
      boards: this.boards, superNodes: this.superNodes, boardUpdatedMs: this.boardUpdatedMs,
      now: this.now, allocateSlot: (r, s, m) => this.allocateSlot(r, s, m),
      demoteBoardSessionToVirtual: (b) => this.demoteBoardSessionToVirtual(b),
      recordEvent: (ev) => { this.recordActivityEvent(ev); },
      emitBoards: () => this.emit({ kind: "boards" }),
    };
  }
  enrollBoard(mac: string, opts?: { slot?: number; label?: string }): BoardRecord { return enrollBoardInStore(this.rosterContext(), mac, opts); }
  enrollSuperNode(mac: string, role?: "super_satellite" | "super_conductor"): SuperNodeRecord { return enrollSuperNodeInStore(this.rosterContext(), mac, role); }
  removeBoard(mac: string): { board: BoardRecord; releasedSession?: AgentSessionRecord } | null { return removeBoardFromStore(this.rosterContext(), mac); }
  removeSuperNode(mac: string): SuperNodeRecord | null { return removeSuperNodeFromStore(this.rosterContext(), mac); }
}
