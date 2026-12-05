import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { readJsonBody, sendJson } from "./httpUtils.js";
import {
  parseConductorObject,
  shortWireSid,
  type DaemonCommand,
  type LoraEventRecord,
} from "./protocol.js";
import type { SwarmStore } from "./store.js";

export interface RemoteRouteContext {
  store: SwarmStore;
  authToken?: string;
  sendCommand(cmd: DaemonCommand): void;
  onRemotePing?: (ev: LoraEventRecord) => void;
  nextTick(): number;
}

export function isAuthorizedBearer(req: IncomingMessage, expectedToken?: string): boolean {
  if (!expectedToken) return true;
  const auth = req.headers.authorization;
  if (typeof auth !== "string" || !auth.startsWith("Bearer ")) return false;
  const provided = auth.slice(7);
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expectedToken, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function handleRemoteRoute(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  ctx: RemoteRouteContext,
): Promise<boolean> {
  if (method === "GET" && pathname === "/api/super") {
    sendJson(req, res, 200, { superNodes: ctx.store.getSuperNodes() });
    return true;
  }

  const superIdentifyMatch = /^\/api\/super\/([^/]+)\/identify$/.exec(pathname);
  if (method === "POST" && superIdentifyMatch) {
    let macParam: string;
    try {
      macParam = decodeURIComponent(superIdentifyMatch[1] ?? "");
    } catch {
      sendJson(req, res, 400, { error: "Malformed MAC address encoding" });
      return true;
    }
    const result = ctx.store.identifySuperNode(macParam);
    if (!result) {
      sendJson(req, res, 404, { error: "Super-Node not found" });
      return true;
    }
    ctx.sendCommand(result.command);
    sendJson(req, res, 200, { ok: true, node: result.node });
    return true;
  }

  if (!pathname.startsWith("/api/remote/")) {
    return false;
  }

  if (!isAuthorizedBearer(req, ctx.authToken)) {
    sendJson(req, res, 401, { error: "Unauthorized" });
    return true;
  }

  if (method === "GET" && pathname === "/api/remote/sync") {
    const boards = ctx.store.getBoards();
    const boardByMac = new Map(boards.map((b) => [b.mac, b]));
    const sessions = ctx.store.getAllSessions().map((s) => {
      const board = s.assignedMac ? boardByMac.get(s.assignedMac) : undefined;
      return {
        sid: shortWireSid(s.sessionId),
        slot: board ? board.slot : 0,
        mood: s.mood,
        label: s.label,
        subtext: s.subtext,
        ...(s.lastEvent ? { hook: s.lastEvent } : {}),
      };
    });

    // Also include labeled/active sessionless physical boards so pocket devices see them
    const syncedSlots = new Set(sessions.filter((s) => s.slot > 0).map((s) => s.slot));
    for (const b of boards) {
      if (!syncedSlots.has(b.slot) && (b.label || b.mood !== "idle")) {
        sessions.push({
          sid: `slot-${b.slot}`,
          slot: b.slot,
          mood: b.mood,
          label: b.label || `Board #${b.slot}`,
          subtext: b.subtext,
        });
      }
    }

    sendJson(req, res, 200, { tick: ctx.nextTick(), sessions });
    return true;
  }

  if (method === "POST" && pathname === "/api/remote/event") {
    const body = await readJsonBody(req);
    if (!body) {
      sendJson(req, res, 400, { error: "Invalid JSON body" });
      return true;
    }
    const parsed = parseConductorObject(body);
    if (!parsed) {
      sendJson(req, res, 400, { error: "Unsupported or invalid remote event payload" });
      return true;
    }

    if (parsed.type === "remote_action") {
      const actionRes = ctx.store.onRemoteAction(parsed);
      for (const cmd of actionRes.commands) ctx.sendCommand(cmd);
      if (parsed.action === "ping") ctx.onRemotePing?.(actionRes.event);
      sendJson(req, res, 200, { ok: true, event: actionRes.event });
      return true;
    }

    ctx.store.handleMessage(parsed);
    sendJson(req, res, 200, { ok: true, type: parsed.type });
    return true;
  }

  return false;
}
