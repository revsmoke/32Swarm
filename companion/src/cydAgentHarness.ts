import {
  compileA2uiSurface, isA2uiTheme,
  type A2uiSurfaceInput, type A2uiTheme, type CydA2uiSurface, type CydTile,
} from "./a2uiCatalog.js";
import { buildA2uiPreset, type A2uiPresetId } from "./a2uiLibrary.js";
import {
  CydDiagnosticsTracker, formatCydRebootLog, isCrashResetReason,
  type CydDiagnosticsSample, type CydDiagnosticsState,
} from "./cydDiagnostics.js";
import { CustomSurfaceStack } from "./cydInboxStack.js";
import { buildCommanderSurface, type CydView } from "./cydSurfaceBuilder.js";
import type { CydTtsAudioEngine } from "./cydTtsAudio.js";
import {
  buildSwarmSummary, clampSpeakerGain, collectSwarmTiles, executeDetailAction,
  mutateCustomSurfaceWidget, parseThemeSelection, parseTogglePayload, type InspectedTarget,
} from "./cydWidgetActions.js";
import { normalizeMac, sanitizeAscii, type BoardRecord, type DaemonCommand } from "./protocol.js";
import type { QuestionManager } from "./questionManager.js";
import type { SwarmStore } from "./store.js";
import type { SwarmRosterService } from "./swarmRoster.js";

export type CydChimeKind = "none" | "alert" | "done" | "question" | "ack" | "chime" | "identify";

export interface CydActionEvent {
  mac: string;
  surfaceId: string;
  actionId: string;
  payload?: Record<string, unknown>;
  timestampMs: number;
}

export interface CydSyncPayload extends CydA2uiSurface {
  ok: true; chimeId: number; chime: CydChimeKind; audioId: number; audioLen: number;
  muted: boolean; speakerGain: number; calibrateSeq: number; theme: A2uiTheme;
}

export interface CydCommanderStatus {
  online: boolean; mac: string; rssi: number; lastSeenMs: number; view: CydView;
  theme: A2uiTheme; muted: boolean; voiceEnabled: boolean; chimesEnabled: boolean;
  chimeId: number; chime: CydChimeKind; audioId: number; audioLen: number;
  speakerGain: number; calibrateSeq: number; stackCount: number; stackIndex: number;
  diagnostics: CydDiagnosticsState;
  activeSurface: CydA2uiSurface;
  commentary: Array<{ text: string; timestampMs: number }>;
  lastAction: CydActionEvent | null;
}

export interface CydHarnessDeps {
  store: SwarmStore; questions: QuestionManager; roster: SwarmRosterService;
  tts: CydTtsAudioEngine; dispatch: (cmd: DaemonCommand) => void;
  isDemoRunning?: () => boolean; setDemoRunning?: (running: boolean) => void;
  logger?: (line: string) => void; now?: () => number;
}

const MAX_COMMENTARY = 12;
const CYD_OFFLINE_MS = 12000;
const INITIAL_PULSE = [16, 22, 18, 28, 24, 34, 29, 40, 36, 44, 38, 48, 42, 36, 44, 50];

export class CydAgentHarness {
  private readonly store: SwarmStore;
  private readonly questions: QuestionManager;
  private readonly roster: SwarmRosterService;
  private readonly tts: CydTtsAudioEngine;
  private readonly dispatch: (cmd: DaemonCommand) => void;
  private readonly isDemoRunning: () => boolean;
  private readonly setDemoRunning: (running: boolean) => void;
  private readonly logger: ((line: string) => void) | undefined;
  private readonly now: () => number;
  private readonly diagnostics = new CydDiagnosticsTracker();
  private readonly listeners = new Set<() => void>();
  private readonly unsubs: Array<() => void> = [];

