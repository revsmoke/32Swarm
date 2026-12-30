import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, networkInterfaces } from "node:os";
import { dirname, join } from "node:path";
import { SerialPort } from "serialport";
import {
  listFlashableUsbPorts,
  normalizeMacSerialPath,
  type SerialPortInfoLike,
  type UsbChipKind,
} from "./portDiscovery.js";
import {
  normalizeMac,
  sanitizeAscii,
  serializeDaemonCommand,
  type DaemonCommand,
} from "./protocol.js";
import {
  inspectMacWifi,
  mergeWifiCandidates,
  type Esp32WifiAp,
  type WifiSummaryPayload,
} from "./wifiInspector.js";

export type { SerialPortInfoLike };

export interface StoredNetworkConfig {
  ssid: string;
  pass: string;
  url: string;
  token: string;
  preferredConductorMac: string;
  updatedMs: number;
}

export interface PublicNetworkConfig {
  ssid: string;
  url: string;
  hasPassword: boolean;
  hasToken: boolean;
  preferredConductorMac: string;
  updatedMs: number;
}

export interface NetworkConfigPatch {
  ssid?: string;
  pass?: string;
  url?: string;
  token?: string;
  preferredConductorMac?: string;
  clearPassword?: boolean;
  clearToken?: boolean;
  rotateToken?: boolean;
  clearPreferredConductorMac?: boolean;
}

import {
  detectTailscaleStatus,
  mockTailscaleStatus,
  setTailscaleFunnel as setTailscaleFunnelCmd,
  type TailscaleFunnelResult,
  type TailscaleStatus,
} from "./tailscaleFunnel.js";
export type { TailscaleFunnelResult, TailscaleStatus };

export type UsbBoardKind = "super_conductor" | "super_satellite" | "board" | "orb" | "cyd" | "usb";

export interface UsbBoardPort {
  path: string;
  serialNumber: string;
  isConductor: boolean;
  mac?: string;
  displayName?: string;
  boardKind?: UsbBoardKind;
  usbChip?: UsbChipKind;
}

export interface UsbProvisionResult {
  port: string;
  ok: boolean;
  method: "conductor" | "usb_direct" | "rejected";
  message: string;
}

export interface TempSerialPortLike {
  isOpen: boolean;
  write(data: string, cb?: (err?: Error | null) => void): boolean;
  close(cb?: (err?: Error | null) => void): void;
  on(event: "open", cb: () => void): this;
  on(event: "data", cb: (chunk: Buffer | string) => void): this;
  on(event: "error", cb: (err: Error) => void): this;
}

export interface NetworkAdminOptions {
  configPath?: string;
  envAuthToken?: string;
  listSerialPorts?: () => Promise<SerialPortInfoLike[]>;
  openTempPort?: (path: string) => TempSerialPortLike;
  execCmd?: (cmd: string, args: string[], timeoutMs: number) => Promise<string>;
}

const DEFAULT_CONFIG: StoredNetworkConfig = {
  ssid: "",
  pass: "",
  url: "",
  token: "",
  preferredConductorMac: "",
  updatedMs: 0,
};

function defaultExecCmd(cmd: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, encoding: "utf8" }, (err, stdout, stderr) => {
      if (!err) { resolve(stdout); return; }
      if (typeof stderr === "string" && stderr.trim()) (err as Error & { stderr?: string }).stderr = stderr;
      reject(err);
    });
  });
}

export class NetworkAdminService {
  private readonly configPath: string;
  private readonly envAuthToken: string;
  private readonly listSerialPorts: () => Promise<SerialPortInfoLike[]>;
  private readonly openTempPort: (path: string) => TempSerialPortLike;
  private readonly execCmd: (cmd: string, args: string[], timeoutMs: number) => Promise<string>;
  private readonly hasCustomExecCmd: boolean;
  private mockFunnelActive = false;
  private config: StoredNetworkConfig;
  private readonly espWifiAps = new Map<string, Esp32WifiAp>();
  private lastWifiScanMs = 0;
  private scanWaiters: Array<() => void> = [];
  private macWifiCache: Awaited<ReturnType<typeof inspectMacWifi>> | null = null;
  private macWifiCachedAtMs = 0;

