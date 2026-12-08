import type { IncomingMessage, ServerResponse } from "node:http";
import type { SwarmDemoController } from "./demo.js";
import { readJsonBody, sendJson } from "./httpUtils.js";
import { isSwarmMood } from "./protocol.js";
import type { Transport } from "./serialBridge.js";
import type { SwarmStore } from "./store.js";

export interface BoardRouteContext {
  store: SwarmStore;
  demo: SwarmDemoController;
  transport: Transport;
  logger?: (line: string) => void;
}

export async function handleBoardRoute(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  ctx: BoardRouteContext,
): Promise<boolean> {
  const { store, demo, transport, logger } = ctx;

  if (method === "POST" && pathname === "/api/boards/message") {
    const body = await readJsonBody(req);
    if (!body || typeof body.text !== "string" || !body.text.trim()) {
      sendJson(req, res, 400, { error: "Required: non-empty 'text'" });
      return true;
    }
    if (body.mood !== undefined && !isSwarmMood(body.mood)) {
      sendJson(req, res, 400, { error: "Invalid mood" });
      return true;
    }
    const target =
      typeof body.target === "string" || typeof body.target === "number" ? body.target : "all";
    const result = store.sendMicroMessage({
      target,
      text: body.text,
      ...(typeof body.title === "string" ? { title: body.title } : {}),
      ...(body.mood !== undefined ? { mood: body.mood } : {}),
      ...(typeof body.durationMs === "number" ? { durationMs: body.durationMs } : {}),
    });
    if (!result) {
      sendJson(req, res, 404, { error: "Target board not found or empty message" });
      return true;
    }
    transport.send(result.command);
    sendJson(req, res, 200, {
      ok: true,
      target: result.target,
      title: result.title,
      text: result.text,
      durationMs: result.durationMs,
      expiresAtMs: result.expiresAtMs,
    });
    return true;
  }

  if (method === "POST" && pathname === "/api/boards/clear") {
    if (demo.isRunning()) demo.stop();
    const prevSessions = store.getAllSessions();
    const cmd = store.clearAllBoards();
    transport.send(cmd);
    for (const s of prevSessions) {
      transport.send(store.buildSessionRemoveCommand(s.sessionId));
    }
    sendJson(req, res, 200, { ok: true, boards: store.getBoards(), virtualSessions: [] });
    return true;
  }

  if (method === "POST" && pathname === "/api/boards/swap") {
    const body = await readJsonBody(req);
    if (!body || typeof body.macA !== "string" || typeof body.macB !== "string") {
      sendJson(req, res, 400, { error: "Required: 'macA' and 'macB'" });
      return true;
    }
    const result = store.swapBoards(body.macA, body.macB);
    if (!result) {
      sendJson(req, res, 404, { error: "Boards not found or identical" });
      return true;
    }
    logger?.(
      `[swarm-faces] [swap] #${result.boardA.slot} (${result.boardA.label || "-"}) <-> #${result.boardB.slot} (${result.boardB.label || "-"})`,
    );
    for (const cmd of result.commands) transport.send(cmd);
    for (const b of [result.boardA, result.boardB]) {
      if (b.sessionId) {
        const s = store.getSession(b.sessionId);
        if (s) transport.send(store.buildSessionSyncCommand(s));
      }
    }
    sendJson(req, res, 200, { ok: true, boardA: result.boardA, boardB: result.boardB });
    return true;
  }

  if (method === "POST" && pathname === "/api/sessions/assign") {
    const body = await readJsonBody(req);
    if (!body || typeof body.sessionId !== "string" || typeof body.targetMac !== "string") {
      sendJson(req, res, 400, { error: "Required: 'sessionId' and 'targetMac'" });
      return true;
    }
    const result = store.assignSessionToBoard(body.sessionId, body.targetMac);
    if (!result) {
      sendJson(req, res, 404, { error: "Session or target board not found" });
      return true;
    }
    logger?.(
      `[swarm-faces] [assign] ses=${body.sessionId.slice(-10)} -> #${result.board.slot} (${result.board.label})`,
    );
    for (const cmd of result.commands) transport.send(cmd);
    const promoted = store.getSession(body.sessionId);
    if (promoted) transport.send(store.buildSessionSyncCommand(promoted));
    if (result.displacedSession) {
      transport.send(store.buildSessionSyncCommand(result.displacedSession));
    }
    sendJson(req, res, 200, {
      ok: true,
      board: result.board,
      ...(result.displacedSession ? { displacedSession: result.displacedSession } : {}),
    });
    return true;
  }

  const sessionDeleteMatch = /^\/api\/sessions\/([^/]+)$/.exec(pathname);
  if (method === "DELETE" && sessionDeleteMatch) {
    let sessionIdParam: string;
    try {
      sessionIdParam = decodeURIComponent(sessionDeleteMatch[1] ?? "");
    } catch {
      sendJson(req, res, 400, { error: "Malformed sessionId encoding" });
      return true;
    }
    const removed = store.removeVirtualSession(sessionIdParam);
    if (!removed) {
      sendJson(req, res, 404, { error: "Virtual session not found" });
      return true;
    }
    transport.send(store.buildSessionRemoveCommand(sessionIdParam));
    sendJson(req, res, 200, { ok: true, removed: sessionIdParam });
    return true;
  }

  const boardStateMatch = /^\/api\/boards\/([^/]+)\/state$/.exec(pathname);
  if (method === "POST" && boardStateMatch) {
    let macParam: string;
    try {
      macParam = decodeURIComponent(boardStateMatch[1] ?? "");
    } catch {
      sendJson(req, res, 400, { error: "Malformed MAC address encoding" });
      return true;
    }
    const body = await readJsonBody(req);
    if (!body) {
      sendJson(req, res, 400, { error: "Invalid JSON body" });
      return true;
    }
    if (body.mood !== undefined && !isSwarmMood(body.mood)) {
      sendJson(req, res, 400, { error: "Invalid mood" });
      return true;
    }
    const result = store.setBoardState(macParam, {
      ...(body.mood !== undefined ? { mood: body.mood } : {}),
      ...(typeof body.label === "string" ? { label: body.label } : {}),
      ...(typeof body.subtext === "string" ? { subtext: body.subtext } : {}),
      ...(typeof body.slot === "number" ? { slot: body.slot } : {}),
      ...(typeof body.identify === "boolean" ? { identify: body.identify } : {}),
    });
    if (!result) {
      sendJson(req, res, 404, { error: "Board not found" });
      return true;
    }
    transport.send(result.command);
    if (body.identify === true && store.getSuperNodes().some((n) => n.mac === result.board.mac)) {
      transport.send({ type: "super_identify", mac: result.board.mac });
    }
    if (result.board.sessionId) {
      const s = store.getSession(result.board.sessionId);
      if (s) transport.send(store.buildSessionSyncCommand(s));
    }
    sendJson(req, res, 200, { ok: true, board: result.board });
    return true;
  }

  if (method === "POST" && pathname === "/api/swarm/broadcast") {
    const body = await readJsonBody(req);
    if (!body || !isSwarmMood(body.mood)) {
      sendJson(req, res, 400, { error: "Required: valid 'mood'" });
      return true;
    }
    const cmd = store.broadcastMood(
      body.mood,
      typeof body.label === "string" ? body.label : undefined,
      typeof body.subtext === "string" ? body.subtext : undefined,
    );
    transport.send(cmd);
    sendJson(req, res, 200, { ok: true, boards: store.getBoards() });
    return true;
  }

  if (method === "POST" && pathname === "/api/demo/start") {
    demo.start();
    sendJson(req, res, 200, { ok: true, demoRunning: demo.isRunning() });
    return true;
  }

  if (method === "POST" && pathname === "/api/demo/stop") {
    demo.stop();
    sendJson(req, res, 200, { ok: true, demoRunning: demo.isRunning() });
    return true;
  }

  return false;
}
