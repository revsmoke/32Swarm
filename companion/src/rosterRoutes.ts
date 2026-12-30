import type { IncomingMessage, ServerResponse } from "node:http";
import type { FlashTargetEnv } from "./boardFlasher.js";
import { readJsonBody, sendJson } from "./httpUtils.js";
import { isLoopbackAdminRequest } from "./networkRoutes.js";
import { normalizeMac, type DaemonCommand } from "./protocol.js";
import type { QuestionManager } from "./questionManager.js";
import type { SwarmStore } from "./store.js";
import type { SuperBoardSyncTracker } from "./superBoardSync.js";
import type { RosterNodeKind, SwarmRosterService } from "./swarmRoster.js";

export interface RosterActionContext {
  store: SwarmStore;
  roster: SwarmRosterService;
  questions: QuestionManager;
  superSync: SuperBoardSyncTracker;
  dispatch: (cmd: DaemonCommand) => void;
  nextTick: () => number;
  logger?: (line: string) => void;
}

export function getRosterSnapshot(store: SwarmStore, roster: SwarmRosterService) {
  return {
    faces: store.getBoards(),
    superNodes: store.getSuperNodes(),
    removed: roster.getRemovedNodes(),
  };
}

export function enrollSwarmNode(
  ctx: RosterActionContext,
  input: { mac: string; kind?: RosterNodeKind; slot?: number; label?: string },
): { ok: true; kind: RosterNodeKind; node: unknown } | { ok: false; statusCode: 400; error: string } {
  const norm = normalizeMac(input.mac);
  if (!norm) return { ok: false, statusCode: 400, error: "Invalid MAC address (expected AA:BB:CC:DD:EE:FF)" };
  const kind: RosterNodeKind = input.kind === "super" ? "super" : "face";
  ctx.roster.unremove(norm);
  const node =
    kind === "super"
      ? ctx.store.enrollSuperNode(norm, "super_satellite")
      : ctx.store.enrollBoard(norm, {
          ...(typeof input.slot === "number" ? { slot: input.slot } : {}),
          ...(typeof input.label === "string" ? { label: input.label } : {}),
        });
  ctx.dispatch({ type: "conductor_hello", tick: ctx.nextTick() });
  ctx.questions.replayActiveToTarget(norm, kind === "super", ctx.dispatch);
  ctx.logger?.(`[32swarm] [roster] enrolled ${kind} ${norm}`);
  return { ok: true, kind, node };
}

export function removeSwarmNode(
  ctx: RosterActionContext,
  targetRaw: string,
):
  | { ok: true; removed: unknown }
  | { ok: false; statusCode: 400 | 404 | 409; error: string } {
  const trimmed = targetRaw.trim();
  if (!trimmed) return { ok: false, statusCode: 400, error: "Required: target MAC or slot" };

  let targetMac = normalizeMac(trimmed);
  if (!targetMac) {
    const slotStr = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;
    if (/^\d+$/.test(slotStr)) {
      const slot = Number.parseInt(slotStr, 10);
      const found = ctx.store.getBoards().find((b) => b.slot === slot);
      if (found) targetMac = found.mac;
    }
  }
  if (!targetMac) return { ok: false, statusCode: 404, error: "Active node not found" };

  const activeSuper = ctx.store.getSuperNodes().find((n) => n.mac === targetMac);
  if (activeSuper?.role === "super_conductor" && activeSuper.online) {
    return {
      ok: false,
      statusCode: 409,
      error: "Cannot remove the active SUPER-CND while connected. Switch Primary first.",
    };
  }
  const activeBoard = ctx.store.getBoard(targetMac);
  if (activeBoard?.role === "conductor" && activeBoard.online) {
    return {
      ok: false,
      statusCode: 409,
      error: "Cannot remove the active SUPER-CND while connected. Switch Primary first.",
    };
  }

  const cancelIfSoleTarget = (mac: string) => {
    const activeQ = ctx.questions.getActiveQuestion();
    if (activeQ && activeQ.targetMacs.length === 1 && activeQ.targetMacs[0] === mac) {
      ctx.questions.resolveQuestion(
        activeQ.id,
        { cancelled: true, via: "hud", answeredBy: "Removed" },
        ctx.store,
        ctx.dispatch,
      );
    }
  };

  if (activeBoard) {
    ctx.dispatch({
      type: "set_board",
      mac: activeBoard.mac,
      slot: 0,
      mood: "idle",
      label: "",
      subtext: "",
      identify: false,
    });
    const res = ctx.store.removeBoard(activeBoard.mac);
    const removed = ctx.roster.markRemoved({
      mac: activeBoard.mac,
      kind: "face",
      lastLabel: res?.board.label || `Face #${activeBoard.slot}`,
      lastSlot: activeBoard.slot,
    });
    cancelIfSoleTarget(activeBoard.mac);
    ctx.logger?.(`[32swarm] [roster] removed face #${activeBoard.slot} (${activeBoard.mac})`);
    return { ok: true, removed };
  }

  if (activeSuper) {
    ctx.store.removeSuperNode(activeSuper.mac);
    const removed = ctx.roster.markRemoved({
      mac: activeSuper.mac,
      kind: "super",
      lastLabel: "SUPER-SAT",
      lastSlot: 0,
    });
    cancelIfSoleTarget(activeSuper.mac);
    ctx.logger?.(`[32swarm] [roster] removed super_satellite (${activeSuper.mac})`);
    return { ok: true, removed };
  }

  return { ok: false, statusCode: 404, error: "Active node not found" };
}

