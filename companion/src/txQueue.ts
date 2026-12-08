import { normalizeMac, shortWireSid, type DaemonCommand } from "./protocol.js";

const MAX_TX_QUEUE_SIZE = 64;

export class PacedTxQueue {
  private readonly items: DaemonCommand[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly paceMs: number;

  constructor(paceMs = 45) {
    this.paceMs = Math.max(0, paceMs);
  }

  send(cmd: DaemonCommand, writeNow: (c: DaemonCommand) => void, canWrite: () => boolean): void {
    if (!canWrite()) return;
    if (this.timer === null && this.items.length === 0) {
      writeNow(cmd);
      this.armTimer(writeNow, canWrite);
      return;
    }
    this.enqueue(cmd);
  }

  clear(): void {
    this.items.length = 0;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private armTimer(writeNow: (c: DaemonCommand) => void, canWrite: () => boolean): void {
    if (this.paceMs <= 0) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (!canWrite()) {
        this.clear();
        return;
      }
      const next = this.items.shift();
      if (!next) return;
      writeNow(next);
      this.armTimer(writeNow, canWrite);
    }, this.paceMs);
  }

  private enqueue(cmd: DaemonCommand): void {
    if (cmd.type === "conductor_hello") {
      const idx = this.items.findIndex((item) => item.type === "conductor_hello");
      if (idx !== -1) {
        this.items[idx] = cmd;
        return;
      }
    } else if (cmd.type === "set_board" && !cmd.identify) {
      const targetMac = normalizeMac(cmd.mac) ?? cmd.mac.trim().toUpperCase();
      const idx = this.items.findIndex(
        (item) =>
          item.type === "set_board" &&
          !item.identify &&
          (normalizeMac(item.mac) ?? item.mac.trim().toUpperCase()) === targetMac,
      );
      if (idx !== -1) {
        this.items[idx] = cmd;
        return;
      }
    } else if (cmd.type === "session_sync") {
      const targetSid = shortWireSid(cmd.sid);
      const idx = this.items.findIndex(
        (item) => item.type === "session_sync" && shortWireSid(item.sid) === targetSid,
      );
      if (idx !== -1) {
        this.items[idx] = cmd;
        return;
      }
    }

    if (this.items.length >= MAX_TX_QUEUE_SIZE) {
      const dropIdx = this.items.findIndex(
        (item) =>
          !(item.type === "set_board" && item.identify) &&
          item.type !== "super_identify" &&
          item.type !== "micro_message",
      );
      this.items.splice(dropIdx === -1 ? 0 : dropIdx, 1);
    }
    this.items.push(cmd);
  }
}
