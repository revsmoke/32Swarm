import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket, WebSocketServer } from "ws";
import { translateAntigravityHookPayload } from "./antigravityHooks.js";
import { BoardFlasherService } from "./boardFlasher.js";
import { handleBoardRoute } from "./boardRoutes.js";
import { handleFlashRoute } from "./flashRoutes.js";
import { translateClaudeHookPayload } from "./claudeHooks.js";
import { translateCodexHookPayload } from "./codexHooks.js";
import { SwarmDemoController } from "./demo.js";
import {
  corsHeaders,
  formatActivityLog,
  readJsonBody,
  sendJson,
  serveStatic,
} from "./httpUtils.js";
import { McpClientManager } from "./mcp/mcpClientManager.js";
import { handleMcpClientRoute } from "./mcp/mcpClientRoutes.js";
import { handleMcpRoute } from "./mcp/mcpRoutes.js";
import { isSwarmMood, type ActivityEvent, type DaemonCommand, type LoraEventRecord } from "./protocol.js";
import { NetworkAdminService } from "./networkAdmin.js";
import { handleNetworkRoute } from "./networkRoutes.js";
import { handleRemoteRoute } from "./remoteRoutes.js";
import type { Transport, TransportStatus } from "./serialBridge.js";
import { SwarmStore } from "./store.js";
import { resyncSwarmStateToConductor, WifiCommandQueue } from "./wifiCommandQueue.js";

export interface CompanionServerOptions {
  transport: Transport;
  host?: string;
  port?: number;
  allowLan?: boolean;
  publicDir?: string;
  demoIntervalMs?: number;
  authToken?: string;
  configPath?: string;
  mcpClientsPath?: string;
  repoRoot?: string;
  logDir?: string;
  networkAdmin?: NetworkAdminService;
  boardFlasher?: BoardFlasherService;
  logger?: (line: string) => void;
  onRemotePing?: (ev: LoraEventRecord) => void;
}

export interface CompanionServer {
  readonly store: SwarmStore;
  readonly demo: SwarmDemoController;
  start(): Promise<{ host: string; port: number; url: string }>;
  close(): Promise<void>;
}

