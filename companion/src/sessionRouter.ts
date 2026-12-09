import {
  normalizeMac,
  type AgentSessionRecord,
  type BoardRecord,
  type DaemonCommand,
  type SwarmMood,
} from "./protocol.js";

export interface SessionRouterContext {
  readonly boards: Map<string, BoardRecord>;
  readonly sessions: Map<string, AgentSessionRecord>;
  readonly boardUpdatedMs: Map<string, number>;
  now(): number;
  buildSetCommand(board: BoardRecord, identify?: boolean): DaemonCommand;
  syncSessionFromBoard(board: BoardRecord, lastEvent?: string): void;
  demoteBoardSessionToVirtual(board: BoardRecord): AgentSessionRecord | undefined;
  setBoardState(
    mac: string,
    patch: { mood?: SwarmMood; label?: string; subtext?: string; lastEvent?: string },
  ): { board: BoardRecord; command: DaemonCommand } | null;
  emitBoards(): void;
}

export interface SessionUpdateArgs {
  agent: string;
  state: SwarmMood;
  subtext?: string;
  slot?: number;
  mac?: string;
  sessionId?: string;
  releaseSession?: boolean;
  lastEvent?: string;
}

export type SessionUpdateResult =
  | { virtual: false; board: BoardRecord; command: DaemonCommand; session?: AgentSessionRecord }
  | { virtual: true; session: AgentSessionRecord };

export function findExplicitBoard(
  boards: Map<string, BoardRecord>,
  input: { mac?: string; slot?: number },
): BoardRecord | undefined {
  if (input.mac) {
    const norm = normalizeMac(input.mac);
    if (norm) return boards.get(norm);
  }
  if (typeof input.slot === "number" && Number.isInteger(input.slot) && input.slot > 0) {
    return Array.from(boards.values()).find((b) => b.slot === input.slot);
  }
  return undefined;
}

export function routeSessionedUpdate(
  ctx: SessionRouterContext,
  input: SessionUpdateArgs,
  sessionId: string,
  cleanLabel: string,
  cleanSubtext: string | undefined,
): SessionUpdateResult | null {
  const explicit = findExplicitBoard(ctx.boards, input);
  const existingSession = ctx.sessions.get(sessionId);
  const boundBoard = Array.from(ctx.boards.values()).find((b) => b.sessionId === sessionId);

  if (input.releaseSession) {
    if (boundBoard) {
      delete boundBoard.sessionId;
      ctx.sessions.delete(sessionId);
      ctx.boardUpdatedMs.set(boundBoard.mac, ctx.now());
      const updated = ctx.setBoardState(boundBoard.mac, {
        mood: "idle",
        label: cleanLabel || boundBoard.label,
        subtext: cleanSubtext ?? "",
      });
      return updated ? { virtual: false, ...updated } : null;
    }
    if (existingSession && existingSession.assignedMac === null) {
      ctx.sessions.delete(sessionId);
      ctx.emitBoards();
      return {
        virtual: true,
        session: {
          ...existingSession,
          mood: "idle",
          subtext: cleanSubtext ?? "Ended",
          updatedMs: ctx.now(),
        },
      };
    }
    return null;
  }

  let target: BoardRecord | undefined;
  if (explicit) {
    if (explicit.sessionId && explicit.sessionId !== sessionId) {
      ctx.demoteBoardSessionToVirtual(explicit);
    }
    if (boundBoard && boundBoard.mac !== explicit.mac) {
      delete boundBoard.sessionId;
    }
    target = explicit;
  } else if (boundBoard) {
    target = boundBoard;
  } else if (existingSession && existingSession.assignedMac === null) {
    const updatedVirtual: AgentSessionRecord = {
      sessionId,
      label: cleanLabel || existingSession.label,
      mood: input.state,
      subtext: cleanSubtext ?? existingSession.subtext,
      ...(input.lastEvent ?? existingSession.lastEvent
        ? { lastEvent: input.lastEvent ?? existingSession.lastEvent }
        : {}),
      assignedMac: null,
      updatedMs: ctx.now(),
    };
    ctx.sessions.set(sessionId, updatedVirtual);
    ctx.emitBoards();
    return { virtual: true, session: { ...updatedVirtual } };
  } else {
    const freeOnline = Array.from(ctx.boards.values())
      .filter((b) => b.online && !b.sessionId)
      .sort((a, b) => a.slot - b.slot || a.mac.localeCompare(b.mac));
    target = freeOnline.find((b) => b.label === "") ?? freeOnline[0];
  }

  if (!target) {
    const virtualSession: AgentSessionRecord = {
      sessionId,
      label: cleanLabel || "Agent",
      mood: input.state,
      subtext: cleanSubtext ?? "",
      ...(input.lastEvent ? { lastEvent: input.lastEvent } : {}),
      assignedMac: null,
      updatedMs: ctx.now(),
    };
    ctx.sessions.set(sessionId, virtualSession);
    ctx.emitBoards();
    return { virtual: true, session: { ...virtualSession } };
  }

  target.sessionId = sessionId;
  ctx.boardUpdatedMs.set(target.mac, ctx.now());
  const updated = ctx.setBoardState(target.mac, {
    mood: input.state,
    label: cleanLabel || target.label,
    subtext: cleanSubtext ?? target.subtext,
    ...(input.lastEvent ? { lastEvent: input.lastEvent } : {}),
  });
  if (!updated) return null;
  return { virtual: false, ...updated, session: ctx.sessions.get(sessionId) };
}