  constructor(options: NetworkAdminOptions = {}) {
    this.configPath =
      options.configPath ??
      process.env.SWARM_CONFIG_PATH ??
      join(homedir(), ".config", "swarm-faces", "network.json");
    this.envAuthToken = (options.envAuthToken ?? process.env.SWARM_AUTH_TOKEN ?? "").trim();
    this.listSerialPorts = options.listSerialPorts ?? (() => SerialPort.list());
    this.openTempPort =
      options.openTempPort ??
      ((path) => new SerialPort({ path, baudRate: 115200, autoOpen: true }) as unknown as TempSerialPortLike);
    this.hasCustomExecCmd = Boolean(options.execCmd);
    this.execCmd = options.execCmd ?? defaultExecCmd;
    this.config = this.loadConfig();
  }

  private loadConfig(): StoredNetworkConfig {
    if (!existsSync(this.configPath)) return { ...DEFAULT_CONFIG };
    try {
      const parsed = JSON.parse(readFileSync(this.configPath, "utf8")) as Partial<StoredNetworkConfig>;
      return {
        ssid: typeof parsed.ssid === "string" ? sanitizeAscii(parsed.ssid, 64) : "",
        pass: typeof parsed.pass === "string" ? sanitizeAscii(parsed.pass, 64) : "",
        url: typeof parsed.url === "string" ? sanitizeAscii(parsed.url, 128) : "",
        token: typeof parsed.token === "string" ? sanitizeAscii(parsed.token, 128) : "",
        preferredConductorMac:
          typeof parsed.preferredConductorMac === "string"
            ? (normalizeMac(parsed.preferredConductorMac) ?? "")
            : "",
        updatedMs: typeof parsed.updatedMs === "number" ? parsed.updatedMs : 0,
      };
    } catch {
      return { ...DEFAULT_CONFIG };
    }
  }

  toPublicConfig(): PublicNetworkConfig {
    return {
      ssid: this.config.ssid,
      url: this.config.url,
      hasPassword: this.config.pass.length > 0,
      hasToken: this.config.token.length > 0,
      preferredConductorMac: this.config.preferredConductorMac,
      updatedMs: this.config.updatedMs,
    };
  }

  getActiveAuthToken(): string {
    return this.envAuthToken || this.config.token || "";
  }

  ensureAuthToken(): string {
    const active = this.getActiveAuthToken();
    if (active) return active;
    const fresh = randomBytes(24).toString("hex");
    this.saveConfig({ token: fresh });
    return fresh;
  }

  getPreferredConductorMac(): string {
    return this.config.preferredConductorMac;
  }

  rememberPreferredConductorMac(mac: string): boolean {
    if (this.config.preferredConductorMac) return false;
    const norm = normalizeMac(mac);
    if (!norm) return false;
    this.saveConfig({ preferredConductorMac: norm });
    return true;
  }

  setPreferredConductorMac(mac: string): boolean {
    const norm = normalizeMac(mac);
    if (!norm) return false;
    this.saveConfig({ preferredConductorMac: norm });
    return true;
  }

