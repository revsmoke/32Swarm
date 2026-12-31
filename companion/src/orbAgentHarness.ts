import {
  compileA2uiSurface, isA2uiTheme,
  type A2uiSurfaceInput, type A2uiTheme, type CydA2uiSurface, type CydTile,
} from "./a2uiCatalog.js";
import { buildA2uiPreset, type A2uiPresetId } from "./a2uiLibrary.js";
import type { CydActionEvent, CydChimeKind, CydSyncPayload } from "./cydAgentHarness.js";
import {
  CydDiagnosticsTracker, formatCydRebootLog, isCrashResetReason,
  type CydDiagnosticsSample, type CydDiagnosticsState,
} from "./cydDiagnostics.js";
import { CustomSurfaceStack } from "./cydInboxStack.js";
import { buildCommanderSurface } from "./cydSurfaceBuilder.js";
import type { CydTtsAudioEngine } from "./cydTtsAudio.js";
import {
  buildSwarmSummary, collectSwarmTiles, executeDetailAction,
  mutateCustomSurfaceWidget, parseThemeSelection, parseTogglePayload, type InspectedTarget,
} from "./cydWidgetActions.js";
import { normalizeMac, sanitizeAscii, type BoardRecord, type DaemonCommand } from "./protocol.js";
import type { QuestionManager } from "./questionManager.js";
import type { SwarmStore } from "./store.js";
import type { SwarmRosterService } from "./swarmRoster.js";

export type OrbView = "orb" | "swarm" | "card" | "watch" | "deck" | "detail";
export type OrbPowerState = "ACTIVE" | "WATCH" | "SLEEP";

export interface OrbBatteryState { pct: number; mv: number; charging: boolean; usb: boolean; }
export interface OrbSyncPayload extends CydSyncPayload { serverEpoch: number; brightness: number; orbView: OrbView; studioRev: number; }
export interface OrbCommanderStatus {
  online: boolean; mac: string; rssi: number; lastSeenMs: number; view: OrbView;
  theme: A2uiTheme; powerState: OrbPowerState; brightness: number; battery: OrbBatteryState;
  muted: boolean; voiceEnabled: boolean; chimesEnabled: boolean; chimeId: number; chime: CydChimeKind;
  audioId: number; audioLen: number; speakerGain: number; stackCount: number; stackIndex: number;
  studioRev: number;
  diagnostics: CydDiagnosticsState; tiles: CydTile[]; activeSurface: CydA2uiSurface;
  commentary: Array<{ text: string; timestampMs: number }>; lastAction: CydActionEvent | null;
}
export interface OrbHarnessDeps {
  store: SwarmStore; questions: QuestionManager; roster: SwarmRosterService;
  tts: CydTtsAudioEngine; dispatch: (cmd: DaemonCommand) => void;
  getStudioRev?: () => number; onStudioClear?: () => void;
  logger?: (line: string) => void; now?: () => number;
}
export interface OrbSyncQuery extends CydDiagnosticsSample {
  mac?: string; rssi?: number; view?: string; muted?: boolean;
  battPct?: number; battMv?: number; chg?: boolean; usb?: boolean; pwrState?: string; bright?: number;
}

const MAX_COMMENTARY = 12;
const ORB_OFFLINE_MS = 18000;
const INITIAL_PULSE = [18, 24, 22, 30, 26, 36, 32, 42, 38, 46, 40, 50, 44, 38, 46, 52];

export function isOrbView(val: unknown): val is OrbView {
  return val === "orb" || val === "swarm" || val === "card" || val === "watch" || val === "deck";
}

function normalizePowerState(raw: string | undefined, fallback: OrbPowerState): OrbPowerState {
  const up = (raw ?? "").trim().toUpperCase();
  if (up === "ACTIVE" || up === "WATCH" || up === "SLEEP") return up;
  if (up === "DIMWATCH") return "WATCH";
  if (up === "SCREENOFF") return "SLEEP";
  return fallback;
}

function clampBrightness(val: unknown, fallback: number): number {
  const n = typeof val === "number" ? val : Number.parseInt(String(val ?? ""), 10);
  return Number.isFinite(n) ? Math.max(25, Math.min(100, Math.round(n))) : fallback;
}

