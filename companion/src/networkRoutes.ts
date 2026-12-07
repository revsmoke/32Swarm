import type { IncomingMessage, ServerResponse } from "node:http";
import { readJsonBody, sendJson } from "./httpUtils.js";
import type { NetworkAdminService } from "./networkAdmin.js";
import type { DaemonCommand } from "./protocol.js";
import type { Transport } from "./serialBridge.js";
import type { SwarmStore } from "./store.js";

export interface NetworkRouteContext {
  networkAdmin: NetworkAdminService;
  transport: Transport;
  store: SwarmStore;
  port: number;
  allowLan: boolean;
  logger?: (line: string) => void;
}

const LOOPBACK_ADDRS = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const LOCALHOST_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const PROXY_HEADERS = [
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "x-real-ip",
  "forwarded",
  "tailscale-user-login",
  "tailscale-funnel-request",
] as const;

export function isLoopbackAdminRequest(req: IncomingMessage): boolean {
  for (const h of PROXY_HEADERS) {
    if (req.headers[h] !== undefined) return false;
  }
  const origin = req.headers.origin;
  if (typeof origin === "string" && !LOCALHOST_ORIGIN_RE.test(origin)) {
    return false;
  }
  const remote = req.socket?.remoteAddress ?? "";
  return LOOPBACK_ADDRS.has(remote);
}

function isJsonContentType(req: IncomingMessage): boolean {
  const ct = req.headers["content-type"];
  return typeof ct === "string" && ct.trim().toLowerCase().startsWith("application/json");
}

export async function handleNetworkRoute(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  ctx: NetworkRouteContext,
): Promise<boolean> {
  if (!pathname.startsWith("/api/network/")) {
    return false;
  }

  if (!isLoopbackAdminRequest(req)) {
    sendJson(req, res, 403, { error: "Forbidden: network admin is local loopback only" });
    return true;
  }

  const transportStatus = ctx.transport.status();
  const isMock = transportStatus.mode === "mock";

  if (method === "GET" && pathname === "/api/network/status") {
    const [tailscale, usbBoards, wifi] = await Promise.all([
      ctx.networkAdmin.detectTailscale(),
      ctx.networkAdmin.detectUsbBoards(transportStatus.port, isMock),
      ctx.networkAdmin.getWifiSummary(),
    ]);
    sendJson(req, res, 200, {
      config: ctx.networkAdmin.toPublicConfig(),
      lanIps: ctx.networkAdmin.detectLanIps(),
      port: ctx.port,
      allowLan: ctx.allowLan,
      tailscale,
      usbBoards,
      wifi,
    });
    return true;
  }

  if (method === "POST" && pathname === "/api/network/scan") {
    if (!isJsonContentType(req)) {
      sendJson(req, res, 415, { error: "Content-Type must be application/json" });
      return true;
    }
    const wifi = await ctx.networkAdmin.scanEsp32Wifi(
      (cmd) => ctx.transport.send(cmd),
      transportStatus.connected,
    );
    ctx.logger?.(
      `[swarm-faces] [network] 2.4GHz Wi-Fi scan finished (${wifi.espScanCount} AP(s) heard by ESP32)`,
    );
    sendJson(req, res, 200, { ok: true, wifi });
    return true;
  }

  if (method === "POST" && pathname === "/api/network/config") {
    if (!isJsonContentType(req)) {
      sendJson(req, res, 415, { error: "Content-Type must be application/json" });
      return true;
    }
    const body = await readJsonBody(req);
    if (!body) {
      sendJson(req, res, 400, { error: "Invalid JSON body" });
      return true;
    }
    const config = ctx.networkAdmin.saveConfig({
      ...(typeof body.ssid === "string" ? { ssid: body.ssid } : {}),
      ...(typeof body.pass === "string" ? { pass: body.pass } : {}),
      ...(typeof body.url === "string" ? { url: body.url } : {}),
      ...(typeof body.token === "string" ? { token: body.token } : {}),
      ...(typeof body.preferredConductorMac === "string"
        ? { preferredConductorMac: body.preferredConductorMac }
        : {}),
      ...(typeof body.clearPassword === "boolean" ? { clearPassword: body.clearPassword } : {}),
      ...(typeof body.clearToken === "boolean" ? { clearToken: body.clearToken } : {}),
      ...(typeof body.clearPreferredConductorMac === "boolean"
        ? { clearPreferredConductorMac: body.clearPreferredConductorMac }
        : {}),
    });
    ctx.logger?.(
      `[swarm-faces] [network] saved config (ssid=${config.ssid || "-"}, hasPass=${config.hasPassword}, hasToken=${config.hasToken})`,
    );
    sendJson(req, res, 200, { ok: true, config });
    return true;
  }

  if (method === "POST" && pathname === "/api/network/push") {
    if (!isJsonContentType(req)) {
      sendJson(req, res, 415, { error: "Content-Type must be application/json" });
      return true;
    }
    const body = await readJsonBody(req);
    if (!body) {
      sendJson(req, res, 400, { error: "Invalid JSON body" });
      return true;
    }
    const clear = body.clear === true;
    const cmd: DaemonCommand = ctx.networkAdmin.buildWifiConfigCommand(clear);

    let targetPorts: string[];
    if (Array.isArray(body.ports) && body.ports.length > 0) {
      targetPorts = Array.from(
        new Set(
          body.ports
            .filter((p): p is string => typeof p === "string" && p.trim().length > 0)
            .map((p) => p.trim()),
        ),
      ).slice(0, 16);
    } else if (isMock) {
      targetPorts = ["/dev/cu.usbmodem11301"];
    } else {
      targetPorts = [transportStatus.port];
    }

    const results = [];
    for (const portPath of targetPorts) {
      const r = await ctx.networkAdmin.provisionUsbBoard(
        portPath,
        cmd,
        transportStatus.port,
        (c) => ctx.transport.send(c),
        isMock,
        transportStatus.connected,
      );
      results.push(r);
    }

    const okCount = results.filter((r) => r.ok).length;
    ctx.logger?.(
      `[swarm-faces] [network] ${clear ? "cleared" : "pushed"} wifi_config to ${okCount}/${results.length} board(s)`,
    );
    ctx.store.recordActivityEvent({
      kind: "agent",
      mac: "USB",
      slot: 0,
      label: "Network",
      mood: okCount > 0 ? "done" : "error",
      subtext: clear ? "Wi-Fi cleared" : "Wi-Fi pushed",
    });

    sendJson(req, res, 200, {
      ok: results.length > 0 && okCount === results.length,
      results,
    });
    return true;
  }

  return false;
}
