import {
  MAX_LABEL_LEN,
  MAX_SUBTEXT_LEN,
  normalizeMac,
  sanitizeAscii,
  type DaemonCommand,
  type QuestionAnswerVia,
} from "./protocol.js";
import type { SwarmStore } from "./store.js";

export type QuestionStatus = "pending" | "answered" | "cancelled" | "expired";
export type QuestionSource = QuestionAnswerVia | "hud";

export interface QuestionRecord {
  id: number;
  target: string;
  targetMacs: string[];
  superOnly: boolean;
  prompt: string;
  wirePrompt: string;
  options: string[];
  wireOptions: string;
  status: QuestionStatus;
  createdMs: number;
  expiresAtMs: number;
  resolvedMs?: number;
  answerIndex?: number;
  answerText?: string;
  answeredBy?: string;
  answeredVia?: QuestionSource;
  latencyMs?: number;
}

export interface AskQuestionInput {
  target?: string | number;
  prompt: string;
  options?: string[];
  timeoutMs?: number;
}

export interface ResolveQuestionInput {
  index?: number;
  cancelled?: boolean;
  mac?: string;
  answeredBy?: string;
  via: QuestionSource;
  optionText?: string;
}

const BROADCAST_MAC = "FF:FF:FF:FF:FF:FF";
const MAX_HISTORY = 20;
const MAX_PROMPT_LEN = 80;

export function sanitizeOptions(raw?: string[]): string[] {
  const list = Array.isArray(raw) && raw.length > 0 ? raw : ["Yes", "No"];
  const cleaned = list
    .map((o) => (typeof o === "string" ? sanitizeAscii(o.replace(/\|/g, " ").trim(), 24) : ""))
    .filter((o) => o.length > 0)
    .slice(0, 4);
  return cleaned;
}

export function packWireOptions(options: string[]): string {
  const cleaned = sanitizeOptions(options);
  const items = cleaned.length >= 2 ? cleaned : ["Yes", "No"];
  const joined = items.join("|");
  if (joined.length <= MAX_SUBTEXT_LEN) return joined;

  // Smart proportional truncation so all 2..4 options remain readable within 19 chars
  const budget = MAX_SUBTEXT_LEN - (items.length - 1);
  const lengths = items.map((s) => s.length);
  const total = () => lengths.reduce((a, b) => a + b, 0);
  while (total() > budget) {
    let maxIdx = 0;
    for (let i = 1; i < lengths.length; i++) {
      if (lengths[i]! > lengths[maxIdx]!) maxIdx = i;
    }
    if (lengths[maxIdx]! <= 1) break;
    lengths[maxIdx] = lengths[maxIdx]! - 1;
  }
  return items.map((s, i) => s.slice(0, lengths[i]!).trim() || s.slice(0, 1)).join("|");
}

function resolveTarget(
  rawTarget: string | number | undefined,
  store: SwarmStore,
): { target: string; wireMac: string; targetMacs: string[]; superOnly: boolean } | null {
  const raw =
    typeof rawTarget === "number"
      ? String(rawTarget)
      : typeof rawTarget === "string" && rawTarget.trim()
        ? rawTarget.trim()
        : "all";
  const lower = raw.toLowerCase();
  if (lower === "all" || lower === "*" || lower === "broadcast") {
    return { target: "all", wireMac: BROADCAST_MAC, targetMacs: ["*"], superOnly: false };
  }
  if (lower === "super" || lower === "super_nodes" || lower === "lora") {
    return { target: "super", wireMac: BROADCAST_MAC, targetMacs: ["super"], superOnly: true };
  }
  const slotStr = raw.startsWith("#") ? raw.slice(1) : raw;
  if (/^\d+$/.test(slotStr)) {
    const slot = Number.parseInt(slotStr, 10);
    const board = store.getBoards().find((b) => b.slot === slot);
    if (!board) return null;
    return { target: `#${board.slot}`, wireMac: board.mac, targetMacs: [board.mac], superOnly: false };
  }
  const norm = normalizeMac(raw);
  if (norm) {
    const board = store.getBoard(norm);
    if (board) {
      return { target: `#${board.slot}`, wireMac: board.mac, targetMacs: [board.mac], superOnly: false };
    }
    const sup = store.getSuperNodes().find((n) => n.mac === norm);
    if (sup) {
      return { target: `super:${norm.slice(-5)}`, wireMac: sup.mac, targetMacs: [sup.mac], superOnly: true };
    }
  }
  return null;
}