function clampOrbSpeakerGain(val: unknown, fallback: number): number {
  const n = typeof val === "number" ? val : Number.parseInt(String(val ?? ""), 10);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : fallback;
}

function deriveOrbView(surfaceId: string): OrbView {
  if (surfaceId === "orb_core") return "orb";
  if (surfaceId === "orb_swarm") return "swarm";
  if (surfaceId === "orb_watch") return "watch";
  if (surfaceId === "orb_deck") return "deck";
  return "card";
}

export class OrbAgentHarness {
  private readonly store: SwarmStore;
  private readonly questions: QuestionManager;
  private readonly roster: SwarmRosterService;
  private readonly tts: CydTtsAudioEngine;
  private readonly dispatch: (cmd: DaemonCommand) => void;
  private readonly getStudioRev: () => number;
  private readonly onStudioClear: (() => void) | undefined;
  private readonly logger: ((line: string) => void) | undefined;
  private readonly now: () => number;
  private readonly diagnostics = new CydDiagnosticsTracker();
  private readonly listeners = new Set<() => void>();
  private readonly unsubs: Array<() => void> = [];
  private readonly inbox = new CustomSurfaceStack<CydActionEvent>();
  private readonly activityPoints: number[] = [...INITIAL_PULSE];
  private readonly commentary: Array<{ text: string; timestampMs: number }> = [];

  private rev = 1;
  private orbMac = "";
  private orbRssi = 0;
  private orbLastSeenMs = 0;
  private view: OrbView = "orb";
  private theme: A2uiTheme = "console";
  private powerState: OrbPowerState = "ACTIVE";
  private brightness = 85;
  private brightnessUserSet = false;
  private battery: OrbBatteryState = { pct: 0, mv: 0, charging: false, usb: false };
  private inspectedTarget: InspectedTarget | null = null;
  private muted = false;
  private voiceEnabled = true;
  private chimesEnabled = true;
  private chimeId = 0;
  private chime: CydChimeKind = "none";
  private audioId = 0;
  private audioLen = 0;
  private speakerGain = 65;
  private lastAlertKey = "";
  private lastQuestionId = 0;
  private lastSurfaceKey = "";
  private lastAction: CydActionEvent | null = null;

  constructor(deps: OrbHarnessDeps) {
    this.store = deps.store;
    this.questions = deps.questions;
    this.roster = deps.roster;
    this.tts = deps.tts;
    this.dispatch = deps.dispatch;
    this.getStudioRev = deps.getStudioRev ?? (() => 0);
    this.onStudioClear = deps.onStudioClear;
    this.logger = deps.logger;
    this.now = deps.now ?? (() => Date.now());
    this.lastSurfaceKey = this.surfaceFingerprint(this.buildActiveSurface());
    this.unsubs.push(this.store.subscribe(() => this.onSwarmStateChanged()));
    this.unsubs.push(this.questions.subscribe(() => this.onSwarmStateChanged()));
    this.unsubs.push(this.roster.subscribe(() => this.syncSurfaceRevision()));
  }

  subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  private surfaceFingerprint(s: CydA2uiSurface): string { return JSON.stringify({ ...s, rev: 0 }); }
  private emit(): void { for (const cb of this.listeners) cb(); }
  private syncSurfaceRevision(): void {
    const key = this.surfaceFingerprint(this.buildActiveSurface());
    if (key !== this.lastSurfaceKey) { this.lastSurfaceKey = key; this.rev += 1; }
  }
  private bump(): void {
    this.rev += 1;
    this.lastSurfaceKey = this.surfaceFingerprint(this.buildActiveSurface());
    this.emit();
  }
  private isOrbOnline(): boolean { return this.orbLastSeenMs > 0 && this.now() - this.orbLastSeenMs <= ORB_OFFLINE_MS; }

  private addCommentary(text: string): void {
    const clean = sanitizeAscii(text.trim(), 96);
    if (!clean || this.commentary[0]?.text === clean) return;
    this.commentary.unshift({ text: clean, timestampMs: this.now() });
    if (this.commentary.length > MAX_COMMENTARY) this.commentary.length = MAX_COMMENTARY;
  }

