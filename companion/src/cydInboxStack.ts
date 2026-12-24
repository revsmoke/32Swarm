import type { CydA2uiSurface } from "./a2uiCatalog.js";

export interface InboxEntry<TAction> {
  surface: CydA2uiSurface;
  expiresAtMs: number;
  timer: ReturnType<typeof setTimeout> | null;
  waiters: Array<(action: TAction | null) => void>;
}

const MAX_INBOX_STACK = 4;

export class CustomSurfaceStack<TAction> {
  private readonly entries: Array<InboxEntry<TAction>> = [];
  private cursor = 0;

  count(): number {
    return this.entries.length;
  }

  index(): number {
    return this.entries.length === 0 ? 0 : Math.min(this.cursor, this.entries.length - 1);
  }

  private resolveEntry(entry: InboxEntry<TAction>, action: TAction | null): void {
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    const waiters = entry.waiters.splice(0, entry.waiters.length);
    for (const resolve of waiters) resolve(action);
  }

  push(
    surface: CydA2uiSurface,
    ttlMs: number,
    nowMs: number,
    onExpire: () => void,
  ): Promise<TAction | null> {
    const entry: InboxEntry<TAction> = {
      surface,
      expiresAtMs: nowMs + ttlMs,
      timer: null,
      waiters: [],
    };
    entry.timer = setTimeout(() => {
      const idx = this.entries.indexOf(entry);
      if (idx === -1) return;
      this.entries.splice(idx, 1);
      this.resolveEntry(entry, null);
      this.clampCursor();
      onExpire();
    }, ttlMs);
    entry.timer.unref?.();

    const existingIdx = this.entries.findIndex((e) => e.surface.surfaceId === surface.surfaceId);
    if (existingIdx !== -1) {
      const prev = this.entries[existingIdx]!;
      this.entries[existingIdx] = entry;
      this.resolveEntry(prev, null);
      this.cursor = existingIdx;
    } else {
      if (this.entries.length >= MAX_INBOX_STACK) {
        const evicted = this.entries.shift()!;
        this.resolveEntry(evicted, null);
      }
      this.entries.push(entry);
      this.cursor = this.entries.length - 1;
    }

    return new Promise<TAction | null>((resolve) => {
      entry.waiters.push(resolve);
    });
  }

  active(nowMs: number): { entry: InboxEntry<TAction>; index: number; count: number } | null {
    for (let i = this.entries.length - 1; i >= 0; i -= 1) {
      if (this.entries[i]!.expiresAtMs <= nowMs) {
        const [expired] = this.entries.splice(i, 1);
        if (expired) this.resolveEntry(expired, null);
      }
    }
    if (this.entries.length === 0) {
      this.cursor = 0;
      return null;
    }
    this.clampCursor();
    return {
      entry: this.entries[this.cursor]!,
      index: this.cursor,
      count: this.entries.length,
    };
  }

  cycle(delta: number): boolean {
    if (this.entries.length <= 1) return false;
    const len = this.entries.length;
    this.cursor = ((this.cursor + delta) % len + len) % len;
    return true;
  }

  popActive(resolvedAction: TAction | null): boolean {
    if (this.entries.length === 0) return false;
    this.clampCursor();
    const [removed] = this.entries.splice(this.cursor, 1);
    if (removed) this.resolveEntry(removed, resolvedAction);
    this.clampCursor();
    return true;
  }

  clearAll(resolvedAction: TAction | null): boolean {
    if (this.entries.length === 0) return false;
    const all = this.entries.splice(0, this.entries.length);
    this.cursor = 0;
    for (const entry of all) this.resolveEntry(entry, resolvedAction);
    return true;
  }

  private clampCursor(): void {
    if (this.entries.length === 0) this.cursor = 0;
    else if (this.cursor >= this.entries.length) this.cursor = this.entries.length - 1;
    else if (this.cursor < 0) this.cursor = 0;
  }
}
