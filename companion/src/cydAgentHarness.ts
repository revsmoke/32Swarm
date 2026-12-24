import {
  compileA2uiSurface,
  moodToAccent,
  type A2uiSurfaceInput,
  type CydA2uiSurface,
  type CydButton,
  type CydTile,
} from "./a2uiCatalog.js";
import type { CydTtsAudioEngine } from "./cydTtsAudio.js";
import { normalizeMac, sanitizeAscii, type BoardRecord, type DaemonCommand, type SwarmMood } from "./protocol.js";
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
  ok: true;
  chimeId: number;
  chime: CydChimeKind;
  audioId: number;
  audioLen: number;
  muted: boolean;
}

export interface CydCommanderStatus {
  online: boolean;
  mac: string;
  rssi: number;
  lastSeenMs: number;
  view: "face" | "overview";
  muted: boolean;
  voiceEnabled: boolean;
  chimesEnabled: boolean;
  chimeId: number;
  chime: CydChimeKind;
  audioId: number;
  audioLen: number;
  activeSurface: CydA2uiSurface;
  commentary: Array<{ text: string; timestampMs: number }>;
  lastAction: CydActionEvent | null;
}

export interface CydHarnessDeps {
  store: SwarmStore;
  questions: QuestionManager;
  roster: SwarmRosterService;
  tts: CydTtsAudioEngine;
  dispatch: (cmd: DaemonCommand) => void;
  now?: () => number;
}

interface CustomSurfaceOverride {
  surface: CydA2uiSurface;
  expiresAtMs: number;
  waiters: Array<(action: CydActionEvent | null) => void>;
}

const MOOD_PRIORITY: Record<SwarmMood, number> = {
  error: 6, needs_input: 5, coding: 4, thinking: 3, done: 2, idle: 1, sleep: 0,
};
const MAX_COMMENTARY = 12;
const CYD_OFFLINE_MS = 12000;

export class CydAgentHarness {
  private readonly store: SwarmStore;
  private readonly questions: QuestionManager;
  private readonly roster: SwarmRosterService;
  private readonly tts: CydTtsAudioEngine;
  private readonly dispatch: (cmd: DaemonCommand) => void;
  private readonly now: () => number;
  private readonly listeners = new Set<() => void>();
  private readonly unsubs: Array<() => void> = [];

  private rev = 1;
  private cydMac = "";
  private cydRssi = 0;
  private cydLastSeenMs = 0;
  private view: "face" | "overview" = "face";
  private muted = false;
  private voiceEnabled = true;
  private chimesEnabled = true;
  private chimeId = 0;
  private chime: CydChimeKind = "none";
  private audioId = 0;
  private audioLen = 0;
  private lastAlertKey = "";
  private lastIdentifyKey = "";
  private dismissedIdentifyKey = "";
  private identifyTimer: ReturnType<typeof setTimeout> | null = null;
  private lastQuestionId = 0;
  private customOverride: CustomSurfaceOverride | null = null;
  private customTimer: ReturnType<typeof setTimeout> | null = null;
  private lastAction: CydActionEvent | null = null;
  private readonly commentary: Array<{ text: string; timestampMs: number }> = [];

