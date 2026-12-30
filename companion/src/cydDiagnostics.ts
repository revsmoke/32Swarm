import { sanitizeAscii } from "./protocol.js";

export interface CydRebootRecord {
  timestampMs: number;
  bootCount: number;
  resetReason: string;
  prevUptimeSec: number;
  freeHeap: number;
  minFreeHeap: number;
  psramFree: number;
  stackFree: number;
}

export interface CydDiagnosticsState {
  bootCount: number;
  resetReason: string;
  uptimeSec: number;
  freeHeap: number;
  minFreeHeap: number;
  psramFree: number;
  stackFree: number;
  rebootsObserved: number;
  rebootHistory: CydRebootRecord[];
}

export interface CydDiagnosticsSample {
  boot?: number;
  rst?: string;
  up?: number;
  heap?: number;
  minHeap?: number;
  psram?: number;
  stack?: number;
}

const MAX_REBOOT_HISTORY = 10;
const CRASH_REASONS = new Set(["BROWNOUT", "PANIC", "TASK_WDT", "INT_WDT", "WDT"]);

export function isCrashResetReason(reason: string): boolean {
  return CRASH_REASONS.has(reason.trim().toUpperCase());
}

export function formatCydRebootLog(rec: CydRebootRecord, tag = "cyd"): string {
  const psramPart = rec.psramFree > 0 ? ` psram=${rec.psramFree}B` : "";
  return `[32swarm] [${tag}] REBOOT DETECTED #${rec.bootCount} reason=${rec.resetReason} prevUp=${rec.prevUptimeSec}s heap=${rec.freeHeap}B minHeap=${rec.minFreeHeap}B${psramPart} stack=${rec.stackFree}B`;
}

function clampNonNegInt(val: number | undefined): number | undefined {
  return typeof val === "number" && Number.isFinite(val) && val >= 0 ? Math.floor(val) : undefined;
}

export class CydDiagnosticsTracker {
  private seenAny = false;
  private bootCount = 0;
  private resetReason = "";
  private uptimeSec = 0;
  private freeHeap = 0;
  private minFreeHeap = 0;
  private psramFree = 0;
  private stackFree = 0;
  private rebootsObserved = 0;
  private readonly rebootHistory: CydRebootRecord[] = [];

  update(sample: CydDiagnosticsSample, nowMs: number): CydRebootRecord | null {
    const boot = clampNonNegInt(sample.boot);
    const up = clampNonNegInt(sample.up);
    const heap = clampNonNegInt(sample.heap);
    const minHeap = clampNonNegInt(sample.minHeap);
    const psram = clampNonNegInt(sample.psram);
    const stack = clampNonNegInt(sample.stack);
    const rst = typeof sample.rst === "string" ? sanitizeAscii(sample.rst.trim(), 16) : "";

    const hasDiag =
      boot !== undefined || up !== undefined || heap !== undefined || minHeap !== undefined || psram !== undefined || stack !== undefined || rst !== "";
    if (!hasDiag) return null;

    const prevBoot = this.bootCount;
    const prevUptimeSec = this.uptimeSec;
    const isReboot =
      this.seenAny &&
      ((boot !== undefined && boot > 0 && prevBoot > 0 && boot > prevBoot) ||
        (up !== undefined && prevUptimeSec > 5 && up < prevUptimeSec));

    if (boot !== undefined) this.bootCount = boot;
    if (rst) this.resetReason = rst;
    if (up !== undefined) this.uptimeSec = up;
    if (heap !== undefined) this.freeHeap = heap;
    if (minHeap !== undefined) this.minFreeHeap = minHeap;
    if (psram !== undefined) this.psramFree = psram;
    if (stack !== undefined) this.stackFree = stack;
    this.seenAny = true;

    if (!isReboot) return null;

    this.rebootsObserved += 1;
    const record: CydRebootRecord = {
      timestampMs: nowMs,
      bootCount: this.bootCount,
      resetReason: this.resetReason || "UNKNOWN",
      prevUptimeSec,
      freeHeap: this.freeHeap,
      minFreeHeap: this.minFreeHeap,
      psramFree: this.psramFree,
      stackFree: this.stackFree,
    };
    this.rebootHistory.unshift(record);
    if (this.rebootHistory.length > MAX_REBOOT_HISTORY) this.rebootHistory.length = MAX_REBOOT_HISTORY;
    return { ...record };
  }

  snapshot(): CydDiagnosticsState {
    return {
      bootCount: this.bootCount,
      resetReason: this.resetReason,
      uptimeSec: this.uptimeSec,
      freeHeap: this.freeHeap,
      minFreeHeap: this.minFreeHeap,
      psramFree: this.psramFree,
      stackFree: this.stackFree,
      rebootsObserved: this.rebootsObserved,
      rebootHistory: this.rebootHistory.map((r) => ({ ...r })),
    };
  }
}
