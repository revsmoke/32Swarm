import {
  shortWireSid,
  type AgentSessionRecord,
  type BoardRecord,
  type ConductorMessage,
  type DaemonCommand,
  type LoraEventRecord,
  type SuperNodeRecord,
} from "./protocol.js";

export type SuperSeenMsg = Extract<ConductorMessage, { type: "super_seen" }>;
export type RemoteActionMsg = Extract<ConductorMessage, { type: "remote_action" }>;

export interface RemoteActionContext {
  readonly boards: Map<string, BoardRecord>;
  readonly sessions: Map<string, AgentSessionRecord>;
  readonly superNodes: Map<string, SuperNodeRecord>;
  now(): number;
  buildSessionSyncCommand(session: AgentSessionRecord): DaemonCommand;
  setBoardState(
    mac: string,
    patch: { mood?: AgentSessionRecord["mood"]; label?: string; subtext?: string },
  ): { board: BoardRecord; command: DaemonCommand } | null;
  assignSessionToBoard(
    sessionId: string,
    targetMac: string,
  ): { board: BoardRecord; displacedSession?: AgentSessionRecord; commands: DaemonCommand[] } | null;
  recordLoraEvent(
    ev: Omit<LoraEventRecord, "id" | "kind" | "timestampMs">,
  ): LoraEventRecord;
  emitBoards(): void;
}

export function buildSessionSyncCmd(
  session: AgentSessionRecord,
  boards: Map<string, BoardRecord>,
): DaemonCommand {
  const board = session.assignedMac ? boards.get(session.assignedMac) : undefined;
  return {
    type: "session_sync",
    sid: shortWireSid(session.sessionId),
    slot: board ? board.slot : 0,
    mood: session.mood,
    label: session.label,
    subtext: session.subtext,
    ...(session.lastEvent ? { hook: session.lastEvent } : {}),
  };
}

export function buildSessionRemoveCmd(sid: string): DaemonCommand {
  return {
    type: "session_remove",
    sid: shortWireSid(sid),
  };
}

export function findSessionByWireSid(
  sessions: Map<string, AgentSessionRecord>,
  wireSid: string,
): AgentSessionRecord | undefined {
  const clean = wireSid.trim();
  if (!clean) return undefined;
  const exact = sessions.get(clean);
  if (exact) return exact;
  for (const s of sessions.values()) {
    if (s.sessionId.endsWith(clean) || shortWireSid(s.sessionId) === clean) {
      return s;
    }
  }
  return undefined;
}

export function handleRemoteAction(
  ctx: RemoteActionContext,
  msg: RemoteActionMsg,
): { event: LoraEventRecord; commands: DaemonCommand[]; matchedSession?: AgentSessionRecord } {
  const superNode = ctx.superNodes.get(msg.mac);
  if (superNode) {
    superNode.rssi = msg.rssi;
    superNode.snr = msg.snr;
    superNode.lastSeenMs = ctx.now();
    superNode.online = true;
  }

  const session = findSessionByWireSid(ctx.sessions, msg.sid);
  const commands: DaemonCommand[] = [];
  let detail = msg.action.toUpperCase();
  let slot = 0;
  const label = session?.label ?? (msg.sid || "Pocket");

  if (session) {
    const board = session.assignedMac ? ctx.boards.get(session.assignedMac) : undefined;
    slot = board?.slot ?? 0;

    if (msg.action === "ack") {
      if (session.mood === "needs_input" || session.mood === "error") {
        session.mood = "idle";
        session.subtext = "ACKed";
        session.updatedMs = ctx.now();
        if (board) {
          const updated = ctx.setBoardState(board.mac, { mood: "idle", subtext: "ACKed" });
          if (updated) commands.push(updated.command);
        } else {
          ctx.emitBoards();
        }
        commands.push(ctx.buildSessionSyncCommand(session));
        detail = "ACK -> idle";
      } else {
        detail = "ACK";
      }
    } else if (msg.action === "sleep") {
      const nextMood = session.mood === "sleep" ? "idle" : "sleep";
      session.mood = nextMood;
      session.updatedMs = ctx.now();
      if (board) {
        const updated = ctx.setBoardState(board.mac, { mood: nextMood });
        if (updated) commands.push(updated.command);
      } else {
        ctx.emitBoards();
      }
      commands.push(ctx.buildSessionSyncCommand(session));
      detail = nextMood === "sleep" ? "sleep on" : "wake";
    } else if (msg.action === "promote") {
      const allBoards = Array.from(ctx.boards.values()).sort(
        (a, b) => a.slot - b.slot || a.mac.localeCompare(b.mac),
      );
      const slot1 = allBoards.find((b) => b.slot === 1) ?? allBoards[0];
      if (slot1) {
        const assigned = ctx.assignSessionToBoard(session.sessionId, slot1.mac);
        if (assigned) {
          slot = assigned.board.slot;
          commands.push(...assigned.commands);
          const refreshed = ctx.sessions.get(session.sessionId);
          if (refreshed) commands.push(ctx.buildSessionSyncCommand(refreshed));
          if (assigned.displacedSession) {
            commands.push(ctx.buildSessionSyncCommand(assigned.displacedSession));
          }
          detail = `promoted -> #${slot}`;
        }
      }
    } else if (msg.action === "ping") {
      detail = "PING";
    }
  }

  const event = ctx.recordLoraEvent({
    mac: msg.mac,
    slot,
    sid: session?.sessionId ?? msg.sid,
    label,
    action: msg.action,
    rssi: msg.rssi,
    snr: msg.snr,
    detail,
  });

  return {
    event,
    commands,
    ...(session ? { matchedSession: { ...session } } : {}),
  };
}

export const SUPER_IDENTIFY_MS = 6000;

export function performSuperIdentify(
  superNodes: Map<string, SuperNodeRecord>,
  normMac: string | null,
  identifyUntilMs: number,
  recordLoraEvent: (ev: Omit<LoraEventRecord, "id" | "kind" | "timestampMs">) => LoraEventRecord,
): { node: SuperNodeRecord; command: DaemonCommand; event: LoraEventRecord } | null {
  if (!normMac) return null;
  const node = superNodes.get(normMac);
  if (!node) return null;

  node.identifyUntilMs = identifyUntilMs;
  const label = node.role === "super_conductor" ? "SUPER-CND" : "SUPER-SAT";
  const event = recordLoraEvent({
    mac: node.mac,
    slot: 0,
    sid: node.mac.slice(-5),
    label,
    action: "identify",
    rssi: node.rssi,
    snr: node.snr,
    detail: "Identify",
  });

  return {
    node: { ...node },
    command: { type: "super_identify", mac: node.mac },
    event,
  };
}
