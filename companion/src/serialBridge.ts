import { SerialPort } from "serialport";
import {
  normalizeMacSerialPath,
  resolveConductorPort,
  type ResolvedConductorPort,
  type ResolvePortReason,
} from "./portDiscovery.js";
import {
  normalizeMac,
  parseConductorLine,
  serializeDaemonCommand,
  type ConductorMessage,
  type DaemonCommand,
} from "./protocol.js";
import { PacedTxQueue } from "./txQueue.js";

export { MockSwarmTransport, type MockTransportOptions } from "./mockTransport.js";

export interface TransportStatus {
  mode: "serial" | "mock";
  connected: boolean;
  port: string;
  lastError?: string;
  wifiConductorActive?: boolean;
  connectedReason?: ResolvePortReason | null;
}

export interface Transport {
  send(cmd: DaemonCommand): void;
  onMessage(cb: (msg: ConductorMessage) => void): () => void;
  onStatusChange?(cb: (status: TransportStatus) => void): () => void;
  yieldToWifiConductor?(mac: string, ttlMs?: number): void;
  isWifiConductorActive?(): boolean;
  isUsbConnectedToPreferred?(): boolean;
  recheckPreferredNow?(): void;
  close(): Promise<void> | void;
  status(): TransportStatus;
}

export interface SerialPortLike {
  isOpen: boolean;
  write(data: string, cb?: (err?: Error | null) => void): boolean;
  close(cb?: (err?: Error | null) => void): void;
  on(event: "open", listener: () => void): this;
  on(event: "data", listener: (chunk: Buffer | string) => void): this;
  on(event: "close", listener: () => void): this;
  on(event: "error", listener: (err: Error) => void): this;
  removeAllListeners?(): this;
}

export interface SerialTransportOptions {
  portPath?: string;
  baudRate?: number;
  heartbeatMs?: number;
  reconnectDelayMs?: number;
  preferredWatchMs?: number;
  txPaceMs?: number;
  preferredMac?: string | (() => string | undefined);
  fallbackSuperMacs?: string[] | (() => string[]);
  excludedMacs?: string[] | (() => string[]);
  portResolver?: () => Promise<ResolvedConductorPort | string | null>;
  portFactory?: (path: string, baudRate: number) => SerialPortLike;
}

const DEFAULT_TX_PACE_MS = 45;
const DEFAULT_PREFERRED_WATCH_MS = 2500;
const AUTO_SCANNING_LABEL = "auto (scanning…)";

function toResolvedPort(raw: ResolvedConductorPort | string | null): ResolvedConductorPort | null {
  if (!raw) return null;
  if (typeof raw === "string") {
    return { path: normalizeMacSerialPath(raw), reason: "auto_first" };
  }
  return { ...raw, path: normalizeMacSerialPath(raw.path) };
}

export class SerialConductorTransport implements Transport {
  private readonly requestedPort: string;
  private readonly autoMode: boolean;
  private readonly baudRate: number;
  private readonly heartbeatMs: number;
  private readonly reconnectDelayMs: number;
  private readonly preferredWatchMs: number;
  private readonly portResolver: (() => Promise<ResolvedConductorPort | null>) | null;
  private readonly portFactory: (path: string, baudRate: number) => SerialPortLike;

  private readonly messageListeners = new Set<(msg: ConductorMessage) => void>();
  private readonly statusListeners = new Set<(status: TransportStatus) => void>();
  private readonly txQueue: PacedTxQueue;

  private resolvedPort: string | null = null;
  private connectedReason: ResolvePortReason | null = null;
  private wifiConductorMac: string | null = null;
  private wifiConductorUntilMs = 0;
  private connectSeq = 0;
  private port: SerialPortLike | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private preferredWatchTimer: ReturnType<typeof setInterval> | null = null;
  private preferredWatchBusy = false;
  private rxBuffer = "";
  private tick = 0;
  private connected = false;
  private lastError: string | undefined;
  private disposed = false;

