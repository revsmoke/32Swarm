import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { DaemonCommand } from "../src/protocol.js";
import { MockSwarmTransport, type TransportStatus } from "../src/serialBridge.js";
import { createCompanionServer, type CompanionServer } from "../src/server.js";

describe("createCompanionServer", () => {
  let server: CompanionServer | null = null;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
  });

  it("serves REST API endpoints and pushes WebSocket snapshots & button events", async () => {
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      demoIntervalMs: 5000,
    });

    const { url, port } = await server.start();
    expect(port).toBeGreaterThan(0);

    // 1. GET /api/health
    const healthRes = await fetch(`${url}/api/health`);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as Record<string, unknown>;
    expect(health.ok).toBe(true);
    expect(health.boardCount).toBe(4);
    expect(health.demoRunning).toBe(false);

    // 2. GET /api/boards
    const boardsRes = await fetch(`${url}/api/boards`);
    expect(boardsRes.status).toBe(200);
    const snapshot = (await boardsRes.json()) as {
      boards: Array<{ mac: string; slot: number; mood: string; label: string }>;
      events: unknown[];
      demoRunning: boolean;
      transport: { mode: string };
    };
    expect(snapshot.boards).toHaveLength(4);
    expect(snapshot.transport.mode).toBe("mock");

    // 3. Connect WebSocket client and receive initial snapshot
    const wsMessages: Array<Record<string, unknown>> = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.on("message", (raw) => {
      wsMessages.push(JSON.parse(raw.toString()) as Record<string, unknown>);
    });
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });
    const waitForMessage = (predicate: (msg: Record<string, unknown>) => boolean) =>
      new Promise<Record<string, unknown>>((resolve) => {
        const existing = wsMessages.find(predicate);
        if (existing) return resolve(existing);
        const handler = (raw: WebSocket.RawData) => {
          const parsed = JSON.parse(raw.toString()) as Record<string, unknown>;
          if (predicate(parsed)) {
            ws.off("message", handler);
            resolve(parsed);
          }
        };
        ws.on("message", handler);
      });

    const firstSnap = await waitForMessage((m) => m.type === "snapshot");
    expect((firstSnap.boards as unknown[]).length).toBe(4);

    // 4. POST /api/agent
    const agentRes = await fetch(`${url}/api/agent`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        agent: "Claude",
        state: "coding",
        subtext: "Fixing bug",
        slot: 2,
      }),
    });
    expect(agentRes.status).toBe(200);
    const agentJson = (await agentRes.json()) as { board: { label: string; mood: string; slot: number } };
    expect(agentJson.board).toMatchObject({ label: "Claude", mood: "coding", slot: 2 });

    // 5. POST /api/boards/:mac/state (including identify)
    const macEncoded = encodeURIComponent("B8:F8:62:38:61:64");
    const stateRes = await fetch(`${url}/api/boards/${macEncoded}/state`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mood: "needs_input", identify: true }),
    });
    expect(stateRes.status).toBe(200);
    const stateJson = (await stateRes.json()) as { board: { mood: string; identifyUntilMs?: number } };
    expect(stateJson.board.mood).toBe("needs_input");
    expect(typeof stateJson.board.identifyUntilMs).toBe("number");

    // 6. Trigger physical button -> WS receives { type: "event", event: { kind: "button", ... } }
    const evtPromise = waitForMessage(
      (m) => m.type === "event" && (m.event as Record<string, unknown>)?.kind === "button",
    );
    transport.triggerMockButton("B8:F8:62:38:61:64", "double");
    const evtMsg = await evtPromise;
    expect((evtMsg.event as Record<string, unknown>).gesture).toBe("double");
    expect((evtMsg.event as Record<string, unknown>).acked).toBe(true);

    // 7. POST /api/swarm/broadcast
    const bcastRes = await fetch(`${url}/api/swarm/broadcast`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mood: "done", label: "Swarm", subtext: "Green!" }),
    });
    expect(bcastRes.status).toBe(200);

    // 8. POST /api/demo/start and /api/demo/stop
    const startDemoRes = await fetch(`${url}/api/demo/start`, { method: "POST" });
    expect(startDemoRes.status).toBe(200);
    expect(((await startDemoRes.json()) as { demoRunning: boolean }).demoRunning).toBe(true);

    const stopDemoRes = await fetch(`${url}/api/demo/stop`, { method: "POST" });
    expect(stopDemoRes.status).toBe(200);
    expect(((await stopDemoRes.json()) as { demoRunning: boolean }).demoRunning).toBe(false);

    // 9. Validation errors return 400
    const badRes = await fetch(`${url}/api/agent`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agent: "", state: "invalid_mood" }),
    });
    expect(badRes.status).toBe(400);

    ws.close();
  });

  it("enforces strict localhost-only CORS and returns 400 on malformed MAC URI encoding", async () => {
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
    });
    const { url } = await server.start();

    // Foreign origin must NOT receive Access-Control-Allow-Origin
    const evilGet = await fetch(`${url}/api/health`, {
      headers: { Origin: "https://evil.example" },
    });
    expect(evilGet.status).toBe(200);
    expect(evilGet.headers.get("access-control-allow-origin")).toBeNull();

    const evilOpt = await fetch(`${url}/api/agent`, {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example" },
    });
    expect(evilOpt.headers.get("access-control-allow-origin")).toBeNull();

    // Localhost origin is reflected cleanly
    const localGet = await fetch(`${url}/api/health`, {
      headers: { Origin: "http://127.0.0.1:4242" },
    });
    expect(localGet.status).toBe(200);
    expect(localGet.headers.get("access-control-allow-origin")).toBe("http://127.0.0.1:4242");

    const localOpt = await fetch(`${url}/api/agent`, {
      method: "OPTIONS",
      headers: { Origin: "http://localhost:3000" },
    });
    expect(localOpt.status).toBe(204);
    expect(localOpt.headers.get("access-control-allow-origin")).toBe("http://localhost:3000");

    // Malformed percent-encoding in :mac returns 400 instead of 500
    const badMacRes = await fetch(`${url}/api/boards/%E0%A4%A/state`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mood: "idle" }),
    });
    expect(badMacRes.status).toBe(400);
  });

  it("handles POST /api/hooks/claude, ignores unknown events cleanly, and auto-stops demo on real agent activity", async () => {
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      demoIntervalMs: 5000,
    });
    const { url } = await server.start();

    // Start demo first
    await fetch(`${url}/api/demo/start`, { method: "POST" });
    expect(server.demo.isRunning()).toBe(true);

    // Unknown Claude Code event should be ignored (200) and NOT stop demo
    const ignoredRes = await fetch(`${url}/api/hooks/claude`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hook_event_name: "SomeFutureHook" }),
    });
    expect(ignoredRes.status).toBe(200);
    expect(await ignoredRes.json()).toEqual({ ok: true, ignored: true });
    expect(server.demo.isRunning()).toBe(true);

    // Real Claude Code hook event updates a board and auto-stops demo
    const claudeRes = await fetch(`${url}/api/hooks/claude`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hook_event_name: "PreToolUse",
        tool_name: "Bash",
        session_id: "claude-sess-1",
        cwd: "/Users/dev/esp32-c3-oled",
      }),
    });
    expect(claudeRes.status).toBe(200);
    const claudeJson = (await claudeRes.json()) as {
      ok: boolean;
      board: { label: string; mood: string; subtext: string; sessionId?: string };
    };
    expect(claudeJson.ok).toBe(true);
    expect(claudeJson.board).toMatchObject({
      label: "CC:esp32-c3-ole",
      mood: "coding",
      subtext: "Bash",
      sessionId: "claude-sess-1",
    });
    expect(server.demo.isRunning()).toBe(false);

    // Restart demo, then verify POST /api/agent also auto-stops demo and preserves sessionId
    await fetch(`${url}/api/demo/start`, { method: "POST" });
    expect(server.demo.isRunning()).toBe(true);

    const agentRes = await fetch(`${url}/api/agent`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        agent: "Antigravity",
        state: "thinking",
        subtext: "Planning",
        sessionId: "ag-sess-2",
      }),
    });
    expect(agentRes.status).toBe(200);
    const agentJson = (await agentRes.json()) as {
      board: { sessionId?: string; slot: number };
    };
    expect(agentJson.board.sessionId).toBe("ag-sess-2");
    expect(agentJson.board.slot).toBe(2);
    expect(server.demo.isRunning()).toBe(false);
  });

  it("logs activity lines, emits WS hook/agent events, and resets all boards via POST /api/boards/clear", async () => {
    const logs: string[] = [];
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      logger: (line) => logs.push(line),
    });
    const { url, port } = await server.start();

    const wsEvents: Array<Record<string, unknown>> = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
      if (msg.type === "event" && msg.event) {
        wsEvents.push(msg.event as Record<string, unknown>);
      }
    });
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });

    // 1. Claude hook -> logs [hook] and emits WS event with kind: "hook"
    await fetch(`${url}/api/hooks/claude`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hook_event_name: "PreToolUse",
        tool_name: "Bash",
        session_id: "bd83354293",
        cwd: "/Users/dev/esp32-c3-oled",
      }),
    });

    // 2. Universal agent webhook -> logs [agent] and emits WS event with kind: "agent"
    await fetch(`${url}/api/agent`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        agent: "Build",
        state: "done",
        subtext: "npm ok",
        slot: 2,
      }),
    });

    // 3. Physical button -> logs [button]
    transport.triggerMockButton("B8:F8:62:38:61:64", "double");

    // 4. Start demo then call POST /api/boards/clear -> stops demo and resets all boards
    await fetch(`${url}/api/demo/start`, { method: "POST" });
    expect(server.demo.isRunning()).toBe(true);
    const clearRes = await fetch(`${url}/api/boards/clear`, { method: "POST" });
    expect(clearRes.status).toBe(200);
    expect(server.demo.isRunning()).toBe(false);
    expect(
      server.store
        .getBoards()
        .every((b) => b.mood === "idle" && b.label === "" && b.sessionId === undefined),
    ).toBe(true);

    // Wait a tiny tick for WS frames
    await new Promise((r) => setTimeout(r, 30));

    expect(wsEvents.some((e) => e.kind === "hook" && e.hookEvent === "CC:PreToolUse")).toBe(true);
    expect(wsEvents.some((e) => e.kind === "agent" && e.label === "Build")).toBe(true);
    expect(wsEvents.some((e) => e.kind === "button" && e.gesture === "double")).toBe(true);

    expect(
      logs.some((l) => l.includes("[hook]") && l.includes("CC:PreToolUse") && l.includes("ses=bd83354293")),
    ).toBe(true);
    expect(
      logs.some((l) => l.includes("[agent]") && l.includes("Build") && l.includes("npm ok")),
    ).toBe(true);
    expect(logs.some((l) => l.includes("[button]") && l.includes("double"))).toBe(true);

    ws.close();
  });

  it("handles 5th virtual overflow session, board swap, virtual-to-board assign, and DELETE /api/sessions/:id", async () => {
    const logs: string[] = [];
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      logger: (line) => logs.push(line),
    });
    const { url } = await server.start();

    // Fill all 4 physical boards with sessions 1..4
    for (let i = 1; i <= 4; i++) {
      const res = await fetch(`${url}/api/hooks/claude`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hook_event_name: "PreToolUse",
          tool_name: "Edit",
          session_id: `ses-${i}`,
          cwd: `/Users/dev/repo-${i}`,
        }),
      });
      expect(res.status).toBe(200);
    }

    // 5th session overflows to Virtual Agent Face
    const res5 = await fetch(`${url}/api/hooks/claude`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hook_event_name: "PermissionRequest",
        tool_name: "Bash",
        session_id: "ses-5",
        cwd: "/Users/dev/repo-5",
      }),
    });
    expect(res5.status).toBe(200);
    const json5 = (await res5.json()) as {
      ok: boolean;
      virtual?: boolean;
      session?: { sessionId: string; assignedMac: string | null; mood: string };
    };
    expect(json5.ok).toBe(true);
    expect(json5.virtual).toBe(true);
    expect(json5.session).toMatchObject({
      sessionId: "ses-5",
      assignedMac: null,
      mood: "needs_input",
    });

    // GET /api/boards exposes virtualSessions
    const snap = (await (await fetch(`${url}/api/boards`)).json()) as {
      boards: Array<{ mac: string; slot: number; sessionId?: string }>;
      virtualSessions: Array<{ sessionId: string; label: string }>;
    };
    expect(snap.virtualSessions).toHaveLength(1);
    expect(snap.virtualSessions[0]?.sessionId).toBe("ses-5");

    const mac1 = snap.boards[0]!.mac;
    const mac2 = snap.boards[1]!.mac;

    // Assign virtual ses-5 onto Board #1 -> displaces ses-1 to Virtual!
    const assignRes = await fetch(`${url}/api/sessions/assign`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: "ses-5", targetMac: mac1 }),
    });
    expect(assignRes.status).toBe(200);
    expect(server.store.getBoard(mac1)?.sessionId).toBe("ses-5");
    expect(server.store.getVirtualSessions().map((v) => v.sessionId)).toEqual(["ses-1"]);

    // Swap Board #1 <-> Board #2
    const swapRes = await fetch(`${url}/api/boards/swap`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ macA: mac1, macB: mac2 }),
    });
    expect(swapRes.status).toBe(200);
    expect(server.store.getBoard(mac1)?.sessionId).toBe("ses-2");
    expect(server.store.getBoard(mac2)?.sessionId).toBe("ses-5");

    // Malformed % escape in DELETE /api/sessions/:id returns 400
    const badDel = await fetch(`${url}/api/sessions/%E0%A4%A`, { method: "DELETE" });
    expect(badDel.status).toBe(400);

    // DELETE virtual ses-1 removes it cleanly
    const delRes = await fetch(`${url}/api/sessions/ses-1`, { method: "DELETE" });
    expect(delRes.status).toBe(200);
    expect(server.store.getVirtualSessions()).toHaveLength(0);

    expect(logs.some((l) => l.includes("[assign]"))).toBe(true);
    expect(logs.some((l) => l.includes("[swap]"))).toBe(true);
  });

  it("resyncs active board states and sessions automatically after Conductor reconnect/switch", async () => {
    const sent: DaemonCommand[] = [];
    const logs: string[] = [];
    const statusListeners = new Set<(s: TransportStatus) => void>();
    let currentStatus: TransportStatus = {
      mode: "serial",
      connected: true,
      port: "/dev/cu.usbmodem11201",
    };
    const baseTransport = new MockSwarmTransport({ heartbeatMs: 60000 });
    const origSend = baseTransport.send.bind(baseTransport);
    baseTransport.send = (c) => {
      sent.push(c);
      origSend(c);
    };
    baseTransport.status = () => currentStatus;
    const transport = Object.assign(baseTransport, {
      onStatusChange(cb: (s: TransportStatus) => void) {
        statusListeners.add(cb);
        return () => statusListeners.delete(cb);
      },
    });

    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      logger: (l) => logs.push(l),
    });
    const { url } = await server.start();

    // Put active session on board #1
    await fetch(`${url}/api/hooks/claude`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hook_event_name: "PreToolUse",
        tool_name: "Edit",
        session_id: "resync-ses-1",
        cwd: "/Users/dev/32Swarm",
      }),
    });

    // Clear sent commands and simulate Conductor switch to new USB port!
    sent.length = 0;
    currentStatus = { mode: "serial", connected: true, port: "/dev/cu.usbmodem11301" };
    for (const cb of statusListeners) cb(currentStatus);

    await new Promise((r) => setTimeout(r, 320));

    expect(sent.some((c) => c.type === "set_board" && c.label === "CC:32Swarm")).toBe(true);
    expect(sent.some((c) => c.type === "session_sync" && c.label === "CC:32Swarm")).toBe(true);
    expect(logs.some((l) => l.includes("resyncing swarm state"))).toBe(true);
  });
});
