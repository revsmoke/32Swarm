import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { SWARM_MOODS } from "../protocol.js";
import { STUDIO_DEVICE_IDS } from "../studioTypes.js";

const BASE_URL = (process.env.SWARM_URL ?? process.env.SWARM_FACES_URL ?? "http://127.0.0.1:4242").replace(/\/+$/, "");
const MoodEnum = z.enum(SWARM_MOODS);
const AnyObj = z.record(z.unknown());

async function daemonFetch(path: string, method = "GET", body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { ok: res.ok, status: res.status, text };
  }
}

async function callDaemonMcp(method: string, params: Record<string, unknown>) {
  const res = await fetch(`${BASE_URL}/mcp`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const raw = await res.text();
  const dataLine = raw
    .split(/\r?\n/)
    .find((l) => l.startsWith("data: "));
  const parsed = JSON.parse(dataLine ? dataLine.slice(6) : raw) as {
    result?: Record<string, unknown>;
    error?: { message?: string };
  };
  if (parsed.error) throw new Error(parsed.error.message || "MCP call failed");
  return parsed.result ?? {};
}

function asToolRes(data: Record<string, unknown>) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
    structuredContent: data,
  };
}

const server = new McpServer({ name: "32swarm-stdio", version: "1.0.0" });

server.registerTool(
  "swarm_get_status",
  {
    title: "Get 32Swarm Status",
    description: "Returns live boards, super-nodes, virtual sessions, events, and transport status from the running 32Swarm daemon.",
    inputSchema: {},
    outputSchema: AnyObj,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  async () => asToolRes(await daemonFetch("/api/boards")),
);

server.registerTool(
  "swarm_diagnose_system",
  {
    title: "Diagnose 32Swarm System",
    description: "Runs full live 32Swarm diagnostics via the running daemon.",
    inputSchema: {},
    outputSchema: AnyObj,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  async () => {
    const r = await callDaemonMcp("tools/call", { name: "swarm_diagnose_system", arguments: {} });
    const sc = (r.structuredContent as Record<string, unknown>) ?? r;
    return asToolRes(sc);
  },
);

server.registerTool(
  "swarm_send_micro_message",
  {
    title: "Send Micro-Message to OLEDs",
    description: "Beams a timed micro-message popup to your physical OLED boards and Super-Nodes.",
    inputSchema: {
      target: z.union([z.string(), z.number()]).optional(),
      title: z.string().max(15).optional(),
      text: z.string().min(1).max(60),
      mood: MoodEnum.optional(),
      durationMs: z.number().int().min(1500).max(30000).optional(),
    },
    outputSchema: AnyObj,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  async (args) => asToolRes(await daemonFetch("/api/boards/message", "POST", args)),
);

server.registerTool(
  "swarm_broadcast_mood",
  {
    title: "Broadcast Mood to All Boards",
    description: "Sets mood across all physical 32Swarm OLED boards.",
    inputSchema: {
      mood: MoodEnum,
      label: z.string().max(15).optional(),
      subtext: z.string().max(19).optional(),
    },
    outputSchema: AnyObj,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  async (args) => asToolRes(await daemonFetch("/api/swarm/broadcast", "POST", args)),
);

server.registerTool(
  "swarm_wifi_scan",
  {
    title: "Scan 2.4 GHz Wi-Fi via ESP32",
    description: "Triggers a live 2.4 GHz Wi-Fi scan on the Heltec V4.3 Super-Conductor.",
    inputSchema: {},
    outputSchema: AnyObj,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  async () => asToolRes(await daemonFetch("/api/network/scan", "POST", {})),
);

server.registerTool(
  "swarm_ask_question",
  {
    title: "Ask Interactive Hardware Question",
    description:
      "Sends a Yes/No or multiple-choice (2-4 options) question to physical OLED boards, Super-Nodes, and HUD, waiting by default for the user's button press.",
    inputSchema: {
      prompt: z.string().min(1).max(80),
      options: z.array(z.string().min(1).max(24)).min(2).max(4).optional(),
      target: z.union([z.string(), z.number()]).optional(),
      timeoutMs: z.number().int().min(5000).max(300000).optional(),
      waitForAnswer: z.boolean().optional(),
    },
    outputSchema: AnyObj,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  async (args) =>
    asToolRes(
      await daemonFetch("/api/questions", "POST", {
        ...args,
        wait: args.waitForAnswer !== false,
      }),
    ),
);

server.registerTool(
  "swarm_get_question_status",
  {
    title: "Get Hardware Question Status",
    description: "Returns active and recent hardware questions or a specific question by ID.",
    inputSchema: { id: z.number().int().min(1).optional() },
    outputSchema: AnyObj,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  async (args) =>
    asToolRes(await daemonFetch(args.id !== undefined ? `/api/questions/${args.id}` : "/api/questions")),
);

server.registerTool(
  "swarm_list_roster",
  {
    title: "List Dynamic Swarm Roster",
    description: "Returns active Swarm Faces, Super-Nodes, and removed/excluded nodes.",
    inputSchema: {},
    outputSchema: AnyObj,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  async () => asToolRes(await daemonFetch("/api/swarm/roster")),
);

server.registerTool(
  "swarm_add_node",
  {
    title: "Add Node to 32Swarm",
    description: "Adds or re-enrolls an ESP32-C3 Swarm Face or Heltec SUPER-SAT by MAC address.",
    inputSchema: {
      mac: z.string().min(11).max(24),
      kind: z.enum(["face", "super"]).optional(),
      slot: z.number().int().min(1).max(32).optional(),
      label: z.string().max(15).optional(),
    },
    outputSchema: AnyObj,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  async (args) => asToolRes(await daemonFetch("/api/swarm/nodes", "POST", args)),
);

server.registerTool(
  "swarm_remove_node",
  {
    title: "Remove Node from 32Swarm",
    description: "Removes a Swarm Face or SUPER-SAT by MAC address or slot (e.g. '#6').",
    inputSchema: { target: z.string().min(1).max(32) },
    outputSchema: AnyObj,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  async (args) =>
    asToolRes(await daemonFetch(`/api/swarm/nodes/${encodeURIComponent(args.target)}`, "DELETE")),
);

server.registerTool(
  "swarm_cyd_render_a2ui",
  {
    title: "Render Custom A2UI Surface on CYD",
    description: "Pushes an interactive a2ui.org-style surface to the 2.8\" CYD Color Touch Commander.",
    inputSchema: {
      surfaceId: z.string().max(24).optional(),
      layout: z.enum(["face", "card", "overview"]).optional(),
      title: z.string().max(24).optional(),
      headline: z.string().max(28).optional(),
      subtext: z.string().max(34).optional(),
      body: z.string().max(96).optional(),
      buttons: z.array(AnyObj).max(4).optional(),
      speak: z.string().max(140).optional(),
      ttlMs: z.number().int().min(3000).max(300000).optional(),
      waitForAction: z.boolean().optional(),
      clear: z.boolean().optional(),
    },
    outputSchema: AnyObj,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  async (args) => asToolRes(await daemonFetch("/api/cyd/a2ui", "POST", args)),
);

server.registerTool(
  "swarm_cyd_speak",
  {
    title: "Speak Aloud on CYD Speaker",
    description: "Speaks a message aloud and/or triggers a chime on the CYD Commander speaker.",
    inputSchema: { text: z.string().max(140).optional(), chime: z.string().optional() },
    outputSchema: AnyObj,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  async (args) => asToolRes(await daemonFetch("/api/cyd/speak", "POST", args)),
);

server.registerTool(
  "swarm_cyd_status",
  {
    title: "Get CYD Commander Status",
    description: "Returns live CYD 2.8\" Commander online state, active A2UI surface, and commentary.",
    inputSchema: {},
    outputSchema: AnyObj,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  async () => asToolRes(await daemonFetch("/api/cyd/status")),
);

server.registerResource("status", "swarm://status", { title: "Live 32Swarm Status", mimeType: "application/json" }, async (uri) => ({
  contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(await daemonFetch("/api/boards"), null, 2) }],
}));

server.registerResource("questions", "swarm://questions", { title: "Interactive Hardware Questions", mimeType: "application/json" }, async (uri) => ({
  contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(await daemonFetch("/api/questions"), null, 2) }],
}));

server.registerResource("roster", "swarm://roster", { title: "Dynamic Swarm Roster", mimeType: "application/json" }, async (uri) => ({
  contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(await daemonFetch("/api/swarm/roster"), null, 2) }],
}));

server.registerTool(
  "swarm_studio_get_project",
  {
    title: "Get 32Swarm Face Studio Project",
    description: "Returns the saved 32Swarm Face Studio layout project and lint summary for a device profile.",
    inputSchema: { deviceId: z.enum(STUDIO_DEVICE_IDS).default("orb_amoled_175") },
    outputSchema: AnyObj,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  async (args) => asToolRes(await daemonFetch(`/api/studio/project/${encodeURIComponent(args.deviceId)}`)),
);

server.registerTool(
  "swarm_studio_push_preview",
  {
    title: "Push Live Studio Preview to Swarm Orb",
    description: "Activates or clears live Face Studio preview on the physical 1.75\" Swarm Orb AMOLED.",
    inputSchema: { screenId: z.string().max(24).optional(), clear: z.boolean().optional() },
    outputSchema: AnyObj,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  async (args) => asToolRes(await daemonFetch("/api/studio/preview/orb", "POST", args)),
);

server.registerResource("cyd", "swarm://cyd", { title: "CYD 2.8\" Mobile Commander", mimeType: "application/json" }, async (uri) => ({
  contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(await daemonFetch("/api/cyd/status"), null, 2) }],
}));

for (const deviceId of STUDIO_DEVICE_IDS) {
  server.registerResource(`studio-${deviceId}`, `swarm://studio/${deviceId}`, { title: `32Swarm Face Studio (${deviceId})`, mimeType: "application/json" }, async (uri) => ({
    contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(await daemonFetch(`/api/studio/project/${deviceId}`), null, 2) }],
  }));
}

const transport = new StdioServerTransport();
await server.connect(transport);