  private findAlertBoard(): BoardRecord | undefined {
    const online = this.store.getBoards().filter((b) => b.online);
    return online.find((b) => b.mood === "error") ?? online.find((b) => b.mood === "needs_input");
  }

  private onSwarmStateChanged(): void {
    const online = this.store.getBoards().filter((b) => b.online);
    const busy = online.filter((b) => b.mood === "coding" || b.mood === "thinking").length;
    const alerts = online.filter((b) => b.mood === "error" || b.mood === "needs_input").length;
    this.activityPoints.push(Math.max(10, Math.min(100, 18 + online.length * 10 + busy * 14 + alerts * 18)));
    if (this.activityPoints.length > 16) this.activityPoints.shift();

    const activeQ = this.questions.getActiveQuestion();
    if (activeQ && activeQ.id !== this.lastQuestionId) {
      this.lastQuestionId = activeQ.id;
      this.addCommentary(`Question: ${activeQ.prompt}`);
      this.triggerChime("question");
    }
    const alertBoard = this.findAlertBoard();
    const alertKey = alertBoard ? `${alertBoard.mac}:${alertBoard.mood}:${alertBoard.subtext}` : "";
    if (alertBoard && alertKey !== this.lastAlertKey) {
      this.lastAlertKey = alertKey;
      const who = alertBoard.label || `Face #${alertBoard.slot}`;
      this.addCommentary(`${who}: ${alertBoard.mood === "error" ? "error" : "needs input"}`);
      this.triggerChime("alert");
    } else if (!alertBoard) {
      this.lastAlertKey = "";
    }
    this.syncSurfaceRevision();
  }

  summarizeSwarm(): string { return buildSwarmSummary(this.store, this.questions); }

  triggerChime(kind: CydChimeKind): void {
    if (!this.chimesEnabled || this.muted || kind === "none") return;
    this.chimeId += 1; this.chime = kind; this.bump();
  }

  async speak(text?: string, chime?: CydChimeKind): Promise<{ audioId: number; audioLen: number; text: string }> {
    const spoken = (text ?? "").trim() || this.summarizeSwarm();
    this.addCommentary(`Spoke: ${spoken}`);
    if (chime && chime !== "none") this.triggerChime(chime);
    const clip = await this.tts.synthesize(spoken);
    this.audioId = clip.id; this.audioLen = clip.pcm.length; this.bump();
    return { audioId: clip.id, audioLen: clip.pcm.length, text: clip.text };
  }

  getAudioClip(id: number): Buffer | undefined { return this.tts.getClip(id)?.pcm; }

  updateSettings(patch: {
    voiceEnabled?: boolean; chimesEnabled?: boolean; muted?: boolean;
    view?: OrbView; brightness?: number; speakerGain?: number; theme?: A2uiTheme;
  }): void {
    if (typeof patch.voiceEnabled === "boolean") this.voiceEnabled = patch.voiceEnabled;
    if (typeof patch.chimesEnabled === "boolean") this.chimesEnabled = patch.chimesEnabled;
    if (typeof patch.muted === "boolean") this.muted = patch.muted;
    if (isOrbView(patch.view)) { this.view = patch.view; this.inspectedTarget = null; }
    if (typeof patch.brightness === "number" && Number.isFinite(patch.brightness)) {
      this.brightness = clampBrightness(patch.brightness, this.brightness);
      this.brightnessUserSet = true;
    }
    if (typeof patch.speakerGain === "number" && Number.isFinite(patch.speakerGain)) {
      this.speakerGain = clampOrbSpeakerGain(patch.speakerGain, this.speakerGain);
    }
    if (isA2uiTheme(patch.theme)) this.theme = patch.theme;
    this.bump();
  }

  clearCustomSurface(resolvedAction: CydActionEvent | null = null, clearAll = false): void {
    if (clearAll ? this.inbox.clearAll(resolvedAction) : this.inbox.popActive(resolvedAction)) this.bump();
  }

