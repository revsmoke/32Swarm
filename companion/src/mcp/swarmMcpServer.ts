import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { SwarmDemoController } from "../demo.js";
import type { CydAgentHarness } from "../cydAgentHarness.js";
import type { NetworkAdminService } from "../networkAdmin.js";
import type { OrbAgentHarness } from "../orbAgentHarness.js";
import { SWARM_MOODS } from "../protocol.js";
import type { QuestionManager } from "../questionManager.js";
import type { Transport } from "../serialBridge.js";
import type { SwarmStore } from "../store.js";
import type { StudioService } from "../studioService.js";
import type { SuperBoardSyncTracker } from "../superBoardSync.js";
import type { SwarmRosterService } from "../swarmRoster.js";
import { collectSystemDiagnostics } from "./diagnostics.js";
import { registerSwarmCydTools } from "./swarmMcpCyd.js";
import { registerSwarmOrbTools } from "./swarmMcpOrb.js";
import { registerSwarmQuestionTools } from "./swarmMcpQuestions.js";
import { registerSwarmResourcesAndPrompts } from "./swarmMcpResources.js";
import { registerSwarmRosterTools } from "./swarmMcpRoster.js";
import { registerSwarmStudioTools } from "./swarmMcpStudio.js";

export interface SwarmMcpDeps {
  store: SwarmStore;
  demo: SwarmDemoController;
  transport: Transport;
  networkAdmin: NetworkAdminService;
  questions: QuestionManager;
  roster: SwarmRosterService;
  cyd: CydAgentHarness;
  orb: OrbAgentHarness;
  studio: StudioService;
  superSync: SuperBoardSyncTracker;
  nextTick: () => number;
  repoRoot: string;
  port: number;
  allowLan: boolean;
  logDir?: string;
  logger?: (line: string) => void;
}

const MoodEnum = z.enum(SWARM_MOODS);
const AnyObj = z.record(z.unknown());

function okResult(structuredContent: Record<string, unknown>, summary?: string) {
  return {
    content: [{ type: "text" as const, text: summary ?? JSON.stringify(structuredContent, null, 2) }],
    structuredContent,
  };
}

