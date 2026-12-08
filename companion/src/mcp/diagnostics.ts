import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { NetworkAdminService } from "../networkAdmin.js";
import type { Transport } from "../serialBridge.js";
import type { SwarmStore } from "../store.js";

export interface DiagnosticsDeps {
  store: SwarmStore;
  networkAdmin: NetworkAdminService;
  transport: Transport;
  repoRoot: string;
  logDir?: string;
  homeDir?: string;
  execCmd?: (cmd: string, args: string[], timeoutMs: number) => Promise<string>;
}

const defaultExec = (cmd: string, args: string[], timeoutMs: number): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, encoding: "utf8" }, (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout.trim());
    });
  });

export function sanitizeLogText(raw: string): string {
  return raw
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(/"(pass|password|token|secret|authorization)"\s*:\s*"[^"]*"/gi, '"$1":"[REDACTED]"')
    .replace(/(pass|password|token|secret)=[^\s&;]+/gi, "$1=[REDACTED]");
}

function readTailSanitized(filePath: string, maxLines = 30): string[] {
  if (!existsSync(filePath)) return [];
  try {
    const raw = readFileSync(filePath, "utf8");
    const lines = raw.split(/\r?\n/).filter((l) => l.length > 0);
    return lines.slice(-maxLines).map((l) => sanitizeLogText(l));
  } catch {
    return [];
  }
}

function inspectHookFile(filePath: string, patterns: string[]): { present: boolean; wired: boolean } {
  if (!existsSync(filePath)) return { present: false, wired: false };
  try {
    const raw = readFileSync(filePath, "utf8");
    const wired = patterns.some((p) => raw.includes(p));
    return { present: true, wired };
  } catch {
    return { present: true, wired: false };
  }
}

async function probeVersion(
  execCmd: (cmd: string, args: string[], timeoutMs: number) => Promise<string>,
  cmd: string,
  args: string[],
): Promise<{ available: boolean; version: string }> {
  try {
    const out = await execCmd(cmd, args, 1200);
    const firstLine = out.split(/\r?\n/)[0]?.trim() ?? "";
    return { available: true, version: firstLine.slice(0, 64) };
  } catch {
    return { available: false, version: "" };
  }
}

export async function collectSystemDiagnostics(deps: DiagnosticsDeps) {
  const home = deps.homeDir ?? homedir();
  const logDir = deps.logDir ?? join(home, "Library", "Logs");
  const execCmd = deps.execCmd ?? defaultExec;

  const transportStatus = deps.transport.status();
  const isMock = transportStatus.mode === "mock";
  const boards = deps.store.getBoards();
  const superNodes = deps.store.getSuperNodes();
  const virtualSessions = deps.store.getVirtualSessions();

  const anomalies: string[] = [];
  if (!transportStatus.connected) {
    anomalies.push(
      `Conductor USB transport disconnected (port=${transportStatus.port}${transportStatus.lastError ? `, err=${transportStatus.lastError}` : ""}).`,
    );
  }
  for (const b of boards) {
    if (!b.online) anomalies.push(`Board #${b.slot} (${b.mac}) is offline.`);
    if (b.role === "satellite" && b.rssi < -82) {
      anomalies.push(`Board #${b.slot} (${b.mac}) has weak ESP-NOW signal (${b.rssi} dBm).`);
    }
  }
  for (const n of superNodes) {
    if (!n.online) anomalies.push(`Super-Node ${n.role} (${n.mac}) is offline.`);
    if (n.role === "super_satellite" && n.snr < -5) {
      anomalies.push(`Super-Satellite (${n.mac}) has low LoRa SNR (${n.snr} dB).`);
    }
    if (n.battPct < 20 && n.battPct < 255) {
      anomalies.push(`Super-Node (${n.mac}) battery is low (${n.battPct}%, ${n.battMv} mV).`);
    }
  }

  const [usbBoards, tailscale, wifi, pioInfo, nodeInfo, tsCliInfo] = await Promise.all([
    deps.networkAdmin.detectUsbBoards(transportStatus.port, isMock),
    deps.networkAdmin.detectTailscale(),
    deps.networkAdmin.getWifiSummary(),
    probeVersion(execCmd, "pio", ["--version"]),
    probeVersion(execCmd, "node", ["--version"]),
    probeVersion(execCmd, "tailscale", ["version"]),
  ]);

  const defaultNet = wifi.networks.find((n) => n.ssid === wifi.defaultSsid);
  if (defaultNet && defaultNet.compat.level !== "ok") {
    anomalies.push(
      `Selected Wi-Fi "${defaultNet.ssid}" is ${defaultNet.compat.level} for ESP32: ${defaultNet.compat.reasons.join(" ")}`,
    );
  }

  const hooks = {
    killSwitchDisabled: existsSync(join(deps.repoRoot, "hooks", ".disabled")),
    claude: inspectHookFile(join(home, ".claude", "settings.json"), ["claude-hook.sh", "swarm-faces"]),
    antigravity: inspectHookFile(join(home, ".gemini", "config", "hooks.json"), ["agy-hook.sh", "swarm-faces"]),
    codex: inspectHookFile(join(home, ".codex", "hooks.json"), ["codex-hook.sh", "swarm-faces"]),
  };

  return {
    timestampMs: Date.now(),
    transport: transportStatus,
    anomalies,
    boards,
    superNodes,
    virtualSessions,
    usbBoards,
    network: {
      config: deps.networkAdmin.toPublicConfig(),
      lanIps: deps.networkAdmin.detectLanIps(),
      tailscale,
      wifi,
    },
    hooks,
    logs: {
      stdoutTail: readTailSanitized(join(logDir, "32swarm.log"), 30),
      stderrTail: readTailSanitized(join(logDir, "32swarm.err.log"), 30),
    },
    toolchain: {
      pio: pioInfo,
      node: nodeInfo,
      tailscale: tsCliInfo,
    },
  };
}