  private rev = 1;
  private cydMac = "";
  private cydRssi = 0;
  private cydLastSeenMs = 0;
  private view: CydView = "face";
  private theme: A2uiTheme = "console";
  private inspectedTarget: InspectedTarget | null = null;
  private muted = false;
  private voiceEnabled = true;
  private chimesEnabled = true;
  private chimeId = 0;
  private chime: CydChimeKind = "none";
  private audioId = 0;
  private audioLen = 0;
  private speakerGain = 55;
  private calibrateSeq = 0;
  private lastAlertKey = "";
  private lastIdentifyKey = "";
  private dismissedIdentifyKey = "";
  private lastSurfaceKey = "";
  private identifyTimer: ReturnType<typeof setTimeout> | null = null;
  private lastQuestionId = 0;
  private readonly inbox = new CustomSurfaceStack<CydActionEvent>();
  private readonly activityPoints: number[] = [...INITIAL_PULSE];
  private lastAction: CydActionEvent | null = null;
  private readonly commentary: Array<{ text: string; timestampMs: number }> = [];

  constructor(deps: CydHarnessDeps) {
    this.store = deps.store;
    this.questions = deps.questions;
    this.roster = deps.roster;
    this.tts = deps.tts;
    this.dispatch = deps.dispatch;
    this.isDemoRunning = deps.isDemoRunning ?? (() => false);
    this.setDemoRunning = deps.setDemoRunning ?? (() => {});
    this.logger = deps.logger;
    this.now = deps.now ?? (() => Date.now());
    this.lastSurfaceKey = this.surfaceFingerprint(this.buildActiveSurface());

    this.unsubs.push(this.store.subscribe(() => this.onSwarmStateChanged()));
    this.unsubs.push(this.questions.subscribe(() => this.onSwarmStateChanged()));
    this.unsubs.push(this.roster.subscribe(() => this.syncSurfaceRevision()));
  }

