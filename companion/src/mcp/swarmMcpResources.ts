import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { A2UI_WIDGET_CATALOG } from "../a2uiLibrary.js";
import { formatActivityLog } from "../httpUtils.js";
import { STUDIO_DEVICE_IDS } from "../studioTypes.js";
import { collectSystemDiagnostics } from "./diagnostics.js";
import type { SwarmMcpDeps } from "./swarmMcpServer.js";

function readRepoDoc(repoRoot: string, relPath: string): string {
  try {
    return readFileSync(join(repoRoot, relPath), "utf8");
  } catch {
    return `# ${relPath}\n\n(File not found at ${relPath})`;
  }
}

export function registerSwarmResourcesAndPrompts(
  server: McpServer,
  deps: SwarmMcpDeps,
  getStatusPayload: () => Record<string, unknown>,
): void {
  const { store, transport, networkAdmin, repoRoot } = deps;

  const getDiag = () =>
    collectSystemDiagnostics({
      store,
      networkAdmin,
      transport,
      repoRoot,
      ...(deps.logDir ? { logDir: deps.logDir } : {}),
    });

  // 6 Resources
  server.registerResource(
    "status",
    "swarm://status",
    { title: "Live 32Swarm Status", mimeType: "application/json" },
    async (uri) => ({
      contents: [
        { uri: uri.href, mimeType: "application/json", text: JSON.stringify(getStatusPayload(), null, 2) },
      ],
    }),
  );

  server.registerResource(
    "diagnostics",
    "swarm://diagnostics",
    { title: "System Diagnostics", mimeType: "application/json" },
    async (uri) => ({
      contents: [
        { uri: uri.href, mimeType: "application/json", text: JSON.stringify(await getDiag(), null, 2) },
      ],
    }),
  );

  server.registerResource(
    "espnow-protocol",
    "swarm://protocols/espnow",
    { title: "ESP-NOW Wire Protocol", mimeType: "text/markdown" },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: "text/markdown", text: readRepoDoc(repoRoot, "PROTOCOL.md") }],
    }),
  );

  server.registerResource(
    "lora-protocol",
    "swarm://protocols/lora",
    { title: "LoRa v2 Wire Protocol", mimeType: "text/markdown" },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: "text/markdown", text: readRepoDoc(repoRoot, "LORA_PROTOCOL.md") }],
    }),
  );

  server.registerResource(
    "tailscale-guide",
    "swarm://guides/tailscale-wifi",
    { title: "Wi-Fi & Tailscale Guide", mimeType: "text/markdown" },
    async (uri) => ({
      contents: [{ uri: uri.href, mimeType: "text/markdown", text: readRepoDoc(repoRoot, "TAILSCALE_WIFI.md") }],
    }),
  );

  server.registerResource(
    "recent-logs",
    "swarm://logs/recent",
    { title: "Recent Sanitized Logs & Activity", mimeType: "text/plain" },
    async (uri) => {
      const diag = await getDiag();
      const activity = store.getEvents().slice(0, 25).map(formatActivityLog);
      const text = [
        "=== Activity Feed ===",
        ...activity,
        "",
        "=== Daemon stdout (sanitized) ===",
        ...diag.logs.stdoutTail,
        "",
        "=== Daemon stderr (sanitized) ===",
        ...diag.logs.stderrTail,
      ].join("\n");
      return { contents: [{ uri: uri.href, mimeType: "text/plain", text }] };
    },
  );

  server.registerResource(
    "questions",
    "swarm://questions",
    { title: "Interactive Hardware Questions", mimeType: "application/json" },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify(
            {
              activeQuestion: deps.questions.getActiveQuestion(),
              questions: deps.questions.listQuestions(),
            },
            null,
            2,
          ),
        },
      ],
    }),
  );

  server.registerResource(
    "roster",
    "swarm://roster",
    { title: "Dynamic Swarm Roster", mimeType: "application/json" },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify(
            {
              faces: deps.store.getBoards(),
              superNodes: deps.store.getSuperNodes(),
              removed: deps.roster.getRemovedNodes(),
            },
            null,
            2,
          ),
        },
      ],
    }),
  );

  server.registerResource(
    "cyd",
    "swarm://cyd",
    { title: "CYD 2.8\" Mobile Commander Status & A2UI Surface", mimeType: "application/json" },
    async (uri) => ({
      contents: [
        { uri: uri.href, mimeType: "application/json", text: JSON.stringify(deps.cyd.getStatus(), null, 2) },
      ],
    }),
  );

  server.registerResource(
    "cyd-a2ui-catalog",
    "swarm://cyd/a2ui-catalog",
    { title: "CYD A2UI v0.9 Self-Describing Widget Catalog & Presets", mimeType: "application/json" },
    async (uri) => ({
      contents: [
        { uri: uri.href, mimeType: "application/json", text: JSON.stringify(A2UI_WIDGET_CATALOG, null, 2) },
      ],
    }),
  );

  server.registerResource(
    "orb-status",
    "swarm://orb/status",
    { title: '32Swarm Orb 1.75" AMOLED Status, Battery & A2UI Surface', mimeType: "application/json" },
    async (uri) => ({
      contents: [
        { uri: uri.href, mimeType: "application/json", text: JSON.stringify(deps.orb.getStatus(), null, 2) },
      ],
    }),
  );

  for (const deviceId of STUDIO_DEVICE_IDS) {
    server.registerResource(
      `studio-${deviceId}`,
      `swarm://studio/${deviceId}`,
      { title: `32Swarm Face Studio Project (${deviceId})`, mimeType: "application/json" },
      async (uri) => ({
        contents: [
          { uri: uri.href, mimeType: "application/json", text: JSON.stringify(deps.studio.loadProject(deviceId), null, 2) },
        ],
      }),
    );
  }

  // 3 Prompts
  server.registerPrompt(
    "setup_new_board",
    {
      title: "Set Up a New 32Swarm Board",
      description:
        "Step-by-step flashing and verification walkthrough for an ESP32-C3 OLED or Heltec WiFi LoRa 32 V4.3 board.",
      argsSchema: { boardType: z.enum(["esp32c3", "heltec_v4"]) },
    },
    async ({ boardType }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text:
              boardType === "heltec_v4"
                ? "Help me set up a Heltec WiFi LoRa 32 V4.3 Super-Node. First remind me to screw on the 915 MHz antenna before powering on, then run `swarm_diagnose_system` to verify USB ports and PlatformIO, guide flashing with `pio run -e heltec_v4_super -t upload`, and confirm the board appears via `swarm_get_status` and `swarm_identify_node`."
                : 'Help me set up a 0.42" ESP32-C3 OLED Desk Face. Run `swarm_diagnose_system` to verify USB ports and PlatformIO, guide flashing with `pio run -e esp32c3_oled -t upload`, and verify the board appears via `swarm_get_status` and `swarm_identify_node`.',
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "troubleshoot_swarm",
    {
      title: "Troubleshoot 32Swarm",
      description:
        "Runs live diagnostics and investigates offline boards, weak RF signals, hook wiring, or Wi-Fi issues.",
      argsSchema: { symptom: z.string().optional() },
    },
    async ({ symptom }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: `Diagnose my 32Swarm setup${symptom ? ` (symptom: ${symptom})` : ""}. Call \`swarm_diagnose_system\` and read \`swarm://logs/recent\`, summarize every anomaly found, and propose exact concrete fixes.`,
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "configure_wifi_tailscale",
    {
      title: "Configure Wi-Fi & Tailscale Funnel",
      description:
        "Scans 2.4 GHz networks on the Heltec board, checks ESP32 compatibility, and provisions Wi-Fi + Tailscale Funnel over USB.",
      argsSchema: {},
    },
    async () => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: "Guide me through configuring 2.4 GHz Wi-Fi and Tailscale Funnel for my Heltec V4.3 boards. Call `swarm_wifi_scan` and `swarm_network_status`, warn me about any 5/6 GHz, MLO, WPA3-only, or Enterprise incompatibilities, recommend the strongest compatible 2.4 GHz SSID, and use `swarm_configure_wifi` only after I confirm credentials.",
          },
        },
      ],
    }),
  );
}
