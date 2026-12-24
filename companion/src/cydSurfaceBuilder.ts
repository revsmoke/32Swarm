import {
  A2UI_THEMES,
  compileA2uiSurface,
  moodToAccent,
  type A2uiAccent,
  type A2uiTheme,
  type CydA2uiSurface,
  type CydButton,
  type CydFeedItem,
  type CydTile,
} from "./a2uiCatalog.js";
import type { ActivityEvent, AgentSessionRecord, BoardRecord, SwarmMood } from "./protocol.js";
import type { QuestionRecord } from "./questionManager.js";

export type CydView = "face" | "overview" | "feed" | "widgets" | "detail";

export interface CydSurfaceContext {
  rev: number;
  nowMs: number;
  cydMac: string;
  view: CydView;
  theme: A2uiTheme;
  muted: boolean;
  voiceEnabled: boolean;
  chimesEnabled: boolean;
  demoRunning: boolean;
  speakerGain: number;
  tiles: CydTile[];
  onlineBoards: BoardRecord[];
  hasNonIdle: boolean;
  events: ActivityEvent[];
  inspectedBoard?: BoardRecord;
  inspectedVirtual?: AgentSessionRecord;
  identifiedBoard?: BoardRecord;
  activeQuestion?: QuestionRecord | null;
  activeStack?: { surface: CydA2uiSurface; index: number; count: number } | null;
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

function formatFeedItems(events: ActivityEvent[]): CydFeedItem[] {
  const out: CydFeedItem[] = [];
  for (const ev of events) {
    if (out.length >= 5) break;
    switch (ev.kind) {
      case "hook": {
        const tag = ev.label.startsWith("CC:")
          ? "CC"
          : ev.label.startsWith("AGY:")
            ? "AGY"
            : ev.label.startsWith("CDX:")
              ? "CDX"
              : "HOOK";
        const detail = ev.subtext ? `${ev.label} ${ev.subtext}` : `${ev.label} ${ev.mood}`;
        out.push({ tag, text: detail.slice(0, 34), accent: moodToAccent(ev.mood) });
        break;
      }
      case "lora":
        out.push({ tag: "LORA", text: `${ev.label} ${ev.detail}`.slice(0, 34), accent: "cyan" });
        break;
      case "question":
        out.push({ tag: "Q&A", text: `${ev.prompt} (${ev.status})`.slice(0, 34), accent: "amber" });
        break;
      case "message":
        out.push({ tag: "MSG", text: `${ev.title}: ${ev.text}`.slice(0, 34), accent: "emerald" });
        break;
      case "button":
        out.push({ tag: "BTN", text: `${ev.label} ${ev.gesture}`.slice(0, 34), accent: "indigo" });
        break;
      case "agent": {
        const accent: A2uiAccent = moodToAccent(ev.mood);
        const detail = ev.subtext ? `${ev.label}: ${ev.subtext}` : `${ev.label} ${ev.mood}`;
        out.push({ tag: "AGNT", text: detail.slice(0, 34), accent });
        break;
      }
    }
  }
  return out;
}

export function buildCommanderSurface(ctx: CydSurfaceContext): CydA2uiSurface {
  const surf = buildCommanderSurfaceInner(ctx);
  return surf.theme ? surf : { ...surf, theme: ctx.theme };
}

function buildCommanderSurfaceInner(ctx: CydSurfaceContext): CydA2uiSurface {
  const { tiles, onlineBoards, rev, nowMs } = ctx;
  const onlineCount = onlineBoards.length;
  const busyCount = onlineBoards.filter((b) => b.mood === "coding" || b.mood === "thinking").length;
  const alertCount = onlineBoards.filter((b) => b.mood === "error" || b.mood === "needs_input").length;
  const badge = `${onlineCount} ONLINE`;
  const speakDisabled = ctx.muted || !ctx.voiceEnabled;
  const overviewDisabled = tiles.length === 0;
  const muteLabel = ctx.muted ? "Unmute" : "Mute";
  const muteStyle = ctx.muted ? "danger" : "ghost";

  // 0. Identify Board on this CYD (top priority — no tab bar clutter)
  if (ctx.identifiedBoard) {
    return compileA2uiSurface(
      {
        surfaceId: "swarm_identify",
        layout: "card",
        activeTab: "",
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

  // 1. Active Pending Question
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
        activeTab: "",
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

  // 2. Custom MCP / HUD A2UI Inbox Stack
  if (ctx.activeStack) {
    return {
      ...ctx.activeStack.surface,
      activeTab: ctx.activeStack.surface.activeTab ?? "",
      theme: ctx.activeStack.surface.theme ?? ctx.theme,
      stackIndex: ctx.activeStack.index,
      stackCount: ctx.activeStack.count,
      rev,
    };
  }

  // 3. Active Alert (needs_input / error)
  if (ctx.alertBoard) {
    const alertBoard = ctx.alertBoard;
    const who = alertBoard.label || `Face #${alertBoard.slot}`;
    return compileA2uiSurface(
      {
        surfaceId: "swarm_alert",
        layout: "card",
        activeTab: "",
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

  // 4. Tap-to-Inspect Face Detail Drill-Down
  if (ctx.view === "detail" && (ctx.inspectedBoard || ctx.inspectedVirtual)) {
    const b = ctx.inspectedBoard;
    const v = ctx.inspectedVirtual;
    const mood: SwarmMood = b ? b.mood : v!.mood;
    const label = b ? b.label || `Face #${b.slot}` : v!.label || "Virtual";
    const subtext = b ? b.subtext || b.mac.slice(-8) : v!.subtext || "Overflow session";
    const link = b ? (b.transport === "wifi" ? "WI-FI" : "ESP-NOW") : "VIRT";
    const rssiVal = b ? (b.rssi ? `${b.rssi}dB` : "USB") : "--";
    return compileA2uiSurface(
      {
        surfaceId: "swarm_detail",
        layout: "card",
        activeTab: "overview",
        title: b ? `FACE #${b.slot}` : "VIRTUAL FACE",
        badge: mood.replace("_", " ").toUpperCase(),
        mood,
        accent: moodToAccent(mood),
        headline: label,
        subtext,
        body: b ? `MAC ${b.mac}` : `Session ${v!.sessionId.slice(0, 18)}`,
        metrics: [
          { label: "SLOT", value: b ? `#${b.slot}` : "VIRT", accent: "cyan" },
          { label: "LINK", value: link, accent: b ? "emerald" : "indigo" },
          { label: "RSSI", value: rssiVal, accent: "amber" },
        ],
        buttons: [
          { id: "detail_identify", label: "Identify", style: "primary", disabled: !b },
          { id: "detail_thinking", label: "Thinking", style: "secondary" },
          { id: "detail_idle", label: "Idle", style: "secondary" },
          { id: "tab:overview", label: "Back", style: "ghost" },
        ],
      },
      rev,
    );
  }

  // 5. Live 4-Tab Commander Views (Face / Swarm / Feed / Deck)
  const hottest = [...onlineBoards].sort(
    (a, b) => MOOD_PRIORITY[b.mood] - MOOD_PRIORITY[a.mood] || a.slot - b.slot,
  )[0];
  const body = ctx.latestCommentary || ctx.summary;

  if (ctx.view === "feed") {
    const feedItems = formatFeedItems(ctx.events);
    return compileA2uiSurface(
      {
        surfaceId: "swarm_feed",
        layout: "feed",
        activeTab: "feed",
        title: "LIVE ACTIVITY FEED",
        badge: `${ctx.events.length} EVT`,
        mood: hottest?.mood ?? "idle",
        accent: "cyan",
        headline: "Recent Swarm Events",
        subtext: feedItems.length ? "Latest hooks, LoRa & Q&A" : "Waiting for activity…",
        body: feedItems.length ? "" : "No hook, agent, or button events yet.",
        feedItems,
        buttons: [
          { id: "tab:face", label: "Face View", style: "primary" },
          { id: "speak", label: "Brief Me", style: "secondary", disabled: speakDisabled },
          { id: "mute", label: muteLabel, style: muteStyle },
        ],
      },
      rev,
    );
  }

  if (ctx.view === "widgets") {
    const themeIdx = Math.max(0, A2UI_THEMES.indexOf(ctx.theme));
    return compileA2uiSurface(
      {
        surfaceId: "swarm_deck",
        layout: "widgets",
        activeTab: "widgets",
        theme: ctx.theme,
        title: "CONTROL DECK",
        badge: `${ctx.speakerGain}% GAIN`,
        mood: hottest?.mood ?? "idle",
        accent: "cyan",
        headline: "Interactive Controls",
        subtext: "Tap toggles, gain, or theme",
        widgets: [
          { id: "voice", kind: "toggle", label: "Voice Briefings", value: ctx.voiceEnabled ? 1 : 0, accent: "cyan" },
          { id: "demo", kind: "toggle", label: "Demo Swarm", value: ctx.demoRunning ? 1 : 0, accent: "indigo" },
          { id: "volume", kind: "slider", label: "Speaker Gain", value: ctx.speakerGain, accent: "amber" },
          { id: "theme", kind: "segmented", label: "Theme", value: themeIdx, options: "Con|Amb|Grn|Day", accent: "emerald" },
        ],
        buttons: [
          { id: "speak", label: "Brief Me", style: "primary", disabled: speakDisabled },
          { id: "all_idle", label: "All Idle", style: "secondary", disabled: !ctx.hasNonIdle },
          { id: "mute", label: muteLabel, style: muteStyle },
        ],
      },
      rev,
    );
  }

  if (ctx.view === "overview" || ctx.view === "detail") {
    return compileA2uiSurface(
      {
        surfaceId: "swarm_overview",
        layout: "overview",
        activeTab: "overview",
        title: "32SWARM OVERVIEW",
        badge,
        mood: hottest?.mood ?? "idle",
        headline: `${onlineCount} Faces Active`,
        subtext: "Tap any face to inspect & control",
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
      activeTab: "face",
      title: "32SWARM COMMANDER",
      badge,
      mood,
      accent: moodToAccent(mood),
      headline: hottest
        ? `${hottest.label || `Face #${hottest.slot}`} ${mood.replace("_", " ")}`
        : "32Swarm Ready",
      subtext: hottest?.subtext || "Tap tabs above or Brief Me",
      body,
      metrics: [
        { label: "FACES", value: String(onlineCount), accent: onlineCount > 0 ? "emerald" : "cyan" },
        { label: "BUSY", value: String(busyCount), accent: busyCount > 0 ? "cyan" : "white" },
        { label: "ALERTS", value: String(alertCount), accent: alertCount > 0 ? "amber" : "lime" },
      ],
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