export function resolveLegacyBoard(
  ctx: SessionRouterContext,
  input: SessionUpdateArgs,
  cleanAgent: string,
): BoardRecord | undefined {
  const explicit = findExplicitBoard(ctx.boards, input);
  if (explicit) return explicit;

  const allSorted = Array.from(ctx.boards.values()).sort(
    (a, b) => a.slot - b.slot || a.mac.localeCompare(b.mac),
  );
  if (cleanAgent) {
    const exact = allSorted.find((b) => b.label === cleanAgent && !b.sessionId);
    if (exact) return exact;
    const lower = cleanAgent.toLowerCase();
    const ci = allSorted.find((b) => b.label.toLowerCase() === lower && !b.sessionId);
    if (ci) return ci;
  }
  const onlineBoards = allSorted.filter((b) => b.online);
  if (onlineBoards.length === 0) return undefined;
  const free = onlineBoards.filter((b) => !b.sessionId);
  if (free.length > 0) return free.find((b) => b.label === "") ?? free[0];
  return [...onlineBoards].sort(
    (a, b) =>
      (ctx.boardUpdatedMs.get(a.mac) ?? 0) - (ctx.boardUpdatedMs.get(b.mac) ?? 0) ||
      a.slot - b.slot,
  )[0];
}

export function swapTwoBoards(
  ctx: SessionRouterContext & {
    recordSwapEvent(boardA: BoardRecord, boardB: BoardRecord): void;
  },
  macA: string,
  macB: string,
): { boardA: BoardRecord; boardB: BoardRecord; commands: DaemonCommand[] } | null {
  const normA = normalizeMac(macA);
  const normB = normalizeMac(macB);
  if (!normA || !normB || normA === normB) return null;
  const boardA = ctx.boards.get(normA);
  const boardB = ctx.boards.get(normB);
  if (!boardA || !boardB) return null;

  const snapA = {
    sessionId: boardA.sessionId,
    label: boardA.label,
    subtext: boardA.subtext,
    mood: boardA.mood,
    sleeping: boardA.sleeping,
  };
  Object.assign(boardA, {
    sessionId: boardB.sessionId,
    label: boardB.label,
    subtext: boardB.subtext,
    mood: boardB.mood,
    sleeping: boardB.sleeping,
  });
  Object.assign(boardB, snapA);

  if (!boardA.sessionId) delete boardA.sessionId;
  if (!boardB.sessionId) delete boardB.sessionId;
  ctx.syncSessionFromBoard(boardA);
  ctx.syncSessionFromBoard(boardB);
  ctx.recordSwapEvent(boardA, boardB);

  return {
    boardA: { ...boardA },
    boardB: { ...boardB },
    commands: [ctx.buildSetCommand(boardA), ctx.buildSetCommand(boardB)],
  };
}

export function assignSessionToTarget(
  ctx: SessionRouterContext & {
    swapBoards(macA: string, macB: string): { boardA: BoardRecord; boardB: BoardRecord; commands: DaemonCommand[] } | null;
    recordAssignEvent(targetBoard: BoardRecord): void;
  },
  sessionId: string,
  targetMac: string,
): { board: BoardRecord; displacedSession?: AgentSessionRecord; commands: DaemonCommand[] } | null {
  const cleanId = sessionId.trim();
  const normTarget = normalizeMac(targetMac);
  if (!cleanId || !normTarget) return null;
  const targetBoard = ctx.boards.get(normTarget);
  const session = ctx.sessions.get(cleanId);
  if (!targetBoard || !session) return null;

  if (session.assignedMac) {
    if (session.assignedMac === normTarget) {
      return { board: { ...targetBoard }, commands: [ctx.buildSetCommand(targetBoard)] };
    }
    const swapped = ctx.swapBoards(session.assignedMac, normTarget);
    return swapped ? { board: swapped.boardB, commands: swapped.commands } : null;
  }

  const displaced = ctx.demoteBoardSessionToVirtual(targetBoard);
  targetBoard.sessionId = session.sessionId;
  targetBoard.label = session.label;
  targetBoard.subtext = session.subtext;
  targetBoard.mood = session.mood;
  targetBoard.sleeping = session.mood === "sleep";
  ctx.boardUpdatedMs.set(targetBoard.mac, ctx.now());
  ctx.syncSessionFromBoard(targetBoard);
  ctx.recordAssignEvent(targetBoard);

  return {
    board: { ...targetBoard },
    ...(displaced ? { displacedSession: displaced } : {}),
    commands: [ctx.buildSetCommand(targetBoard)],
  };
}