  constructor(options: SerialTransportOptions = {}) {
    const raw = (options.portPath ?? process.env.CONDUCTOR_PORT ?? "auto").trim();
    this.autoMode = !raw || raw.toLowerCase() === "auto" || Boolean(options.portResolver);
    this.requestedPort = this.autoMode ? "auto" : normalizeMacSerialPath(raw);
    this.resolvedPort = this.autoMode ? null : this.requestedPort;
    this.connectedReason = this.autoMode ? null : "explicit";
    this.baudRate = options.baudRate ?? 115200;
    this.heartbeatMs = options.heartbeatMs ?? 1000;
    this.reconnectDelayMs = options.reconnectDelayMs ?? 2000;
    this.preferredWatchMs = options.preferredWatchMs ?? DEFAULT_PREFERRED_WATCH_MS;
    this.txQueue = new PacedTxQueue(options.txPaceMs ?? DEFAULT_TX_PACE_MS);
    this.portResolver = this.autoMode
      ? options.portResolver
        ? async () => toResolvedPort(await options.portResolver!())
        : async () => {
            const pref =
              typeof options.preferredMac === "function"
                ? options.preferredMac()
                : options.preferredMac;
            const fallbackSuperMacs =
              typeof options.fallbackSuperMacs === "function"
                ? options.fallbackSuperMacs()
                : options.fallbackSuperMacs;
            const excludedMacs =
              typeof options.excludedMacs === "function"
                ? options.excludedMacs()
                : options.excludedMacs;
            return await resolveConductorPort({
              explicitPort: "auto",
              ...(pref ? { preferredMac: pref } : {}),
              ...(fallbackSuperMacs && fallbackSuperMacs.length > 0 ? { fallbackSuperMacs } : {}),
              ...(excludedMacs && excludedMacs.length > 0 ? { excludedMacs } : {}),
            });
          }
      : null;
    this.portFactory =
      options.portFactory ??
      ((path, baudRate) =>
        new SerialPort({ path, baudRate, autoOpen: true }) as unknown as SerialPortLike);

    this.connect();
  }

  isWifiConductorActive(): boolean {
    return Boolean(this.wifiConductorMac && Date.now() < this.wifiConductorUntilMs);
  }

  isUsbConnectedToPreferred(): boolean {
    return this.connected && this.connectedReason === "preferred_mac";
  }

  private switchToPreferredPort(resolved: ResolvedConductorPort): void {
    this.wifiConductorUntilMs = 0;
    this.wifiConductorMac = null;
    if (this.port) this.demoteAndCloseCurrentPort();
    this.connectSeq += 1;
    this.resolvedPort = resolved.path;
    this.connectedReason = resolved.reason;
    this.stopPreferredWatchdog();
    this.emitStatus();
    this.openPort(resolved.path);
  }

  recheckPreferredNow(): void {
    if (this.disposed || !this.autoMode || !this.portResolver) return;
    const seq = this.connectSeq;
    void this.portResolver()
      .then((resolved) => {
        if (this.disposed || seq !== this.connectSeq) return;
        if (resolved?.reason === "preferred_mac") {
          if (resolved.path !== this.resolvedPort || !this.connected) {
            this.switchToPreferredPort(resolved);
          } else {
            this.connectedReason = "preferred_mac";
            this.stopPreferredWatchdog();
            this.emitStatus();
          }
          return;
        }
        if (this.connected && this.connectedReason === "preferred_mac") {
          this.connectedReason = resolved?.reason ?? "super_fallback";
          this.emitStatus();
        }
        this.ensurePreferredWatchdog();
      })
      .catch(() => {});
  }

