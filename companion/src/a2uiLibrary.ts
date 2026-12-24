import {
  A2UI_ACCENTS,
  A2UI_BUTTON_STYLES,
  A2UI_LAYOUTS,
  A2UI_THEMES,
  A2UI_WIDGET_KINDS,
  type A2uiSurfaceInput,
} from "./a2uiCatalog.js";

export const A2UI_PRESET_IDS = [
  "swarm_telemetry",
  "deploy_gate",
  "build_radar",
  "agent_approval",
  "quick_synth",
] as const;

export type A2uiPresetId = (typeof A2UI_PRESET_IDS)[number];

export function isA2uiPresetId(raw: unknown): raw is A2uiPresetId {
  return typeof raw === "string" && (A2UI_PRESET_IDS as readonly string[]).includes(raw);
}

export interface A2uiPresetContext {
  onlineCount: number;
  busyCount: number;
  alertCount: number;
  eventCount: number;
  activityPoints: number[];
}

export const A2UI_WIDGET_CATALOG = {
  version: "a2ui-micro/0.9",
  display: { width: 320, height: 240, maxInboxStack: 4 },
  layouts: [...A2UI_LAYOUTS],
  themes: [...A2UI_THEMES],
  accents: [...A2UI_ACCENTS],
  buttonStyles: [...A2UI_BUTTON_STYLES],
  widgetKinds: [...A2UI_WIDGET_KINDS],
  presets: [...A2UI_PRESET_IDS],
  components: {
    Header: { props: ["title", "badge"], maxTitle: 24, maxBadge: 14 },
    FaceHero: { props: ["mood"], notes: "Animated vector mood eyes" },
    Text: { props: ["role (headline|subtext|body)", "text"] },
    MetricRow: { props: ["metrics[{label,value,accent}]"], maxItems: 3 },
    Gauge: { props: ["label", "valueText", "pct (0..100)", "accent"], notes: "270-degree radial arc gauge" },
    Sparkline: { props: ["label", "unit", "points (up to 20 ints 0..100)", "accent"], notes: "Oscilloscope trend graph" },
    Toggle: { props: ["id", "label", "value (0|1)", "disabled", "accent"], action: "widget:<id>" },
    CheckBox: { props: ["id", "label", "value (0|1)", "disabled", "accent"], action: "widget:<id>" },
    Slider: { props: ["id", "label", "value (0..100)", "disabled", "accent"], action: "widget:<id>" },
    Segmented: { props: ["id", "label", "value (0..3)", "options (pipe or array, max 4x8)", "accent"], action: "widget:<id>" },
    EventFeed: { props: ["items[{tag,text,accent}]"], maxItems: 5 },
    SwarmStrip: { props: ["tiles[{slot,label,mood}]"], maxItems: 8, action: "tile:<idx>" },
    ProgressBar: { props: ["value (0..100)"] },
    ActionRow: { props: ["buttons[{id,label,style,disabled}]"], maxItems: 4 },
  },
  examples: {
    telemetryCard: {
      surfaceId: "ci_telemetry",
      layout: "telemetry",
      title: "CI TELEMETRY",
      badge: "LIVE",
      gauge: { label: "PASS RATE", valueText: "98%", pct: 98, accent: "emerald" },
      sparkline: { label: "LATENCY", unit: "ms", points: [28, 35, 31, 44, 38, 30, 26, 29], accent: "cyan" },
      metrics: [
        { label: "TESTS", value: "117", accent: "emerald" },
        { label: "WARN", value: "0", accent: "lime" },
        { label: "P95", value: "42ms", accent: "amber" },
      ],
      buttons: [
        { id: "rerun", label: "Re-Run", style: "primary" },
        { id: "dismiss", label: "Dismiss", style: "ghost" },
      ],
    },
    approvalCard: {
      surfaceId: "tool_gate",
      layout: "card",
      title: "TOOL APPROVAL",
      headline: "Run db:migrate?",
      widgets: [
        { id: "backup", kind: "check", label: "Backup verified", value: 1, accent: "emerald" },
        { id: "dryrun", kind: "check", label: "Dry run OK", value: 0, accent: "amber" },
      ],
      buttons: [
        { id: "approve", label: "Approve", style: "success" },
        { id: "deny", label: "Deny", style: "danger" },
      ],
    },
  },
} as const;