  constructor(deps: CydHarnessDeps) {
    this.store = deps.store;
    this.questions = deps.questions;
    this.roster = deps.roster;
    this.tts = deps.tts;
    this.dispatch = deps.dispatch;
    this.now = deps.now ?? (() => Date.now());

    this.unsubs.push(this.store.subscribe(() => this.onSwarmStateChanged()));
    this.unsubs.push(this.questions.subscribe(() => this.onSwarmStateChanged()));
    this.unsubs.push(this.roster.subscribe(() => { this.rev += 1; }));
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  private emit(): void { for (const cb of this.listeners) cb(); }
  private bump(): void { this.rev += 1; this.emit(); }
  private isCydOnline(): boolean { return this.cydLastSeenMs > 0 && this.now() - this.cydLastSeenMs <= CYD_OFFLINE_MS; }

  private addCommentary(text: string): void {
    const clean = sanitizeAscii(text.trim(), 96);
    if (!clean || this.commentary[0]?.text === clean) return;
    this.commentary.unshift({ text: clean, timestampMs: this.now() });
    if (this.commentary.length > MAX_COMMENTARY) this.commentary.length = MAX_COMMENTARY;
  }

  private findIdentifiedCydBoard(): BoardRecord | undefined {
    if (!this.cydMac) return undefined;
    const b = this.store.getBoard(this.cydMac);
    return b && b.online && b.identifyUntilMs && b.identifyUntilMs > this.now() ? b : undefined;
  }

  private clearIdentifyTimer(): void {
    if (this.identifyTimer) { clearTimeout(this.identifyTimer); this.identifyTimer = null; }
  }

  private onSwarmStateChanged(): void {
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
    this.rev += 1;
  }

  private findAlertBoard(): BoardRecord | undefined {
    const boards = this.store.getBoards().filter((b) => b.online);
    return boards.find((b) => b.mood === "error") ?? boards.find((b) => b.mood === "needs_input");
  }

  private collectTiles(): CydTile[] {
    const tiles: CydTile[] = [];
    for (const b of this.store.getBoards()) {
      if (!b.online && !b.label && b.mood === "idle") continue;
      tiles.push({ slot: b.slot, label: (b.label || `Face #${b.slot}`).slice(0, 12), mood: b.mood });
      if (tiles.length >= 8) break;
    }
    if (tiles.length < 8) {
      for (const s of this.store.getVirtualSessions()) {
        tiles.push({ slot: 0, label: (s.label || "Virtual").slice(0, 12), mood: s.mood });
        if (tiles.length >= 8) break;
      }
    }
    return tiles;
  }

  summarizeSwarm(): string {
    const online = this.store.getBoards().filter((b) => b.online);
    const activeQ = this.questions.getActiveQuestion();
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

  triggerChime(kind: CydChimeKind): void {
    if (!this.chimesEnabled || this.muted || kind === "none") return;
    this.chimeId += 1;
    this.chime = kind;
    this.bump();
  }

  async speak(text?: string, chime?: CydChimeKind): Promise<{ audioId: number; audioLen: number; text: string }> {
    const spoken = (text ?? "").trim() || this.summarizeSwarm();
    this.addCommentary(`Spoke: ${spoken}`);
    if (chime && chime !== "none") this.triggerChime(chime);
    const clip = await this.tts.synthesize(spoken);
    this.audioId = clip.id;
    this.audioLen = clip.pcm.length;
    this.bump();
    return { audioId: clip.id, audioLen: clip.pcm.length, text: clip.text };
  }

  getAudioClip(id: number): Buffer | undefined {
    return this.tts.getClip(id)?.pcm;
  }

  updateSettings(patch: { voiceEnabled?: boolean; chimesEnabled?: boolean; muted?: boolean; view?: "face" | "overview" }): void {
    if (typeof patch.voiceEnabled === "boolean") this.voiceEnabled = patch.voiceEnabled;
    if (typeof patch.chimesEnabled === "boolean") this.chimesEnabled = patch.chimesEnabled;
    if (typeof patch.muted === "boolean") this.muted = patch.muted;
    if (patch.view === "face" || patch.view === "overview") this.view = patch.view;
    this.bump();
  }

  clearCustomSurface(resolvedAction: CydActionEvent | null = null): void {
    if (this.customTimer) { clearTimeout(this.customTimer); this.customTimer = null; }
    const prev = this.customOverride;
    this.customOverride = null;
    if (prev) {
      for (const resolve of prev.waiters) resolve(resolvedAction);
      this.bump();
    }
  }

  pushCustomSurface(input: A2uiSurfaceInput & { ttlMs?: number; chime?: CydChimeKind }): {
    surface: CydA2uiSurface;
    waitForAction: Promise<CydActionEvent | null>;
  } {
    this.clearCustomSurface(null);
    const ttlMs = typeof input.ttlMs === "number" && Number.isFinite(input.ttlMs)
      ? Math.max(3000, Math.min(300000, Math.floor(input.ttlMs)))
      : 45000;
    this.rev += 1;
    const surface = compileA2uiSurface(input, this.rev);
    const override: CustomSurfaceOverride = { surface, expiresAtMs: this.now() + ttlMs, waiters: [] };
    this.customOverride = override;
    this.addCommentary(`A2UI: ${surface.headline || surface.title}`);
    if (input.chime && input.chime !== "none") this.triggerChime(input.chime);
    this.customTimer = setTimeout(() => {
      if (this.customOverride === override) this.clearCustomSurface(null);
    }, ttlMs);
    this.customTimer.unref?.();

    const waitForAction = new Promise<CydActionEvent | null>((resolve) => {
      override.waiters.push(resolve);
    });
    this.emit();
    return { surface, waitForAction };
  }

  buildActiveSurface(): CydA2uiSurface {
    const tiles = this.collectTiles();
    const onlineCount = this.store.getBoards().filter((b) => b.online).length;
    const badge = `${onlineCount} ONLINE`;

    // 0. Identify Board on this CYD (top priority)
    const idBoard = this.findIdentifiedCydBoard();
    if (idBoard && `${this.cydMac}:${idBoard.identifyUntilMs}` !== this.dismissedIdentifyKey) {
      return compileA2uiSurface({
        surfaceId: "swarm_identify", layout: "card", title: "IDENTIFY BOARD",
        badge: this.cydMac.slice(-5), accent: "cyan", mood: "idle",
        headline: "<< IDENTIFY >>", subtext: `CYD ${this.cydMac}`,
        body: "Mission Control is locating this CYD Commander.", tiles,
        buttons: [{ id: "dismiss", label: "Found Me", style: "primary" }],
      }, this.rev);
    }

    // 1. Active Pending Question (highest priority)
    const activeQ = this.questions.getActiveQuestion();
    if (activeQ) {
      const buttons: CydButton[] = activeQ.options.slice(0, 4).map((opt, idx) => ({
        id: `opt:${idx}`, label: opt.slice(0, 14), style: idx === 0 ? "success" : "secondary",
      }));
      if (buttons.length < 4) buttons.push({ id: "cancel", label: "Cancel", style: "danger" });
      return compileA2uiSurface({
        surfaceId: "swarm_question", layout: "card", title: "SWARM QUESTION",
        badge: `${Math.max(1, Math.ceil((activeQ.expiresAtMs - this.now()) / 1000))}s`,
        mood: "needs_input", accent: "amber", headline: `? ${activeQ.prompt}`,
        subtext: `Target: ${activeQ.target}`, body: "Tap an option below to answer immediately.", tiles, buttons,
      }, this.rev);
    }

    // 2. Custom MCP / HUD A2UI Override Surface
    if (this.customOverride && this.customOverride.expiresAtMs > this.now()) {
      return { ...this.customOverride.surface, rev: this.rev };
    }

    // 3. Active Alert (needs_input / error)
    const alertBoard = this.findAlertBoard();
    if (alertBoard) {
      const who = alertBoard.label || `Face #${alertBoard.slot}`;
      return compileA2uiSurface({
        surfaceId: "swarm_alert", layout: "card",
        title: alertBoard.mood === "error" ? "SWARM ERROR" : "INPUT NEEDED",
        badge: `#${alertBoard.slot}`, mood: alertBoard.mood, accent: moodToAccent(alertBoard.mood),
        headline: `${who} ${alertBoard.mood === "error" ? "Error" : "Waiting"}`,
        subtext: alertBoard.subtext || "Tap ACK to clear alert", body: this.summarizeSwarm(), tiles,
        buttons: [
          { id: "ack_alert", label: "ACK Alert", style: "success" },
          { id: "overview", label: "Overview", style: "secondary" },
          { id: "speak", label: "Brief Me", style: "primary" },
        ],
      }, this.rev);
    }

    // 4. Live Commander View (face or overview)
    const online = this.store.getBoards().filter((b) => b.online);
    const hottest = [...online].sort((a, b) => MOOD_PRIORITY[b.mood] - MOOD_PRIORITY[a.mood] || a.slot - b.slot)[0];
    const muteLabel = this.muted ? "Unmute" : "Mute";
    const summary = this.commentary[0]?.text || this.summarizeSwarm();

    if (this.view === "overview") {
      return compileA2uiSurface({
        surfaceId: "swarm_overview",
        layout: "overview",
        title: "32SWARM OVERVIEW",
        badge,
        mood: hottest?.mood ?? "idle",
        headline: `${onlineCount} Faces Active`,
        subtext: hottest ? `${hottest.label || `Face #${hottest.slot}`}: ${hottest.mood}` : "All quiet",
        body: summary,
        tiles,
        buttons: [
          { id: "face", label: "Face View", style: "primary" },
          { id: "all_idle", label: "All Idle", style: "secondary" },
          { id: "speak", label: "Brief Me", style: "secondary" },
          { id: "mute", label: muteLabel, style: "ghost" },
        ],
      }, this.rev);
    }

    const mood = hottest?.mood ?? "idle";
    return compileA2uiSurface({
      surfaceId: "swarm_face",
      layout: "face",
      title: "32SWARM COMMANDER",
      badge,
      mood,
      accent: moodToAccent(mood),
      headline: hottest ? `${hottest.label || `Face #${hottest.slot}`} ${mood.replace("_", " ")}` : "32Swarm Ready",
      subtext: hottest?.subtext || "Tap Overview or Brief Me",
      body: summary,
      tiles,
      buttons: [
        { id: "overview", label: "Overview", style: "secondary" },
        { id: "speak", label: "Brief Me", style: "primary" },
        { id: "mute", label: muteLabel, style: "ghost" },
      ],
    }, this.rev);
  }

  buildSyncPayload(query: { mac?: string; rssi?: number; view?: string; muted?: boolean }): CydSyncPayload {
    const norm = normalizeMac(query.mac);
    if (norm) this.cydMac = norm;
    if (typeof query.rssi === "number" && Number.isFinite(query.rssi)) this.cydRssi = Math.round(query.rssi);
    this.cydLastSeenMs = this.now();

    return {
      ok: true,
      ...this.buildActiveSurface(),
      chimeId: this.chimeId,
      chime: this.chime,
      audioId: this.audioId,
      audioLen: this.audioLen,
      muted: this.muted,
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

    const activeQ = this.questions.getActiveQuestion();
    if (activeQ && (event.surfaceId === "swarm_question" || event.actionId.startsWith("opt:") || event.actionId === "cancel")) {
      if (event.actionId === "cancel") {
        this.questions.resolveQuestion(activeQ.id, { cancelled: true, via: "wifi", answeredBy: "CYD Commander" }, this.store, this.dispatch);
      } else if (event.actionId.startsWith("opt:")) {
        const idx = Number.parseInt(event.actionId.slice(4), 10) || 0;
        this.questions.resolveQuestion(activeQ.id, { index: idx, cancelled: false, via: "wifi", answeredBy: "CYD Commander" }, this.store, this.dispatch);
      }
      this.triggerChime("ack");
    } else if (this.customOverride && this.customOverride.surface.surfaceId === event.surfaceId) {
      this.addCommentary(`CYD tapped "${event.actionId}" on ${event.surfaceId}`);
      this.clearCustomSurface(event);
      this.triggerChime("ack");
    } else if (event.actionId === "ack_alert") {
      for (const b of this.store.getBoards()) {
        if (b.mood === "needs_input" || b.mood === "error") {
          const updated = this.store.setBoardState(b.mac, { mood: "idle" });
          if (updated) this.dispatch(updated.command);
        }
      }
      this.addCommentary("Alert acknowledged from CYD Commander.");
      this.triggerChime("ack");
    } else if (event.actionId === "overview") { this.view = "overview"; this.bump(); }
    else if (event.actionId === "face") { this.view = "face"; this.bump(); }
    else if (event.actionId === "all_idle") {
      this.dispatch(this.store.clearAllBoards());
      this.addCommentary("Reset all boards to idle from CYD.");
      this.triggerChime("done");
    } else if (event.actionId === "speak") { await this.speak(this.summarizeSwarm(), "chime").catch(() => {}); }
    else if (event.actionId === "mute") { this.muted = !this.muted; this.bump(); }

    return { ok: true, action: event, sync: this.buildSyncPayload({ mac: normMac === "HUD" ? undefined : normMac }) };
  }

  getStatus(): CydCommanderStatus {
    return {
      online: this.isCydOnline(), mac: this.cydMac, rssi: this.cydRssi, lastSeenMs: this.cydLastSeenMs,
      view: this.view, muted: this.muted, voiceEnabled: this.voiceEnabled, chimesEnabled: this.chimesEnabled,
      chimeId: this.chimeId, chime: this.chime, audioId: this.audioId, audioLen: this.audioLen,
      activeSurface: this.buildActiveSurface(), commentary: [...this.commentary],
      lastAction: this.lastAction ? { ...this.lastAction } : null,
    };
  }

  dispose(): void {
    this.clearIdentifyTimer();
    this.clearCustomSurface(null);
    for (const unsub of this.unsubs) unsub();
    this.unsubs.length = 0;
    this.listeners.clear();
  }
}