  yieldToWifiConductor(mac: string, ttlMs = 12000): void {
    if (this.disposed || this.isUsbConnectedToPreferred()) return;
    const norm = normalizeMac(mac);
    if (!norm) return;

    this.wifiConductorMac = norm;
    this.wifiConductorUntilMs = Date.now() + Math.max(2000, ttlMs);

    if (this.port && this.connectedReason !== "preferred_mac") {
      this.demoteAndCloseCurrentPort();
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.ensurePreferredWatchdog();
    this.emitStatus();
  }

  status(): TransportStatus {
    if (this.isWifiConductorActive() && !this.connected) {
      return {
        mode: "serial",
        connected: true,
        port: `wifi (${this.wifiConductorMac!.slice(-5)})`,
        wifiConductorActive: true,
        connectedReason: null,
      };
    }
    return {
      mode: "serial",
      connected: this.connected,
      port: this.resolvedPort ?? AUTO_SCANNING_LABEL,
      ...(this.lastError ? { lastError: this.lastError } : {}),
      ...(this.connectedReason ? { connectedReason: this.connectedReason } : {}),
    };
  }

  onMessage(cb: (msg: ConductorMessage) => void): () => void {
    this.messageListeners.add(cb);
    return () => this.messageListeners.delete(cb);
  }
  onStatusChange(cb: (status: TransportStatus) => void): () => void {
    this.statusListeners.add(cb);
    return () => this.statusListeners.delete(cb);
  }
  send(cmd: DaemonCommand): void {
    this.txQueue.send(cmd, (c) => this.writeImmediate(c), () => Boolean(this.port && this.connected && !this.disposed));
  }
  private writeImmediate(cmd: DaemonCommand): void {
    if (!this.port || !this.connected) return;
    this.port.write(serializeDaemonCommand(cmd), (err) => {
      if (err) { this.lastError = err.message; this.emitStatus(); }
    });
  }
  private clearTxQueue(): void { this.txQueue.clear(); }

  async close(): Promise<void> {
    this.disposed = true;
    this.stopHeartbeat();
    this.stopPreferredWatchdog();
    this.clearTxQueue();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const currentPort = this.port;
    this.port = null;
    this.connected = false;
    this.wifiConductorUntilMs = 0;
    this.wifiConductorMac = null;
    this.emitStatus();

    if (currentPort && currentPort.isOpen) {
      await new Promise<void>((resolve) => {
        currentPort.close(() => resolve());
      });
    }
  }

  private emitStatus(): void {
    const snap = this.status();
    for (const cb of this.statusListeners) cb(snap);
  }

  private cleanupPort(target: SerialPortLike | null): void {
    if (!target) return;
    target.removeAllListeners?.();
    if (target.isOpen) {
      try {
        target.close(() => {});
      } catch {
        // Ignore close errors on stale handle
      }
    }
  }

  private demoteAndCloseCurrentPort(): void {
    const prev = this.port;
    this.stopHeartbeat();
    this.clearTxQueue();
    if (prev && this.connected) {
      try {
        prev.write(serializeDaemonCommand({ type: "conductor_demote" }));
      } catch {
        // Best-effort demote before closing fallback USB port
      }
    }
    this.port = null;
    this.connected = false;
    this.resolvedPort = null;
    this.connectedReason = null;
    this.cleanupPort(prev);
  }

  private ensurePreferredWatchdog(): void {
    if (!this.autoMode || !this.portResolver || this.disposed || this.preferredWatchMs <= 0) return;
    if (this.preferredWatchTimer) return;

    this.preferredWatchTimer = setInterval(() => {
      if (this.disposed || this.preferredWatchBusy || !this.portResolver) return;

      // If Wi-Fi Conductor yield expired without USB preferred returning, resume USB connect/fallback
      if (this.wifiConductorUntilMs > 0 && Date.now() >= this.wifiConductorUntilMs) {
        this.wifiConductorUntilMs = 0;
        this.wifiConductorMac = null;
        this.emitStatus();
        if (!this.connected) this.connect();
        return;
      }

      if (this.connected && this.connectedReason === "preferred_mac") {
        this.stopPreferredWatchdog();
        return;
      }

      this.preferredWatchBusy = true;
      void this.portResolver()
        .then((resolved) => {
          this.preferredWatchBusy = false;
          if (this.disposed || !resolved) return;
          if (resolved.reason === "preferred_mac" && resolved.path !== this.resolvedPort) {
            this.switchToPreferredPort(resolved);
          }
        })
        .catch(() => {
          this.preferredWatchBusy = false;
        });
    }, this.preferredWatchMs);
  }

  private stopPreferredWatchdog(): void {
    if (this.preferredWatchTimer) {
      clearInterval(this.preferredWatchTimer);
      this.preferredWatchTimer = null;
    }
  }

  private connect(): void {
    if (this.disposed) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.port) {
      const prev = this.port;
      this.port = null;
      this.cleanupPort(prev);
    }

    const seq = ++this.connectSeq;
    if (!this.portResolver) {
      this.openPort(this.requestedPort);
      return;
    }

    void this.portResolver()
      .then((resolved) => {
        if (this.disposed || seq !== this.connectSeq) return;
        if (!resolved) {
          this.resolvedPort = null;
          this.connectedReason = null;
          this.connected = false;
          this.lastError = "Waiting for ESP32 USB board";
          this.emitStatus();
          if (this.isWifiConductorActive()) this.ensurePreferredWatchdog();
          else this.scheduleReconnect();
          return;
        }

        // While yielded to Wi-Fi Conductor, ONLY reclaim USB if preferred_mac is plugged in
        if (this.isWifiConductorActive() && resolved.reason !== "preferred_mac") {
          this.ensurePreferredWatchdog();
          return;
        }

        if (resolved.reason === "preferred_mac") {
          this.wifiConductorUntilMs = 0;
          this.wifiConductorMac = null;
        }

        this.resolvedPort = resolved.path;
        this.connectedReason = resolved.reason;
        this.emitStatus();
        this.openPort(resolved.path);
      })
      .catch((err) => {
        if (this.disposed || seq !== this.connectSeq) return;
        this.resolvedPort = null;
        this.connectedReason = null;
        this.connected = false;
        this.lastError = err instanceof Error ? err.message : String(err);
        this.emitStatus();
        this.scheduleReconnect();
      });
  }