function formatAnsweredBy(input: ResolveQuestionInput, store: SwarmStore): { label: string; slot: number; mac: string } {
  if (input.answeredBy) {
    return { label: input.answeredBy, slot: 0, mac: input.mac ?? "HUD" };
  }
  const norm = normalizeMac(input.mac);
  if (norm) {
    const board = store.getBoard(norm);
    if (board) return { label: `#${board.slot} ${norm.slice(-5)}`, slot: board.slot, mac: norm };
    const sup = store.getSuperNodes().find((n) => n.mac === norm);
    if (sup) {
      const tag = sup.role === "super_conductor" ? "SUPER-CND" : "SUPER-SAT";
      return { label: `${tag} ${norm.slice(-5)}`, slot: 0, mac: norm };
    }
    return { label: norm.slice(-5), slot: 0, mac: norm };
  }
  return { label: input.via.toUpperCase(), slot: 0, mac: "HUD" };
}

export class QuestionManager {
  private nextId = 1;
  private active: QuestionRecord | null = null;
  private readonly history: QuestionRecord[] = [];
  private readonly waiters = new Map<number, Array<(q: QuestionRecord) => void>>();
  private readonly listeners = new Set<() => void>();
  private expiryTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly now: () => number;
  private readonly minTimeoutMs: number;

  constructor(now: () => number = () => Date.now(), minTimeoutMs = 5000, initialNextId = 1) {
    this.now = now;
    this.minTimeoutMs = minTimeoutMs;
    this.nextId = Math.max(1, Math.floor(initialNextId));
  }

