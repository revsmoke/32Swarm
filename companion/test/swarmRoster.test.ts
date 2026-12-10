import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { BoardFlasherService, type SpawnChildLike } from "../src/boardFlasher.js";
import type { ConductorMessage, DaemonCommand } from "../src/protocol.js";
import { MockSwarmTransport } from "../src/serialBridge.js";
import { createCompanionServer, type CompanionServer } from "../src/server.js";
import { SwarmRosterService } from "../src/swarmRoster.js";

describe("Phase 24: Dynamic Swarm Roster (Add / Remove Swarm Faces & Super-Nodes)", () => {
  const tempDirs: string[] = [];
  let server: CompanionServer | null = null;

  function makeTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "swarm-roster-test-"));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  it("persists removed nodes with 0600 permissions, tracks nearby beacons, and reloads across restart", () => {
    const dir = makeTempDir();
    const rosterPath = join(dir, "sub", "roster.json");
    let now = 10_000;
    const svc1 = new SwarmRosterService({ configPath: rosterPath, now: () => now });

    const rec = svc1.markRemoved({
      mac: "aa:bb:cc:dd:ee:06",
      kind: "face",
      lastLabel: "Face #6",
      lastSlot: 6,
    });
    expect(rec.mac).toBe("AA:BB:CC:DD:EE:06");
    expect(svc1.isRemoved("AA:BB:CC:DD:EE:06")).toBe(true);
    expect(statSync(rosterPath).mode & 0o777).toBe(0o600);
    expect(statSync(join(dir, "sub")).mode & 0o777).toBe(0o700);

    // Nearby beacon updates in-memory telemetry without un-removing
    now = 15_000;
    expect(svc1.noteRemovedBeacon("AA:BB:CC:DD:EE:06", "face", -54)).toBe(true);
    expect(svc1.getRemovedNodes()[0]).toMatchObject({
      mac: "AA:BB:CC:DD:EE:06",
      lastHeardMs: 15_000,
      lastRssi: -54,
    });

    // Fresh instance reloads persisted exclusion list
    const svc2 = new SwarmRosterService({ configPath: rosterPath, now: () => now });
    expect(svc2.isRemoved("AA:BB:CC:DD:EE:06")).toBe(true);
    expect(svc2.unremove("AA:BB:CC:DD:EE:06")).toBe(true);
    expect(svc2.isRemoved("AA:BB:CC:DD:EE:06")).toBe(false);
    expect(svc2.getRemovedNodes()).toHaveLength(0);
  });

  it("removes Face (releasing bound session to virtual overflow, ignoring beacons/answers), refuses active SUPER-CND (409), and re-adds with active question replay", async () => {
    const dir = makeTempDir();
    const rosterPath = join(dir, "roster.json");
    const sent: DaemonCommand[] = [];
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    let emitToServer: ((msg: ConductorMessage) => void) | null = null;
    const origOnMsg = transport.onMessage.bind(transport);
    transport.onMessage = (cb) => {
      emitToServer = cb;
      return origOnMsg(cb);
    };
    const origSend = transport.send.bind(transport);
    transport.send = (c: DaemonCommand) => {
      sent.push(c);
      origSend(c);
    };

    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      configPath: join(dir, "network.json"),
      mcpClientsPath: join(dir, "mcp-clients.json"),
      rosterPath,
    });
    const { url } = await server.start();

    // Loopback / Content-Type guards on roster endpoints
    expect(
      (await fetch(`${url}/api/swarm/roster`, { headers: { "X-Forwarded-For": "1.2.3.4" } })).status,
    ).toBe(403);
    expect(
      (
        await fetch(`${url}/api/swarm/nodes`, {
          method: "POST",
          headers: { "Content-Type": "text/plain" },
          body: "{}",
        })
      ).status,
    ).toBe(415);

    // Bind an active agent session onto Board #2 before removing it
    const board2 = server.store.getBoards().find((b) => b.slot === 2)!;
    await fetch(`${url}/api/agent`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        agent: "CC:KeepMe",
        state: "coding",
        subtext: "Edit",
        mac: board2.mac,
        sessionId: "ses-keep-virtual-1",
      }),
    });
    expect(server.store.getBoard(board2.mac)?.sessionId).toBe("ses-keep-virtual-1");

    // DELETE by slot ("#2") removes Face #2, moves session to virtual overflow, sends question_clear + idle set_board
    sent.length = 0;
    const delRes = await fetch(`${url}/api/swarm/nodes/${encodeURIComponent("#2")}`, {
      method: "DELETE",
    });
    expect(delRes.status).toBe(200);
    expect(server.store.getBoard(board2.mac)).toBeUndefined();
    expect(server.store.getVirtualSessions().some((s) => s.sessionId === "ses-keep-virtual-1")).toBe(
      true,
    );
    expect(sent.some((c) => c.type === "question_clear")).toBe(false);
    expect(sent).toContainEqual({
      type: "set_board",
      mac: board2.mac,
      slot: 0,
      mood: "idle",
      label: "",
      subtext: "",
      identify: false,
    });

    // Subsequent board_seen from removed MAC is ignored AND updates lastHeardMs / lastRssi!
    emitToServer!({
      type: "board_seen",
      mac: board2.mac,
      role: "satellite",
      slot: 2,
      mood: "idle",
      showingLabel: false,
      sleeping: false,
      rssi: -49,
      uptime: 5000,
    });
    expect(server.store.getBoard(board2.mac)).toBeUndefined();
    const rosterAfterBeacon = (await (await fetch(`${url}/api/swarm/roster`)).json()) as {
      removed: Array<{ mac: string; lastRssi?: number; lastHeardMs?: number }>;
    };
    expect(rosterAfterBeacon.removed.find((r) => r.mac === board2.mac)).toMatchObject({
      mac: board2.mac,
      lastRssi: -49,
    });

    // Active question: removed board CANNOT answer it!
    const qRes = await fetch(`${url}/api/questions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Ship now?", options: ["Yes", "No"], target: "all" }),
    });
    const q = ((await qRes.json()) as { question: { id: number } }).question;
    emitToServer!({
      type: "question_answer",
      mac: board2.mac,
      qid: q.id,
      index: 0,
      option: "Yes",
      cancelled: false,
      via: "espnow",
    });
    expect(
      ((await (await fetch(`${url}/api/questions/${q.id}`)).json()) as { question: { status: string } })
        .question.status,
    ).toBe("pending");

    // Re-adding board2 via POST /api/swarm/nodes un-removes, enrolls, sends conductor_hello AND replays active question!
    sent.length = 0;
    const addRes = await fetch(`${url}/api/swarm/nodes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mac: board2.mac, kind: "face", slot: 2, label: "BackOnline" }),
    });
    expect(addRes.status).toBe(200);
    expect(server.store.getBoard(board2.mac)).toMatchObject({ slot: 2, label: "BackOnline", online: true });
    expect(sent.some((c) => c.type === "conductor_hello")).toBe(true);
    expect(sent).toContainEqual({
      type: "question_ask",
      mac: board2.mac,
      qid: q.id,
      prompt: "Ship now?",
      options: "Yes|No",
      timeoutMs: expect.any(Number),
    });

    // Cannot remove active online SUPER-CND -> 409 Conflict!
    const cndMac = "AA:BB:CC:DD:EE:01";
    server.store.onSuperSeen({
      type: "super_seen",
      mac: cndMac,
      role: "super_conductor",
      rssi: 0,
      snr: 0,
      battPct: 255,
      battMv: 0,
      sessions: 3,
      uptime: 5000,
    });
    const delCnd = await fetch(`${url}/api/swarm/nodes/${encodeURIComponent(cndMac)}`, {
      method: "DELETE",
    });
    expect(delCnd.status).toBe(409);

    // CAN remove SUPER-SAT cleanly and subsequent super_seen is ignored!
    const satMac = "90:70:69:83:77:A8";
    const delSat = await fetch(`${url}/api/swarm/nodes/${encodeURIComponent(satMac)}`, {
      method: "DELETE",
    });
    expect(delSat.status).toBe(200);
    expect(server.store.getSuperNodes().some((n) => n.mac === satMac)).toBe(false);
    emitToServer!({
      type: "super_seen",
      mac: satMac,
      role: "super_satellite",
      rssi: -41,
      snr: 10,
      battPct: 88,
      battMv: 4050,
      sessions: 1,
      uptime: 6000,
    });
    expect(server.store.getSuperNodes().some((n) => n.mac === satMac)).toBe(false);
  });

  it("auto-enrolls a previously-removed or brand-new board upon flash completion (real & mock) and replays active question", async () => {
    const dir = makeTempDir();
    const sent: DaemonCommand[] = [];
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    const origSend = transport.send.bind(transport);
    transport.send = (c: DaemonCommand) => {
      sent.push(c);
      origSend(c);
    };

    const flasher = new BoardFlasherService({
      pioBin: "/fake/pio",
      spawnFn: () => {
        const child = Object.assign(new EventEmitter(), {
          stdout: new EventEmitter(),
          stderr: new EventEmitter(),
        }) as unknown as SpawnChildLike;
        setTimeout(() => {
          child.stdout!.emit("data", "Chip is ESP32-C3\nMAC: aa:bb:cc:dd:ee:77\nHash of data verified.\n");
          child.emit("close", 0);
        }, 10);
        return child;
      },
    });

    // Direct callback test on BoardFlasherService
    const callbacks: Array<{ mac: string; env: string; port: string }> = [];
    const directFlasher = new BoardFlasherService({
      pioBin: "/fake/pio",
      onFlashSucceeded: (info) => callbacks.push(info),
      spawnFn: () => {
        const child = Object.assign(new EventEmitter(), {
          stdout: new EventEmitter(),
          stderr: new EventEmitter(),
        }) as unknown as SpawnChildLike;
        setTimeout(() => {
          child.stdout!.emit("data", "MAC: aa:bb:cc:dd:ee:88\n");
          child.emit("close", 0);
        }, 10);
        return child;
      },
    });
    directFlasher.startFlash({
      port: "/dev/cu.usbmodem11401",
      env: "esp32c3_oled",
      usbBoards: [{ path: "/dev/cu.usbmodem11401", serialNumber: "MOCK11401", isConductor: false, boardKind: "usb" }],
      isMock: false,
    });
    await new Promise((r) => setTimeout(r, 40));
    expect(callbacks).toEqual([
      { mac: "AA:BB:CC:DD:EE:88", env: "esp32c3_oled", port: "/dev/cu.usbmodem11401" },
    ]);

    // End-to-end server auto-enroll on flash (mock mode via POST /api/flash/start)
    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      configPath: join(dir, "network.json"),
      mcpClientsPath: join(dir, "mcp-clients.json"),
      rosterPath: join(dir, "roster.json"),
      boardFlasher: flasher,
    });
    const { url } = await server.start();

    // Ask an active "all" question first
    await fetch(`${url}/api/questions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Auto-join?", options: ["Yes", "No"], target: "all" }),
    });

    sent.length = 0;
    const startRes = await fetch(`${url}/api/flash/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ port: "/dev/cu.usbmodem11401", env: "esp32c3_oled" }),
    });
    expect(startRes.status).toBe(202);
    await new Promise((r) => setTimeout(r, 420));

    // Mock usbmodem11401 gets a synthesized MAC when none reported, and is enrolled into store!
    expect(server.store.getBoards().length).toBeGreaterThanOrEqual(5);
    expect(sent.some((c) => c.type === "conductor_hello")).toBe(true);
    expect(sent.some((c) => c.type === "question_ask" && c.prompt === "Auto-join?")).toBe(true);
  });

  it("round-trips MCP swarm_list_roster, swarm_remove_node, swarm_add_node, and swarm://roster", async () => {
    const dir = makeTempDir();
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      configPath: join(dir, "network.json"),
      mcpClientsPath: join(dir, "mcp-clients.json"),
      rosterPath: join(dir, "roster.json"),
    });
    const { url } = await server.start();

    const client = new Client({ name: "vitest-roster-mcp", version: "1.0.0" });
    const clientTransport = new StreamableHTTPClientTransport(new URL(`${url}/mcp`));
    await client.connect(clientTransport);

    try {
      const list1 = await client.callTool({ name: "swarm_list_roster", arguments: {} });
      const s1 = list1.structuredContent as { faces: Array<{ mac: string; slot: number }>; removed: unknown[] };
      expect(s1.faces).toHaveLength(4);
      expect(s1.removed).toHaveLength(0);

      const targetFace = s1.faces.find((f) => f.slot === 3)!;
      const rmCall = await client.callTool({
        name: "swarm_remove_node",
        arguments: { target: "#3" },
      });
      expect(rmCall.structuredContent).toMatchObject({ ok: true });

      const resRead = await client.readResource({ uri: "swarm://roster" });
      const rosterJson = JSON.parse((resRead.contents[0] as { text: string }).text) as {
        faces: Array<{ mac: string }>;
        removed: Array<{ mac: string }>;
      };
      expect(rosterJson.faces).toHaveLength(3);
      expect(rosterJson.removed.some((r) => r.mac === targetFace.mac)).toBe(true);

      const addCall = await client.callTool({
        name: "swarm_add_node",
        arguments: { mac: targetFace.mac, kind: "face", slot: 3, label: "Restored" },
      });
      expect(addCall.structuredContent).toMatchObject({ ok: true, kind: "face" });
      expect(server.store.getBoard(targetFace.mac)?.label).toBe("Restored");
    } finally {
      await client.close();
    }
  });

  it("keeps 'all' questions alive when removing one board, cancels sole-target questions, and blocks removed super-nodes on GET /api/remote/sync", async () => {
    const dir = makeTempDir();
    const sent: DaemonCommand[] = [];
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    const origSend = transport.send.bind(transport);
    transport.send = (c: DaemonCommand) => {
      sent.push(c);
      origSend(c);
    };

    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      configPath: join(dir, "network.json"),
      mcpClientsPath: join(dir, "mcp-clients.json"),
      rosterPath: join(dir, "roster.json"),
    });
    const { url } = await server.start();

    const board3 = server.store.getBoards().find((b) => b.slot === 3)!;
    const board4 = server.store.getBoards().find((b) => b.slot === 4)!;

    // 1. Start an "all" question -> removing ONE board (#3) must NOT broadcast question_clear!
    const allQRes = await fetch(`${url}/api/questions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Keep going?", options: ["Yes", "No"], target: "all" }),
    });
    const allQ = ((await allQRes.json()) as { question: { id: number } }).question;

    sent.length = 0;
    expect((await fetch(`${url}/api/swarm/nodes/${encodeURIComponent(board3.mac)}`, { method: "DELETE" })).status).toBe(200);
    expect(sent.some((c) => c.type === "question_clear")).toBe(false);
    expect(((await (await fetch(`${url}/api/questions/${allQ.id}`)).json()) as { question: { status: string } }).question.status).toBe("pending");

    // 2. Start a single-board question targeting ONLY #4 -> removing #4 cleanly cancels it!
    const soloQRes = await fetch(`${url}/api/questions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Only #4?", options: ["Yes", "No"], target: board4.mac }),
    });
    const soloQ = ((await soloQRes.json()) as { question: { id: number } }).question;

    sent.length = 0;
    expect((await fetch(`${url}/api/swarm/nodes/${encodeURIComponent(board4.mac)}`, { method: "DELETE" })).status).toBe(200);
    expect(sent).toContainEqual({ type: "question_clear", qid: soloQ.id });
    expect(((await (await fetch(`${url}/api/questions/${soloQ.id}`)).json()) as { question: { status: string } }).question.status).toBe("cancelled");

    // 3. Removed SUPER-SAT polling GET /api/remote/sync?mac=... is ignored (no promote, no re-add)
    const satMac = "90:70:69:83:77:A8";
    expect((await fetch(`${url}/api/swarm/nodes/${encodeURIComponent(satMac)}`, { method: "DELETE" })).status).toBe(200);
    const syncRes = await fetch(`${url}/api/remote/sync?mac=${encodeURIComponent(satMac)}`);
    expect(syncRes.status).toBe(200);
    expect(await syncRes.json()).toMatchObject({ promoteConductor: false, commands: [] });
    expect(server.store.getSuperNodes().some((n) => n.mac === satMac)).toBe(false);
  });
});
