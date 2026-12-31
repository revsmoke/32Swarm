import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { STUDIO_DEVICE_IDS, type StudioDeviceId } from "../studioTypes.js";
import type { SwarmMcpDeps } from "./swarmMcpServer.js";

const AnyObj = z.record(z.unknown());

function okResult(structuredContent: Record<string, unknown>, summary?: string) {
  return {
    content: [{ type: "text" as const, text: summary ?? JSON.stringify(structuredContent, null, 2) }],
    structuredContent,
  };
}

export function registerSwarmStudioTools(server: McpServer, deps: SwarmMcpDeps): void {
  const { studio } = deps;

  server.registerTool(
    "swarm_studio_get_project",
    {
      title: "Get 32Swarm Face Studio Project",
      description: "Returns the saved 32Swarm Face Studio layout project and live ergonomic lint summary for a device profile.",
      inputSchema: {
        deviceId: z.enum(STUDIO_DEVICE_IDS).default("orb_amoled_175"),
      },
      outputSchema: {
        ok: z.boolean(),
        project: AnyObj,
        lint: AnyObj,
        preview: AnyObj,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      const project = studio.loadProject(args.deviceId as StudioDeviceId);
      const lint = studio.lintProject(project);
      return okResult({
        ok: true,
        project: project as unknown as Record<string, unknown>,
        lint: lint as unknown as Record<string, unknown>,
        preview: studio.getSummary(),
      });
    },
  );

  server.registerTool(
    "swarm_studio_push_preview",
    {
      title: "Push Live Studio Preview to Swarm Orb",
      description: "Activates or clears live 32Swarm Face Studio preview on the physical 1.75\" Swarm Orb AMOLED without reflashing.",
      inputSchema: {
        screenId: z.string().max(24).optional().describe("Screen ID from the orb_amoled_175 Studio project"),
        clear: z.boolean().optional().describe("Set true to exit live preview and return to built-in/baked screens"),
      },
      outputSchema: {
        ok: z.boolean(),
        cleared: z.boolean().optional(),
        studioRev: z.number(),
        screen: AnyObj.optional(),
        error: z.string().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => {
      if (args.clear) {
        studio.clearOrbPreview();
        return okResult({ ok: true, cleared: true, studioRev: 0 });
      }
      const res = studio.setOrbPreview(args.screenId ? { screenId: args.screenId } : {});
      if (!res.ok) return okResult({ ok: false, studioRev: studio.getStudioRev(), error: res.error });
      return okResult({
        ok: true,
        studioRev: res.studioRev,
        screen: res.screen as unknown as Record<string, unknown>,
      });
    },
  );
}
