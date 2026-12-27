import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, describe, expect, it } from "vitest";
import { compileA2uiSurface } from "../src/a2uiCatalog.js";
import { CydAgentHarness } from "../src/cydAgentHarness.js";
import { CydTtsAudioEngine } from "../src/cydTtsAudio.js";
import { QuestionManager } from "../src/questionManager.js";
import { MockSwarmTransport } from "../src/serialBridge.js";
import { createCompanionServer, type CompanionServer } from "../src/server.js";
import { SwarmStore } from "../src/store.js";
import { SwarmRosterService } from "../src/swarmRoster.js";

describe("Phase 31: A2UI v0.9 Widget Library, Telemetry, 4 Themes, Multi-Card Stack & MCP Catalog", () => {
  const tempDirs: string[] = [];
  let server: CompanionServer | null = null;

  function makeTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "swarm-p31-"));
    tempDirs.push(dir);
    return dir;
  }

  function makeHarness() {
    const dir = makeTempDir();
    const store = new SwarmStore();
    const questions = new QuestionManager();
    const roster = new SwarmRosterService({ configPath: join(dir, "roster.json") });
    const tts = new CydTtsAudioEngine({ synthesizeFn: async () => Buffer.alloc(16, 0x80) });
    return {
      store,
      harness: new CydAgentHarness({ store, questions, roster, tts, dispatch: () => {} }),
    };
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

  it("compiles A2UI v0.9 telemetry layout, theme, Gauge, Sparkline, and Segmented components with @path bindings", () => {
    const surf = compileA2uiSurface(
      {
        surfaceId: "tel_test",
        layout: "telemetry",
        theme: "amber",
        dataModel: {
          healthPct: 87,
          pts: [10, 40, 80, 120, -5],
          modeIdx: 2,
          modeOpts: ["Fast", "Safe", "Auto"],
        },
        components: [
          { type: "Gauge", label: "HEALTH", valueText: "87%", pct: "@path:/healthPct", accent: "emerald" },
          { type: "Sparkline", label: "ACTIVITY", unit: "ev/m", points: "@path:/pts", accent: "cyan" },
          { type: "Segmented", id: "mode", label: "Mode", value: "@path:/modeIdx", options: "@path:/modeOpts", accent: "amber" },
        ],
      },
      3,
    );
    expect(surf.layout).toBe("telemetry");
    expect(surf.theme).toBe("amber");
    expect(surf.gauge).toEqual({ label: "HEALTH", valueText: "87%", pct: 87, accent: "emerald" });
    expect(surf.sparkline).toEqual({ label: "ACTIVITY", unit: "ev/m", points: [10, 40, 80, 100, 0], accent: "cyan" });
    expect(surf.widgets).toEqual([
      { id: "mode", kind: "segmented", label: "Mode", value: 2, options: "Fast|Safe|Auto", accent: "amber" },
    ]);
  });

  it("manages a 4-card Multi-Card Inbox Stack with stack:prev/next cycling, selective pop, and oldest eviction", async () => {
    const { harness } = makeHarness();
    const mac = "AA:BB:CC:DD:EE:31";

    const w1 = harness.pushCustomSurface({ surfaceId: "card_1", title: "CARD 1", buttons: [{ id: "ok", label: "OK", style: "primary" }] });
    const w2 = harness.pushCustomSurface({ surfaceId: "card_2", title: "CARD 2", buttons: [{ id: "ok", label: "OK", style: "primary" }] });
    harness.pushCustomSurface({ surfaceId: "card_3", title: "CARD 3", buttons: [{ id: "ok", label: "OK", style: "primary" }] });

    let sync = harness.buildSyncPayload({ mac });
    expect(sync.surfaceId).toBe("card_3");
    expect(sync.stackCount).toBe(3);
    expect(sync.stackIndex).toBe(2);

    // Cycle backward to card_2
    sync = (await harness.handleAction({ mac, surfaceId: "card_3", actionId: "stack:prev" })).sync;
    expect(sync.surfaceId).toBe("card_2");
    expect(sync.stackIndex).toBe(1);

    // Cycle forward back to card_3 then back to card_2
    sync = (await harness.handleAction({ mac, surfaceId: "card_2", actionId: "stack:next" })).sync;
    expect(sync.surfaceId).toBe("card_3");
    sync = (await harness.handleAction({ mac, surfaceId: "card_3", actionId: "stack:prev" })).sync;
    expect(sync.surfaceId).toBe("card_2");

    // Dismissing card_2 pops ONLY card_2, leaving 2 cards (card_1, card_3)
    const popRes = await harness.handleAction({ mac, surfaceId: "card_2", actionId: "ok" });
    expect((await w2.waitForAction)?.actionId).toBe("ok");
    expect(popRes.sync.stackCount).toBe(2);
    expect(["card_1", "card_3"]).toContain(popRes.sync.surfaceId);

    // Push 3 more cards -> caps at 4 and evicts oldest (card_1)
    harness.pushCustomSurface({ surfaceId: "card_4", title: "CARD 4" });
    harness.pushCustomSurface({ surfaceId: "card_5", title: "CARD 5" });
    harness.pushCustomSurface({ surfaceId: "card_6", title: "CARD 6" });
    expect(await w1.waitForAction).toBeNull();
    const fullSync = harness.buildSyncPayload({ mac });
    expect(fullSync.stackCount).toBe(4);
    expect(fullSync.surfaceId).toBe("card_6");

    harness.dispose();
  });

  it("switches CYD themes via Deck widget:theme, exposes /api/cyd/catalog, /api/cyd/preset, and MCP 32swarm://cyd/a2ui-catalog", async () => {
    const dir = makeTempDir();
    server = createCompanionServer({
      transport: new MockSwarmTransport({ heartbeatMs: 60000 }),
      host: "127.0.0.1",
      port: 0,
      authToken: "p31-secret",
      configPath: join(dir, "network.json"),
      mcpClientsPath: join(dir, "mcp-clients.json"),
      rosterPath: join(dir, "roster.json"),
      cydTts: new CydTtsAudioEngine({ synthesizeFn: async () => Buffer.alloc(16, 0x80) }),
    });
    const { url } = await server.start();
    const auth = { Authorization: "Bearer p31-secret" };
    const mac = "AA:BB:CC:DD:EE:77";

    // Switch to Deck tab and toggle widget:theme -> 2 ("phosphor")
    await fetch(`${url}/api/cyd/action`, {
      method: "POST", headers: { "Content-Type": "application/json", ...auth },
      body: JSON.stringify({ mac, surfaceId: "swarm_face", actionId: "tab:widgets" }),
    });
    const thRes = await fetch(`${url}/api/cyd/action`, {
      method: "POST", headers: { "Content-Type": "application/json", ...auth },
      body: JSON.stringify({ mac, surfaceId: "swarm_deck", actionId: "widget:theme", payload: { text: "2" } }),
    });
    expect(thRes.status).toBe(200);
    expect(((await thRes.json()) as { sync: { theme: string } }).sync.theme).toBe("phosphor");

    // Settings API also updates theme -> "daylight" and propagates activeSurface.theme on default "face" view
    await fetch(`${url}/api/cyd/action`, {
      method: "POST", headers: { "Content-Type": "application/json", ...auth },
      body: JSON.stringify({ mac, surfaceId: "swarm_deck", actionId: "tab:face" }),
    });
    const setRes = await fetch(`${url}/api/cyd/settings`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ theme: "amber" }),
    });
    expect(setRes.status).toBe(200);
    const setJson = (await setRes.json()) as { status: { theme: string; activeSurface: { surfaceId: string; theme?: string } } };
    expect(setJson.status.theme).toBe("amber");
    expect(setJson.status.activeSurface.surfaceId).toBe("swarm_face");
    expect(setJson.status.activeSurface.theme).toBe("amber");

    const dayRes = await fetch(`${url}/api/cyd/settings`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ theme: "daylight" }),
    });
    expect(dayRes.status).toBe(200);
    expect(((await dayRes.json()) as { status: { theme: string; activeSurface: { theme?: string } } }).status).toMatchObject({
      theme: "daylight",
      activeSurface: { theme: "daylight" },
    });

    // GET /api/cyd/catalog returns self-describing widget catalog
    const catRes = await fetch(`${url}/api/cyd/catalog`);
    expect(catRes.status).toBe(200);
    const catJson = (await catRes.json()) as { ok: boolean; catalog: { layouts: string[]; themes: string[] }; presets: string[] };
    expect(catJson.ok).toBe(true);
    expect(catJson.catalog.layouts).toContain("telemetry");
    expect(catJson.catalog.themes).toEqual(["console", "amber", "phosphor", "daylight"]);
    expect(catJson.presets).toContain("swarm_telemetry");

    // POST /api/cyd/preset pushes swarm_telemetry with gauge & sparkline
    const preRes = await fetch(`${url}/api/cyd/preset`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ presetId: "swarm_telemetry" }),
    });
    expect(preRes.status).toBe(200);
    const preJson = (await preRes.json()) as { ok: boolean; surface: { layout: string; gauge?: { pct: number }; sparkline?: { points: number[] } } };
    expect(preJson.ok).toBe(true);
    expect(preJson.surface.layout).toBe("telemetry");
    expect(preJson.surface.gauge?.pct).toBeGreaterThanOrEqual(0);
    expect(preJson.surface.sparkline?.points.length).toBeGreaterThan(0);

    // MCP resource swarm://cyd/a2ui-catalog returns the JSON catalog
    const client = new Client({ name: "p31-test", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`)));
    const readRes = await client.readResource({ uri: "swarm://cyd/a2ui-catalog" });
    const text = readRes.contents[0] && "text" in readRes.contents[0] ? readRes.contents[0].text : "";
    expect(JSON.parse(text)).toMatchObject({ layouts: expect.arrayContaining(["telemetry"]), themes: ["console", "amber", "phosphor", "daylight"] });
    await client.close();
  });

  it("tracks CYD health diagnostics on /api/cyd/sync, detects reboots, logs them, and records a CYD activity event", async () => {
    const dir = makeTempDir();
    const logs: string[] = [];
    server = createCompanionServer({
      transport: new MockSwarmTransport({ heartbeatMs: 60000 }),
      host: "127.0.0.1",
      port: 0,
      authToken: "p32-secret",
      configPath: join(dir, "network.json"),
      mcpClientsPath: join(dir, "mcp-clients.json"),
      rosterPath: join(dir, "roster.json"),
      cydTts: new CydTtsAudioEngine({ synthesizeFn: async () => Buffer.alloc(16, 0x80) }),
      logger: (line) => logs.push(line),
    });
    const { url } = await server.start();
    const auth = { Authorization: "Bearer p32-secret" };
    const mac = "AA:BB:CC:DD:EE:32";

    // First sync populates diagnostics cleanly with rebootsObserved: 0
    const s1 = await fetch(
      `${url}/api/cyd/sync?mac=${encodeURIComponent(mac)}&rst=POWERON&boot=1&up=12&heap=190000&minHeap=175000&stack=11000`,
      { headers: auth },
    );
    expect(s1.status).toBe(200);
    const st1 = (await (await fetch(`${url}/api/cyd/status`)).json()) as {
      diagnostics?: {
        bootCount: number; resetReason: string; uptimeSec: number;
        freeHeap: number; minFreeHeap: number; stackFree: number;
        rebootsObserved: number; rebootHistory: Array<Record<string, unknown>>;
      };
    };
    expect(st1.diagnostics).toMatchObject({
      bootCount: 1, resetReason: "POWERON", uptimeSec: 12,
      freeHeap: 190000, minFreeHeap: 175000, stackFree: 11000,
      rebootsObserved: 0, rebootHistory: [],
    });

    // Second sync with boot=2 & rst=BROWNOUT triggers reboot detector!
    const s2 = await fetch(
      `${url}/api/cyd/sync?mac=${encodeURIComponent(mac)}&rst=BROWNOUT&boot=2&up=3&heap=188000&minHeap=170000&stack=10800`,
      { headers: auth },
    );
    expect(s2.status).toBe(200);
    const st2 = (await (await fetch(`${url}/api/cyd/status`)).json()) as {
      diagnostics?: {
        bootCount: number; resetReason: string; rebootsObserved: number;
        rebootHistory: Array<{ bootCount: number; resetReason: string; prevUptimeSec: number; freeHeap: number; minFreeHeap: number; stackFree: number }>;
      };
    };
    expect(st2.diagnostics?.rebootsObserved).toBe(1);
    expect(st2.diagnostics?.rebootHistory[0]).toMatchObject({
      bootCount: 2, resetReason: "BROWNOUT", prevUptimeSec: 12,
      freeHeap: 188000, minFreeHeap: 170000, stackFree: 10800,
    });
    expect(logs.some((l) => l.includes("[32swarm] [cyd] REBOOT DETECTED #2 reason=BROWNOUT prevUp=12s"))).toBe(true);
    expect(
      server.store.getEvents().some(
        (ev) => ev.kind === "agent" && ev.label === "CYD" && ev.mood === "error" && ev.subtext === "Reboot: BROWNOUT (12s)",
      ),
    ).toBe(true);
  });
});
