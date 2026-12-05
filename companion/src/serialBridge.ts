import { SerialPort } from "serialport";
import {
  normalizeMac,
  parseConductorLine,
  serializeDaemonCommand,
  shortWireSid,
  type ConductorMessage,
  type DaemonCommand,
} from "./protocol.js";

export { MockSwarmTransport, type MockTransportOptions } from "./mockTransport.js";

export interface TransportStatus {
  mode: "serial" | "mock";
  connected: boolean;
  port: string;
  lastError?: string;
}

export interface Transport {
  send(cmd: DaemonCommand): void;
  onMessage(cb: (msg: ConductorMessage) => void): () => void;
  onStatusChange?(cb: (status: TransportStatus) => void): () => void;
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
  txPaceMs?: number;
  portFactory?: (path: string, baudRate: number) => SerialPortLike;
}

const DEFAULT_TX_PACE_MS = 45;
const MAX_TX_QUEUE_SIZE = 64;

export class SerialConductorTransport implements Transport {
  private readonly portPath: string;
  private readonly baudRate: number;
  private readonly heartbeatMs: number;
  private readonly reconnectDelayMs: number;
  private readonly txPaceMs: number;
  private readonly portFactory: (path: string, baudRate: number) => SerialPortLike;

  private readonly messageListeners = new Set<(msg: ConductorMessage) => void>();
  private readonly statusListeners = new Set<(status: TransportStatus) => void>();
  private readonly txQueue: DaemonCommand[] = [];

  private port: SerialPortLike | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private txTimer: ReturnType<typeof setTimeout> | null = null;
  private rxBuffer = "";
  private tick = 0;
  private connected = false;
  private lastError: string | undefined;
  private disposed = false;

  constructor(options: SerialTransportOptions = {}) {
    this.portPath =
      options.portPath ?? process.env.CONDUCTOR_PORT ?? "/dev/cu.usbmodem3101";
    this.baudRate = options.baudRate ?? 115200;
    this.heartbeatMs = options.heartbeatMs ?? 1000;
    this.reconnectDelayMs = options.reconnectDelayMs ?? 2000;
    this.txPaceMs = Math.max(0, options.txPaceMs ?? DEFAULT_TX_PACE_MS);
    this.portFactory =
      options.portFactory ??
      ((path, baudRate) =>
        new SerialPort({ path, baudRate, autoOpen: true }) as unknown as SerialPortLike);

    this.connect();
  }

  status(): TransportStatus {
    return {
      mode: "serial",
      connected: this.connected,
      port: this.portPath,
      ...(this.lastError ? { lastError: this.lastError } : {}),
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
    if (!this.port || !this.connected || this.disposed) return;

    if (this.txTimer === null && this.txQueue.length === 0) {
      this.writeImmediate(cmd);
      this.armTxTimer();
      return;
    }

    this.enqueueTx(cmd);
  }

  private writeImmediate(cmd: DaemonCommand): void {
    if (!this.port || !this.connected) return;
    const line = serializeDaemonCommand(cmd);
    this.port.write(line, (err) => {
      if (err) {
        this.lastError = err.message;
        this.emitStatus();
      }
    });
  }

  private armTxTimer(): void {
    if (this.txPaceMs <= 0) return;
    this.txTimer = setTimeout(() => {
      this.txTimer = null;
      this.flushNextTx();
    }, this.txPaceMs);
  }

  private flushNextTx(): void {
    if (!this.port || !this.connected || this.disposed) {
      this.clearTxQueue();
      return;
    }
    const next = this.txQueue.shift();
    if (!next) return;
    this.writeImmediate(next);
    this.armTxTimer();
  }

  private enqueueTx(cmd: DaemonCommand): void {
    if (cmd.type === "conductor_hello") {
      const idx = this.txQueue.findIndex((item) => item.type === "conductor_hello");
      if (idx !== -1) {
        this.txQueue[idx] = cmd;
        return;
      }
    } else if (cmd.type === "set_board" && !cmd.identify) {
      const targetMac = normalizeMac(cmd.mac) ?? cmd.mac.trim().toUpperCase();
      const idx = this.txQueue.findIndex(
        (item) =>
          item.type === "set_board" &&
          !item.identify &&
          (normalizeMac(item.mac) ?? item.mac.trim().toUpperCase()) === targetMac,
      );
      if (idx !== -1) {
        this.txQueue[idx] = cmd;
        return;
      }
    } else if (cmd.type === "session_sync") {
      const targetSid = shortWireSid(cmd.sid);
      const idx = this.txQueue.findIndex(
        (item) => item.type === "session_sync" && shortWireSid(item.sid) === targetSid,
      );
      if (idx !== -1) {
        this.txQueue[idx] = cmd;
        return;
      }
    }

    if (this.txQueue.length >= MAX_TX_QUEUE_SIZE) {
      const dropIdx = this.txQueue.findIndex(
        (item) =>
          !(item.type === "set_board" && item.identify) &&
          item.type !== "super_identify",
      );
      this.txQueue.splice(dropIdx === -1 ? 0 : dropIdx, 1);
    }
    this.txQueue.push(cmd);
  }

  private clearTxQueue(): void {
    this.txQueue.length = 0;
    if (this.txTimer) {
      clearTimeout(this.txTimer);
      this.txTimer = null;
    }
  }

  async close(): Promise<void> {
    this.disposed = true;
    this.stopHeartbeat();
    this.clearTxQueue();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const currentPort = this.port;
    this.port = null;
    this.connected = false;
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

    let nextPort: SerialPortLike;
    try {
      nextPort = this.portFactory(this.portPath, this.baudRate);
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
    const sendHello = () => {
      this.tick += 1;
      this.send({ type: "conductor_hello", tick: this.tick });
    };
    sendHello();
    this.heartbeatTimer = setInterval(sendHello, this.heartbeatMs);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private scheduleReconnect(): void {
    if (this.disposed || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, this.reconnectDelayMs);
  }
}
