import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  A2UI_ACCENTS,
  A2UI_BUTTON_STYLES,
  A2UI_LAYOUTS,
  A2UI_TABS,
  A2UI_THEMES,
  A2UI_WIDGET_KINDS,
  type A2uiSurfaceInput,
} from "../a2uiCatalog.js";
import { A2UI_PRESET_IDS, isA2uiPresetId } from "../a2uiLibrary.js";
import type { CydChimeKind } from "../cydAgentHarness.js";
import { SWARM_MOODS } from "../protocol.js";
import type { SwarmMcpDeps } from "./swarmMcpServer.js";

const AnyObj = z.record(z.unknown());

function okResult(structuredContent: Record<string, unknown>, summary?: string) {
  return {
    content: [{ type: "text" as const, text: summary ?? JSON.stringify(structuredContent, null, 2) }],
    structuredContent,
  };
}

export function registerSwarmCydTools(server: McpServer, deps: SwarmMcpDeps): void {
  const { cyd } = deps;

  // 17. swarm_cyd_render_a2ui
  server.registerTool(
    "swarm_cyd_render_a2ui",
    {
      title: "Render Custom A2UI Surface on CYD",
      description:
        "Pushes a custom a2ui.org-style interactive UI surface (with optional spoken TTS, chime, TTL, and waitForAction touch response) straight to the 2.8\" CYD Color Touch Commander.",
      inputSchema: {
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
        gauge: z
          .object({
            label: z.string().max(12),
            valueText: z.string().max(10).optional(),
            pct: z.number().min(0).max(100),
            accent: z.enum(A2UI_ACCENTS).optional(),
          })
          .optional(),
        sparkline: z
          .object({
            label: z.string().max(16),
            unit: z.string().max(6).optional(),
            points: z.array(z.number().min(0).max(100)).min(1).max(20),
            accent: z.enum(A2UI_ACCENTS).optional(),
          })
          .optional(),
        metrics: z
          .array(
            z.object({
              label: z.string().max(10),
              value: z.union([z.string().max(10), z.number()]),
              accent: z.enum(A2UI_ACCENTS).optional(),
            }),
          )
          .max(3)
          .optional(),
        widgets: z
          .array(
            z.object({
              id: z.string().min(1).max(18),
              kind: z.enum(A2UI_WIDGET_KINDS),
              label: z.string().min(1).max(20),
              value: z.union([z.number(), z.boolean()]),
              options: z.union([z.string().max(40), z.array(z.string().max(8)).max(4)]).optional(),
              disabled: z.boolean().optional(),
              accent: z.enum(A2UI_ACCENTS).optional(),
            }),
          )
          .max(4)
          .optional(),
        feedItems: z
          .array(
            z.object({
              tag: z.string().max(6),
              text: z.string().max(34),
              accent: z.enum(A2UI_ACCENTS).optional(),
            }),
          )
          .max(5)
          .optional(),
        buttons: z
          .array(
            z.object({
              id: z.string().min(1).max(20),
              label: z.string().min(1).max(14),
              style: z.enum(A2UI_BUTTON_STYLES).optional(),
              disabled: z.boolean().optional(),
            }),
          )
          .max(4)
          .optional(),
        components: z.array(AnyObj).optional(),
        dataModel: AnyObj.optional(),
        speak: z.string().max(140).optional(),
        chime: z.enum(["none", "alert", "done", "question", "ack", "chime", "identify"]).optional(),
        ttlMs: z.number().int().min(3000).max(300000).optional(),
        waitForAction: z.boolean().optional(),
        clear: z.boolean().optional(),
      },
      outputSchema: {
        ok: z.boolean(),
        cleared: z.boolean().optional(),
        surface: AnyObj.optional(),
        action: AnyObj.nullable().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => {
      if (args.clear) {
        cyd.clearCustomSurface(null, true);
        return okResult({ ok: true, cleared: true });
      }
      const { surface, waitForAction } = isA2uiPresetId(args.presetId)
        ? cyd.pushPreset(args.presetId, (args.chime as CydChimeKind | undefined) ?? "done")
        : cyd.pushCustomSurface(
            args as unknown as A2uiSurfaceInput & { ttlMs?: number; chime?: CydChimeKind },
          );
      if (args.speak?.trim()) {
        void cyd.speak(args.speak).catch(() => {});
      }
      if (args.waitForAction) {
        const action = await waitForAction;
        return okResult({
          ok: true,
          surface: surface as unknown as Record<string, unknown>,
          action: (action as unknown as Record<string, unknown>) ?? null,
        });
      }
      return okResult({ ok: true, surface: surface as unknown as Record<string, unknown> });
    },
  );

  // 18. swarm_cyd_speak
  server.registerTool(
    "swarm_cyd_speak",
    {
      title: "Speak Aloud on CYD Speaker",
      description: "Synthesizes a short message to 8 kHz PCM and plays it aloud on the CYD GPIO 26 speaker (and/or triggers a chime).",
      inputSchema: {
        text: z.string().max(140).optional().describe("Message to speak aloud (defaults to live swarm briefing)"),
        chime: z.enum(["none", "alert", "done", "question", "ack", "chime", "identify"]).optional(),
      },
      outputSchema: {
        ok: z.boolean(),
        audioId: z.number().optional(),
        audioLen: z.number().optional(),
        text: z.string().optional(),
        chime: z.string().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => {
      const chime = args.chime as CydChimeKind | undefined;
      if (!args.text?.trim() && chime && chime !== "none") {
        cyd.triggerChime(chime);
        return okResult({ ok: true, chime });
      }
      const res = await cyd.speak(args.text, chime);
      return okResult({ ok: true, ...res });
    },
  );

  // 19. swarm_cyd_status
  server.registerTool(
    "swarm_cyd_status",
    {
      title: "Get CYD Commander Status",
      description: "Returns CYD 2.8\" online state, active A2UI surface, commentary log, audio state, and last touch action.",
      inputSchema: {},
      outputSchema: {
        online: z.boolean(),
        mac: z.string(),
        rssi: z.number(),
        lastSeenMs: z.number(),
        view: z.string(),
        theme: z.string(),
        muted: z.boolean(),
        voiceEnabled: z.boolean(),
        chimesEnabled: z.boolean(),
        chimeId: z.number(),
        chime: z.string(),
        audioId: z.number(),
        audioLen: z.number(),
        speakerGain: z.number(),
        calibrateSeq: z.number(),
        stackCount: z.number(),
        stackIndex: z.number(),
        diagnostics: AnyObj,
        activeSurface: AnyObj,
        commentary: z.array(AnyObj),
        lastAction: AnyObj.nullable(),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => okResult(cyd.getStatus() as unknown as Record<string, unknown>),
  );
}