  pushCustomSurface(input: A2uiSurfaceInput & { ttlMs?: number; chime?: CydChimeKind }): { surface: CydA2uiSurface; waitForAction: Promise<CydActionEvent | null> } {
    const ttlMs = typeof input.ttlMs === "number" && Number.isFinite(input.ttlMs) ? Math.max(3000, Math.min(300000, Math.floor(input.ttlMs))) : 45000;
    this.rev += 1;
    const surface = compileA2uiSurface({ theme: this.theme, ...input }, this.rev);
    const waitForAction = this.inbox.push(surface, ttlMs, this.now(), () => this.bump());
    this.addCommentary(`A2UI: ${surface.headline || surface.title}`);
    if (input.chime && input.chime !== "none") this.triggerChime(input.chime);
    this.lastSurfaceKey = this.surfaceFingerprint(this.buildActiveSurface());
    this.emit();
    return { surface, waitForAction };
  }

  pushPreset(presetId: A2uiPresetId, chime: CydChimeKind = "done"): { surface: CydA2uiSurface; waitForAction: Promise<CydActionEvent | null> } {
    const online = this.store.getBoards().filter((b) => b.online);
    return this.pushCustomSurface({
      ...buildA2uiPreset(presetId, {
        onlineCount: online.length,
        busyCount: online.filter((b) => b.mood === "coding" || b.mood === "thinking").length,
        alertCount: online.filter((b) => b.mood === "error" || b.mood === "needs_input").length,
        eventCount: this.store.getEvents().length,
        activityPoints: this.activityPoints,
      }),
      chime,
    });
  }

  buildActiveSurface(): CydA2uiSurface {
    const tiles = collectSwarmTiles(this.store);
    const onlineBoards = this.store.getBoards().filter((b) => b.online);
    const hasNonIdle = onlineBoards.some((b) => b.mood !== "idle") || this.store.getVirtualSessions().some((s) => s.mood !== "idle");
    const activeInbox = this.inbox.active(this.now());
    const activeQuestion = this.questions.getActiveQuestion();
    const alertBoard = this.findAlertBoard();
    const inspectedBoard = this.inspectedTarget?.kind === "board" ? this.store.getBoard(this.inspectedTarget.id) : undefined;
    const inspectedVirtual = this.inspectedTarget?.kind === "virtual"
      ? this.store.getVirtualSessions().find((s) => s.sessionId === this.inspectedTarget!.id)
      : undefined;

    if (activeQuestion || activeInbox || alertBoard || (this.view === "detail" && (inspectedBoard || inspectedVirtual))) {
      const s = buildCommanderSurface({
        rev: this.rev, nowMs: this.now(), cydMac: this.orbMac, view: this.view === "detail" ? "detail" : "face",
        theme: this.theme, muted: this.muted, voiceEnabled: this.voiceEnabled, chimesEnabled: this.chimesEnabled,
        demoRunning: false, speakerGain: this.speakerGain, tiles, onlineBoards, hasNonIdle, events: this.store.getEvents(),
        ...(inspectedBoard ? { inspectedBoard } : {}), ...(inspectedVirtual ? { inspectedVirtual } : {}),
        activeQuestion, activeStack: activeInbox ? { surface: activeInbox.entry.surface, index: activeInbox.index, count: activeInbox.count } : null,
        ...(alertBoard ? { alertBoard } : {}), summary: this.summarizeSwarm(),
      });
      return { ...s, theme: s.theme ?? this.theme };
    }

    if (this.view === "deck") {
      return compileA2uiSurface({
        surfaceId: "orb_deck", layout: "widgets", theme: this.theme, accent: "cyan",
        title: "ORB DECK", badge: `${this.brightness}%`, headline: "Orb Controls",
        subtext: this.battery.usb ? "USB Power" : `Battery ${this.battery.pct}%`,
        widgets: [
          { id: "brightness", kind: "slider", label: "Brightness", value: this.brightness, accent: "amber" },
          { id: "volume", kind: "slider", label: "Volume", value: this.speakerGain, accent: "cyan" },
          { id: "theme", kind: "segmented", label: "Theme", value: ["console", "amber", "phosphor", "daylight"].indexOf(this.theme), options: ["Cnsl", "Ambr", "Phos", "Day"], accent: "emerald" },
          { id: "chimes", kind: "toggle", label: "Chimes", value: this.chimesEnabled ? 1 : 0, accent: "cyan" },
        ],
        buttons: [
          { id: "view:orb", label: "Orb", style: "secondary" },
          { id: "speak", label: "Brief Me", style: "primary" },
          { id: "mute", label: this.muted ? "Unmute" : "Mute", style: this.muted ? "danger" : "ghost" },
        ],
      }, this.rev);
    }

    if (this.view === "watch") {
      return compileA2uiSurface({
        surfaceId: "orb_watch", layout: "face", theme: this.theme, accent: "cyan",
        title: "SWARM ORB", badge: "WATCH", mood: "idle",
        headline: `${onlineBoards.length} Live`,
        subtext: this.battery.usb ? "USB Powered" : `${this.battery.pct}% LiPo`,
        tiles,
        buttons: [
          { id: "view:orb", label: "Orb", style: "primary" },
          { id: "speak", label: "Brief Me", style: "secondary" },
        ],
      }, this.rev);
    }

    const base = buildCommanderSurface({
      rev: this.rev, nowMs: this.now(), cydMac: this.orbMac,
      view: this.view === "swarm" ? "overview" : "face",
      theme: this.theme, muted: this.muted, voiceEnabled: this.voiceEnabled, chimesEnabled: this.chimesEnabled,
      demoRunning: false, speakerGain: this.speakerGain, tiles, onlineBoards, hasNonIdle, events: this.store.getEvents(),
      activeQuestion: null, activeStack: null, summary: this.summarizeSwarm(),
      ...(this.commentary[0]?.text ? { latestCommentary: this.commentary[0].text } : {}),
    });
    return {
      ...base,
      surfaceId: this.view === "swarm" ? "orb_swarm" : "orb_core",
      title: "SWARM ORB",
      tiles,
      theme: base.theme ?? this.theme,
      buttons: this.view === "swarm"
        ? [{ id: "view:orb", label: "Orb", style: "secondary" }, { id: "speak", label: "Brief Me", style: "primary" }]
        : [{ id: "speak", label: "Brief Me", style: "primary" }, { id: "mute", label: this.muted ? "Unmute" : "Mute", style: this.muted ? "danger" : "secondary" }],
    };
  }

