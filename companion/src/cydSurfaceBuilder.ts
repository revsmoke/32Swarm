import {
  compileA2uiSurface,
  moodToAccent,
  type CydA2uiSurface,
  type CydButton,
  type CydTile,
} from "./a2uiCatalog.js";
import type { BoardRecord, SwarmMood } from "./protocol.js";
import type { QuestionRecord } from "./questionManager.js";

export interface CydSurfaceContext {
  rev: number;
  nowMs: number;
  cydMac: string;
  view: "face" | "overview";
  muted: boolean;
  voiceEnabled: boolean;
  tiles: CydTile[];
  onlineBoards: BoardRecord[];
  hasNonIdle: boolean;
  identifiedBoard?: BoardRecord;
  activeQuestion?: QuestionRecord | null;
  customOverride?: { surface: CydA2uiSurface; expiresAtMs: number } | null;
  alertBoard?: BoardRecord;
  summary: string;
  latestCommentary?: string;
}

const MOOD_PRIORITY: Record<SwarmMood, number> = {
  error: 6,
  needs_input: 5,
  coding: 4,
  thinking: 3,
  done: 2,
  idle: 1,
  sleep: 0,
};

export function buildCommanderSurface(ctx: CydSurfaceContext): CydA2uiSurface {
  const { tiles, onlineBoards, rev, nowMs } = ctx;
  const onlineCount = onlineBoards.length;
  const badge = `${onlineCount} ONLINE`;
  const speakDisabled = ctx.muted || !ctx.voiceEnabled;
  const overviewDisabled = tiles.length === 0;
  const muteLabel = ctx.muted ? "Unmute" : "Mute";
  const muteStyle = ctx.muted ? "danger" : "ghost";

  // 0. Identify Board on this CYD (top priority)
  if (ctx.identifiedBoard) {
    return compileA2uiSurface(
      {
        surfaceId: "swarm_identify",
        layout: "card",
        title: "IDENTIFY BOARD",
        badge: ctx.cydMac.slice(-5),
        accent: "cyan",
        mood: "idle",
        headline: "<< IDENTIFY >>",
        subtext: `CYD ${ctx.cydMac}`,
        body: "Mission Control is locating this CYD Commander.",
        tiles,
        buttons: [{ id: "dismiss", label: "Found Me", style: "primary" }],
      },
      rev,
    );
  }

  // 1. Active Pending Question (highest operational priority)
  if (ctx.activeQuestion) {
    const q = ctx.activeQuestion;
    const buttons: CydButton[] = q.options.slice(0, 4).map((opt, idx) => ({
      id: `opt:${idx}`,
      label: opt.slice(0, 14),
      style: idx === 0 ? "success" : "secondary",
    }));
    if (buttons.length < 4) buttons.push({ id: "cancel", label: "Cancel", style: "danger" });
    return compileA2uiSurface(
      {
        surfaceId: "swarm_question",
        layout: "card",
        title: "SWARM QUESTION",
        badge: `${Math.max(1, Math.ceil((q.expiresAtMs - nowMs) / 1000))}s`,
        mood: "needs_input",
        accent: "amber",
        headline: `? ${q.prompt}`,
        subtext: `Target: ${q.target}`,
        body: "Tap an option below to answer immediately.",
        tiles,
        buttons,
      },
      rev,
    );
  }

  // 2. Custom MCP / HUD A2UI Override Surface
  if (ctx.customOverride && ctx.customOverride.expiresAtMs > nowMs) {
    return { ...ctx.customOverride.surface, rev };
  }

  // 3. Active Alert (needs_input / error)
  if (ctx.alertBoard) {
    const alertBoard = ctx.alertBoard;
    const who = alertBoard.label || `Face #${alertBoard.slot}`;
    return compileA2uiSurface(
      {
        surfaceId: "swarm_alert",
        layout: "card",
        title: alertBoard.mood === "error" ? "SWARM ERROR" : "INPUT NEEDED",
        badge: `#${alertBoard.slot}`,
        mood: alertBoard.mood,
        accent: moodToAccent(alertBoard.mood),
        headline: `${who} ${alertBoard.mood === "error" ? "Error" : "Waiting"}`,
        subtext: alertBoard.subtext || "Tap ACK to clear alert",
        body: ctx.summary,
        tiles,
        buttons: [
          { id: "ack_alert", label: "ACK Alert", style: "success" },
          { id: "overview", label: "Overview", style: "secondary", disabled: overviewDisabled },
          { id: "speak", label: "Brief Me", style: "primary", disabled: speakDisabled },
        ],
      },
      rev,
    );
  }

  // 4. Live Commander View (face or overview)
  const hottest = [...onlineBoards].sort(
    (a, b) => MOOD_PRIORITY[b.mood] - MOOD_PRIORITY[a.mood] || a.slot - b.slot,
  )[0];
  const body = ctx.latestCommentary || ctx.summary;

  if (ctx.view === "overview") {
    return compileA2uiSurface(
      {
        surfaceId: "swarm_overview",
        layout: "overview",
        title: "32SWARM OVERVIEW",
        badge,
        mood: hottest?.mood ?? "idle",
        headline: `${onlineCount} Faces Active`,
        subtext: hottest ? `${hottest.label || `Face #${hottest.slot}`}: ${hottest.mood}` : "All quiet",
        body,
        tiles,
        buttons: [
          { id: "face", label: "Face View", style: "primary" },
          { id: "all_idle", label: "All Idle", style: "secondary", disabled: !ctx.hasNonIdle },
          { id: "speak", label: "Brief Me", style: "secondary", disabled: speakDisabled },
          { id: "mute", label: muteLabel, style: muteStyle },
        ],
      },
      rev,
    );
  }

  const mood = hottest?.mood ?? "idle";
  return compileA2uiSurface(
    {
      surfaceId: "swarm_face",
      layout: "face",
      title: "32SWARM COMMANDER",
      badge,
      mood,
      accent: moodToAccent(mood),
      headline: hottest
        ? `${hottest.label || `Face #${hottest.slot}`} ${mood.replace("_", " ")}`
        : "32Swarm Ready",
      subtext: hottest?.subtext || "Tap Overview or Brief Me",
      body,
      tiles,
      buttons: [
        { id: "overview", label: "Overview", style: "secondary", disabled: overviewDisabled },
        { id: "speak", label: "Brief Me", style: "primary", disabled: speakDisabled },
        { id: "mute", label: muteLabel, style: muteStyle },
      ],
    },
    rev,
  );
}
