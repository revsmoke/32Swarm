import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { readJsonBody, sendJson } from "./httpUtils.js";
import { isLoopbackAdminRequest } from "./networkRoutes.js";
import {
  normalizeMac,
  parseConductorObject,
  shortWireSid,
  type DaemonCommand,
  type LoraEventRecord,
} from "./protocol.js";
import type { QuestionManager } from "./questionManager.js";
import { buildRemoteBoardPayload, parseRemoteBoardQuery } from "./remoteBoardSync.js";
import type { SwarmStore } from "./store.js";
import type { SwarmRosterService } from "./swarmRoster.js";

export interface RemoteRouteContext {
  store: SwarmStore;
  questions?: QuestionManager;
  roster?: SwarmRosterService;
  authToken?: string;
  sendCommand(cmd: DaemonCommand): void;
  onRemotePing?: (ev: LoraEventRecord) => void;
  nextTick(): number;
  getPreferredConductorMac?: () => string;
  setPreferredConductorMac?: (mac: string) => boolean;
  recheckPreferredNow?: () => void;
  onPrimaryChanged?: (mac: string) => void;
  isUsbConnectedToPreferred?: () => boolean;
  yieldToWifiConductor?: (mac: string) => void;
  drainWifiCommands?: () => Array<Record<string, unknown>>;
}

