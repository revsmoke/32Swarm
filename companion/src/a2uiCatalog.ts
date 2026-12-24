import { isSwarmMood, sanitizeAscii, type SwarmMood } from "./protocol.js";

export const A2UI_LAYOUTS = ["face", "card", "overview", "feed", "widgets", "telemetry"] as const;
export type A2uiLayout = (typeof A2UI_LAYOUTS)[number];

export const A2UI_TABS = ["face", "overview", "feed", "widgets", ""] as const;
export type A2uiTab = (typeof A2UI_TABS)[number];

export const A2UI_THEMES = ["console", "amber", "phosphor", "daylight"] as const;
export type A2uiTheme = (typeof A2UI_THEMES)[number];

export const A2UI_ACCENTS = ["cyan", "emerald", "amber", "lime", "rose", "indigo", "white"] as const;
export type A2uiAccent = (typeof A2UI_ACCENTS)[number];

export const A2UI_BUTTON_STYLES = ["primary", "secondary", "danger", "success", "ghost"] as const;
export type A2uiButtonStyle = (typeof A2UI_BUTTON_STYLES)[number];

export const A2UI_WIDGET_KINDS = ["toggle", "check", "slider", "segmented"] as const;
export type CydWidgetKind = (typeof A2UI_WIDGET_KINDS)[number];

export interface CydTile { id?: string; slot: number; label: string; mood: SwarmMood; }
export interface CydButton { id: string; label: string; style: A2uiButtonStyle; disabled?: boolean; }
export interface CydMetric { label: string; value: string; accent?: A2uiAccent; }
export interface CydFeedItem { tag: string; text: string; accent: A2uiAccent; }
export interface CydGauge { label: string; valueText: string; pct: number; accent?: A2uiAccent; }
export interface CydSparkline { label: string; unit?: string; points: number[]; accent?: A2uiAccent; }
export interface CydWidget {
  id: string; kind: CydWidgetKind; label: string; value: number;
  disabled?: boolean; accent?: A2uiAccent; options?: string;
}

export interface CydA2uiSurface {
  rev: number; surfaceId: string; layout: A2uiLayout; activeTab?: A2uiTab;
  theme?: A2uiTheme; stackIndex?: number; stackCount?: number;
  title: string; badge: string; mood: SwarmMood; accent: A2uiAccent;
  headline: string; subtext: string; body: string; progress: number;
  tiles: CydTile[]; buttons: CydButton[];
  metrics?: CydMetric[]; widgets?: CydWidget[]; feedItems?: CydFeedItem[];
  gauge?: CydGauge; sparkline?: CydSparkline;
}

export interface A2uiComponentSpec {
  type:
    | "Header" | "FaceHero" | "Text" | "MetricRow" | "ProgressBar"
    | "SwarmStrip" | "ActionRow" | "Toggle" | "CheckBox" | "Slider"
    | "Segmented" | "EventFeed" | "Gauge" | "Sparkline";
  role?: "headline" | "subtext" | "body";
  id?: unknown; label?: unknown; title?: unknown; badge?: unknown; mood?: unknown;
  text?: unknown; metrics?: unknown; value?: unknown; disabled?: unknown; accent?: unknown;
  tiles?: unknown; buttons?: unknown; items?: unknown; feedItems?: unknown;
  options?: unknown; valueText?: unknown; pct?: unknown; unit?: unknown; points?: unknown;
}

export interface A2uiSurfaceInput {
  surfaceId?: string; layout?: A2uiLayout; activeTab?: A2uiTab; theme?: A2uiTheme;
  title?: string; badge?: string; mood?: SwarmMood; accent?: A2uiAccent;
  headline?: string; subtext?: string; body?: string; progress?: number;
  tiles?: Array<{ id?: string; slot?: number; label?: string; mood?: string }>;
  buttons?: Array<{ id?: string; label?: string; style?: string; disabled?: boolean }>;
  metrics?: Array<{ label?: string; value?: unknown; accent?: string }>;
  widgets?: Array<{ id?: string; kind?: string; label?: string; value?: unknown; disabled?: boolean; accent?: string; options?: string | string[] }>;
  feedItems?: Array<{ tag?: string; text?: string; accent?: string }>;
  gauge?: { label?: string; valueText?: string; pct?: unknown; accent?: string };
  sparkline?: { label?: string; unit?: string; points?: unknown; accent?: string };
  components?: A2uiComponentSpec[];
  dataModel?: Record<string, unknown>;
}

const MAX_TILES = 8;
const MAX_BUTTONS = 4;
const MAX_METRICS = 3;
const MAX_WIDGETS = 4;
const MAX_FEED_ITEMS = 5;
const MAX_SPARK_POINTS = 20;