export function createCompanionServer(options: CompanionServerOptions): CompanionServer {
  const host = options.host ?? "127.0.0.1";
  const requestedPort = options.port ?? 4242;
  const defaultPublicDir = fileURLToPath(new URL("../public", import.meta.url));
  const publicDir = resolve(options.publicDir ?? defaultPublicDir);
  const repoRoot = resolve(options.repoRoot ?? fileURLToPath(new URL("../..", import.meta.url)));

  const store = new SwarmStore();
  const transport = options.transport;
  const logger = options.logger;
  const allowLan = Boolean(options.allowLan || host === "0.0.0.0");
  const networkAdmin =
    options.networkAdmin ??
    new NetworkAdminService({
      ...(options.configPath ? { configPath: options.configPath } : {}),
      envAuthToken: options.authToken ?? "",
    });
  const mcpClients = new McpClientManager(options.mcpClientsPath);
  const boardFlasher = options.boardFlasher ?? new BoardFlasherService({ projectRoot: repoRoot });
  const wifiCommandQueue = new WifiCommandQueue();
  let boundPort = requestedPort;
  let remoteTick = 0;
  let resyncTimer: ReturnType<typeof setTimeout> | null = null;
  let lastConnectedState = transport.status().connected;
  let lastConnectedPort = transport.status().port;

  const dispatchCommand = (cmd: DaemonCommand): void => {
    transport.send(cmd);
    if (transport.isWifiConductorActive?.()) {
      wifiCommandQueue.enqueue(cmd);
    }
  };

  const commandTransport: Transport = {
    send: dispatchCommand,
    onMessage: (cb) => transport.onMessage(cb),
    ...(transport.onStatusChange ? { onStatusChange: (cb) => transport.onStatusChange!(cb) } : {}),
    close: () => transport.close(),
    status: () => transport.status(),
  };

  const scheduleResyncIfNeeded = (st: TransportStatus): void => {
    const newlyActive = st.connected && (!lastConnectedState || st.port !== lastConnectedPort);
    lastConnectedState = st.connected;
    lastConnectedPort = st.port;
    if (!newlyActive) return;
    if (resyncTimer) clearTimeout(resyncTimer);
    resyncTimer = setTimeout(() => {
      resyncTimer = null;
      resyncSwarmStateToConductor(store, dispatchCommand, st.port, logger);
    }, 250);
  };

  const wss = new WebSocketServer({ noServer: true });
  const clients = new Set<WebSocket>();

  const buildSnapshot = () => ({
    boards: store.getBoards(),
    virtualSessions: store.getVirtualSessions(),
    superNodes: store.getSuperNodes(),
    preferredConductorMac: networkAdmin.getPreferredConductorMac(),
    events: store.getEvents(),
    demoRunning: demo.isRunning(),
    transport: transport.status(),
  });

  const safeSendWs = (ws: WebSocket, encoded: string): void => {
    if (ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(encoded);
    } catch {
      clients.delete(ws);
      ws.terminate();
    }
  };

  const broadcastWs = (payload: unknown): void => {
    const encoded = JSON.stringify(payload);
    for (const ws of clients) safeSendWs(ws, encoded);
  };

  const broadcastSnapshot = (): void => {
    broadcastWs({ type: "snapshot", ...buildSnapshot() });
  };

  const broadcastEvent = (event: ActivityEvent): void => {
    broadcastWs({ type: "event", event });
  };

  const demo = new SwarmDemoController(
    store,
    dispatchCommand,
    options.demoIntervalMs ?? 3500,
    () => broadcastSnapshot(),
  );

  const unsubTransport = transport.onMessage((msg) => {
    if (msg.type === "wifi_ap") {
      networkAdmin.recordWifiAp(msg);
      return;
    }
    if (msg.type === "wifi_scan_done") {
      networkAdmin.finishWifiScan();
      return;
    }
    if (msg.type === "super_seen" && msg.role === "super_conductor") {
      networkAdmin.rememberPreferredConductorMac(msg.mac);
    }
    if (msg.type === "remote_action") {
      const actionRes = store.onRemoteAction(msg);
      for (const cmd of actionRes.commands) dispatchCommand(cmd);
      if (msg.action === "ping") options.onRemotePing?.(actionRes.event);
      return;
    }
    store.handleMessage(msg);
  });
  const unsubStatus = transport.onStatusChange?.((st) => {
    scheduleResyncIfNeeded(st);
    broadcastSnapshot();
  });
  const unsubStore = store.subscribe((ev) => {
    if (ev.kind === "event" && ev.activityEvent) {
      logger?.(formatActivityLog(ev.activityEvent));
      broadcastEvent(ev.activityEvent);
    }
    broadcastSnapshot();
  });

  const pruneTimer = setInterval(() => store.pruneOffline(), 5000);

  const httpServer = createServer(async (req, res) => {
    try {
      const method = req.method ?? "GET";
      const parsedUrl = new URL(req.url ?? "/", `http://${host}`);
      const pathname = parsedUrl.pathname;

      if (method === "OPTIONS") {
        res.writeHead(204, corsHeaders(req));
        res.end();
        return;
      }

      if (method === "GET" && pathname === "/api/health") {
        sendJson(req, res, 200, {
          ok: true,
          transport: transport.status(),
          boardCount: store.getBoards().length,
          virtualCount: store.getVirtualSessions().length,
          superCount: store.getSuperNodes().length,
          demoRunning: demo.isRunning(),
        });
        return;
      }

      if (
        await handleMcpRoute(method, pathname, req, res, {
          store,
          demo,
          transport: commandTransport,
          networkAdmin,
          repoRoot,
          port: boundPort,
          allowLan,
          ...(options.logDir ? { logDir: options.logDir } : {}),
          logger,
        })
      ) {
        return;
      }

      if (
        await handleMcpClientRoute(method, pathname, req, res, {
          mcpClients,
          store,
          transport: commandTransport,
          logger,
        })
      ) {
        return;
      }

      if (await handleFlashRoute(method, pathname, req, res, { flasher: boardFlasher, networkAdmin, transport: commandTransport, store, logger })) {
        return;
      }

      if (
        await handleNetworkRoute(method, pathname, req, res, {
          networkAdmin,
          transport: commandTransport,
          store,
          port: boundPort,
          allowLan,
          logger,
        })
      ) {
        return;
      }

      if (
        await handleRemoteRoute(method, pathname, req, res, {
          store,
          authToken: networkAdmin.getActiveAuthToken() || undefined,
          sendCommand: dispatchCommand,
          onRemotePing: options.onRemotePing,
          nextTick: () => ++remoteTick,
          getPreferredConductorMac: () => networkAdmin.getPreferredConductorMac(),
          setPreferredConductorMac: (mac) => networkAdmin.setPreferredConductorMac(mac),
          recheckPreferredNow: () => transport.recheckPreferredNow?.(),
          onPrimaryChanged: (mac) => {
            logger?.(`[32swarm] [transport] Primary SUPER-CND set to ${mac}`);
            broadcastSnapshot();
          },
          isUsbConnectedToPreferred: () => Boolean(transport.isUsbConnectedToPreferred?.()),
          yieldToWifiConductor: (mac) => transport.yieldToWifiConductor?.(mac),
          drainWifiCommands: () => wifiCommandQueue.drain(),
        })
      ) {
        return;
      }

      if (method === "GET" && pathname === "/api/boards") {
        sendJson(req, res, 200, buildSnapshot());
        return;
      }

      if (method === "POST" && pathname === "/api/agent") {
        const body = await readJsonBody(req);
        if (!body) {
          sendJson(req, res, 400, { error: "Invalid JSON body" });
          return;
        }
        const agent = typeof body.agent === "string" ? body.agent.trim() : "";
        if (!agent || !isSwarmMood(body.state)) {
          sendJson(req, res, 400, { error: "Required: non-empty 'agent' and valid 'state'" });
          return;
        }
        const result = store.applyAgentUpdate({
          agent,
          state: body.state,
          ...(typeof body.subtext === "string" ? { subtext: body.subtext } : {}),
          ...(typeof body.slot === "number" ? { slot: body.slot } : {}),
          ...(typeof body.mac === "string" ? { mac: body.mac } : {}),
          ...(typeof body.sessionId === "string" ? { sessionId: body.sessionId } : {}),
          ...(typeof body.releaseSession === "boolean"
            ? { releaseSession: body.releaseSession }
            : {}),
        });
        if (!result) {
          sendJson(req, res, 404, { error: "No matching or online board available" });
          return;
        }
        if (demo.isRunning()) demo.stop();
        if (result.virtual) {
          store.recordActivityEvent({
            kind: "agent",
            mac: "VIRTUAL",
            slot: 0,
            label: result.session.label,
            mood: result.session.mood,
            subtext: result.session.subtext,
            sessionId: result.session.sessionId,
          });
          if (body.releaseSession === true) {
            dispatchCommand(store.buildSessionRemoveCommand(result.session.sessionId));
          } else {
            dispatchCommand(store.buildSessionSyncCommand(result.session));
          }
          sendJson(req, res, 200, { ok: true, virtual: true, session: result.session });
          return;
        }
        store.recordActivityEvent({
          kind: "agent",
          mac: result.board.mac,
          slot: result.board.slot,
          label: result.board.label || agent,
          mood: result.board.mood,
          subtext: result.board.subtext,
          ...(result.board.sessionId ? { sessionId: result.board.sessionId } : {}),
        });
        dispatchCommand(result.command);
        if (body.releaseSession === true && typeof body.sessionId === "string") {
          dispatchCommand(store.buildSessionRemoveCommand(body.sessionId));
        } else if (result.session) {
          dispatchCommand(store.buildSessionSyncCommand(result.session));
        }
        sendJson(req, res, 200, { ok: true, board: result.board });
        return;
      }

      if (
        method === "POST" &&
        (pathname === "/api/hooks/claude" ||
          pathname === "/api/hooks/antigravity" ||
          pathname === "/api/hooks/codex")
      ) {
        const body = await readJsonBody(req);
        if (!body) {
          sendJson(req, res, 400, { error: "Invalid JSON body" });
          return;
        }
        const hookSource =
          pathname === "/api/hooks/antigravity"
            ? { prefix: "AGY", translate: translateAntigravityHookPayload }
            : pathname === "/api/hooks/codex"
              ? { prefix: "CDX", translate: translateCodexHookPayload }
              : { prefix: "CC", translate: translateClaudeHookPayload };
        const translated = hookSource.translate(body);
        if (!translated) {
          sendJson(req, res, 200, { ok: true, ignored: true });
          return;
        }
        const displayHookEvent = `${hookSource.prefix}:${translated.hookEvent}`;
        const result = store.applyAgentUpdate({
          ...translated,
          lastEvent: displayHookEvent,
        });
        if (!result) {
          sendJson(req, res, 200, { ok: true, ignored: true });
          return;
        }
        if (demo.isRunning()) demo.stop();
        if (result.virtual) {
          store.recordActivityEvent({
            kind: "hook",
            mac: "VIRTUAL",
            slot: 0,
            label: result.session.label,
            hookEvent: displayHookEvent,
            mood: result.session.mood,
            subtext: result.session.subtext,
            sessionId: result.session.sessionId,
          });
          if (translated.releaseSession) {
            dispatchCommand(store.buildSessionRemoveCommand(result.session.sessionId));
          } else {
            dispatchCommand(store.buildSessionSyncCommand(result.session));
          }
          sendJson(req, res, 200, { ok: true, virtual: true, session: result.session });
          return;
        }
        store.recordActivityEvent({
          kind: "hook",
          mac: result.board.mac,
          slot: result.board.slot,
          label: result.board.label || translated.agent,
          hookEvent: displayHookEvent,
          mood: result.board.mood,
          subtext: result.board.subtext,
          ...(translated.sessionId ? { sessionId: translated.sessionId } : {}),
        });
        dispatchCommand(result.command);
        if (translated.releaseSession && translated.sessionId) {
          dispatchCommand(store.buildSessionRemoveCommand(translated.sessionId));
        } else if (result.session) {
          dispatchCommand(store.buildSessionSyncCommand(result.session));
        }
        sendJson(req, res, 200, { ok: true, board: result.board });
        return;
      }

      if (
        await handleBoardRoute(method, pathname, req, res, {
          store,
          demo,
          transport: commandTransport,
          logger,
        })
      ) {
        return;
      }

      if (method === "GET" && !pathname.startsWith("/api/")) {
        await serveStatic(publicDir, pathname, res);
        return;
      }

      sendJson(req, res, 404, { error: "Not found" });
    } catch (err) {
      sendJson(req, res, 500, {
        error: err instanceof Error ? err.message : "Internal server error",
      });
    }
  });

  httpServer.on("upgrade", (req, socket, head) => {
    const parsedUrl = new URL(req.url ?? "/", `http://${host}`);
    if (parsedUrl.pathname !== "/ws") {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit("connection", ws, req);
    });
  });

  wss.on("connection", (ws) => {
    clients.add(ws);
    ws.on("error", () => {
      clients.delete(ws);
      ws.terminate();
    });
    ws.on("close", () => {
      clients.delete(ws);
    });
    safeSendWs(ws, JSON.stringify({ type: "snapshot", ...buildSnapshot() }));
  });

  return {
    store,
    demo,
    async start() {
      await new Promise<void>((resolveListen, rejectListen) => {
        httpServer.once("error", rejectListen);
        httpServer.listen(requestedPort, host, () => {
          httpServer.off("error", rejectListen);
          resolveListen();
        });
      });
      const address = httpServer.address();
      boundPort = typeof address === "object" && address ? address.port : requestedPort;
      return { host, port: boundPort, url: `http://${host}:${boundPort}` };
    },
    async close() {
      demo.stop();
      clearInterval(pruneTimer);
      if (resyncTimer) {
        clearTimeout(resyncTimer);
        resyncTimer = null;
      }
      wifiCommandQueue.clear();
      unsubTransport();
      unsubStatus?.();
      unsubStore();
      for (const ws of clients) ws.terminate();
      clients.clear();
      await new Promise<void>((resolveClose) => wss.close(() => resolveClose()));
      httpServer.closeAllConnections?.();
      await new Promise<void>((resolveClose) => httpServer.close(() => resolveClose()));
      await mcpClients.closeAll();
      boardFlasher.dispose();
      await transport.close();
    },
  };
}