  buildSyncPayload(query: OrbSyncQuery): OrbSyncPayload {
    const norm = normalizeMac(query.mac);
    if (norm) this.orbMac = norm;
    if (typeof query.rssi === "number" && Number.isFinite(query.rssi)) this.orbRssi = Math.round(query.rssi);
    if (typeof query.battPct === "number" && Number.isFinite(query.battPct)) {
      this.battery.pct = Math.max(0, Math.min(100, Math.round(query.battPct)));
    }
    if (typeof query.battMv === "number" && Number.isFinite(query.battMv)) {
      this.battery.mv = Math.max(0, Math.round(query.battMv));
    }
    if (typeof query.chg === "boolean") this.battery.charging = query.chg;
    if (typeof query.usb === "boolean") this.battery.usb = query.usb;
    if (query.pwrState) this.powerState = normalizePowerState(query.pwrState, this.powerState);
    if (!this.brightnessUserSet && typeof query.bright === "number" && Number.isFinite(query.bright) && query.bright >= 25) {
      this.brightness = clampBrightness(query.bright, this.brightness);
    }
    const nowMs = this.now();
    this.orbLastSeenMs = nowMs;
    const reboot = this.diagnostics.update(query, nowMs);
    if (reboot) {
      this.logger?.(formatCydRebootLog(reboot, "orb"));
      this.store.recordActivityEvent({
        kind: "agent", mac: this.orbMac || "ORB", slot: 0, label: "ORB",
        mood: isCrashResetReason(reboot.resetReason) ? "error" : "needs_input",
        subtext: `Reboot: ${reboot.resetReason} (${reboot.prevUptimeSec}s)`,
      });
      this.addCommentary(`ORB rebooted (${reboot.resetReason}) after ${reboot.prevUptimeSec}s.`);
    }
    const surface = this.buildActiveSurface();
    return {
      ok: true, ...surface, theme: surface.theme ?? this.theme,
      chimeId: this.chimeId, chime: this.chime, audioId: this.audioId, audioLen: this.audioLen,
      muted: this.muted, speakerGain: this.speakerGain, calibrateSeq: 0,
      serverEpoch: Math.floor(nowMs / 1000), brightness: this.brightness, orbView: deriveOrbView(surface.surfaceId),
      studioRev: this.getStudioRev(),
    };
  }