export function moodToAccent(mood: SwarmMood): A2uiAccent {
  switch (mood) {
    case "thinking": return "cyan";
    case "coding": return "emerald";
    case "needs_input": return "amber";
    case "done": return "lime";
    case "error": return "rose";
    case "sleep": return "indigo";
    default: return "white";
  }
}

export function isA2uiTheme(raw: unknown): raw is A2uiTheme {
  return typeof raw === "string" && (A2UI_THEMES as readonly string[]).includes(raw);
}

function cleanText(raw: unknown, maxLen: number): string {
  return typeof raw === "string" ? sanitizeAscii(raw, maxLen).trim() : "";
}

function parseAccent(raw: unknown): A2uiAccent | undefined {
  if (typeof raw !== "string") return undefined;
  const v = raw.trim().toLowerCase();
  return (A2UI_ACCENTS as readonly string[]).includes(v) ? (v as A2uiAccent) : undefined;
}

function resolveBinding(value: unknown, dataModel?: Record<string, unknown>): unknown {
  if (typeof value !== "string" || !value.startsWith("@path:") || !dataModel) return value;
  let cur: unknown = dataModel;
  for (const seg of value.slice(6).replace(/^\/+/, "").split("/").filter(Boolean)) {
    if (!cur || typeof cur !== "object" || Array.isArray(cur)) return undefined;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
}

function sanitizeTiles(raw: unknown): CydTile[] {
  if (!Array.isArray(raw)) return [];
  const out: CydTile[] = [];
  for (const item of raw) {
    if (out.length >= MAX_TILES) break;
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const slot = typeof obj.slot === "number" && Number.isFinite(obj.slot) ? Math.max(0, Math.floor(obj.slot)) : 0;
    const label = cleanText(obj.label, 12) || (slot > 0 ? `#${slot}` : "Face");
    const mood: SwarmMood = isSwarmMood(obj.mood) ? obj.mood : "idle";
    const id = cleanText(obj.id, 32);
    out.push(id ? { id, slot, label, mood } : { slot, label, mood });
  }
  return out;
}

function sanitizeButtons(raw: unknown): CydButton[] {
  if (!Array.isArray(raw)) return [];
  const out: CydButton[] = [];
  for (const item of raw) {
    if (out.length >= MAX_BUTTONS) break;
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const id = cleanText(obj.id, 20);
    const label = cleanText(obj.label, 14);
    if (!id || !label) continue;
    const rawStyle = typeof obj.style === "string" ? obj.style.trim().toLowerCase() : "secondary";
    const style: A2uiButtonStyle = (A2UI_BUTTON_STYLES as readonly string[]).includes(rawStyle)
      ? (rawStyle as A2uiButtonStyle) : "secondary";
    const btn: CydButton = { id, label, style };
    if (obj.disabled === true) btn.disabled = true;
    out.push(btn);
  }
  return out;
}

function sanitizeMetrics(raw: unknown): CydMetric[] {
  if (!Array.isArray(raw)) return [];
  const out: CydMetric[] = [];
  for (const item of raw) {
    if (out.length >= MAX_METRICS) break;
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const label = cleanText(obj.label, 10);
    const value = cleanText(String(obj.value ?? ""), 10);
    if (!label && !value) continue;
    const accent = parseAccent(obj.accent);
    out.push(accent ? { label: label || "STAT", value, accent } : { label: label || "STAT", value });
  }
  return out;
}

function sanitizeSegmentedOptions(raw: unknown): string {
  const parts = Array.isArray(raw)
    ? raw.map((x) => cleanText(String(x ?? ""), 8).replace(/\|/g, ""))
    : typeof raw === "string"
      ? raw.split("|").map((x) => cleanText(x, 8))
      : [];
  return parts.filter(Boolean).slice(0, 4).join("|");
}

function parseWidgetValue(kind: CydWidgetKind, raw: unknown, optCount = 4): number {
  if (kind === "slider") {
    const n = typeof raw === "number" ? raw : Number.parseFloat(String(raw ?? "0"));
    return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 0;
  }
  if (kind === "segmented") {
    const n = typeof raw === "number" ? raw : Number.parseInt(String(raw ?? "0"), 10);
    const maxIdx = Math.max(0, Math.min(3, optCount - 1));
    return Number.isFinite(n) ? Math.max(0, Math.min(maxIdx, Math.round(n))) : 0;
  }
  if (typeof raw === "boolean") return raw ? 1 : 0;
  if (typeof raw === "number") return raw > 0 ? 1 : 0;
  const s = String(raw ?? "").trim().toLowerCase();
  return s === "1" || s === "true" || s === "on" || s === "yes" ? 1 : 0;
}

function sanitizeSingleWidget(obj: Record<string, unknown>, forcedKind?: CydWidgetKind): CydWidget | null {
  const id = cleanText(obj.id, 18);
  const label = cleanText(obj.label, 20);
  if (!id || !label) return null;
  const rawKind = forcedKind ?? (typeof obj.kind === "string" ? obj.kind.trim().toLowerCase() : "toggle");
  const kind: CydWidgetKind = (A2UI_WIDGET_KINDS as readonly string[]).includes(rawKind)
    ? (rawKind as CydWidgetKind) : "toggle";
  const options = kind === "segmented" ? sanitizeSegmentedOptions(obj.options) : "";
  const optCount = options ? options.split("|").length : 4;
  const widget: CydWidget = { id, kind, label, value: parseWidgetValue(kind, obj.value, optCount) };
  if (options) widget.options = options;
  if (obj.disabled === true) widget.disabled = true;
  const accent = parseAccent(obj.accent);
  if (accent) widget.accent = accent;
  return widget;
}

function sanitizeWidgets(raw: unknown): CydWidget[] {
  if (!Array.isArray(raw)) return [];
  const out: CydWidget[] = [];
  for (const item of raw) {
    if (out.length >= MAX_WIDGETS) break;
    if (!item || typeof item !== "object") continue;
    const w = sanitizeSingleWidget(item as Record<string, unknown>);
    if (w) out.push(w);
  }
  return out;
}

function sanitizeFeedItems(raw: unknown): CydFeedItem[] {
  if (!Array.isArray(raw)) return [];
  const out: CydFeedItem[] = [];
  for (const item of raw) {
    if (out.length >= MAX_FEED_ITEMS) break;
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const tag = cleanText(obj.tag, 6) || "INFO";
    const text = cleanText(obj.text, 34);
    if (!text) continue;
    out.push({ tag, text, accent: parseAccent(obj.accent) ?? "cyan" });
  }
  return out;
}

function sanitizeGauge(raw: unknown): CydGauge | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const obj = raw as Record<string, unknown>;
  const n = typeof obj.pct === "number" ? obj.pct : Number.parseFloat(String(obj.pct ?? ""));
  if (!Number.isFinite(n)) return undefined;
  const pct = Math.max(0, Math.min(100, Math.round(n)));
  const label = cleanText(obj.label, 12) || "STAT";
  const valueText = cleanText(obj.valueText, 10) || `${pct}%`;
  const accent = parseAccent(obj.accent);
  return accent ? { label, valueText, pct, accent } : { label, valueText, pct };
}

