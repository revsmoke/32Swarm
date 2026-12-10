import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { enrollSwarmNode, getRosterSnapshot, removeSwarmNode } from "../rosterRoutes.js";
import type { SwarmMcpDeps } from "./swarmMcpServer.js";

const AnyObj = z.record(z.unknown());

function okResult(structuredContent: Record<string, unknown>, summary?: string) {
  return {
    content: [{ type: "text" as const, text: summary ?? JSON.stringify(structuredContent, null, 2) }],
    structuredContent,
  };
}

export function registerSwarmRosterTools(server: McpServer, deps: SwarmMcpDeps): void {
  const { store, roster, questions, superSync, transport, nextTick, logger } = deps;
  const actionCtx = {
    store,
    roster,
    questions,
    superSync,
    dispatch: (cmd: Parameters<typeof transport.send>[0]) => transport.send(cmd),
    nextTick,
    logger,
  };

  // 14. swarm_list_roster
  server.registerTool(
    "swarm_list_roster",
    {
      title: "List Dynamic Swarm Roster",
      description:
        "Returns active ESP32-C3 Swarm Faces, active Heltec V4.3 Super-Nodes, and excluded/removed nodes (including live nearby beacon telemetry).",
      inputSchema: {},
      outputSchema: {
        faces: z.array(AnyObj),
        superNodes: z.array(AnyObj),
        removed: z.array(AnyObj),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => okResult(getRosterSnapshot(store, roster) as unknown as Record<string, unknown>),
  );

  // 15. swarm_add_node
  server.registerTool(
    "swarm_add_node",
    {
      title: "Add Node to 32Swarm",
      description:
        "Dynamically adds (or re-enrolls) an ESP32-C3 Swarm Face or Heltec V4.3 SUPER-SAT by MAC address, un-removing it from exclusions and replaying any active question.",
      inputSchema: {
        mac: z.string().min(11).max(24).describe("Board MAC address (AA:BB:CC:DD:EE:FF)"),
        kind: z.enum(["face", "super"]).optional().describe('Node kind: "face" (default) or "super"'),
        slot: z.number().int().min(1).max(32).optional().describe("Optional preferred slot number for a face"),
        label: z.string().max(15).optional().describe("Optional initial label"),
      },
      outputSchema: {
        ok: z.boolean(),
        kind: z.string().optional(),
        node: AnyObj.optional(),
        error: z.string().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      const res = enrollSwarmNode(actionCtx, {
        mac: args.mac,
        ...(args.kind !== undefined ? { kind: args.kind } : {}),
        ...(args.slot !== undefined ? { slot: args.slot } : {}),
        ...(args.label !== undefined ? { label: args.label } : {}),
      });
      if (!res.ok) return okResult({ ok: false, error: res.error });
      return okResult({ ok: true, kind: res.kind, node: res.node as Record<string, unknown> });
    },
  );

  // 16. swarm_remove_node
  server.registerTool(
    "swarm_remove_node",
    {
      title: "Remove Node from 32Swarm",
      description:
        "Dynamically removes an ESP32-C3 Swarm Face or Heltec SUPER-SAT by MAC address or slot number (e.g. '#6' or '6'). Refuses removing an active connected SUPER-CND.",
      inputSchema: {
        target: z.string().min(1).max(32).describe("Board MAC address or slot (e.g. '#6', '6', or 'AA:BB:CC:DD:EE:FF')"),
      },
      outputSchema: {
        ok: z.boolean(),
        removed: AnyObj.optional(),
        error: z.string().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => {
      const res = removeSwarmNode(actionCtx, args.target);
      if (!res.ok) return okResult({ ok: false, error: res.error });
      return okResult({ ok: true, removed: res.removed as Record<string, unknown> });
    },
  );
}
