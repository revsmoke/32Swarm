import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { MAX_LABEL_LEN, normalizeMac, sanitizeAscii } from "./protocol.js";

export type RosterNodeKind = "face" | "super";

export interface RemovedNodeRecord {
  mac: string;
  kind: RosterNodeKind;
  removedMs: number;
  lastLabel: string;
  lastSlot: number;
  lastHeardMs?: number;
  lastRssi?: number;
}

interface PersistedRemovedNode {
  mac: string;
  kind: RosterNodeKind;
  removedMs: number;
  lastLabel: string;
  lastSlot: number;
}

export interface SwarmRosterOptions {
  configPath?: string;
  now?: () => number;
}

export function defaultRosterPath(): string {
  return process.env.SWARM_ROSTER_PATH?.trim() || join(homedir(), ".config", "swarm-faces", "roster.json");
}

export class SwarmRosterService {
  private readonly configPath: string;
  private readonly now: () => number;
  private readonly removed = new Map<string, RemovedNodeRecord>();
  private readonly listeners = new Set<() => void>();

  constructor(options: SwarmRosterOptions = {}) {
    this.configPath = options.configPath ?? defaultRosterPath();
    this.now = options.now ?? (() => Date.now());
    this.loadFromDisk();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const cb of this.listeners) cb();
  }

  private clone(rec: RemovedNodeRecord): RemovedNodeRecord {
    return { ...rec };
  }

  private loadFromDisk(): void {
    if (!existsSync(this.configPath)) return;
    try {
      const raw = JSON.parse(readFileSync(this.configPath, "utf8")) as {
        removed?: unknown;
      };
      if (!Array.isArray(raw?.removed)) return;
      for (const item of raw.removed) {
        if (!item || typeof item !== "object") continue;
        const obj = item as Record<string, unknown>;
        const mac = normalizeMac(obj.mac);
        if (!mac) continue;
        const kind: RosterNodeKind = obj.kind === "super" ? "super" : "face";
        const removedMs =
          typeof obj.removedMs === "number" && Number.isFinite(obj.removedMs)
            ? Math.floor(obj.removedMs)
            : this.now();
        const lastLabel =
          typeof obj.lastLabel === "string" ? sanitizeAscii(obj.lastLabel, MAX_LABEL_LEN) : "";
        const lastSlot =
          typeof obj.lastSlot === "number" && Number.isFinite(obj.lastSlot)
            ? Math.max(0, Math.floor(obj.lastSlot))
            : 0;
        this.removed.set(mac, { mac, kind, removedMs, lastLabel, lastSlot });
      }
    } catch {
      // Ignore corrupt roster file and start clean
    }
  }

  private saveToDisk(): void {
    const dir = dirname(this.configPath);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      chmodSync(dir, 0o700);
    } catch {
      // Ignore on filesystems that disallow chmod
    }
    const persisted: PersistedRemovedNode[] = Array.from(this.removed.values()).map((r) => ({
      mac: r.mac,
      kind: r.kind,
      removedMs: r.removedMs,
      lastLabel: r.lastLabel,
      lastSlot: r.lastSlot,
    }));
    const payload = `${JSON.stringify({ version: 1, removed: persisted }, null, 2)}\n`;
    writeFileSync(this.configPath, payload, { mode: 0o600 });
    try {
      chmodSync(this.configPath, 0o600);
    } catch {
      // Ignore on filesystems that disallow chmod
    }
  }

  isRemoved(mac: string): boolean {
    const norm = normalizeMac(mac);
    return Boolean(norm && this.removed.has(norm));
  }

  noteRemovedBeacon(mac: string, kind: RosterNodeKind, rssi?: number): boolean {
    const norm = normalizeMac(mac);
    if (!norm) return false;
    const existing = this.removed.get(norm);
    if (!existing) return false;
    const prevHeard = existing.lastHeardMs ?? 0;
    const nowMs = this.now();
    existing.kind = kind;
    existing.lastHeardMs = nowMs;
    if (typeof rssi === "number" && Number.isFinite(rssi)) {
      existing.lastRssi = Math.round(rssi);
    }
    // Emit when transitioning into nearby or at most once every 5s so WS stays quiet
    if (nowMs - prevHeard >= 5000) {
      this.emit();
    }
    return true;
  }

  markRemoved(entry: {
    mac: string;
    kind: RosterNodeKind;
    lastLabel?: string;
    lastSlot?: number;
  }): RemovedNodeRecord {
    const norm = normalizeMac(entry.mac);
    if (!norm) throw new Error("Invalid MAC address");
    const rec: RemovedNodeRecord = {
      mac: norm,
      kind: entry.kind,
      removedMs: this.now(),
      lastLabel: sanitizeAscii(entry.lastLabel ?? "", MAX_LABEL_LEN),
      lastSlot: Math.max(0, Math.floor(entry.lastSlot ?? 0)),
    };
    this.removed.set(norm, rec);
    this.saveToDisk();
    this.emit();
    return this.clone(rec);
  }

  unremove(mac: string): boolean {
    const norm = normalizeMac(mac);
    if (!norm) return false;
    const deleted = this.removed.delete(norm);
    if (deleted) {
      this.saveToDisk();
      this.emit();
    }
    return deleted;
  }

  getRemovedNodes(): RemovedNodeRecord[] {
    return Array.from(this.removed.values())
      .map((r) => this.clone(r))
      .sort((a, b) => b.removedMs - a.removedMs || a.mac.localeCompare(b.mac));
  }
}