  private openPort(targetPath: string): void {
    if (this.disposed) return;
    let nextPort: SerialPortLike;
    try {
      nextPort = this.portFactory(targetPath, this.baudRate);
    } catch (err) {
      this.connected = false;
      this.lastError = err instanceof Error ? err.message : String(err);
      this.emitStatus();
      this.scheduleReconnect();
      return;
    }

    this.port = nextPort;
    this.rxBuffer = "";

    nextPort.on("open", () => {
      if (this.disposed || this.port !== nextPort) return;
      this.connected = true;
      this.lastError = undefined;
      if (this.autoMode && this.connectedReason !== "preferred_mac") {
        this.ensurePreferredWatchdog();
      } else {
        this.stopPreferredWatchdog();
      }
      this.emitStatus();
      this.startHeartbeat();
    });

    nextPort.on("data", (chunk) => {
      if (this.disposed || this.port !== nextPort) return;
      this.rxBuffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      let newlineIdx = this.rxBuffer.indexOf("\n");
      while (newlineIdx !== -1) {
        const line = this.rxBuffer.slice(0, newlineIdx);
        this.rxBuffer = this.rxBuffer.slice(newlineIdx + 1);
        const msg = parseConductorLine(line);
        if (msg) {
          for (const cb of this.messageListeners) cb(msg);
        }
        newlineIdx = this.rxBuffer.indexOf("\n");
      }
    });

    nextPort.on("error", (err) => {
      if (this.disposed || this.port !== nextPort) return;
      this.connected = false;
      this.lastError = err.message;
      this.stopHeartbeat();
      this.clearTxQueue();
      this.emitStatus();
      this.scheduleReconnect();
    });

    nextPort.on("close", () => {
      if (this.disposed || this.port !== nextPort) return;
      this.connected = false;
      this.stopHeartbeat();
      this.clearTxQueue();
      this.emitStatus();
      this.scheduleReconnect();
    });
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    const sendHello = () => { this.tick += 1; this.send({ type: "conductor_hello", tick: this.tick }); };
    sendHello();
    this.heartbeatTimer = setInterval(sendHello, this.heartbeatMs);
  }
  private stopHeartbeat(): void {
    if (this.heartbeatTimer) { clearInterval(this.heartbeatTimer); this.heartbeatTimer = null; }
  }
  private scheduleReconnect(): void {
    if (this.disposed || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => { this.reconnectTimer = null; this.connect(); }, this.reconnectDelayMs);
  }
}
