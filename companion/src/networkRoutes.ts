import type { IncomingMessage, ServerResponse } from "node:http";
import { readJsonBody, sendJson } from "./httpUtils.js";
import type { NetworkAdminService, UsbBoardPort } from "./networkAdmin.js";
import {
  normalizeMac,
  type BoardRecord,
  type DaemonCommand,
  type SuperNodeRecord,
} from "./protocol.js";
import type { Transport } from "./serialBridge.js";
import type { SwarmStore } from "./store.js";

export interface NetworkRouteContext {
  networkAdmin: NetworkAdminService;
  transport: Transport;
  store: SwarmStore;
  port: number;
  allowLan: boolean;
  getKnownDeviceMacs?: () => { orbMac?: string; cydMac?: string };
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

function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
  } catch {
    return false;
  }
}

function serialNumberToMac(serialNumber: string): string | null {
  const direct = normalizeMac(serialNumber);
  if (direct) return direct;
  const hex = serialNumber.replace(/[^0-9a-f]/gi, "").toUpperCase();
  if (hex.length !== 12) return null;
  return normalizeMac(hex.match(/.{2}/g)!.join(":"));
}

export function enrichUsbBoards(
  usbBoards: UsbBoardPort[],
  boards: readonly BoardRecord[],
  superNodes: readonly SuperNodeRecord[],
  knownDevices?: { orbMac?: string; cydMac?: string },
): UsbBoardPort[] {
  const superByMac = new Map(superNodes.map((n) => [n.mac, n]));
  const boardByMac = new Map(boards.map((b) => [b.mac, b]));
  const knownOrb = normalizeMac(knownDevices?.orbMac);
  const knownCyd = normalizeMac(knownDevices?.cydMac);
  return usbBoards.map((u) => {
    const mac = serialNumberToMac(u.serialNumber);
    const shortUsb = u.path.replace(/^\/dev\/(?:cu|tty)\./, "");
    if (mac) {
      if (knownOrb && mac === knownOrb) {
        return { ...u, mac, displayName: `SWARM ORB · ${mac.slice(-5)}`, boardKind: "orb" as const };
      }
      if (knownCyd && mac === knownCyd) {
        return { ...u, mac, displayName: `CYD CMD · ${mac.slice(-5)}`, boardKind: "cyd" as const };
      }
      const sup = superByMac.get(mac);
      if (sup) {
        const roleLabel = sup.role === "super_conductor" ? "SUPER-CND" : "SUPER-SAT";
        return {
          ...u,
          mac,
          displayName: `${roleLabel} · ${mac.slice(-5)}`,
          boardKind: sup.role,
        };
      }
      const brd = boardByMac.get(mac);
      if (brd) {
        return {
          ...u,
          mac,
          displayName: `Board #${brd.slot} · ${mac.slice(-5)}`,
          boardKind: "board" as const,
        };
      }
    }
    const isUartCyd = u.usbChip === "ch340" || u.usbChip === "cp2102";
    return {
      ...u,
      ...(mac ? { mac } : {}),
      displayName: isUartCyd ? `CYD / USB-UART (${shortUsb})` : `USB Board (${shortUsb})`,
      boardKind: "usb" as const,
    };
  });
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
    const [tailscale, rawUsbBoards, wifi] = await Promise.all([
      ctx.networkAdmin.detectTailscale(isMock),
      ctx.networkAdmin.detectUsbBoards(transportStatus.port, isMock),
      ctx.networkAdmin.getWifiSummary(),
    ]);
    const usbBoards = enrichUsbBoards(
      rawUsbBoards,
      ctx.store.getBoards(),
      ctx.store.getSuperNodes(),
      ctx.getKnownDeviceMacs?.(),
    );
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
      `[32swarm] [network] 2.4GHz Wi-Fi scan finished (${wifi.espScanCount} AP(s) heard by ESP32)`,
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
      ...(typeof body.rotateToken === "boolean" ? { rotateToken: body.rotateToken } : {}),
      ...(typeof body.clearPreferredConductorMac === "boolean"
        ? { clearPreferredConductorMac: body.clearPreferredConductorMac }
        : {}),
    });
    ctx.logger?.(
      `[32swarm] [network] saved config (ssid=${config.ssid || "-"}, hasPass=${config.hasPassword}, hasToken=${config.hasToken})`,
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
    if (!clear) {
      ctx.networkAdmin.ensureAuthToken();
    }
    const cmd: DaemonCommand = ctx.networkAdmin.buildWifiConfigCommand(clear);

    const rawTargets =
      Array.isArray(body.ports) && body.ports.length > 0
        ? body.ports
        : Array.isArray(body.boards) && body.boards.length > 0
          ? body.boards
          : null;

    let targetPorts: string[];
    if (rawTargets) {
      targetPorts = Array.from(
        new Set(
          rawTargets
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
      `[32swarm] [network] ${clear ? "cleared" : "pushed"} wifi_config to ${okCount}/${results.length} board(s)`,
    );
    ctx.store.recordActivityEvent({
      kind: "agent",
      mac: "USB",
      slot: 0,
      label: "Network",
      mood: okCount > 0 ? "done" : "error",
      subtext: clear ? "Wi-Fi cleared" : "Wi-Fi pushed",
    });

    const warnings: string[] = [];
    if (!clear) {
      const cfg = ctx.networkAdmin.toPublicConfig();
      if (!cfg.ssid) {
        warnings.push("Wi-Fi SSID is blank — boards need an SSID to join Wi-Fi.");
      }
      if (!cfg.url || !/^https?:\/\//i.test(cfg.url)) {
        warnings.push(
          "Companion URL is blank or invalid — boards need an http:// or https:// URL to reach this Mac.",
        );
      } else if (/\.ts\.net\b/i.test(cfg.url) && !isMock) {
        const ts = await ctx.networkAdmin.detectTailscale();
        if (!ts.funnelActive) {
          warnings.push(
            `Tailscale Funnel is OFF — run tailscale funnel --bg ${ctx.port} so boards can reach this HTTPS URL.`,
          );
        }
      } else if (/^http:\/\//i.test(cfg.url) && !isLoopbackUrl(cfg.url) && !ctx.allowLan) {
        warnings.push(
          "Mac LAN access is OFF (localhost-only) — restart daemon with --lan so home Wi-Fi boards can connect.",
        );
      }
    }

    sendJson(req, res, 200, {
      ok: results.length > 0 && okCount === results.length,
      results,
      warnings,
    });
    return true;
  }

  if (method === "POST" && pathname === "/api/network/tailscale/funnel") {
    if (!isJsonContentType(req)) {
      sendJson(req, res, 415, { error: "Content-Type must be application/json" });
      return true;
    }
    const body = await readJsonBody(req);
    if (!body || typeof body.enabled !== "boolean") {
      sendJson(req, res, 400, { error: "Required: boolean 'enabled'" });
      return true;
    }
    const result = await ctx.networkAdmin.setTailscaleFunnel(body.enabled, ctx.port, isMock);
    ctx.logger?.(
      `[32swarm] [network] tailscale funnel ${body.enabled ? "ON" : "OFF"} -> ${result.ok ? "ok" : result.message}`,
    );
    if (result.ok) {
      ctx.store.recordActivityEvent({
        kind: "agent",
        mac: "TAILSCALE",
        slot: 0,
        label: "Tailscale",
        mood: body.enabled ? "done" : "idle",
        subtext: body.enabled ? "Funnel ON" : "Funnel OFF",
      });
    }
    sendJson(req, res, result.ok ? 200 : 502, {
      ok: result.ok,
      tailscale: result.tailscale,
      message: result.message,
      command: result.command,
    });
    return true;
  }

  return false;
}
