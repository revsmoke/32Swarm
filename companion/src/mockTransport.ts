import {
  normalizeMac,
  type BoardRole,
  type ConductorMessage,
  type DaemonCommand,
  type SwarmGesture,
  type SwarmMood,
} from "./protocol.js";
import type { Transport, TransportStatus } from "./serialBridge.js";

interface MockBoardState {
  mac: string;
  role: BoardRole;
  slot: number;
  mood: SwarmMood;
  showingLabel: boolean;
  sleeping: boolean;
  rssi: number;
  uptime: number;
}

export interface MockTransportOptions {
  heartbeatMs?: number;
}

export class MockSwarmTransport implements Transport {
  private readonly boards: MockBoardState[];
  private readonly listeners = new Set<(msg: ConductorMessage) => void>();
  private readonly startMs = Date.now();
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  constructor(options: MockTransportOptions = {}) {
    this.boards = [
      {
        mac: "B8:F8:62:37:52:D0",
        role: "conductor",
        slot: 1,
        mood: "idle",
        showingLabel: false,
        sleeping: false,
        rssi: 0,
        uptime: 12000,
      },
      {
        mac: "B8:F8:62:38:61:64",
        role: "satellite",
        slot: 2,
        mood: "idle",
        showingLabel: false,
        sleeping: false,
        rssi: -42,
        uptime: 11400,
      },
      {
        mac: "B8:F8:62:38:61:65",
        role: "satellite",
        slot: 3,
        mood: "idle",
        showingLabel: false,
        sleeping: false,
        rssi: -51,
        uptime: 10900,
      },
      {
        mac: "B8:F8:62:38:61:66",
        role: "satellite",
        slot: 4,
        mood: "idle",
        showingLabel: false,
        sleeping: false,
        rssi: -58,
        uptime: 10300,
      },
    ];

    const heartbeatMs = options.heartbeatMs ?? 3000;
    this.heartbeatTimer = setInterval(() => {
      this.emitAllBoards();
      this.emit(this.toMockSuperSeen());
    }, heartbeatMs);
  }

  status(): TransportStatus {
    return {
      mode: "mock",
      connected: true,
      port: "mock://swarm-4",
    };
  }

  onMessage(cb: (msg: ConductorMessage) => void): () => void {
    this.listeners.add(cb);
    for (const board of this.boards) cb(this.toBoardSeen(board));
    cb(this.toMockSuperSeen());
    return () => this.listeners.delete(cb);
  }

  send(cmd: DaemonCommand): void {
    if (cmd.type === "set_board") {
      const mac = normalizeMac(cmd.mac);
      const board = this.boards.find((b) => b.mac === mac);
      if (!board) return;
      board.mood = cmd.mood;
      board.sleeping = cmd.mood === "sleep";
      if (cmd.slot > 0) board.slot = cmd.slot;
      this.emit(this.toBoardSeen(board));
      return;
    }

    if (cmd.type === "broadcast_mood") {
      for (const board of this.boards) {
        board.mood = cmd.mood;
        board.sleeping = cmd.mood === "sleep";
      }
      this.emitAllBoards();
      return;
    }

    if (cmd.type === "wifi_scan") {
      setTimeout(() => {
        this.emit({ type: "wifi_ap", ssid: "Home-2.4G", rssi: -52, ch: 6, auth: "WPA2_PSK" });
        this.emit({
          type: "wifi_ap",
          ssid: "Corp-Secure",
          rssi: -64,
          ch: 11,
          auth: "WPA2_ENTERPRISE",
        });
        this.emit({ type: "wifi_ap", ssid: "Guest-Open", rssi: -78, ch: 1, auth: "OPEN" });
        this.emit({ type: "wifi_scan_done", count: 3 });
      }, 15);
    }
  }

  triggerMockButton(mac: string, gesture: SwarmGesture): void {
    const norm = normalizeMac(mac);
    const board = this.boards.find((b) => b.mac === norm);
    if (!board) return;

    let acked = false;
    if (gesture === "click") {
      board.showingLabel = !board.showingLabel;
    } else if (gesture === "double") {
      if (board.mood === "needs_input" || board.mood === "error") {
        board.mood = "idle";
        acked = true;
      }
    } else if (gesture === "hold") {
      board.sleeping = !board.sleeping;
      board.mood = board.sleeping ? "sleep" : "idle";
    }

    this.emit({
      type: "button",
      mac: board.mac,
      gesture,
      showingLabel: board.showingLabel,
      sleeping: board.sleeping,
      acked,
    });
  }

  emitMockMessage(msg: ConductorMessage): void {
    this.emit(msg);
  }

  close(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private emit(msg: ConductorMessage): void {
    for (const cb of this.listeners) cb(msg);
  }

  private emitAllBoards(): void {
    for (const board of this.boards) this.emit(this.toBoardSeen(board));
  }

  private toBoardSeen(board: MockBoardState): ConductorMessage {
    const elapsed = Date.now() - this.startMs;
    return {
      type: "board_seen",
      mac: board.mac,
      role: board.role,
      slot: board.slot,
      mood: board.mood,
      showingLabel: board.showingLabel,
      sleeping: board.sleeping,
      rssi: board.rssi,
      uptime: board.uptime + elapsed,
    };
  }

  private toMockSuperSeen(): ConductorMessage {
    const elapsed = Date.now() - this.startMs;
    return {
      type: "super_seen",
      mac: "90:70:69:83:77:A8",
      role: "super_satellite",
      rssi: -42,
      snr: 10.5,
      battPct: 88,
      battMv: 4060,
      sessions: 4,
      uptime: 15000 + elapsed,
    };
  }
}
