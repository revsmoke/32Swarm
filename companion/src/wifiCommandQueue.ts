import { serializeDaemonCommand, type DaemonCommand } from "./protocol.js";
import type { SwarmStore } from "./store.js";
import { collectSuperSyncCommands } from "./superBoardSync.js";

const WIFI_FORWARDABLE_TYPES = new Set<DaemonCommand["type"]>([
  "set_board",
  "broadcast_mood",
  "super_identify",
  "micro_message",
  "question_ask",
  "question_clear",
]);

export function resyncSwarmStateToConductor(
  store: SwarmStore,
  dispatch: (cmd: DaemonCommand) => void,
  portLabel: string,
  logger?: (line: string) => void,
): void {
  logger?.(`[32swarm] [transport] Conductor active on ${portLabel} — resyncing swarm state`);
  for (const b of store.getBoards()) {
    if (b.mood !== "idle" || b.label !== "") {
      dispatch({
        type: "set_board",
        mac: b.mac,
        slot: b.slot,
        mood: b.mood,
        label: b.label,
        subtext: b.subtext,
        identify: false,
      });
    }
  }
  for (const cmd of collectSuperSyncCommands(store)) {
    dispatch(cmd);
  }
}

interface QueuedWifiCommand {
  payload: Record<string, unknown>;
  expiresAtMs: number;
}

export class WifiCommandQueue {
  private readonly items: QueuedWifiCommand[] = [];
  private readonly maxItems: number;
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(maxItems = 32, ttlMs = 15000, now: () => number = () => Date.now()) {
    this.maxItems = maxItems;
    this.ttlMs = ttlMs;
    this.now = now;
  }

  enqueue(cmd: DaemonCommand): boolean {
    if (!WIFI_FORWARDABLE_TYPES.has(cmd.type)) return false;
    this.prune();
    try {
      const payload = JSON.parse(serializeDaemonCommand(cmd)) as Record<string, unknown>;
      if (this.items.length >= this.maxItems) {
        this.items.shift();
      }
      this.items.push({ payload, expiresAtMs: this.now() + this.ttlMs });
      return true;
    } catch {
      return false;
    }
  }

  drain(): Array<Record<string, unknown>> {
    this.prune();
    const out = this.items.map((item) => item.payload);
    this.items.length = 0;
    return out;
  }

  clear(): void {
    this.items.length = 0;
  }

  private prune(): void {
    const t = this.now();
    while (this.items.length > 0 && this.items[0]!.expiresAtMs <= t) {
      this.items.shift();
    }
  }
}
