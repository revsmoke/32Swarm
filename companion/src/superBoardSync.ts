import type { DaemonCommand } from "./protocol.js";
import type { SwarmStore } from "./store.js";
import { resyncSwarmStateToConductor } from "./wifiCommandQueue.js";

export type SessionSyncCommand = Extract<DaemonCommand, { type: "session_sync" }>;

function syncSignature(cmd: SessionSyncCommand): string {
  return `${cmd.slot}|${cmd.mood}|${cmd.label}|${cmd.subtext}|${cmd.hook ?? ""}`;
}

export function collectSuperSyncCommands(store: SwarmStore): SessionSyncCommand[] {
  const list: SessionSyncCommand[] = [];
  const syncedSlots = new Set<number>();

  for (const session of store.getAllSessions()) {
    const cmd = store.buildSessionSyncCommand(session);
    if (cmd.type === "session_sync") {
      list.push(cmd);
      if (cmd.slot > 0) syncedSlots.add(cmd.slot);
    }
  }

  for (const b of store.getBoards()) {
    if (!b.online || b.slot <= 0 || syncedSlots.has(b.slot)) continue;
    list.push({
      type: "session_sync",
      sid: `slot-${b.slot}`,
      slot: b.slot,
      mood: b.mood,
      label: b.label || `Face #${b.slot}`,
      subtext: b.subtext || "Ready",
    });
  }

  list.sort((a, b) => {
    const sa = a.slot > 0 ? a.slot : 9999;
    const sb = b.slot > 0 ? b.slot : 9999;
    return sa - sb || a.sid.localeCompare(b.sid);
  });
  return list;
}

export class SuperBoardSyncTracker {
  private readonly lastDispatched = new Map<string, string>();

  reset(): void {
    this.lastDispatched.clear();
  }

  recordCurrent(store: SwarmStore): void {
    this.lastDispatched.clear();
    for (const cmd of collectSuperSyncCommands(store)) {
      this.lastDispatched.set(cmd.sid, syncSignature(cmd));
    }
  }

  syncDelta(store: SwarmStore, dispatch: (cmd: DaemonCommand) => void): void {
    const desired = collectSuperSyncCommands(store);
    const nextMap = new Map<string, SessionSyncCommand>();
    for (const cmd of desired) {
      nextMap.set(cmd.sid, cmd);
    }

    for (const prevSid of Array.from(this.lastDispatched.keys())) {
      if (!nextMap.has(prevSid)) {
        this.lastDispatched.delete(prevSid);
        dispatch({ type: "session_remove", sid: prevSid });
      }
    }

    for (const cmd of desired) {
      const sig = syncSignature(cmd);
      if (this.lastDispatched.get(cmd.sid) !== sig) {
        this.lastDispatched.set(cmd.sid, sig);
        dispatch(cmd);
      }
    }
  }

  resyncConductor(
    store: SwarmStore,
    dispatch: (cmd: DaemonCommand) => void,
    portLabel: string,
    logger?: (line: string) => void,
  ): void {
    this.reset();
    resyncSwarmStateToConductor(store, dispatch, portLabel, logger);
    this.recordCurrent(store);
  }
}