  subscribe(listener: () => void): () => void { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  private surfaceFingerprint(s: CydA2uiSurface): string { return JSON.stringify({ ...s, rev: 0 }); }
  private syncSurfaceRevision(): void {
    const key = this.surfaceFingerprint(this.buildActiveSurface());
    if (key !== this.lastSurfaceKey) { this.lastSurfaceKey = key; this.rev += 1; }
  }
  private emit(): void { for (const cb of this.listeners) cb(); }
  private bump(): void { this.rev += 1; this.lastSurfaceKey = this.surfaceFingerprint(this.buildActiveSurface()); this.emit(); }
  private isCydOnline(): boolean { return this.cydLastSeenMs > 0 && this.now() - this.cydLastSeenMs <= CYD_OFFLINE_MS; }

  private addCommentary(text: string): void {
    const clean = sanitizeAscii(text.trim(), 96);
    if (!clean || this.commentary[0]?.text === clean) return;
    this.commentary.unshift({ text: clean, timestampMs: this.now() });
    if (this.commentary.length > MAX_COMMENTARY) this.commentary.length = MAX_COMMENTARY;
  }

  private findIdentifiedCydBoard(): BoardRecord | undefined {
    const b = this.cydMac ? this.store.getBoard(this.cydMac) : undefined;
    return b && b.online && b.identifyUntilMs && b.identifyUntilMs > this.now() ? b : undefined;
  }

  private clearIdentifyTimer(): void {
    if (this.identifyTimer) { clearTimeout(this.identifyTimer); this.identifyTimer = null; }
  }

  private recordPulseSample(): void {
    const online = this.store.getBoards().filter((b) => b.online);
    const busy = online.filter((b) => b.mood === "coding" || b.mood === "thinking").length;
    const alerts = online.filter((b) => b.mood === "error" || b.mood === "needs_input").length;
    this.activityPoints.push(Math.max(10, Math.min(100, 18 + online.length * 10 + busy * 14 + alerts * 18)));
    if (this.activityPoints.length > 16) this.activityPoints.shift();
  }

  private onSwarmStateChanged(): void {
    this.recordPulseSample();
    const idBoard = this.findIdentifiedCydBoard();
    const idKey = idBoard ? `${this.cydMac}:${idBoard.identifyUntilMs}` : "";
    if (idBoard && idKey !== this.dismissedIdentifyKey) {
      if (idKey !== this.lastIdentifyKey) {
        this.lastIdentifyKey = idKey;
        this.addCommentary(`Identify CYD ${idBoard.mac.slice(-5)}`);
        this.triggerChime("identify");
      }
      this.clearIdentifyTimer();
      this.identifyTimer = setTimeout(() => {
        this.identifyTimer = null;
        this.lastIdentifyKey = "";
        this.bump();
      }, Math.max(50, idBoard.identifyUntilMs! - this.now() + 20));
      this.identifyTimer.unref?.();
    } else if (!idBoard) {
      this.lastIdentifyKey = "";
      this.dismissedIdentifyKey = "";
      this.clearIdentifyTimer();
    }

    const activeQ = this.questions.getActiveQuestion();
    if (activeQ && activeQ.id !== this.lastQuestionId) {
      this.lastQuestionId = activeQ.id;
      this.addCommentary(`Question: ${activeQ.prompt} (${activeQ.options.join(" / ")})`);
      this.triggerChime("question");
      if (this.isCydOnline() && this.voiceEnabled && !this.muted) {
        void this.speak(`Question: ${activeQ.prompt}`).catch(() => {});
      }
    }

    const alertBoard = this.findAlertBoard();
    const alertKey = alertBoard ? `${alertBoard.mac}:${alertBoard.mood}:${alertBoard.subtext}` : "";
    if (alertBoard && alertKey !== this.lastAlertKey) {
      this.lastAlertKey = alertKey;
      const who = alertBoard.label || `Face #${alertBoard.slot}`;
      const msg = alertBoard.mood === "error"
        ? `${who} hit an error${alertBoard.subtext ? `: ${alertBoard.subtext}` : ""}.`
        : `${who} needs your input${alertBoard.subtext ? `: ${alertBoard.subtext}` : ""}.`;
      this.addCommentary(msg);
      this.triggerChime("alert");
      if (this.isCydOnline() && this.voiceEnabled && !this.muted) {
        void this.speak(msg).catch(() => {});
      }
    } else if (!alertBoard) {
      this.lastAlertKey = "";
    }
    this.syncSurfaceRevision();
  }

  private findAlertBoard(): BoardRecord | undefined {
    const boards = this.store.getBoards().filter((b) => b.online);
    return boards.find((b) => b.mood === "error") ?? boards.find((b) => b.mood === "needs_input");
  }
  private collectTiles(): CydTile[] { return collectSwarmTiles(this.store); }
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
    view?: CydView; speakerGain?: number; theme?: A2uiTheme;
  }): void {
    if (typeof patch.voiceEnabled === "boolean") this.voiceEnabled = patch.voiceEnabled;
    if (typeof patch.chimesEnabled === "boolean") this.chimesEnabled = patch.chimesEnabled;
    if (typeof patch.muted === "boolean") this.muted = patch.muted;
    if (patch.view === "face" || patch.view === "overview" || patch.view === "feed" || patch.view === "widgets") {
      this.view = patch.view; this.inspectedTarget = null;
    }
    if (typeof patch.speakerGain === "number" && Number.isFinite(patch.speakerGain)) this.speakerGain = clampSpeakerGain(patch.speakerGain, this.speakerGain);
    if (isA2uiTheme(patch.theme)) this.theme = patch.theme;
    this.bump();
  }

  clearCustomSurface(resolvedAction: CydActionEvent | null = null, clearAll = false): void {
    if (clearAll ? this.inbox.clearAll(resolvedAction) : this.inbox.popActive(resolvedAction)) this.bump();
  }

  pushCustomSurface(input: A2uiSurfaceInput & { ttlMs?: number; chime?: CydChimeKind }): { surface: CydA2uiSurface; waitForAction: Promise<CydActionEvent | null> } {
    const ttlMs = typeof input.ttlMs === "number" && Number.isFinite(input.ttlMs) ? Math.max(3000, Math.min(300000, Math.floor(input.ttlMs))) : 45000;
    this.rev += 1;
    const surface = compileA2uiSurface(input, this.rev);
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

  requestTouchCalibration(): number {
    this.calibrateSeq += 1;
    this.addCommentary("Touch calibration requested on CYD.");
    this.bump();
    return this.calibrateSeq;
  }

  buildActiveSurface(): CydA2uiSurface {
    const tiles = this.collectTiles();
    const onlineBoards = this.store.getBoards().filter((b) => b.online);
    const hasNonIdle =
      onlineBoards.some((b) => b.mood !== "idle") ||
      this.store.getVirtualSessions().some((s) => s.mood !== "idle");
    const rawIdBoard = this.findIdentifiedCydBoard();
    const identifiedBoard =
      rawIdBoard && `${this.cydMac}:${rawIdBoard.identifyUntilMs}` !== this.dismissedIdentifyKey
        ? rawIdBoard
        : undefined;
    const inspectedBoard =
      this.inspectedTarget?.kind === "board" ? this.store.getBoard(this.inspectedTarget.id) : undefined;
    const inspectedVirtual =
      this.inspectedTarget?.kind === "virtual"
        ? this.store.getVirtualSessions().find((s) => s.sessionId === this.inspectedTarget!.id)
        : undefined;
    const activeInbox = this.inbox.active(this.now());
    return buildCommanderSurface({
      rev: this.rev, nowMs: this.now(), cydMac: this.cydMac, view: this.view, theme: this.theme,
      muted: this.muted, voiceEnabled: this.voiceEnabled, chimesEnabled: this.chimesEnabled,
      demoRunning: this.isDemoRunning(), speakerGain: this.speakerGain,
      tiles, onlineBoards, hasNonIdle, events: this.store.getEvents(),
      ...(inspectedBoard ? { inspectedBoard } : {}),
      ...(inspectedVirtual ? { inspectedVirtual } : {}),
      ...(identifiedBoard ? { identifiedBoard } : {}),
      activeQuestion: this.questions.getActiveQuestion(),
      activeStack: activeInbox ? { surface: activeInbox.entry.surface, index: activeInbox.index, count: activeInbox.count } : null,
      ...(this.findAlertBoard() ? { alertBoard: this.findAlertBoard() } : {}),
      summary: this.summarizeSwarm(),
      ...(this.commentary[0]?.text ? { latestCommentary: this.commentary[0].text } : {}),
    });
  }

  buildSyncPayload(query: { mac?: string; rssi?: number; view?: string; muted?: boolean } & CydDiagnosticsSample): CydSyncPayload {
    const norm = normalizeMac(query.mac);
    if (norm) this.cydMac = norm;
    if (typeof query.rssi === "number" && Number.isFinite(query.rssi)) this.cydRssi = Math.round(query.rssi);
    const nowMs = this.now();
    this.cydLastSeenMs = nowMs;
    const reboot = this.diagnostics.update(query, nowMs);
    if (reboot) {
      this.logger?.(formatCydRebootLog(reboot));
      this.store.recordActivityEvent({
        kind: "agent", mac: this.cydMac || "CYD", slot: 0, label: "CYD",
        mood: isCrashResetReason(reboot.resetReason) ? "error" : "needs_input",
        subtext: `Reboot: ${reboot.resetReason} (${reboot.prevUptimeSec}s)`,
      });
      this.addCommentary(`CYD rebooted (${reboot.resetReason}) after ${reboot.prevUptimeSec}s.`);
    }
    const surface = this.buildActiveSurface();
    return {
      ok: true, ...surface, theme: surface.theme ?? this.theme,
      chimeId: this.chimeId, chime: this.chime, audioId: this.audioId, audioLen: this.audioLen,
      muted: this.muted, speakerGain: this.speakerGain, calibrateSeq: this.calibrateSeq,
    };
  }

  async handleAction(input: {
    mac?: string;
    surfaceId: string;
    actionId: string;
    payload?: Record<string, unknown>;
  }): Promise<{ ok: true; action: CydActionEvent; sync: CydSyncPayload; handled?: boolean; message?: string }> {
    const normMac = normalizeMac(input.mac) ?? (this.cydMac || "HUD");
    if (normMac !== "HUD") {
      this.cydMac = normMac;
      this.cydLastSeenMs = this.now();
    }
    const event: CydActionEvent = {
      mac: normMac,
      surfaceId: sanitizeAscii(input.surfaceId || "unknown", 24),
      actionId: sanitizeAscii(input.actionId || "", 24),
      ...(input.payload ? { payload: input.payload } : {}),
      timestampMs: this.now(),
    };
    this.lastAction = event;

    if (event.surfaceId === "swarm_identify" && event.actionId === "dismiss") {
      const idBoard = this.findIdentifiedCydBoard();
      if (idBoard) this.dismissedIdentifyKey = `${this.cydMac}:${idBoard.identifyUntilMs}`;
      this.clearIdentifyTimer();
      this.triggerChime("ack");
      this.bump();
      return { ok: true, handled: true, message: "Identify dismissed", action: event, sync: this.buildSyncPayload({ mac: normMac === "HUD" ? undefined : normMac }) };
    }

    const activeInbox = this.inbox.active(this.now());
    const activeQ = this.questions.getActiveQuestion();
    if (activeQ && (event.surfaceId === "swarm_question" || event.actionId.startsWith("opt:") || event.actionId === "cancel")) {
      if (event.actionId === "cancel") {
        this.questions.resolveQuestion(activeQ.id, { cancelled: true, via: "wifi", answeredBy: "CYD Commander" }, this.store, this.dispatch);
      } else if (event.actionId.startsWith("opt:")) {
        const idx = Number.parseInt(event.actionId.slice(4), 10) || 0;
        this.questions.resolveQuestion(activeQ.id, { index: idx, cancelled: false, via: "wifi", answeredBy: "CYD Commander" }, this.store, this.dispatch);
      }
      this.triggerChime("ack");
    } else if (event.actionId === "stack:prev" || event.actionId === "stack:next") {
      if (this.inbox.cycle(event.actionId === "stack:prev" ? -1 : 1)) {
        this.triggerChime("ack");
        this.bump();
      }
    } else if (activeInbox && activeInbox.entry.surface.surfaceId === event.surfaceId) {
      if (event.actionId.startsWith("widget:")) {
        const mutated = mutateCustomSurfaceWidget(activeInbox.entry.surface, event.actionId.slice(7), event.payload);
        if (mutated) {
          this.addCommentary(`CYD set ${mutated.label} -> ${mutated.value}`);
          this.triggerChime("ack");
          this.bump();
        }
      } else if (event.actionId === "refresh" && event.surfaceId === "preset_telemetry") {
        this.pushPreset("swarm_telemetry", "ack");
      } else if (event.actionId === "speak") {
        if (!this.muted && this.voiceEnabled) await this.speak(this.summarizeSwarm(), "chime").catch(() => {});
      } else {
        this.addCommentary(`CYD tapped "${event.actionId}" on ${event.surfaceId}`);
        this.clearCustomSurface(event, false);
        this.triggerChime("ack");
      }
    } else if (event.actionId.startsWith("tab:")) {
      const next = event.actionId.slice(4);
      if (next === "face" || next === "overview" || next === "feed" || next === "widgets") {
        this.view = next; this.inspectedTarget = null; this.bump();
      }
    } else if (event.actionId.startsWith("tile:")) {
      const idx = Number.parseInt(event.actionId.slice(5), 10);
      const tile = Number.isInteger(idx) && idx >= 0 ? this.collectTiles()[idx] : undefined;
      if (tile?.id) {
        this.inspectedTarget = { kind: tile.slot > 0 ? "board" : "virtual", id: tile.id };
        this.view = "detail"; this.bump();
      }
    } else if (event.actionId === "detail_identify" || event.actionId === "detail_thinking" || event.actionId === "detail_idle") {
      if (executeDetailAction(event.actionId, this.inspectedTarget, this.store, this.dispatch)) {
        this.triggerChime("ack");
      }
    } else if (event.actionId.startsWith("widget:")) {
      const wid = event.actionId.slice(7);
      if (wid === "voice") { this.voiceEnabled = parseTogglePayload(this.voiceEnabled, event.payload); this.triggerChime("ack"); this.bump(); }
      else if (wid === "chimes") { this.chimesEnabled = parseTogglePayload(this.chimesEnabled, event.payload); this.bump(); }
      else if (wid === "demo") { this.setDemoRunning(parseTogglePayload(this.isDemoRunning(), event.payload)); this.triggerChime("ack"); this.bump(); }
      else if (wid === "volume") {
        this.speakerGain = clampSpeakerGain(event.payload?.text ?? event.payload?.value, this.speakerGain);
        this.triggerChime("ack"); this.bump();
      } else if (wid === "theme") {
        this.theme = parseThemeSelection(event.payload?.text ?? event.payload?.value, this.theme);
        this.triggerChime("ack"); this.bump();
      }
    } else if (event.actionId === "ack_alert") {
      for (const b of this.store.getBoards()) {
        if (b.mood === "needs_input" || b.mood === "error") {
          const updated = this.store.setBoardState(b.mac, { mood: "idle" });
          if (updated) this.dispatch(updated.command);
        }
      }
      this.addCommentary("Alert acknowledged from CYD Commander.");
      this.triggerChime("ack");
    } else if (event.actionId === "overview") {
      if (this.collectTiles().length > 0) { this.view = "overview"; this.inspectedTarget = null; this.bump(); }
    } else if (event.actionId === "face") { this.view = "face"; this.inspectedTarget = null; this.bump(); }
    else if (event.actionId === "all_idle") {
      const hasNonIdle =
        this.store.getBoards().some((b) => b.online && b.mood !== "idle") ||
        this.store.getVirtualSessions().some((s) => s.mood !== "idle");
      if (hasNonIdle) {
        this.dispatch(this.store.clearAllBoards());
        this.addCommentary("Reset all boards to idle from CYD.");
        this.triggerChime("done");
      }
    } else if (event.actionId === "speak") {
      if (!this.muted && this.voiceEnabled) {
        await this.speak(this.summarizeSwarm(), "chime").catch(() => {});
      }
    } else if (event.actionId === "mute") { this.muted = !this.muted; this.bump(); }

    return { ok: true, action: event, sync: this.buildSyncPayload({ mac: normMac === "HUD" ? undefined : normMac }) };
  }

  getStatus(): CydCommanderStatus {
    const activeSurface = this.buildActiveSurface();
    return {
      online: this.isCydOnline(), mac: this.cydMac, rssi: this.cydRssi, lastSeenMs: this.cydLastSeenMs,
      view: this.view, theme: this.theme, muted: this.muted, voiceEnabled: this.voiceEnabled,
      chimesEnabled: this.chimesEnabled, chimeId: this.chimeId, chime: this.chime,
      audioId: this.audioId, audioLen: this.audioLen, speakerGain: this.speakerGain,
      calibrateSeq: this.calibrateSeq, stackCount: this.inbox.count(), stackIndex: this.inbox.index(),
      diagnostics: this.diagnostics.snapshot(), activeSurface, commentary: [...this.commentary],
      lastAction: this.lastAction ? { ...this.lastAction } : null,
    };
  }

  dispose(): void {
    this.clearIdentifyTimer();
    this.clearCustomSurface(null, true);
    for (const unsub of this.unsubs) unsub();
    this.unsubs.length = 0;
    this.listeners.clear();
  }
}