export function buildA2uiPreset(presetId: A2uiPresetId, ctx: A2uiPresetContext): A2uiSurfaceInput {
  switch (presetId) {
    case "swarm_telemetry": {
      const healthPct =
        ctx.onlineCount === 0
          ? 25
          : Math.max(15, Math.min(100, 100 - ctx.alertCount * 22 + (ctx.busyCount > 0 ? 5 : 0)));
      const points =
        ctx.activityPoints.length >= 4
          ? ctx.activityPoints.slice(-16)
          : [18, 26, 22, 35, 30, 44, 38, 52, 46, 40, 48, 55];
      return {
        surfaceId: "preset_telemetry",
        layout: "telemetry",
        title: "SWARM TELEMETRY",
        badge: `${ctx.onlineCount} LIVE`,
        accent: ctx.alertCount > 0 ? "amber" : "emerald",
        gauge: {
          label: "HEALTH",
          valueText: `${healthPct}%`,
          pct: healthPct,
          accent: ctx.alertCount > 0 ? "amber" : "emerald",
        },
        sparkline: { label: "SWARM PULSE", unit: "ev", points, accent: "cyan" },
        metrics: [
          { label: "ONLINE", value: String(ctx.onlineCount), accent: "emerald" },
          { label: "HOOKS", value: String(ctx.eventCount), accent: "cyan" },
          { label: "ALERTS", value: String(ctx.alertCount), accent: ctx.alertCount > 0 ? "amber" : "lime" },
        ],
        buttons: [
          { id: "refresh", label: "Refresh", style: "primary" },
          { id: "speak", label: "Brief Me", style: "secondary" },
          { id: "dismiss", label: "Dismiss", style: "ghost" },
        ],
      };
    }

    case "deploy_gate":
      return {
        surfaceId: "preset_deploy_gate",
        layout: "card",
        title: "DEPLOY GATE v2.5",
        badge: "READY",
        accent: "cyan",
        headline: "Release Pipeline Green",
        subtext: "Verify checklist then tap Ship",
        metrics: [
          { label: "TESTS", value: "117", accent: "emerald" },
          { label: "COV", value: "94%", accent: "cyan" },
          { label: "RISK", value: "LOW", accent: "lime" },
        ],
        widgets: [
          { id: "tests_green", kind: "check", label: "Tests green", value: 1, accent: "emerald" },
          { id: "changelog_ok", kind: "check", label: "Changelog ready", value: 0, accent: "amber" },
        ],
        progress: 82,
        buttons: [
          { id: "ship", label: "Ship", style: "success" },
          { id: "dry_run", label: "Dry Run", style: "secondary" },
          { id: "dismiss", label: "Dismiss", style: "ghost" },
        ],
      };

    case "build_radar":
      return {
        surfaceId: "preset_build_radar",
        layout: "telemetry",
        title: "BUILD RADAR",
        badge: "CI PASS",
        accent: "emerald",
        gauge: { label: "PASS RATE", valueText: "98%", pct: 98, accent: "emerald" },
        sparkline: {
          label: "BUILD LATENCY",
          unit: "ms",
          points: [42, 38, 45, 36, 33, 30, 34, 29, 31, 27, 25, 28],
          accent: "cyan",
        },
        metrics: [
          { label: "NATIVE", value: "57", accent: "emerald" },
          { label: "HUD", value: "117", accent: "cyan" },
          { label: "WARN", value: "0", accent: "lime" },
        ],
        buttons: [
          { id: "rerun", label: "Re-Run", style: "primary" },
          { id: "dismiss", label: "Dismiss", style: "ghost" },
        ],
      };

    case "agent_approval":
      return {
        surfaceId: "preset_approval",
        layout: "card",
        title: "TOOL APPROVAL",
        badge: "STAGING",
        accent: "amber",
        headline: "Run db:migrate",
        subtext: "Review impact before approving",
        metrics: [
          { label: "ENV", value: "STAGING", accent: "amber" },
          { label: "FILES", value: "3", accent: "cyan" },
          { label: "IMPACT", value: "MED", accent: "amber" },
        ],
        widgets: [
          { id: "backup_ok", kind: "check", label: "Backup verified", value: 1, accent: "emerald" },
          { id: "dryrun_ok", kind: "check", label: "Dry run OK", value: 0, accent: "amber" },
        ],
        buttons: [
          { id: "approve", label: "Approve", style: "success" },
          { id: "deny", label: "Deny", style: "danger" },
        ],
      };

    case "quick_synth":
      return {
        surfaceId: "preset_quick_synth",
        layout: "widgets",
        title: "SYNTH DECK",
        badge: "A2UI v0.9",
        accent: "indigo",
        headline: "Agent Controls",
        subtext: "Live segmented, toggle, check & slider",
        widgets: [
          { id: "mode", kind: "segmented", label: "Mode", value: 2, options: "Fast|Safe|Auto", accent: "cyan" },
          { id: "autofix", kind: "toggle", label: "Auto-Fix", value: 1, accent: "emerald" },
          { id: "strict_tdd", kind: "check", label: "Strict TDD", value: 1, accent: "lime" },
          { id: "temp", kind: "slider", label: "Temp %", value: 35, accent: "amber" },
        ],
        buttons: [
          { id: "apply", label: "Apply", style: "primary" },
          { id: "dismiss", label: "Dismiss", style: "ghost" },
        ],
      };
  }
}