  private allocateId(): number {
    while ((this.nextId & 0xffff) === 0) this.nextId += 1;
    const id = this.nextId;
    this.nextId += 1;
    return id;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const cb of this.listeners) cb();
  }

  private clone(q: QuestionRecord): QuestionRecord {
    return { ...q, targetMacs: [...q.targetMacs], options: [...q.options] };
  }

  getActiveQuestion(): QuestionRecord | null {
    if (!this.active || this.active.status !== "pending") return null;
    if (this.active.expiresAtMs <= this.now()) return null;
    return this.clone(this.active);
  }

  getActiveQuestionForBoard(mac: string): QuestionRecord | undefined {
    const active = this.getActiveQuestion();
    if (!active || active.superOnly) return undefined;
    const norm = normalizeMac(mac);
    if (!norm) return undefined;
    if (active.targetMacs.includes("*") || active.targetMacs.includes(norm)) return active;
    return undefined;
  }

  replayActiveToTarget(
    mac: string,
    isSuper: boolean,
    dispatch: (cmd: DaemonCommand) => void,
  ): boolean {
    const active = this.getActiveQuestion();
    if (!active) return false;
    const norm = normalizeMac(mac);
    if (!norm) return false;
    const matches = isSuper
      ? active.targetMacs.includes("*") || active.targetMacs.includes("super") || active.targetMacs.includes(norm)
      : !active.superOnly && (active.targetMacs.includes("*") || active.targetMacs.includes(norm));
    if (!matches) return false;
    const remMs = Math.max(5000, Math.min(300000, Math.floor(active.expiresAtMs - this.now())));
    dispatch({
      type: "question_ask",
      mac: norm,
      qid: active.id,
      prompt: active.wirePrompt,
      options: active.wireOptions,
      timeoutMs: remMs,
      ...(isSuper ? { superOnly: true } : {}),
    });
    return true;
  }

  getQuestion(id: number): QuestionRecord | undefined {
    const found = this.history.find((q) => q.id === id);
    return found ? this.clone(found) : undefined;
  }

  listQuestions(): QuestionRecord[] {
    return this.history.map((q) => this.clone(q));
  }

  askQuestion(
    input: AskQuestionInput,
    store: SwarmStore,
    dispatch: (cmd: DaemonCommand) => void,
  ): { question: QuestionRecord; waitForResolution: Promise<QuestionRecord> } {
    const prompt = sanitizeAscii((input.prompt ?? "").trim(), MAX_PROMPT_LEN);
    if (!prompt) throw new Error("Required: non-empty 'prompt'");
    const options = sanitizeOptions(input.options);
    if (options.length < 2 || options.length > 4) {
      throw new Error("Required: 2 to 4 non-empty options");
    }
    const resolvedTarget = resolveTarget(input.target, store);
    if (!resolvedTarget) throw new Error("Target board not found");

    // Replace any prior pending question cleanly
    if (this.active && this.active.status === "pending") {
      this.finalizeActive("cancelled", { via: "hud", answeredBy: "Replaced" }, store, dispatch);
    }

    const createdMs = this.now();
    const rawTimeout = typeof input.timeoutMs === "number" && Number.isFinite(input.timeoutMs)
      ? Math.floor(input.timeoutMs)
      : 60000;
    const timeoutMs = Math.max(this.minTimeoutMs, Math.min(300000, rawTimeout));
    const id = this.allocateId();
    const wirePrompt = sanitizeAscii(prompt, MAX_LABEL_LEN) || "Question?";
    const wireOptions = packWireOptions(options);

    const record: QuestionRecord = {
      id,
      target: resolvedTarget.target,
      targetMacs: resolvedTarget.targetMacs,
      superOnly: resolvedTarget.superOnly,
      prompt,
      wirePrompt,
      options,
      wireOptions,
      status: "pending",
      createdMs,
      expiresAtMs: createdMs + timeoutMs,
    };

    this.active = record;
    this.history.unshift(record);
    if (this.history.length > MAX_HISTORY) this.history.length = MAX_HISTORY;

    dispatch({
      type: "question_ask",
      mac: resolvedTarget.wireMac,
      qid: id,
      prompt: wirePrompt,
      options: wireOptions,
      timeoutMs,
      ...(resolvedTarget.superOnly ? { superOnly: true } : {}),
    });

    store.recordActivityEvent({
      kind: "question",
      mac: resolvedTarget.wireMac,
      slot: 0,
      qid: id,
      prompt,
      status: "pending",
      detail: `Asked ${resolvedTarget.target} [${options.join(" / ")}]`,
    });

    this.clearExpiryTimer();
    this.expiryTimer = setTimeout(() => {
      if (this.active && this.active.id === id && this.active.status === "pending") {
        this.finalizeActive("expired", { via: "hud", answeredBy: "Timeout" }, store, dispatch);
      }
    }, timeoutMs);
    this.expiryTimer.unref?.();

    const waitForResolution = new Promise<QuestionRecord>((resolve) => {
      const list = this.waiters.get(id) ?? [];
      list.push(resolve);
      this.waiters.set(id, list);
    });

    this.emit();
    return { question: this.clone(record), waitForResolution };
  }

  resolveQuestion(
    qid: number,
    input: ResolveQuestionInput,
    store: SwarmStore,
    dispatch: (cmd: DaemonCommand) => void,
  ): QuestionRecord | null {
    if (!this.active || this.active.status !== "pending") return null;
    const exactMatch = this.active.id === qid;
    const lora16Match =
      input.via === "lora" && qid > 0 && (this.active.id & 0xffff) === (qid & 0xffff);
    if (!exactMatch && !lora16Match) return null;
    return this.finalizeActive(input.cancelled ? "cancelled" : "answered", input, store, dispatch);
  }

  private finalizeActive(
    status: "answered" | "cancelled" | "expired",
    input: ResolveQuestionInput,
    store: SwarmStore,
    dispatch: (cmd: DaemonCommand) => void,
  ): QuestionRecord {
    const q = this.active!;
    this.clearExpiryTimer();
    const resolvedMs = this.now();
    q.status = status;
    q.resolvedMs = resolvedMs;
    q.latencyMs = Math.max(0, resolvedMs - q.createdMs);
    const who = formatAnsweredBy(input, store);

    if (status === "answered") {
      const idx =
        typeof input.index === "number" && Number.isFinite(input.index)
          ? Math.max(0, Math.min(q.options.length - 1, Math.floor(input.index)))
          : 0;
      q.answerIndex = idx;
      q.answerText = q.options[idx] ?? (input.optionText || String(idx + 1));
      q.answeredBy = who.label;
      q.answeredVia = input.via;
    } else if (status === "cancelled") {
      q.answeredBy = who.label;
      q.answeredVia = input.via;
    }

    this.active = null;
    dispatch({ type: "question_clear", qid: q.id });

    const detail =
      status === "answered"
        ? `${q.answerText} (via ${who.label})`
        : status === "cancelled"
          ? `Cancelled (via ${who.label})`
          : "Expired (no answer)";

    store.recordActivityEvent({
      kind: "question",
      mac: who.mac,
      slot: who.slot,
      qid: q.id,
      prompt: q.prompt,
      status,
      detail,
    });

    const snap = this.clone(q);
    const pendingWaiters = this.waiters.get(q.id);
    this.waiters.delete(q.id);
    if (pendingWaiters) {
      for (const resolve of pendingWaiters) resolve(snap);
    }
    this.emit();
    return snap;
  }

  private clearExpiryTimer(): void {
    if (this.expiryTimer) {
      clearTimeout(this.expiryTimer);
      this.expiryTimer = null;
    }
  }

  dispose(): void {
    this.clearExpiryTimer();
    if (this.active && this.active.status === "pending") {
      const q = this.active;
      q.status = "cancelled";
      q.resolvedMs = this.now();
      const snap = this.clone(q);
      const pendingWaiters = this.waiters.get(q.id);
      if (pendingWaiters) {
        for (const resolve of pendingWaiters) resolve(snap);
      }
      this.active = null;
    }
    this.waiters.clear();
    this.listeners.clear();
  }
}