  saveConfig(patch: NetworkConfigPatch): PublicNetworkConfig {
    const nextPrefMac = patch.clearPreferredConductorMac
      ? ""
      : patch.preferredConductorMac !== undefined
        ? (normalizeMac(patch.preferredConductorMac) ?? "")
        : this.config.preferredConductorMac;

    const nextSsid = patch.ssid !== undefined ? sanitizeAscii(patch.ssid.trim(), 64) : this.config.ssid;
    const nextUrl = patch.url !== undefined ? sanitizeAscii(patch.url.trim(), 128) : this.config.url;
    let nextToken: string;
    if (patch.clearToken) {
      nextToken = "";
    } else if (patch.rotateToken) {
      nextToken = randomBytes(24).toString("hex");
    } else if (patch.token !== undefined && patch.token.trim() !== "") {
      nextToken = sanitizeAscii(patch.token.trim(), 128);
    } else if (this.config.token) {
      nextToken = this.config.token;
    } else if (!this.envAuthToken && (nextSsid !== "" || nextUrl !== "")) {
      nextToken = randomBytes(24).toString("hex");
    } else {
      nextToken = "";
    }

    const next: StoredNetworkConfig = {
      ssid: nextSsid,
      pass: patch.clearPassword
        ? ""
        : patch.pass !== undefined && patch.pass !== ""
          ? sanitizeAscii(patch.pass, 64)
          : this.config.pass,
      url: nextUrl,
      token: nextToken,
      preferredConductorMac: nextPrefMac,
      updatedMs: Date.now(),
    };

    const dir = dirname(this.configPath);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      chmodSync(dir, 0o700);
    } catch {
      // Best effort on non-POSIX filesystems
    }
    writeFileSync(this.configPath, `${JSON.stringify(next, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    try {
      chmodSync(this.configPath, 0o600);
    } catch {
      // Best effort
    }

    this.config = next;
    return this.toPublicConfig();
  }

  buildWifiConfigCommand(clear = false): DaemonCommand {
    if (clear) {
      return { type: "wifi_config", ssid: "", pass: "", url: "", token: "" };
    }
    return {
      type: "wifi_config",
      ssid: this.config.ssid,
      pass: this.config.pass,
      url: this.config.url,
      token: this.getActiveAuthToken(),
    };
  }

  recordWifiAp(ap: Esp32WifiAp): void {
    const ssid = ap.ssid.trim();
    if (!ssid) return;
    const prev = this.espWifiAps.get(ssid);
    if (!prev || ap.rssi > prev.rssi) {
      this.espWifiAps.set(ssid, { ...ap, ssid });
    }
  }

  finishWifiScan(): void {
    this.lastWifiScanMs = Date.now();
    const waiters = this.scanWaiters.splice(0, this.scanWaiters.length);
    for (const resolve of waiters) resolve();
  }

  async scanEsp32Wifi(
    sendCommand: (cmd: DaemonCommand) => void,
    connected: boolean,
    timeoutMs = 4500,
  ): Promise<WifiSummaryPayload> {
    if (connected) {
      this.espWifiAps.clear();
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          this.scanWaiters = this.scanWaiters.filter((w) => w !== finish);
          resolve();
        };
        const timer = setTimeout(() => {
          this.lastWifiScanMs = Date.now();
          finish();
        }, timeoutMs);
        this.scanWaiters.push(finish);
        sendCommand({ type: "wifi_scan" });
      });
    }
    return this.getWifiSummary();
  }

  async getWifiSummary(forceRefreshMac = false): Promise<WifiSummaryPayload> {
    const now = Date.now();
    if (forceRefreshMac || !this.macWifiCache || now - this.macWifiCachedAtMs > 15_000) {
      this.macWifiCache = await inspectMacWifi(this.execCmd);
      this.macWifiCachedAtMs = Date.now();
    }
    return mergeWifiCandidates(
      this.macWifiCache,
      Array.from(this.espWifiAps.values()),
      this.config.ssid,
      this.lastWifiScanMs,
    );
  }

  detectLanIps(): string[] {
    const nets = networkInterfaces();
    const preferred: string[] = [];
    const others: string[] = [];
    for (const [name, addrs] of Object.entries(nets)) {
      if (!addrs) continue;
      for (const a of addrs) {
        if (a.family !== "IPv4" || a.internal) continue;
        if (name === "en0" || name === "en1") preferred.push(a.address);
        else others.push(a.address);
      }
    }
    return [...preferred, ...others];
  }

  async detectTailscale(isMock = false): Promise<TailscaleStatus> {
    return isMock && !this.hasCustomExecCmd
      ? mockTailscaleStatus(this.mockFunnelActive)
      : detectTailscaleStatus(this.execCmd);
  }

  async setTailscaleFunnel(enabled: boolean, port: number, isMock = false): Promise<TailscaleFunnelResult> {
    if (isMock && !this.hasCustomExecCmd) {
      this.mockFunnelActive = enabled;
      const tailscale = mockTailscaleStatus(enabled);
      return {
        ok: true,
        tailscale,
        command: enabled ? `tailscale funnel --bg ${port}` : "tailscale funnel --https=443 off",
        message: enabled ? `Tailscale Funnel ON (https://${tailscale.dnsName})` : "Tailscale Funnel OFF",
      };
    }
    return setTailscaleFunnelCmd(this.execCmd, enabled, port);
  }

  async detectUsbBoards(activeConductorPort: string, isMock: boolean): Promise<UsbBoardPort[]> {
    if (isMock) {
      return [
        { path: "/dev/cu.usbmodem11301", serialNumber: "MOCK-CND-01", isConductor: true },
        { path: "/dev/cu.usbmodem11401", serialNumber: "MOCK-SAT-02", isConductor: false },
      ];
    }
    const normalizedConductor = normalizeMacSerialPath(activeConductorPort);
    const boards = await listFlashableUsbPorts(this.listSerialPorts);
    return boards
      .map((b) => ({
        path: b.path,
        serialNumber: b.serialNumber,
        isConductor: b.path === normalizedConductor,
        ...(b.usbChip !== "espressif" ? { usbChip: b.usbChip } : {}),
      }))
      .sort((a, b) => Number(b.isConductor) - Number(a.isConductor) || a.path.localeCompare(b.path));
  }

  async provisionUsbBoard(
    portPath: string,
    cmd: DaemonCommand,
    activeConductorPort: string,
    sendConductor: (c: DaemonCommand) => void,
    isMock: boolean,
    conductorConnected = true,
  ): Promise<UsbProvisionResult> {
    const normalizedPort = normalizeMacSerialPath(portPath);
    const normalizedConductor = normalizeMacSerialPath(activeConductorPort);

    if (isMock) {
      const mockPorts = await this.detectUsbBoards(normalizedConductor, true);
      const match = mockPorts.find((p) => p.path === normalizedPort);
      if (!match) {
        return { port: normalizedPort, ok: false, method: "rejected", message: "Unknown mock USB board" };
      }
      if (match.isConductor) {
        if (!conductorConnected) {
          return { port: normalizedPort, ok: false, method: "conductor", message: "Conductor USB not connected" };
        }
        sendConductor(cmd);
        return { port: normalizedPort, ok: true, method: "conductor", message: "Sent over live Conductor USB" };
      }
      return { port: normalizedPort, ok: true, method: "usb_direct", message: "Saved to NVS (mock)" };
    }

    if (normalizedPort === normalizedConductor) {
      if (!conductorConnected) {
        return { port: normalizedPort, ok: false, method: "conductor", message: "Conductor USB not connected" };
      }
      sendConductor(cmd);
      return { port: normalizedPort, ok: true, method: "conductor", message: "Sent over live Conductor USB" };
    }

    const allowed = await this.detectUsbBoards(normalizedConductor, false);
    if (!allowed.some((p) => p.path === normalizedPort)) {
      return {
        port: normalizedPort,
        ok: false,
        method: "rejected",
        message: "Not recognized as an Espressif USB board",
      };
    }

    const line = serializeDaemonCommand(cmd);
    let tempPort: TempSerialPortLike | null = null;
    try {
      tempPort = this.openTempPort(normalizedPort);
      const port = tempPort;
      const msg = await new Promise<string>((resolve, reject) => {
        let settled = false;
        let rxBuf = "";
        const finish = (text: string) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(text);
        };
        const fail = (err: Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(err);
        };

        const timer = setTimeout(() => finish("Sent over USB (no NVS echo)"), 1200);
        port.on("error", fail);
        port.on("data", (chunk) => {
          rxBuf += typeof chunk === "string" ? chunk : chunk.toString("utf8");
          if (rxBuf.includes("# Wi-Fi config saved to NVS")) {
            finish("Saved to NVS");
          }
        });
        port.on("open", () => {
          port.write(line, (err) => {
            if (err) fail(err);
          });
        });
      });
      return { port: normalizedPort, ok: true, method: "usb_direct", message: msg };
    } catch (err) {
      return {
        port: normalizedPort,
        ok: false,
        method: "usb_direct",
        message: err instanceof Error ? err.message : "USB write failed",
      };
    } finally {
      if (tempPort && tempPort.isOpen) {
        await new Promise<void>((res) => tempPort!.close(() => res()));
      }
    }
  }
}
