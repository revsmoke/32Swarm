import { A2UI_THEMES, type A2uiTheme, type CydA2uiSurface, type CydTile } from "./a2uiCatalog.js";
import type { DaemonCommand } from "./protocol.js";
import type { QuestionManager } from "./questionManager.js";
import type { SwarmStore } from "./store.js";

export interface InspectedTarget {
  kind: "board" | "virtual";
  id: string;
}

export function mutateCustomSurfaceWidget(
  surface: CydA2uiSurface,
  widgetId: string,
  payload?: Record<string, unknown>,
): { label: string; value: number } | null {
  const w = surface.widgets?.find((item) => item.id === widgetId && !item.disabled);
  if (!w) return null;
  const rawVal = payload?.text ?? payload?.value;
  if (w.kind === "slider") {
    w.value = Math.max(0, Math.min(100, Math.round(Number(rawVal) || 0)));
  } else if (w.kind === "segmented") {
    const optCount = w.options ? w.options.split("|").length : 4;
    const maxIdx = Math.max(0, Math.min(3, optCount - 1));
    const n = Number.parseInt(String(rawVal ?? ""), 10);
    w.value = Number.isFinite(n) ? Math.max(0, Math.min(maxIdx, n)) : (w.value + 1) % (maxIdx + 1);
  } else if (rawVal !== undefined) {
    w.value = String(rawVal) === "1" || rawVal === true ? 1 : 0;
  } else {
    w.value = w.value ? 0 : 1;
  }
  return { label: w.label, value: w.value };
}

export function executeDetailAction(
  actionId: "detail_identify" | "detail_thinking" | "detail_idle",
  target: InspectedTarget | null,
  store: SwarmStore,
  dispatch: (cmd: DaemonCommand) => void,
): boolean {
  if (!target) return false;
  if (target.kind === "board") {
    const patch =
      actionId === "detail_identify"
        ? { identify: true }
        : actionId === "detail_thinking"
          ? { mood: "thinking" as const }
          : { mood: "idle" as const };
    const updated = store.setBoardState(target.id, patch);
    if (updated) dispatch(updated.command);
    return Boolean(updated);
  }
  if (actionId === "detail_identify") return false;
  const existing = store.getVirtualSessions().find((s) => s.sessionId === target.id);
  const mood = actionId === "detail_thinking" ? "thinking" : "idle";
  store.applyAgentUpdate({
    agent: existing?.label || "Virtual",
    sessionId: target.id,
    state: mood,
  });
  return true;
}

export function parseTogglePayload(current: boolean, payload?: Record<string, unknown>): boolean {
  const rawVal = payload?.text ?? payload?.value;
  if (rawVal === undefined) return !current;
  return String(rawVal) === "1" || rawVal === true;
}

export function clampSpeakerGain(raw: unknown, fallback: number): number {
  const n = Number.parseInt(String(raw ?? fallback), 10);
  return Number.isFinite(n) ? Math.max(25, Math.min(70, n)) : fallback;
}

export function parseThemeSelection(raw: unknown, current: A2uiTheme): A2uiTheme {
  if (typeof raw === "string") {
    const lower = raw.trim().toLowerCase();
    if ((A2UI_THEMES as readonly string[]).includes(lower)) return lower as A2uiTheme;
  }
  const n = Number.parseInt(String(raw ?? ""), 10);
  if (Number.isFinite(n) && n >= 0 && n < A2UI_THEMES.length) return A2UI_THEMES[n]!;
  return A2UI_THEMES[(A2UI_THEMES.indexOf(current) + 1) % A2UI_THEMES.length]!;
}

export function collectSwarmTiles(store: SwarmStore): CydTile[] {
  const tiles: CydTile[] = [];
  for (const b of store.getBoards()) {
    if (!b.online && !b.label && b.mood === "idle") continue;
    tiles.push({ id: b.mac, slot: b.slot, label: (b.label || `Face #${b.slot}`).slice(0, 12), mood: b.mood });
    if (tiles.length >= 8) break;
  }
  if (tiles.length < 8) {
    for (const s of store.getVirtualSessions()) {
      tiles.push({ id: s.sessionId, slot: 0, label: (s.label || "Virtual").slice(0, 12), mood: s.mood });
      if (tiles.length >= 8) break;
    }
  }
  return tiles;
}

export function buildSwarmSummary(store: SwarmStore, questions: QuestionManager): string {
  const online = store.getBoards().filter((b) => b.online);
  const activeQ = questions.getActiveQuestion();
  if (activeQ) return `Pending question: ${activeQ.prompt}. Options: ${activeQ.options.join(", ")}.`;
  const alerts = online.filter((b) => b.mood === "needs_input" || b.mood === "error");
  const busy = online.filter((b) => b.mood === "coding" || b.mood === "thinking");
  if (alerts.length > 0) {
    const a = alerts[0]!;
    return `${a.label || `Face ${a.slot}`} needs attention. ${online.length} faces online.`;
  }
  if (busy.length > 0) {
    const names = busy.slice(0, 2).map((b) => b.label || `Face ${b.slot}`).join(" and ");
    return `${online.length} faces online. ${names} active, zero alerts.`;
  }
  return `${online.length} swarm faces online and ready. Zero alerts.`;
}