  async handleAction(input: {
    mac?: string; surfaceId: string; actionId: string; payload?: Record<string, unknown>;
  }): Promise<{ ok: true; action: CydActionEvent; sync: OrbSyncPayload }> {
    const normMac = normalizeMac(input.mac) ?? (this.orbMac || "HUD");
    if (normMac !== "HUD") { this.orbMac = normMac; this.orbLastSeenMs = this.now(); }
    const event: CydActionEvent = {
      mac: normMac, surfaceId: sanitizeAscii(input.surfaceId || "unknown", 24),
      actionId: sanitizeAscii(input.actionId || "", 24),
      ...(input.payload ? { payload: input.payload } : {}), timestampMs: this.now(),
    };
    this.lastAction = event;

    const activeInbox = this.inbox.active(this.now());
    const activeQ = this.questions.getActiveQuestion();
    if (event.actionId === "studio:clear") {
      this.onStudioClear?.(); this.bump();
    } else if (activeQ && (event.surfaceId === "swarm_question" || event.actionId.startsWith("opt:") || event.actionId === "cancel")) {
      if (event.actionId === "cancel") {
        this.questions.resolveQuestion(activeQ.id, { cancelled: true, via: "wifi", answeredBy: "Swarm Orb" }, this.store, this.dispatch);
      } else if (event.actionId.startsWith("opt:")) {
        const idx = Number.parseInt(event.actionId.slice(4), 10) || 0;
        this.questions.resolveQuestion(activeQ.id, { index: idx, cancelled: false, via: "wifi", answeredBy: "Swarm Orb" }, this.store, this.dispatch);
      }
      this.triggerChime("ack");
    } else if (event.actionId === "stack:prev" || event.actionId === "stack:next") {
      if (this.inbox.cycle(event.actionId === "stack:prev" ? -1 : 1)) { this.triggerChime("ack"); this.bump(); }
    } else if (activeInbox && activeInbox.entry.surface.surfaceId === event.surfaceId) {
      if (event.actionId.startsWith("widget:")) {
        const mutated = mutateCustomSurfaceWidget(activeInbox.entry.surface, event.actionId.slice(7), event.payload);
        if (mutated) { this.addCommentary(`Orb set ${mutated.label} -> ${mutated.value}`); this.triggerChime("ack"); this.bump(); }
      } else if (event.actionId === "speak") {
        if (!this.muted && this.voiceEnabled) await this.speak(this.summarizeSwarm(), "chime").catch(() => {});
      } else {
        this.addCommentary(`Orb tapped "${event.actionId}" on ${event.surfaceId}`);
        this.clearCustomSurface(event, false);
        this.triggerChime("ack");
      }
    } else if (event.actionId === "view:next") {
      const cycle: OrbView[] = ["orb", "swarm", "watch", "deck"];
      const idx = cycle.indexOf(this.view);
      this.view = cycle[(idx + 1) % cycle.length]!;
      this.inspectedTarget = null; this.bump();
    } else if (event.actionId === "view" || event.actionId.startsWith("view:") || event.actionId.startsWith("tab:")) {
      const next = event.actionId === "view"
        ? String(event.payload?.text ?? event.payload?.value ?? "").trim().toLowerCase()
        : event.actionId.slice(event.actionId.indexOf(":") + 1);
      if (isOrbView(next)) { this.view = next; this.inspectedTarget = null; this.bump(); }
    } else if (event.actionId.startsWith("tile:")) {
      const idx = Number.parseInt(event.actionId.slice(5), 10);
      const tile = Number.isInteger(idx) && idx >= 0 ? collectSwarmTiles(this.store)[idx] : undefined;
      if (tile?.id) {
        this.inspectedTarget = { kind: tile.slot > 0 ? "board" : "virtual", id: tile.id };
        this.view = "detail"; this.bump();
      }
    } else if (event.actionId === "detail_identify" || event.actionId === "detail_thinking" || event.actionId === "detail_idle") {
      if (executeDetailAction(event.actionId, this.inspectedTarget, this.store, this.dispatch)) this.triggerChime("ack");
    } else if (event.actionId === "face" || event.actionId === "overview") {
      this.view = event.actionId === "overview" ? "swarm" : "orb"; this.inspectedTarget = null; this.bump();
    } else if (event.actionId === "brightness" || event.actionId === "widget:brightness") {
      this.brightness = clampBrightness(event.payload?.value ?? event.payload?.text, this.brightness);
      this.brightnessUserSet = true; this.bump();
    } else if (event.actionId === "theme" || event.actionId === "widget:theme") {
      this.theme = parseThemeSelection(event.payload?.text ?? event.payload?.value, this.theme);
      this.triggerChime("ack"); this.bump();
    } else if (event.actionId.startsWith("widget:")) {
      const wid = event.actionId.slice(7);
      if (wid === "volume" || wid === "speakerGain") { this.speakerGain = clampOrbSpeakerGain(event.payload?.text ?? event.payload?.value, this.speakerGain); this.triggerChime("ack"); this.bump(); }
      else if (wid === "chimes") { this.chimesEnabled = parseTogglePayload(this.chimesEnabled, event.payload); this.bump(); }
      else if (wid === "voice") { this.voiceEnabled = parseTogglePayload(this.voiceEnabled, event.payload); this.bump(); }
    } else if (event.actionId === "ack_alert") {
      for (const b of this.store.getBoards()) {
        if (b.mood === "needs_input" || b.mood === "error") {
          const u = this.store.setBoardState(b.mac, { mood: "idle" });
          if (u) this.dispatch(u.command);
        }
      }
      this.addCommentary("Alert acknowledged from Swarm Orb."); this.triggerChime("ack");
    } else if (event.actionId === "speak") {
      if (!this.muted && this.voiceEnabled) await this.speak(this.summarizeSwarm(), "chime").catch(() => {});
    } else if (event.actionId === "chime") {
      const kind = typeof event.payload?.text === "string" && event.payload.text.trim()
        ? (event.payload.text.trim() as CydChimeKind)
        : "done";
      this.triggerChime(kind);
    } else if (event.actionId === "mute") { this.muted = !this.muted; this.bump(); }

    return { ok: true, action: event, sync: this.buildSyncPayload({ mac: normMac === "HUD" ? undefined : normMac }) };
  }

  getStatus(): OrbCommanderStatus {
    const activeSurface = this.buildActiveSurface();
    return {
      online: this.isOrbOnline(), mac: this.orbMac, rssi: this.orbRssi, lastSeenMs: this.orbLastSeenMs,
      view: this.view, theme: this.theme, powerState: this.powerState, brightness: this.brightness,
      battery: { ...this.battery }, muted: this.muted, voiceEnabled: this.voiceEnabled,
      chimesEnabled: this.chimesEnabled, chimeId: this.chimeId, chime: this.chime,
      audioId: this.audioId, audioLen: this.audioLen, speakerGain: this.speakerGain,
      stackCount: this.inbox.count(), stackIndex: this.inbox.index(), studioRev: this.getStudioRev(),
      diagnostics: this.diagnostics.snapshot(), tiles: collectSwarmTiles(this.store),
      activeSurface, commentary: [...this.commentary],
      lastAction: this.lastAction ? { ...this.lastAction } : null,
    };
  }

  dispose(): void {
    this.clearCustomSurface(null, true);
    for (const u of this.unsubs) u();
    this.unsubs.length = 0;
    this.listeners.clear();
  }
}