export function handlePostFlashAutoEnroll(
  ctx: RosterActionContext,
  info: { mac: string; env: FlashTargetEnv; port: string },
  timers: Set<ReturnType<typeof setTimeout>>,
): void {
  if (info.env === "cyd_28_commander" || info.env === "orb_amoled_175") return;
  const norm = normalizeMac(info.mac);
  if (!norm) return;
  const kind: RosterNodeKind = info.env === "heltec_v4_super" ? "super" : "face";
  enrollSwarmNode(ctx, { mac: norm, kind });
  const replay = () => {
    ctx.dispatch({ type: "conductor_hello", tick: ctx.nextTick() });
    ctx.superSync.syncDelta(ctx.store, ctx.dispatch);
    ctx.questions.replayActiveToTarget(norm, kind === "super", ctx.dispatch);
  };
  for (const delayMs of [2500, 5000]) {
    const t = setTimeout(() => {
      timers.delete(t);
      replay();
    }, delayMs);
    t.unref?.();
    timers.add(t);
  }
}

function isJsonContentType(req: IncomingMessage): boolean {
  const ct = req.headers["content-type"];
  return typeof ct === "string" && ct.trim().toLowerCase().startsWith("application/json");
}

export async function handleRosterRoute(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  ctx: RosterActionContext,
): Promise<boolean> {
  if (!pathname.startsWith("/api/swarm/roster") && !pathname.startsWith("/api/swarm/nodes")) {
    return false;
  }

  if (!isLoopbackAdminRequest(req)) {
    sendJson(req, res, 403, { error: "Forbidden: swarm roster management is local loopback only" });
    return true;
  }

  if (method === "GET" && pathname === "/api/swarm/roster") {
    sendJson(req, res, 200, { ok: true, ...getRosterSnapshot(ctx.store, ctx.roster) });
    return true;
  }

  if (method === "POST" && pathname === "/api/swarm/nodes") {
    if (!isJsonContentType(req)) {
      sendJson(req, res, 415, { error: "Content-Type must be application/json" });
      return true;
    }
    const body = await readJsonBody(req);
    if (!body || typeof body.mac !== "string") {
      sendJson(req, res, 400, { error: "Required: 'mac'" });
      return true;
    }
    const result = enrollSwarmNode(ctx, {
      mac: body.mac,
      ...(body.kind === "super" || body.kind === "face" ? { kind: body.kind } : {}),
      ...(typeof body.slot === "number" ? { slot: body.slot } : {}),
      ...(typeof body.label === "string" ? { label: body.label } : {}),
    });
    if (!result.ok) {
      sendJson(req, res, result.statusCode, { error: result.error });
      return true;
    }
    sendJson(req, res, 200, {
      ok: true,
      kind: result.kind,
      node: result.node,
      roster: getRosterSnapshot(ctx.store, ctx.roster),
    });
    return true;
  }

  const delMatch = /^\/api\/swarm\/nodes\/([^/]+?)(?:\/remove)?$/.exec(pathname);
  if (delMatch && (method === "DELETE" || (method === "POST" && pathname.endsWith("/remove")))) {
    if (method === "POST" && !isJsonContentType(req)) {
      sendJson(req, res, 415, { error: "Content-Type must be application/json" });
      return true;
    }
    let targetParam: string;
    try {
      targetParam = decodeURIComponent(delMatch[1] ?? "");
    } catch {
      sendJson(req, res, 400, { error: "Malformed node identifier encoding" });
      return true;
    }
    const result = removeSwarmNode(ctx, targetParam);
    if (!result.ok) {
      sendJson(req, res, result.statusCode, { error: result.error });
      return true;
    }
    sendJson(req, res, 200, {
      ok: true,
      removed: result.removed,
      roster: getRosterSnapshot(ctx.store, ctx.roster),
    });
    return true;
  }

  return false;
}