function isJsonContentType(req: IncomingMessage): boolean {
  const ct = req.headers["content-type"];
  return typeof ct === "string" && ct.trim().toLowerCase().startsWith("application/json");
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
    sendJson(req, res, 200, {
      superNodes: ctx.store.getSuperNodes(),
      preferredConductorMac: ctx.getPreferredConductorMac?.() ?? "",
    });
    return true;
  }

  const superPrimaryMatch = /^\/api\/super\/([^/]+)\/primary$/.exec(pathname);
  if (method === "POST" && superPrimaryMatch) {
    if (!isLoopbackAdminRequest(req)) {
      sendJson(req, res, 403, { error: "Forbidden: primary selector is local loopback only" });
      return true;
    }
    if (!isJsonContentType(req)) {
      sendJson(req, res, 415, { error: "Content-Type must be application/json" });
      return true;
    }
    let macParam: string;
    try {
      macParam = decodeURIComponent(superPrimaryMatch[1] ?? "");
    } catch {
      sendJson(req, res, 400, { error: "Malformed MAC address encoding" });
      return true;
    }
    const norm = normalizeMac(macParam);
    const node = norm ? ctx.store.getSuperNodes().find((n) => n.mac === norm) : undefined;
    if (!node) {
      sendJson(req, res, 404, { error: "Super-Node not found" });
      return true;
    }
    ctx.setPreferredConductorMac?.(node.mac);
    ctx.recheckPreferredNow?.();
    ctx.onPrimaryChanged?.(node.mac);
    sendJson(req, res, 200, { ok: true, preferredConductorMac: node.mac, node });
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

  if (method === "GET" && pathname === "/api/remote/board") {
    const parsedUrl = new URL(req.url ?? "/api/remote/board", "http://127.0.0.1");
    const q = parseRemoteBoardQuery(parsedUrl);
    if (!q) {
      sendJson(req, res, 400, { error: "Required: valid 'mac' query parameter" });
      return true;
    }
    if (ctx.roster?.isRemoved(q.mac)) {
      ctx.roster.noteRemovedBeacon(q.mac, "face", q.rssi);
      sendJson(req, res, 200, {
        ok: true,
        removed: true,
        tick: ctx.nextTick(),
        slot: 0,
        mood: "idle",
        label: "",
        subtext: "",
        identifySeq: 0,
        identifyActive: false,
        microMsgSeq: 0,
        microMsgTitle: "",
        microMsgText: "",
        microMsgMood: "done",
        microMsgMs: 0,
        qid: 0,
        qPrompt: "",
        qOptions: "",
        qMs: 0,
      });
      return true;
    }
    const board = ctx.store.onBoardSeen({
      mac: q.mac,
      isConductor: false,
      slot: q.slot,
      mood: q.mood,
      showingLabel: q.showLabel,
      sleeping: q.sleeping,
      rssi: q.rssi,
      uptime: q.uptime,
      transport: "wifi",
    });
    const activeQ = ctx.questions?.getActiveQuestionForBoard(board.mac);
    sendJson(req, res, 200, buildRemoteBoardPayload(board, ctx.nextTick(), ctx.store.nowMs(), activeQ));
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

    // Also include every online or labeled/active sessionless physical board so Super-Nodes see all Swarm Faces
    const syncedSlots = new Set(sessions.filter((s) => s.slot > 0).map((s) => s.slot));
    for (const b of boards) {
      if (!syncedSlots.has(b.slot) && (b.online || b.label || b.mood !== "idle")) {
        sessions.push({
          sid: `slot-${b.slot}`,
          slot: b.slot,
          mood: b.mood,
          label: b.label || `Face #${b.slot}`,
          subtext: b.subtext || "Ready",
        });
      }
    }

    const parsedUrl = new URL(req.url ?? "/api/remote/sync", "http://127.0.0.1");
    const reqMac = normalizeMac(parsedUrl.searchParams.get("mac") ?? "");
    const prefMac = normalizeMac(ctx.getPreferredConductorMac?.() ?? "");
    const usbPreferred = Boolean(ctx.isUsbConnectedToPreferred?.());

    let promoteConductor = false;
    let commands: Array<Record<string, unknown>> = [];

    if (reqMac && ctx.roster?.isRemoved(reqMac)) {
      ctx.roster.noteRemovedBeacon(reqMac, "super");
    } else if (reqMac && prefMac && reqMac === prefMac && !usbPreferred) {
      promoteConductor = true;
      ctx.yieldToWifiConductor?.(reqMac);

      const parseIntParam = (key: string, def: number, min: number, max: number) => {
        const raw = parsedUrl.searchParams.get(key);
        if (raw === null) return def;
        const n = Number.parseInt(raw, 10);
        return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : def;
      };
      ctx.store.onSuperSeen({
        type: "super_seen",
        mac: reqMac,
        role: "super_conductor",
        rssi: 0,
        snr: 0,
        battPct: parseIntParam("battPct", 255, 0, 255),
        battMv: parseIntParam("battMv", 0, 0, 6000),
        sessions: parseIntParam("sessions", sessions.length, 0, 32),
        uptime: Math.floor(process.uptime() * 1000),
      });
      commands = ctx.drainWifiCommands?.() ?? [];
    }

    const activeQuestion = ctx.questions?.getActiveQuestion() ?? null;
    sendJson(req, res, 200, {
      tick: ctx.nextTick(),
      sessions,
      promoteConductor,
      commands,
      activeQuestion,
    });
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

    if ("mac" in parsed && ctx.roster?.isRemoved(parsed.mac)) {
      const kind = parsed.type === "super_seen" || parsed.type === "remote_action" ? "super" : "face";
      const rssi = "rssi" in parsed && typeof parsed.rssi === "number" ? parsed.rssi : undefined;
      ctx.roster.noteRemovedBeacon(parsed.mac, kind, rssi);
      sendJson(req, res, 200, { ok: true, ignored: true, removed: true });
      return true;
    }

    if (parsed.type === "remote_action") {
      const actionRes = ctx.store.onRemoteAction(parsed);
      for (const cmd of actionRes.commands) {
        if (cmd.type !== "session_sync" && cmd.type !== "session_remove") ctx.sendCommand(cmd);
      }
      if (parsed.action === "ping") ctx.onRemotePing?.(actionRes.event);
      sendJson(req, res, 200, { ok: true, event: actionRes.event });
      return true;
    }

    if (parsed.type === "question_answer") {
      const resolved = ctx.questions?.resolveQuestion(
        parsed.qid,
        {
          index: parsed.index,
          cancelled: parsed.cancelled,
          mac: parsed.mac,
          via: parsed.via,
          optionText: parsed.option,
        },
        ctx.store,
        ctx.sendCommand,
      );
      sendJson(req, res, 200, { ok: true, type: parsed.type, resolved: Boolean(resolved), question: resolved ?? null });
      return true;
    }

    ctx.store.handleMessage(parsed);
    sendJson(req, res, 200, { ok: true, type: parsed.type });
    return true;
  }

  return false;
}
