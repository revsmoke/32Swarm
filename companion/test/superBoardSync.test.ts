import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { DaemonCommand } from "../src/protocol.js";
import { MockSwarmTransport } from "../src/serialBridge.js";
import { createCompanionServer, type CompanionServer } from "../src/server.js";
import { SwarmStore } from "../src/store.js";
import { collectSuperSyncCommands, SuperBoardSyncTracker } from "../src/superBoardSync.js";

function seedFiveBoards(store: SwarmStore): void {
  const macs = [
    ["AA:BB:CC:DD:00:02", 2],
    ["AA:BB:CC:DD:00:03", 3],
    ["AA:BB:CC:DD:00:04", 4],
    ["AA:BB:CC:DD:00:05", 5],
    ["AA:BB:CC:DD:00:06", 6],
  ] as const;
  for (const [mac, slot] of macs) {
    store.onBoardSeen({
      mac,
      role: "satellite",
      slot,
      mood: "idle",
      showingLabel: false,
      sleeping: false,
      rssi: -50,
      uptime: 1000,
    });
  }
}

describe("Phase 22: Full 5+ Swarm Face Sync & Auto-Pagination Support", () => {
  const tempDirs: string[] = [];
  let server: CompanionServer | null = null;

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

  it("syncs all 5 online physical boards (including idle unlabeled #6) and deduplicates unchanged syncDelta calls", () => {
    let now = 10_000;
    const store = new SwarmStore(() => now);
    seedFiveBoards(store);

    const desired = collectSuperSyncCommands(store);
    expect(desired).toHaveLength(5);
    expect(desired.find((c) => c.sid === "slot-6")).toEqual({
      type: "session_sync",
      sid: "slot-6",
      slot: 6,
      mood: "idle",
      label: "Face #6",
      subtext: "Ready",
    });

    const tracker = new SuperBoardSyncTracker();
    const sent: DaemonCommand[] = [];
    tracker.syncDelta(store, (c) => sent.push(c));
    expect(sent.filter((c) => c.type === "session_sync")).toHaveLength(5);

    // Calling syncDelta again with zero changes dispatches nothing
    sent.length = 0;
    tracker.syncDelta(store, (c) => sent.push(c));
    expect(sent).toHaveLength(0);

    // Binding a real agent session to #6 removes synthetic slot-6 and syncs the agent session (no duplicates!)
    store.applyAgentUpdate({
      agent: "CC:API",
      state: "coding",
      subtext: "Edit routes",
      mac: "AA:BB:CC:DD:00:06",
      sessionId: "ses-board6-001",
    });
    sent.length = 0;
    tracker.syncDelta(store, (c) => sent.push(c));
    expect(sent).toContainEqual({ type: "session_remove", sid: "slot-6" });
    expect(
      sent.some(
        (c) =>
          c.type === "session_sync" &&
          c.slot === 6 &&
          c.label === "CC:API" &&
          c.mood === "coding",
      ),
    ).toBe(true);

    // Going offline removes synthetic slot-5
    now = 30_000;
    // Keep boards 2,3,4,6 fresh; let board 5 age out offline
    for (const [mac, slot] of [
      ["AA:BB:CC:DD:00:02", 2],
      ["AA:BB:CC:DD:00:03", 3],
      ["AA:BB:CC:DD:00:04", 4],
      ["AA:BB:CC:DD:00:06", 6],
    ] as const) {
      store.onBoardSeen({
        mac,
        role: "satellite",
        slot,
        mood: "idle",
        showingLabel: false,
        sleeping: false,
        rssi: -50,
        uptime: 20_000,
      });
    }
    store.pruneOffline(15_000);
    sent.length = 0;
    tracker.syncDelta(store, (c) => sent.push(c));
    expect(sent).toContainEqual({ type: "session_remove", sid: "slot-5" });

    // reset() forces full re-emission on next syncDelta (e.g. Conductor reconnect)
    tracker.reset();
    sent.length = 0;
    tracker.syncDelta(store, (c) => sent.push(c));
    expect(sent.filter((c) => c.type === "session_sync")).toHaveLength(4);
  });

  it("streams live board deltas from server and returns all 5 online physical boards on GET /api/remote/sync", async () => {
    const dir = mkdtempSync(join(tmpdir(), "swarm-p22-"));
    tempDirs.push(dir);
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
    });
    const { url } = await server.start();

    // Register a 5th idle unlabeled physical board (slot 6) on top of the 4 mock boards
    server.store.onBoardSeen({
      mac: "AA:BB:CC:DD:00:06",
      role: "satellite",
      slot: 6,
      mood: "idle",
      showingLabel: false,
      sleeping: false,
      rssi: -58,
      uptime: 2000,
    });

    // Server store subscription automatically pushed session_sync for slot-6
    expect(
      sent.some(
        (c) =>
          c.type === "session_sync" &&
          c.sid === "slot-6" &&
          c.slot === 6 &&
          c.label === "Face #6" &&
          c.subtext === "Ready",
      ),
    ).toBe(true);

    // GET /api/remote/sync includes all 5 online boards including idle unlabeled #6
    const res = await fetch(`${url}/api/remote/sync`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      sessions: Array<{ sid: string; slot: number; label: string; subtext: string; mood: string }>;
    };
    expect(body.sessions.length).toBeGreaterThanOrEqual(5);
    expect(body.sessions).toContainEqual({
      sid: "slot-6",
      slot: 6,
      mood: "idle",
      label: "Face #6",
      subtext: "Ready",
    });
  });

  it("dispatches exactly 1 session_sync per mutation on POST /api/hooks/claude and POST /api/boards/swap (no duplicates)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "swarm-p22-dedup-"));
    tempDirs.push(dir);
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
    });
    const { url } = await server.start();

    // POST /api/hooks/claude -> exactly 1 session_sync for that session!
    sent.length = 0;
    const hookRes = await fetch(`${url}/api/hooks/claude`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hook_event_name: "PreToolUse",
        tool_name: "Bash",
        session_id: "uuid-dedup-test-001",
        cwd: "/Users/dev/dedup-repo",
      }),
    });
    expect(hookRes.status).toBe(200);
    const hookSyncs = sent.filter(
      (c) => c.type === "session_sync" && c.label === "CC:dedup-repo",
    );
    expect(hookSyncs).toHaveLength(1);

    // POST /api/boards/swap -> exactly 1 session_sync for the moved session!
    const boards = server.store.getBoards();
    const macA = boards[0]!.mac;
    const macB = boards[1]!.mac;
    sent.length = 0;
    const swapRes = await fetch(`${url}/api/boards/swap`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ macA, macB }),
    });
    expect(swapRes.status).toBe(200);
    const swapSyncs = sent.filter(
      (c) => c.type === "session_sync" && c.label === "CC:dedup-repo",
    );
    expect(swapSyncs).toHaveLength(1);
    expect(swapSyncs[0]).toMatchObject({ slot: boards[1]!.slot });
  });
});