function sanitizeSparkline(raw: unknown): CydSparkline | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.points) || obj.points.length === 0) return undefined;
  const points = obj.points
    .slice(-MAX_SPARK_POINTS)
    .map((p) => {
      const n = typeof p === "number" ? p : Number.parseFloat(String(p ?? "0"));
      return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : 0;
    });
  if (points.length === 0) return undefined;
  const label = cleanText(obj.label, 16) || "TREND";
  const unit = cleanText(obj.unit, 6);
  const accent = parseAccent(obj.accent);
  return { label, ...(unit ? { unit } : {}), points, ...(accent ? { accent } : {}) };
}

export function compileA2uiSurface(input: A2uiSurfaceInput, rev: number): CydA2uiSurface {
  const dm = input.dataModel;
  const layout: A2uiLayout =
    typeof input.layout === "string" && (A2UI_LAYOUTS as readonly string[]).includes(input.layout)
      ? input.layout : "card";
  const activeTab: A2uiTab | undefined =
    typeof input.activeTab === "string" && (A2UI_TABS as readonly string[]).includes(input.activeTab)
      ? input.activeTab : undefined;
  const theme: A2uiTheme | undefined = isA2uiTheme(input.theme) ? input.theme : undefined;
  const surfaceId = cleanText(input.surfaceId, 24) || "custom_a2ui";
  let title = cleanText(input.title, 24) || "32SWARM COMMANDER";
  let badge = cleanText(input.badge, 14);
  let mood: SwarmMood = isSwarmMood(input.mood) ? input.mood : "idle";
  const accent = parseAccent(input.accent);
  let headline = cleanText(input.headline, 28);
  let subtext = cleanText(input.subtext, 34);
  let body = cleanText(input.body, 96);
  let progress =
    typeof input.progress === "number" && Number.isFinite(input.progress)
      ? input.progress < 0 ? -1 : Math.max(0, Math.min(100, Math.round(input.progress))) : -1;
  let tiles = sanitizeTiles(input.tiles);
  let buttons = sanitizeButtons(input.buttons);
  let metrics = sanitizeMetrics(input.metrics);
  const widgets = sanitizeWidgets(input.widgets);
  let feedItems = sanitizeFeedItems(input.feedItems);
  let gauge = sanitizeGauge(input.gauge);
  let sparkline = sanitizeSparkline(input.sparkline);

  if (Array.isArray(input.components)) {
    for (const comp of input.components) {
      if (!comp || typeof comp !== "object") continue;
      switch (comp.type) {
        case "Header": {
          const t = cleanText(resolveBinding(comp.title, dm), 24);
          const b = cleanText(resolveBinding(comp.badge, dm), 14);
          if (t) title = t;
          if (b) badge = b;
          break;
        }
        case "FaceHero": {
          const m = resolveBinding(comp.mood, dm);
          if (isSwarmMood(m)) mood = m;
          break;
        }
        case "Text": {
          const txt = cleanText(resolveBinding(comp.text, dm), comp.role === "body" ? 96 : 34);
          if (!txt) break;
          if (comp.role === "headline") headline = txt.slice(0, 28);
          else if (comp.role === "subtext") subtext = txt.slice(0, 34);
          else body = txt.slice(0, 96);
          break;
        }
        case "MetricRow": {
          const rawM = resolveBinding(comp.metrics, dm);
          if (Array.isArray(rawM)) {
            const parsedM = sanitizeMetrics(rawM);
            if (parsedM.length > 0) metrics = parsedM;
            const summary = rawM.slice(0, 4).map((m) => {
              if (!m || typeof m !== "object") return "";
              const o = m as Record<string, unknown>;
              const k = cleanText(o.label, 10);
              const v = cleanText(String(o.value ?? ""), 10);
              return k && v ? `${k}:${v}` : v;
            }).filter(Boolean).join(" · ");
            if (summary && !subtext) subtext = summary.slice(0, 34);
          }
          break;
        }
        case "ProgressBar": {
          const v = resolveBinding(comp.value, dm);
          if (typeof v === "number" && Number.isFinite(v)) {
            progress = v < 0 ? -1 : Math.max(0, Math.min(100, Math.round(v)));
          }
          break;
        }
        case "SwarmStrip": {
          const resolved = resolveBinding(comp.tiles, dm);
          if (Array.isArray(resolved)) tiles = sanitizeTiles(resolved);
          break;
        }
        case "ActionRow": {
          const resolved = resolveBinding(comp.buttons, dm);
          if (Array.isArray(resolved)) buttons = sanitizeButtons(resolved);
          break;
        }
        case "Toggle":
        case "CheckBox":
        case "Slider":
        case "Segmented": {
          if (widgets.length >= MAX_WIDGETS) break;
          const kind: CydWidgetKind =
            comp.type === "Toggle" ? "toggle"
              : comp.type === "CheckBox" ? "check"
                : comp.type === "Slider" ? "slider" : "segmented";
          const w = sanitizeSingleWidget({
            id: resolveBinding(comp.id, dm),
            label: resolveBinding(comp.label, dm),
            value: resolveBinding(comp.value, dm),
            disabled: resolveBinding(comp.disabled, dm),
            accent: resolveBinding(comp.accent, dm),
            options: resolveBinding(comp.options, dm),
          }, kind);
          if (w) widgets.push(w);
          break;
        }
        case "EventFeed": {
          const resolved = resolveBinding(comp.items ?? comp.feedItems, dm);
          if (Array.isArray(resolved)) feedItems = sanitizeFeedItems(resolved);
          break;
        }
        case "Gauge": {
          const g = sanitizeGauge({
            label: resolveBinding(comp.label, dm),
            valueText: resolveBinding(comp.valueText, dm),
            pct: resolveBinding(comp.pct, dm),
            accent: resolveBinding(comp.accent, dm),
          });
          if (g) gauge = g;
          break;
        }
        case "Sparkline": {
          const sp = sanitizeSparkline({
            label: resolveBinding(comp.label, dm),
            unit: resolveBinding(comp.unit, dm),
            points: resolveBinding(comp.points, dm),
            accent: resolveBinding(comp.accent, dm),
          });
          if (sp) sparkline = sp;
          break;
        }
      }
    }
  }

  return {
    rev: Math.max(1, Math.floor(rev)), surfaceId, layout,
    ...(activeTab !== undefined ? { activeTab } : {}),
    ...(theme ? { theme } : {}),
    title, badge, mood, accent: accent ?? moodToAccent(mood),
    headline, subtext, body, progress, tiles, buttons,
    ...(metrics.length > 0 ? { metrics } : {}),
    ...(widgets.length > 0 ? { widgets } : {}),
    ...(feedItems.length > 0 ? { feedItems } : {}),
    ...(gauge ? { gauge } : {}),
    ...(sparkline ? { sparkline } : {}),
  };
}