export function createSwarmMcpServer(deps: SwarmMcpDeps): McpServer {
  const server = new McpServer({ name: "32swarm", version: "1.0.0" });
  const { store, demo, transport, networkAdmin, repoRoot } = deps;

  const getStatusPayload = () => ({
    boards: store.getBoards(),
    superNodes: store.getSuperNodes(),
    virtualSessions: store.getVirtualSessions(),
    events: store.getEvents(),
    demoRunning: demo.isRunning(),
    transport: transport.status(),
  });

  // 1. swarm_get_status
  server.registerTool(
    "swarm_get_status",
    {
      title: "Get 32Swarm Live Status",
      description: "Returns live physical ESP32-C3 boards, Heltec V4.3 LoRa Super-Nodes, virtual overflow sessions, recent events, demo state, and USB transport status.",
      inputSchema: {},
      outputSchema: {
        boards: z.array(AnyObj),
        superNodes: z.array(AnyObj),
        virtualSessions: z.array(AnyObj),
        events: z.array(AnyObj),
        demoRunning: z.boolean(),
        transport: AnyObj,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => okResult(getStatusPayload()),
  );

  // 2. swarm_diagnose_system
  server.registerTool(
    "swarm_diagnose_system",
    {
      title: "Diagnose 32Swarm System",
      description: "Collects a full live debugging bundle: USB transport health, board/LoRa anomalies, Espressif USB ports, masked Wi-Fi/Tailscale + ESP32 compatibility checks, hook registration health, sanitized daemon logs, and local toolchain status.",
      inputSchema: {},
      outputSchema: {
        timestampMs: z.number(),
        transport: AnyObj,
        anomalies: z.array(z.string()),
        boards: z.array(AnyObj),
        superNodes: z.array(AnyObj),
        virtualSessions: z.array(AnyObj),
        usbBoards: z.array(AnyObj),
        network: AnyObj,
        hooks: AnyObj,
        logs: AnyObj,
        toolchain: AnyObj,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const diag = await collectSystemDiagnostics({
        store,
        networkAdmin,
        transport,
        repoRoot,
        ...(deps.logDir ? { logDir: deps.logDir } : {}),
      });
      return okResult(diag);
    },
  );

  // 3. swarm_send_micro_message
  server.registerTool(
    "swarm_send_micro_message",
    {
      title: "Send Micro-Message to OLEDs",
      description: "Displays a timed popup message overlay on physical ESP32-C3 OLEDs, Heltec LoRa Super-Nodes, and the Web HUD.",
      inputSchema: {
        target: z.union([z.string(), z.number()]).optional().describe('"all", "super", slot number (1..4), or board MAC'),
        title: z.string().max(15).optional().describe("Short header (<=15 chars, default MSG)"),
        text: z.string().min(1).max(60).describe("Message text to display"),
        mood: MoodEnum.optional().describe("Optional accent mood"),
        durationMs: z.number().int().min(1500).max(30000).optional().describe("Display duration in ms (1500..30000, default 8000)"),
      },
      outputSchema: {
        ok: z.boolean(),
        target: z.string().optional(),
        title: z.string().optional(),
        text: z.string().optional(),
        durationMs: z.number().optional(),
        expiresAtMs: z.number().optional(),
        error: z.string().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => {
      const res = store.sendMicroMessage({
        ...(args.target !== undefined ? { target: args.target } : {}),
        ...(args.title !== undefined ? { title: args.title } : {}),
        text: args.text,
        ...(args.mood !== undefined ? { mood: args.mood } : {}),
        ...(args.durationMs !== undefined ? { durationMs: args.durationMs } : {}),
      });
      if (!res) return okResult({ ok: false, error: "Target board not found or empty message" });
      transport.send(res.command);
      return okResult({
        ok: true,
        target: res.target,
        title: res.title,
        text: res.text,
        durationMs: res.durationMs,
        expiresAtMs: res.expiresAtMs,
      });
    },
  );

  // 4. swarm_set_board_state
  server.registerTool(
    "swarm_set_board_state",
    {
      title: "Set Board Face State",
      description: "Sets mood, label, subtext, slot, or identify flash on a physical board by MAC or slot number.",
      inputSchema: {
        mac: z.string().optional(),
        slot: z.number().int().min(1).max(16).optional(),
        mood: MoodEnum.optional(),
        label: z.string().max(15).optional(),
        subtext: z.string().max(19).optional(),
        identify: z.boolean().optional(),
      },
      outputSchema: { ok: z.boolean(), board: AnyObj.optional(), error: z.string().optional() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      const targetBoard = args.mac
        ? store.getBoard(args.mac)
        : args.slot
          ? store.getBoards().find((b) => b.slot === args.slot)
          : undefined;
      if (!targetBoard) return okResult({ ok: false, error: "Board not found (provide mac or slot)" });
      const res = store.setBoardState(targetBoard.mac, {
        ...(args.mood !== undefined ? { mood: args.mood } : {}),
        ...(args.label !== undefined ? { label: args.label } : {}),
        ...(args.subtext !== undefined ? { subtext: args.subtext } : {}),
        ...(args.slot !== undefined ? { slot: args.slot } : {}),
        ...(args.identify !== undefined ? { identify: args.identify } : {}),
      });
      if (!res) return okResult({ ok: false, error: "Failed to update board" });
      transport.send(res.command);
      return okResult({ ok: true, board: res.board });
    },
  );

  // 5. swarm_broadcast_mood
  server.registerTool(
    "swarm_broadcast_mood",
    {
      title: "Broadcast Mood to All Boards",
      description: "Sets the same mood (and optional label/subtext) across all connected physical OLED boards.",
      inputSchema: {
        mood: MoodEnum,
        label: z.string().max(15).optional(),
        subtext: z.string().max(19).optional(),
      },
      outputSchema: { ok: z.boolean(), boardCount: z.number() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      const cmd = store.broadcastMood(args.mood, args.label, args.subtext);
      transport.send(cmd);
      return okResult({ ok: true, boardCount: store.getBoards().length });
    },
  );

  // 6. swarm_identify_node
  server.registerTool(
    "swarm_identify_node",
    {
      title: "Identify Physical Board or Super-Node",
      description: "Triggers the high-contrast Identify flash on a C3 board (by slot or MAC) or a Heltec V4.3 LoRa Super-Node (by MAC).",
      inputSchema: {
        mac: z.string().optional(),
        slot: z.number().int().min(1).max(16).optional(),
      },
      outputSchema: { ok: z.boolean(), kind: z.string().optional(), mac: z.string().optional(), error: z.string().optional() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => {
      if (args.mac) {
        const superId = store.identifySuperNode(args.mac);
        if (superId) {
          transport.send(superId.command);
          const boardRes = store.setBoardState(superId.node.mac, { identify: true });
          if (boardRes) transport.send(boardRes.command);
          return okResult({ ok: true, kind: "super_node", mac: superId.node.mac });
        }
      }
      const board = args.mac
        ? store.getBoard(args.mac)
        : args.slot
          ? store.getBoards().find((b) => b.slot === args.slot)
          : undefined;
      if (!board) return okResult({ ok: false, error: "Matching board or super-node not found" });
      const res = store.setBoardState(board.mac, { identify: true });
      if (!res) return okResult({ ok: false, error: "Identify failed" });
      transport.send(res.command);
      return okResult({ ok: true, kind: "board", mac: board.mac });
    },
  );

  // 7. swarm_swap_or_assign
  server.registerTool(
    "swarm_swap_or_assign",
    {
      title: "Swap Boards or Assign Virtual Session",
      description: "Swaps sessions/faces between two physical boards (macA & macB) OR assigns a virtual overflow session (sessionId) to a physical board (targetMac).",
      inputSchema: {
        macA: z.string().optional(),
        macB: z.string().optional(),
        sessionId: z.string().optional(),
        targetMac: z.string().optional(),
      },
      outputSchema: { ok: z.boolean(), action: z.string().optional(), error: z.string().optional() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => {
      if (args.macA && args.macB) {
        const res = store.swapBoards(args.macA, args.macB);
        if (!res) return okResult({ ok: false, error: "Boards not found or identical" });
        for (const cmd of res.commands) transport.send(cmd);
        return okResult({ ok: true, action: "swapped" });
      }
      if (args.sessionId && args.targetMac) {
        const res = store.assignSessionToBoard(args.sessionId, args.targetMac);
        if (!res) return okResult({ ok: false, error: "Session or target board not found" });
        for (const cmd of res.commands) transport.send(cmd);
        return okResult({ ok: true, action: "assigned" });
      }
      return okResult({ ok: false, error: "Provide (macA, macB) or (sessionId, targetMac)" });
    },
  );

  // 8. swarm_control_demo_or_reset
  server.registerTool(
    "swarm_control_demo_or_reset",
    {
      title: "Control Demo Mode or Reset Idle",
      description: "Starts demo mode, stops demo mode, or clears all sessions and resets every board to idle.",
      inputSchema: {
        action: z.enum(["demo_start", "demo_stop", "reset_idle"]),
      },
      outputSchema: { ok: z.boolean(), action: z.string(), demoRunning: z.boolean() },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      if (args.action === "demo_start") demo.start();
      else if (args.action === "demo_stop") demo.stop();
      else {
        if (demo.isRunning()) demo.stop();
        const prev = store.getAllSessions();
        transport.send(store.clearAllBoards());
        for (const s of prev) transport.send(store.buildSessionRemoveCommand(s.sessionId));
      }
      return okResult({ ok: true, action: args.action, demoRunning: demo.isRunning() });
    },
  );

  // 9. swarm_network_status
  server.registerTool(
    "swarm_network_status",
    {
      title: "Get Wi-Fi, Tailscale & USB Status",
      description: "Returns live Mac LAN IPs, Tailscale status, masked saved Wi-Fi config, Espressif USB ports, and ESP32 Wi-Fi compatibility analysis.",
      inputSchema: {},
      outputSchema: {
        config: AnyObj,
        lanIps: z.array(z.string()),
        port: z.number(),
        allowLan: z.boolean(),
        tailscale: AnyObj,
        usbBoards: z.array(AnyObj),
        wifi: AnyObj,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const ts = transport.status();
      const [tailscale, usbBoards, wifi] = await Promise.all([
        networkAdmin.detectTailscale(),
        networkAdmin.detectUsbBoards(ts.port, ts.mode === "mock"),
        networkAdmin.getWifiSummary(),
      ]);
      return okResult({
        config: networkAdmin.toPublicConfig(),
        lanIps: networkAdmin.detectLanIps(),
        port: deps.port,
        allowLan: deps.allowLan,
        tailscale,
        usbBoards,
        wifi,
      });
    },
  );

  // 10. swarm_wifi_scan
  server.registerTool(
    "swarm_wifi_scan",
    {
      title: "Scan 2.4 GHz Wi-Fi via ESP32",
      description: "Triggers a live 2.4 GHz Wi-Fi scan on the Heltec V4.3 Super-Conductor and returns nearby SSIDs with RSSI, channel, security, and ESP32 compatibility verdicts.",
      inputSchema: {},
      outputSchema: {
        macCurrent: AnyObj,
        networks: z.array(AnyObj),
        defaultSsid: z.string(),
        recommendedAlternative: z.string().nullable(),
        espScanCount: z.number(),
        lastScanMs: z.number(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async () => {
      const wifi = await networkAdmin.scanEsp32Wifi(
        (cmd) => transport.send(cmd),
        transport.status().connected,
      );
      return okResult(wifi as unknown as Record<string, unknown>);
    },
  );

  // 11. swarm_configure_wifi
  server.registerTool(
    "swarm_configure_wifi",
    {
      title: "Save & Push Wi-Fi/Tailscale Config",
      description: "Saves Wi-Fi/Tailscale settings to local 0600 config (never returning raw secrets) and optionally pushes wifi_config over USB Serial to Heltec V4.3 boards or clears NVS.",
      inputSchema: {
        ssid: z.string().max(64).optional(),
        pass: z.string().max(64).optional(),
        url: z.string().max(128).optional(),
        token: z.string().max(128).optional(),
        pushToUsb: z.boolean().optional(),
        ports: z.array(z.string()).optional(),
        clearBoardWifi: z.boolean().optional(),
      },
      outputSchema: {
        ok: z.boolean(),
        config: AnyObj,
        pushResults: z.array(AnyObj).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => {
      const config = networkAdmin.saveConfig({
        ...(args.ssid !== undefined ? { ssid: args.ssid } : {}),
        ...(args.pass !== undefined ? { pass: args.pass } : {}),
        ...(args.url !== undefined ? { url: args.url } : {}),
        ...(args.token !== undefined ? { token: args.token } : {}),
      });
      if (!args.pushToUsb && !args.clearBoardWifi) {
        return okResult({ ok: true, config });
      }
      const ts = transport.status();
      const isMock = ts.mode === "mock";
      const targets =
        args.ports && args.ports.length > 0
          ? args.ports
          : isMock
            ? ["/dev/cu.usbmodem11301"]
            : [ts.port];
      const cmd = networkAdmin.buildWifiConfigCommand(Boolean(args.clearBoardWifi));
      const pushResults = [];
      for (const p of targets) {
        pushResults.push(
          await networkAdmin.provisionUsbBoard(p, cmd, ts.port, (c) => transport.send(c), isMock, ts.connected),
        );
      }
      return okResult({ ok: pushResults.every((r) => r.ok), config, pushResults });
    },
  );

  registerSwarmQuestionTools(server, deps);
  registerSwarmRosterTools(server, deps);
  registerSwarmCydTools(server, deps);
  registerSwarmOrbTools(server, deps);
  registerSwarmStudioTools(server, deps);
  registerSwarmResourcesAndPrompts(server, deps, getStatusPayload);
  return server;
}
