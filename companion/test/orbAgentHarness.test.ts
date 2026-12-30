import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { FLASH_TARGETS, isValidFlashEnv } from "../src/boardFlasher.js";
import { CydTtsAudioEngine } from "../src/cydTtsAudio.js";
import { NetworkAdminService } from "../src/networkAdmin.js";
import { enrichUsbBoards } from "../src/networkRoutes.js";
import { resolveConductorPort } from "../src/portDiscovery.js";
import { QuestionManager } from "../src/questionManager.js";
import { handlePostFlashAutoEnroll } from "../src/rosterRoutes.js";
import { MockSwarmTransport } from "../src/serialBridge.js";
import { createCompanionServer, type CompanionServer } from "../src/server.js";
import { SwarmStore } from "../src/store.js";
import { SuperBoardSyncTracker } from "../src/superBoardSync.js";
import { SwarmRosterService } from "../src/swarmRoster.js";

describe("32Swarm Orb Milestone 1: Companion Harness, USB Coexistence, Routes & MCP", () => {
  const tempDirs: string[] = [];
  let server: CompanionServer | null = null;

  function makeTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "swarm-orb-test-"));
    tempDirs.push(dir);
    return dir;
  }

  function makeFakeTts(): CydTtsAudioEngine {
    return new CydTtsAudioEngine({
      synthesizeFn: async () => Buffer.from([128, 160, 200, 160, 128, 96, 56, 96]),
    });
  }

  afterEach(async () => {
    if (server) { await server.close(); server = null; }
    while (tempDirs.length > 0) {
      const d = tempDirs.pop();
      if (d) rmSync(d, { recursive: true, force: true });
    }
  });

  it("syncs Orb telemetry (battery, power, PSRAM, serverEpoch), detects reboots, and enforces auth", async () => {
    const dir = makeTempDir();
    const logs: string[] = [];
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    server = createCompanionServer({
      transport, host: "127.0.0.1", port: 0, authToken: "orb-secret",
      configPath: join(dir, "net.json"), rosterPath: join(dir, "roster.json"),
      cydTts: makeFakeTts(), logger: (line) => logs.push(line),
    });
    const { url } = await server.start();
    const auth = { Authorization: "Bearer orb-secret" };
    const mac = "AA:BB:CC:DD:EE:75";

    // Device endpoints require Bearer token
    expect((await fetch(`${url}/api/orb/sync?mac=${mac}`)).status).toBe(401);
    expect((await fetch(`${url}/api/orb/audio/1`)).status).toBe(401);
    expect((await fetch(`${url}/api/orb/action`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "8.8.8.8" },
      body: JSON.stringify({ surfaceId: "orb_core", actionId: "mute" }),
    })).status).toBe(401);

    // Loopback-only admin routes reject proxy headers (403) and non-JSON POST (415)
    expect((await fetch(`${url}/api/orb/status`, { headers: { "X-Forwarded-For": "1.2.3.4" } })).status).toBe(403);
    expect((await fetch(`${url}/api/orb/settings`, {
      method: "POST", headers: { "Content-Type": "text/plain" }, body: "{}",
    })).status).toBe(415);

    // 1. Initial Orb sync
    const sync1Res = await fetch(
      `${url}/api/orb/sync?mac=${mac}&rssi=-51&view=orb&muted=0&battPct=87&battMv=4090&chg=1&usb=1&pwrState=ACTIVE&bright=85&rst=POWERON&boot=1&up=22&heap=240000&minHeap=215000&psram=7800000&stack=13400`,
      { headers: auth },
    );
    expect(sync1Res.status).toBe(200);
    const sync1 = (await sync1Res.json()) as {
      ok: boolean; serverEpoch: number; brightness: number; orbView: string; rev: number;
    };
    expect(sync1.ok).toBe(true);
    expect(sync1.serverEpoch).toBeGreaterThan(1_700_000_000);
    expect(sync1.brightness).toBe(85);
    expect(sync1.orbView).toBe("orb");

    const st1 = (await (await fetch(`${url}/api/orb/status`)).json()) as {
      online: boolean; mac: string; powerState: string; brightness: number;
      battery: { pct: number; mv: number; charging: boolean; usb: boolean };
      diagnostics: { bootCount: number; resetReason: string; psramFree: number; rebootsObserved: number };
    };
    expect(st1.online).toBe(true);
    expect(st1.mac).toBe(mac);
    expect(st1.powerState).toBe("ACTIVE");
    expect(st1.battery).toEqual({ pct: 87, mv: 4090, charging: true, usb: true });
    expect(st1.diagnostics).toMatchObject({
      bootCount: 1, resetReason: "POWERON", psramFree: 7800000, rebootsObserved: 0,
    });

    // 2. Reboot detection (boot 1 -> 2, PANIC)
    const sync2Res = await fetch(
      `${url}/api/orb/sync?mac=${mac}&rssi=-54&battPct=86&battMv=4070&chg=0&usb=0&pwrState=WATCH&bright=18&rst=PANIC&boot=2&up=2&heap=230000&minHeap=205000&psram=7750000&stack=13200`,
      { headers: auth },
    );
    expect(sync2Res.status).toBe(200);
    const st2 = (await (await fetch(`${url}/api/orb/status`)).json()) as {
      diagnostics: { bootCount: number; resetReason: string; rebootsObserved: number; rebootHistory: Array<{ resetReason: string; prevUptimeSec: number }> };
    };
    expect(st2.diagnostics.rebootsObserved).toBe(1);
    expect(st2.diagnostics.rebootHistory[0]).toMatchObject({ resetReason: "PANIC", prevUptimeSec: 22 });
    expect(logs.some((l) => l.includes("[32swarm] [orb] REBOOT DETECTED #2 reason=PANIC prevUp=22s"))).toBe(true);
    const orbEvent = server.store.getEvents().find((e) => "label" in e && e.label === "ORB");
    expect(orbEvent).toMatchObject({ mood: "error", subtext: "Reboot: PANIC (22s)" });
  });

  it("handles Orb admin routes, target:'all' CYD+Orb bridge, actions, audio PCM, and snapshot inclusion", async () => {
    const dir = makeTempDir();
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    server = createCompanionServer({
      transport, host: "127.0.0.1", port: 0, authToken: "orb-tok",
      configPath: join(dir, "net.json"), rosterPath: join(dir, "roster.json"),
      cydTts: makeFakeTts(),
    });
    const { url } = await server.start();
    const auth = { Authorization: "Bearer orb-tok" };

    // Settings update (brightness, theme, view, speakerGain, muted)
    const setRes = await fetch(`${url}/api/orb/settings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ view: "watch", theme: "phosphor", brightness: 60, speakerGain: 70 }),
    });
    expect(setRes.status).toBe(200);
    const setBody = (await setRes.json()) as { status: { view: string; theme: string; brightness: number; speakerGain: number } };
    expect(setBody.status).toMatchObject({ view: "watch", theme: "phosphor", brightness: 60, speakerGain: 70 });

    // Shared A2UI surface push with target: "all" updates BOTH Orb and CYD
    const a2uiRes = await fetch(`${url}/api/orb/a2ui`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        target: "all", surfaceId: "dual_deploy", title: "DUAL GATE", headline: "Ship v4.0",
        buttons: [{ id: "go", label: "Ship", style: "success" }],
      }),
    });
    expect(a2uiRes.status).toBe(200);
    const orbSt = (await (await fetch(`${url}/api/orb/status`)).json()) as { activeSurface: { surfaceId: string } };
    const cydSt = (await (await fetch(`${url}/api/cyd/status`)).json()) as { activeSurface: { surfaceId: string } };
    expect(orbSt.activeSurface.surfaceId).toBe("dual_deploy");
    expect(cydSt.activeSurface.surfaceId).toBe("dual_deploy");

    // Shared preset push with target: "all"
    const presetRes = await fetch(`${url}/api/orb/preset`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ presetId: "swarm_telemetry", target: "all" }),
    });
    expect(presetRes.status).toBe(200);
    expect(((await (await fetch(`${url}/api/orb/status`)).json()) as { activeSurface: { surfaceId: string } }).activeSurface.surfaceId).toBe("preset_telemetry");
    expect(((await (await fetch(`${url}/api/cyd/status`)).json()) as { activeSurface: { surfaceId: string } }).activeSurface.surfaceId).toBe("preset_telemetry");

    // Clear override, test Orb action (view switch, tile inspect, speak & audio PCM)
    await fetch(`${url}/api/orb/a2ui`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ clear: true }),
    });
    const actRes = await fetch(`${url}/api/orb/action`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...auth },
      body: JSON.stringify({ surfaceId: "orb_core", actionId: "view:swarm" }),
    });
    expect(actRes.status).toBe(200);
    expect(((await actRes.json()) as { sync: { orbView: string } }).sync.orbView).toBe("swarm");

    const spkRes = await fetch(`${url}/api/orb/speak`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "All nodes healthy", chime: "done" }),
    });
    expect(spkRes.status).toBe(200);
    const spk = (await spkRes.json()) as { ok: boolean; audioId: number; audioLen: number };
    expect(spk.ok).toBe(true);
    expect(spk.audioId).toBeGreaterThan(0);
    const pcmRes = await fetch(`${url}/api/orb/audio/${spk.audioId}`, { headers: auth });
    expect(pcmRes.status).toBe(200);
    expect((await pcmRes.arrayBuffer()).byteLength).toBe(8);

    // /api/boards snapshot includes `orb`
    const snap = (await (await fetch(`${url}/api/boards`)).json()) as { orb?: { view: string } };
    expect(snap.orb?.view).toBe("swarm");
  });

  it("protects USB coexistence (portDiscovery, rosterRoutes, networkRoutes, boardFlasher)", async () => {
    const orbMac = "DC:DA:0C:11:22:33";
    const cydMac = "AA:BB:CC:DD:EE:44";
    const heltecMac = "AA:BB:CC:DD:EE:55";

    // 1. portDiscovery excludes Orb & CYD from auto_first Conductor selection
    const portsBoth = [
      { path: "/dev/cu.usbmodem1101", vendorId: "303a", serialNumber: orbMac },
      { path: "/dev/cu.usbmodem1102", vendorId: "303a", serialNumber: heltecMac },
    ];
    const picked = await resolveConductorPort({
      explicitPort: "auto",
      excludedMacs: [orbMac, cydMac],
      listPorts: async () => portsBoth,
    });
    expect(picked?.path).toBe("/dev/cu.usbmodem1102");

    const pickedOrbOnly = await resolveConductorPort({
      explicitPort: "auto",
      excludedMacs: [orbMac],
      listPorts: async () => [portsBoth[0]!],
    });
    expect(pickedOrbOnly).toBeNull();

    // 2. rosterRoutes skips post-flash auto-enroll for orb_amoled_175
    const dir = makeTempDir();
    const store = new SwarmStore();
    const roster = new SwarmRosterService({ configPath: join(dir, "r.json") });
    const questions = new QuestionManager();
    const superSync = new SuperBoardSyncTracker();
    const timers = new Set<ReturnType<typeof setTimeout>>();
    let tick = 0;
    const ctx = { store, roster, questions, superSync, dispatch: () => {}, nextTick: () => ++tick };

    handlePostFlashAutoEnroll(ctx, { mac: orbMac, env: "orb_amoled_175", port: "/dev/cu.usbmodem1101" }, timers);
    expect(store.getBoards()).toHaveLength(0);
    expect(store.getSuperNodes()).toHaveLength(0);
    expect(timers.size).toBe(0);

    // 3. networkRoutes.enrichUsbBoards labels Orb and CYD cleanly
    const enriched = enrichUsbBoards(
      [
        { path: "/dev/cu.usbmodem1101", serialNumber: orbMac, isConductor: false, usbChip: "espressif" },
        { path: "/dev/cu.usbserial-10", serialNumber: cydMac, isConductor: false, usbChip: "ch340" },
      ],
      [],
      [],
      { orbMac, cydMac },
    );
    expect(enriched[0]).toMatchObject({ boardKind: "orb", displayName: "SWARM ORB · 22:33", mac: orbMac });
    expect(enriched[1]).toMatchObject({ boardKind: "cyd", displayName: "CYD CMD · EE:44", mac: cydMac });

    // 4. boardFlasher accepts orb_amoled_175
    expect(isValidFlashEnv("orb_amoled_175")).toBe(true);
    expect(FLASH_TARGETS.some((t) => t.env === "orb_amoled_175")).toBe(true);
  });

  it("exposes MCP swarm_orb_status, swarm_orb_surface (incl. target:'all'), swarm_orb_speak, swarm_orb_chime, and swarm://orb/status", async () => {
    const dir = makeTempDir();
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    server = createCompanionServer({
      transport, host: "127.0.0.1", port: 0,
      networkAdmin: new NetworkAdminService({ configPath: join(dir, "net.json") }),
      cydTts: makeFakeTts(),
    });
    const { url } = await server.start();

    const client = new Client({ name: "orb-mcp-test", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`)));

    const surfCall = await client.callTool({
      name: "swarm_orb_surface",
      arguments: {
        target: "all", surfaceId: "mcp_orb_card", title: "ORB MCP", headline: "Build Green",
        buttons: [{ id: "ok", label: "Ack", style: "primary" }],
      },
    });
    expect((surfCall.structuredContent as { ok: boolean; target?: string }).ok).toBe(true);

    const orbStatusCall = await client.callTool({ name: "swarm_orb_status", arguments: {} });
    const cydStatusCall = await client.callTool({ name: "swarm_cyd_status", arguments: {} });
    expect((orbStatusCall.structuredContent as { activeSurface: { surfaceId: string } }).activeSurface.surfaceId).toBe("mcp_orb_card");
    expect((cydStatusCall.structuredContent as { activeSurface: { surfaceId: string } }).activeSurface.surfaceId).toBe("mcp_orb_card");

    const chimeCall = await client.callTool({ name: "swarm_orb_chime", arguments: { chime: "alert" } });
    expect((chimeCall.structuredContent as { ok: boolean; chime: string })).toMatchObject({ ok: true, chime: "alert" });

    const speakCall = await client.callTool({ name: "swarm_orb_speak", arguments: { text: "Orb online" } });
    expect((speakCall.structuredContent as { ok: boolean; audioId: number }).audioId).toBeGreaterThan(0);

    const res = await client.readResource({ uri: "swarm://orb/status" });
    const parsed = JSON.parse((res.contents[0] as { text: string }).text) as { activeSurface: { surfaceId: string } };
    expect(parsed.activeSurface.surfaceId).toBe("mcp_orb_card");

    await client.close();
  });

  it("handles firmware actionId:'view', 0..100 speakerGain, auto-foreground orbView:'card', and empty-body TTS briefing", async () => {
    const dir = makeTempDir();
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    server = createCompanionServer({
      transport, host: "127.0.0.1", port: 0, authToken: "qa-tok",
      configPath: join(dir, "net.json"), rosterPath: join(dir, "roster.json"),
      cydTts: makeFakeTts(),
    });
    const { url } = await server.start();
    const auth = { Authorization: "Bearer qa-tok" };

    // [HIGH-1]: actionId: "view" with payload { text: "swarm" } and { text: "watch" }
    const v1 = (await (await fetch(`${url}/api/orb/action`, {
      method: "POST", headers: { "Content-Type": "application/json", ...auth },
      body: JSON.stringify({ surfaceId: "orb_core", actionId: "view", payload: { text: "swarm" } }),
    })).json()) as { sync: { orbView: string } };
    expect(v1.sync.orbView).toBe("swarm");

    const v2 = (await (await fetch(`${url}/api/orb/action`, {
      method: "POST", headers: { "Content-Type": "application/json", ...auth },
      body: JSON.stringify({ surfaceId: "orb_swarm", actionId: "view", payload: { text: "watch" } }),
    })).json()) as { sync: { orbView: string } };
    expect(v2.sync.orbView).toBe("watch");

    // [HIGH-2]: widget:speakerGain and settings speakerGain use full 0..100 range (not clamped to 70)
    const g1 = (await (await fetch(`${url}/api/orb/action`, {
      method: "POST", headers: { "Content-Type": "application/json", ...auth },
      body: JSON.stringify({ surfaceId: "orb_deck", actionId: "widget:speakerGain", payload: { text: "90" } }),
    })).json()) as { sync: { speakerGain: number } };
    expect(g1.sync.speakerGain).toBe(90);

    const g2 = (await (await fetch(`${url}/api/orb/settings`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ speakerGain: 95 }),
    })).json()) as { status: { speakerGain: number } };
    expect(g2.status.speakerGain).toBe(95);

    // [HIGH-3]: auto-foreground orbView === "card" on Preset, Face Detail (tile:0), and active Question
    await fetch(`${url}/api/orb/preset`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ presetId: "deploy_gate" }),
    });
    const syncPreset = (await (await fetch(`${url}/api/orb/sync?mac=AA:BB:CC:DD:EE:75`, { headers: auth })).json()) as { orbView: string };
    expect(syncPreset.orbView).toBe("card");

    await fetch(`${url}/api/orb/a2ui`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clear: true }),
    });
    const tileAct = (await (await fetch(`${url}/api/orb/action`, {
      method: "POST", headers: { "Content-Type": "application/json", ...auth },
      body: JSON.stringify({ surfaceId: "orb_core", actionId: "tile:0" }),
    })).json()) as { sync: { orbView: string } };
    expect(tileAct.sync.orbView).toBe("card");

    await fetch(`${url}/api/questions`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Deploy Orb?", options: ["Yes", "No"] }),
    });
    const syncQ = (await (await fetch(`${url}/api/orb/sync?mac=AA:BB:CC:DD:EE:75`, { headers: auth })).json()) as { orbView: string; surfaceId: string };
    expect(syncQ.surfaceId).toBe("swarm_question");
    expect(syncQ.orbView).toBe("card");

    // [MEDIUM-1]: POST /api/orb/speak with {} triggers actual TTS audio briefing (audioId > 0)
    const brief = (await (await fetch(`${url}/api/orb/speak`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    })).json()) as { ok: boolean; audioId?: number; audioLen?: number };
    expect(brief.ok).toBe(true);
    expect(brief.audioId).toBeGreaterThan(0);
    expect(brief.audioLen).toBeGreaterThan(0);

    // Phase 33.2 Deck ergonomic stepper & chime actions
    const beforeChime = ((await (await fetch(`${url}/api/orb/status`)).json()) as { chimeId: number }).chimeId;
    const chAct = (await (await fetch(`${url}/api/orb/action`, {
      method: "POST", headers: { "Content-Type": "application/json", ...auth },
      body: JSON.stringify({ surfaceId: "orb_deck", actionId: "chime" }),
    })).json()) as { sync: { chimeId: number; chime: string } };
    expect(chAct.sync.chimeId).toBe(beforeChime + 1);
    expect(chAct.sync.chime).toBe("done");
  });
});
