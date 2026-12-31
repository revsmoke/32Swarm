import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { McpClientManager } from "../src/mcp/mcpClientManager.js";
import { NetworkAdminService } from "../src/networkAdmin.js";
import { MockSwarmTransport } from "../src/serialBridge.js";
import { createCompanionServer, type CompanionServer } from "../src/server.js";

describe("Phase 17: 32Swarm MCP Server (/mcp) & Built-In MCP Client Manager", () => {
  const tempDirs: string[] = [];
  let server: CompanionServer | null = null;
  let manager: McpClientManager | null = null;

  function makeTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "swarm-mcp-test-"));
    tempDirs.push(dir);
    return dir;
  }

  function makeFastNetworkAdmin(dir: string): NetworkAdminService {
    const admin = new NetworkAdminService({
      configPath: join(dir, "network.json"),
      execCmd: async (cmd) => {
        if (cmd === "networksetup") return "Preferred networks on en0:\n\tHome-2.4G\n";
        if (cmd === "ipconfig") return "LinkStatusActive : TRUE\nSSID : Home-2.4G\n";
        if (cmd === "system_profiler") {
          return "Current Network Information:\n  Home-2.4G:\n    Channel: 6 (2.4GHz, 20MHz)\n    Security: WPA2 Personal\n";
        }
        throw new Error("unavailable");
      },
    });
    admin.saveConfig({
      ssid: "Home-2.4G",
      pass: "TOP_SECRET_WIFI_PASS_XYZ",
      url: "http://192.168.1.50:4242",
      token: "TOP_SECRET_BEARER_XYZ",
    });
    return admin;
  }

  afterEach(async () => {
    if (manager) {
      await manager.closeAll();
      manager = null;
    }
    if (server) {
      await server.close();
      server = null;
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  it("enforces DNS-rebinding Host/Origin/Proxy 403 guards on /mcp and 403/415 on /api/mcp-clients", async () => {
    const dir = makeTempDir();
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      networkAdmin: makeFastNetworkAdmin(dir),
      mcpClientsPath: join(dir, "mcp-clients.json"),
    });
    const { port, url } = await server.start();

    // Test Host: evil.com via raw Node http.request (fetch forbids overriding Host)
    const { request } = await import("node:http");
    const badHostStatus = await new Promise<number>((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port,
          path: "/mcp",
          method: "POST",
          headers: {
            Host: "evil.com",
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
          },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on("error", reject);
      req.end("{}");
    });
    expect(badHostStatus).toBe(403);

    // Cross-origin & proxy headers rejected with 403 on /mcp
    expect(
      (
        await fetch(`${url}/mcp`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
          body: "{}",
        })
      ).status,
    ).toBe(403);

    expect(
      (
        await fetch(`${url}/mcp`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Forwarded-For": "1.2.3.4" },
          body: "{}",
        })
      ).status,
    ).toBe(403);

    expect(
      (
        await fetch(`${url}/mcp`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Tailscale-Funnel-Request": "1" },
          body: "{}",
        })
      ).status,
    ).toBe(403);

    // /api/mcp-clients enforces 415 on non-JSON POST and 403 on proxy headers
    expect(
      (
        await fetch(`${url}/api/mcp-clients`, {
          method: "POST",
          headers: { "Content-Type": "text/plain" },
          body: "{}",
        })
      ).status,
    ).toBe(415);

    expect(
      (
        await fetch(`${url}/api/mcp-clients`, {
          headers: { "X-Forwarded-For": "9.9.9.9" },
        })
      ).status,
    ).toBe(403);
  });

  it("completes real E2E MCP Client <-> /mcp Server round-trip for 11 tools, 6 resources, 3 prompts, and sendToBoards piping", async () => {
    const dir = makeTempDir();
    const logDir = join(dir, "logs");
    const clientsPath = join(dir, "mcp-clients.json");
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    const netAdmin = makeFastNetworkAdmin(dir);

    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      networkAdmin: netAdmin,
      mcpClientsPath: clientsPath,
      logDir,
    });
    const { url } = await server.start();

    // Create a fake log file containing a sensitive token to verify diagnostics redaction
    const { mkdirSync } = await import("node:fs");
    mkdirSync(logDir, { recursive: true });
    writeFileSync(
      join(logDir, "32swarm.log"),
      '[swarm-faces] boot ok\nAuthorization: Bearer LEAKED_TOKEN_999\n{"pass":"LEAKED_PASS_888"}\n',
    );

    // 1. Connect directly with official MCP SDK StreamableHTTPClientTransport to inspect prompts/resources/tools
    const directClient = new Client({ name: "vitest-mcp-client", version: "1.0.0" });
    const directTransport = new StreamableHTTPClientTransport(new URL(`${url}/mcp`));
    await directClient.connect(directTransport);

    const toolsList = await directClient.listTools();
    expect(toolsList.tools.map((t) => t.name).sort()).toEqual([
      "swarm_add_node",
      "swarm_ask_question",
      "swarm_broadcast_mood",
      "swarm_configure_wifi",
      "swarm_control_demo_or_reset",
      "swarm_cyd_render_a2ui",
      "swarm_cyd_speak",
      "swarm_cyd_status",
      "swarm_diagnose_system",
      "swarm_get_question_status",
      "swarm_get_status",
      "swarm_identify_node",
      "swarm_list_roster",
      "swarm_network_status",
      "swarm_orb_chime",
      "swarm_orb_speak",
      "swarm_orb_status",
      "swarm_orb_surface",
      "swarm_remove_node",
      "swarm_send_micro_message",
      "swarm_set_board_state",
      "swarm_studio_get_project",
      "swarm_studio_push_preview",
      "swarm_swap_or_assign",
      "swarm_wifi_scan",
    ]);

    const resourcesList = await directClient.listResources();
    expect(resourcesList.resources.map((r) => r.uri).sort()).toEqual([
      "swarm://cyd",
      "swarm://cyd/a2ui-catalog",
      "swarm://diagnostics",
      "swarm://guides/tailscale-wifi",
      "swarm://logs/recent",
      "swarm://orb/status",
      "swarm://protocols/espnow",
      "swarm://protocols/lora",
      "swarm://questions",
      "swarm://roster",
      "swarm://status",
      "swarm://studio/cyd_28_commander",
      "swarm://studio/esp32c3_oled",
      "swarm://studio/heltec_v4_super",
      "swarm://studio/orb_amoled_175",
    ]);

    const promptsList = await directClient.listPrompts();
    expect(promptsList.prompts.map((p) => p.name).sort()).toEqual([
      "configure_wifi_tailscale",
      "setup_new_board",
      "troubleshoot_swarm",
    ]);

    // Call swarm_get_status -> structuredContent + content
    const statusCall = await directClient.callTool({ name: "swarm_get_status", arguments: {} });
    const statusStruct = statusCall.structuredContent as {
      boards: unknown[];
      superNodes: unknown[];
    };
    expect(statusStruct.boards).toHaveLength(4);
    expect(statusStruct.superNodes).toHaveLength(1);

    // Call swarm_diagnose_system -> rich diagnostics with ZERO leaked secrets!
    const diagCall = await directClient.callTool({ name: "swarm_diagnose_system", arguments: {} });
    const diagStr = JSON.stringify(diagCall.structuredContent);
    expect(diagStr).toContain("transport");
    expect(diagStr).toContain("hooks");
    expect(diagStr).not.toContain("TOP_SECRET_WIFI_PASS_XYZ");
    expect(diagStr).not.toContain("TOP_SECRET_BEARER_XYZ");
    expect(diagStr).not.toContain("LEAKED_TOKEN_999");
    expect(diagStr).not.toContain("LEAKED_PASS_888");

    // Call swarm_send_micro_message -> delivers to mock boards & records activity event
    const msgCall = await directClient.callTool({
      name: "swarm_send_micro_message",
      arguments: {
        target: "all",
        title: "MCP Test",
        text: "Hello from MCP!",
        mood: "done",
        durationMs: 6000,
      },
    });
    expect(msgCall.structuredContent).toMatchObject({
      ok: true,
      target: "all",
      title: "MCP Test",
    });
    expect(server.store.getBoards()[0]!.microMessage?.text).toBe("Hello from MCP!");

    // Call swarm_wifi_scan & swarm_identify_node
    const scanCall = await directClient.callTool({ name: "swarm_wifi_scan", arguments: {} });
    expect((scanCall.structuredContent as { espScanCount: number }).espScanCount).toBe(3);

    const idCall = await directClient.callTool({
      name: "swarm_identify_node",
      arguments: { mac: "90:70:69:83:77:A8" },
    });
    expect(idCall.structuredContent).toMatchObject({ ok: true, kind: "super_node" });

    // Read resources
    const resStatus = await directClient.readResource({ uri: "swarm://status" });
    expect(JSON.parse((resStatus.contents[0] as { text: string }).text).boards).toHaveLength(4);

    const resProto = await directClient.readResource({ uri: "swarm://protocols/espnow" });
    expect((resProto.contents[0] as { text: string }).text).toContain("SwarmPacket");

    // Get prompt
    const promptRes = await directClient.getPrompt({
      name: "setup_new_board",
      arguments: { boardType: "heltec_v4" },
    });
    expect(promptRes.messages.length).toBeGreaterThan(0);
    expect(JSON.stringify(promptRes.messages)).toContain("heltec_v4_super");

    await directClient.close();

    // 2. Test Built-in MCP Client Manager + /api/mcp-clients REST + 0600 masking + sendToBoards!
    const addRes = await fetch(`${url}/api/mcp-clients`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Self 32Swarm",
        transport: "streamable-http",
        url: `${url}/mcp`,
        headers: { "X-Api-Key": "SUPER_SECRET_CLIENT_KEY" },
      }),
    });
    expect(addRes.status).toBe(201);
    const added = (await addRes.json()) as {
      ok: boolean;
      server: { id: string; hasHeaders: boolean; headerKeys: string[] };
    };
    expect(added.ok).toBe(true);
    expect(added.server.hasHeaders).toBe(true);
    expect(added.server.headerKeys).toEqual(["X-Api-Key"]);
    expect(JSON.stringify(added)).not.toContain("SUPER_SECRET_CLIENT_KEY");
    expect(statSync(clientsPath).mode & 0o777).toBe(0o600);

    // Connect via REST -> discovers 11 tools, 6 resources, 3 prompts
    const connRes = await fetch(
      `${url}/api/mcp-clients/${encodeURIComponent(added.server.id)}/connect`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      },
    );
    expect(connRes.status).toBe(200);
    const connBody = (await connRes.json()) as {
      ok: boolean;
      server: { connected: boolean; tools: unknown[]; resources: unknown[]; prompts: unknown[] };
    };
    expect(connBody.server.connected).toBe(true);
    expect(connBody.server.tools).toHaveLength(25);
    expect(connBody.server.resources).toHaveLength(15);
    expect(connBody.server.prompts).toHaveLength(3);

    // Run tool via /api/mcp-clients/:id/tools/call WITH sendToBoards -> beams straight to OLEDs!
    const pipeRes = await fetch(
      `${url}/api/mcp-clients/${encodeURIComponent(added.server.id)}/tools/call`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "swarm_get_status",
          arguments: {},
          sendToBoards: { target: 1, title: "MCP Pipe", durationMs: 5000 },
        }),
      },
    );
    expect(pipeRes.status).toBe(200);
    const pipeBody = (await pipeRes.json()) as { ok: boolean; pipedToBoards: boolean };
    expect(pipeBody.ok).toBe(true);
    expect(pipeBody.pipedToBoards).toBe(true);
    expect(server.store.getBoards()[0]!.microMessage?.title).toBe("MCP Pipe");

    // Disconnect & remove cleanly
    expect(
      (
        await fetch(
          `${url}/api/mcp-clients/${encodeURIComponent(added.server.id)}/disconnect`,
          { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
        )
      ).status,
    ).toBe(200);
    expect(
      (
        await fetch(`${url}/api/mcp-clients/${encodeURIComponent(added.server.id)}`, {
          method: "DELETE",
        })
      ).status,
    ).toBe(200);
  });
});
