import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  A2UI_ACCENTS, A2UI_BUTTON_STYLES, A2UI_LAYOUTS, A2UI_TABS, A2UI_THEMES,
  A2UI_WIDGET_KINDS, type A2uiSurfaceInput,
} from "../a2uiCatalog.js";
import { A2UI_PRESET_IDS, isA2uiPresetId } from "../a2uiLibrary.js";
import type { CydChimeKind } from "../cydAgentHarness.js";
import { SWARM_MOODS } from "../protocol.js";
import type { SwarmMcpDeps } from "./swarmMcpServer.js";

const AnyObj = z.record(z.unknown());
const ChimeEnum = z.enum(["none", "alert", "done", "question", "ack", "chime", "identify"]);

function okResult(structuredContent: Record<string, unknown>, summary?: string) {
  return {
    content: [{ type: "text" as const, text: summary ?? JSON.stringify(structuredContent, null, 2) }],
    structuredContent,
  };
}

export function registerSwarmOrbTools(server: McpServer, deps: SwarmMcpDeps): void {
  const { orb, cyd } = deps;

  server.registerTool(
    "swarm_orb_status",
    {
      title: "Get 32Swarm Orb Status",
      description: 'Returns live status for the 1.75" round AMOLED Swarm Orb: battery, USB/power state, brightness, view, theme, diagnostics (including PSRAM & reboot history), active A2UI surface, and commentary.',
      inputSchema: {},
      outputSchema: {
        online: z.boolean(), mac: z.string(), rssi: z.number(), lastSeenMs: z.number(),
        view: z.string(), theme: z.string(), powerState: z.string(), brightness: z.number(),
        battery: AnyObj, muted: z.boolean(), voiceEnabled: z.boolean(), chimesEnabled: z.boolean(),
        chimeId: z.number(), chime: z.string(), audioId: z.number(), audioLen: z.number(),
        speakerGain: z.number(), stackCount: z.number(), stackIndex: z.number(), studioRev: z.number(),
        diagnostics: AnyObj, tiles: z.array(AnyObj), activeSurface: AnyObj,
        commentary: z.array(AnyObj), lastAction: AnyObj.nullable(),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => okResult(orb.getStatus() as unknown as Record<string, unknown>),
  );

  server.registerTool(
    "swarm_orb_surface",
    {
      title: "Render Custom A2UI Surface on Swarm Orb",
      description: 'Pushes a custom A2UI v0.9 surface or preset to the 1.75" round AMOLED Swarm Orb (or both Orb + CYD when target="all").',
      inputSchema: {
        target: z.enum(["orb", "all"]).optional().describe('Target device: "orb" (default) or "all" (both Swarm Orb and CYD)'),
        surfaceId: z.string().min(1).max(24).optional(),
        presetId: z.enum(A2UI_PRESET_IDS).optional(),
        layout: z.enum(A2UI_LAYOUTS).optional(),
        activeTab: z.enum(A2UI_TABS).optional(),
        theme: z.enum(A2UI_THEMES).optional(),
        title: z.string().max(24).optional(),
        badge: z.string().max(14).optional(),
        mood: z.enum(SWARM_MOODS).optional(),
        accent: z.enum(A2UI_ACCENTS).optional(),
        headline: z.string().max(28).optional(),
        subtext: z.string().max(34).optional(),
        body: z.string().max(96).optional(),
        progress: z.number().int().min(-1).max(100).optional(),
        metrics: z.array(z.object({ label: z.string().max(10), value: z.union([z.string().max(10), z.number()]), accent: z.enum(A2UI_ACCENTS).optional() })).max(3).optional(),
        widgets: z.array(z.object({
          id: z.string().min(1).max(18), kind: z.enum(A2UI_WIDGET_KINDS), label: z.string().min(1).max(20),
          value: z.union([z.number(), z.boolean()]), options: z.union([z.string().max(40), z.array(z.string().max(8)).max(4)]).optional(),
          disabled: z.boolean().optional(), accent: z.enum(A2UI_ACCENTS).optional(),
        })).max(4).optional(),
        buttons: z.array(z.object({
          id: z.string().min(1).max(20), label: z.string().min(1).max(14),
          style: z.enum(A2UI_BUTTON_STYLES).optional(), disabled: z.boolean().optional(),
        })).max(4).optional(),
        components: z.array(AnyObj).optional(),
        dataModel: AnyObj.optional(),
        speak: z.string().max(140).optional(),
        chime: ChimeEnum.optional(),
        ttlMs: z.number().int().min(3000).max(300000).optional(),
        waitForAction: z.boolean().optional(),
        clear: z.boolean().optional(),
      },
      outputSchema: {
        ok: z.boolean(), target: z.string().optional(), cleared: z.boolean().optional(),
        surface: AnyObj.optional(), action: AnyObj.nullable().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => {
      const target = args.target === "all" ? "all" : "orb";
      if (args.clear) {
        orb.clearCustomSurface(null, true);
        if (target === "all") cyd.clearCustomSurface(null, true);
        return okResult({ ok: true, target, cleared: true });
      }
      const chime = (args.chime as CydChimeKind | undefined) ?? "done";
      const input = args as unknown as A2uiSurfaceInput & { ttlMs?: number; chime?: CydChimeKind };
      const { surface, waitForAction } = isA2uiPresetId(args.presetId)
        ? orb.pushPreset(args.presetId, chime)
        : orb.pushCustomSurface(input);
      if (target === "all") {
        if (isA2uiPresetId(args.presetId)) cyd.pushPreset(args.presetId, chime);
        else cyd.pushCustomSurface(input);
      }
      if (args.speak?.trim()) void orb.speak(args.speak).catch(() => {});
      if (args.waitForAction) {
        const action = await waitForAction;
        return okResult({
          ok: true, target,
          surface: surface as unknown as Record<string, unknown>,
          action: (action as unknown as Record<string, unknown>) ?? null,
        });
      }
      return okResult({ ok: true, target, surface: surface as unknown as Record<string, unknown> });
    },
  );

  server.registerTool(
    "swarm_orb_speak",
    {
      title: "Speak Aloud on Swarm Orb Speaker",
      description: "Synthesizes a short message to 8 kHz PCM and plays it aloud on the Swarm Orb ES8311 speaker (with optional chime).",
      inputSchema: {
        text: z.string().max(140).optional().describe("Message to speak aloud (defaults to live swarm briefing)"),
        chime: ChimeEnum.optional(),
      },
      outputSchema: {
        ok: z.boolean(), audioId: z.number(), audioLen: z.number(), text: z.string(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => {
      const res = await orb.speak(args.text, args.chime as CydChimeKind | undefined);
      return okResult({ ok: true, ...res });
    },
  );

  server.registerTool(
    "swarm_orb_chime",
    {
      title: "Play Chime on Swarm Orb",
      description: "Triggers a pop-free ES8311 tone chime on the Swarm Orb speaker.",
      inputSchema: {
        chime: z.enum(["alert", "done", "question", "ack", "chime", "identify"]).default("chime"),
      },
      outputSchema: { ok: z.boolean(), chime: z.string(), chimeId: z.number() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => {
      orb.triggerChime(args.chime);
      return okResult({ ok: true, chime: args.chime, chimeId: orb.getStatus().chimeId });
    },
  );
}
