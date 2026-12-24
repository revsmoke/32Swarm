import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { compileA2uiSurface } from "../src/a2uiCatalog.js";
import { CydAgentHarness } from "../src/cydAgentHarness.js";
import { CydTtsAudioEngine } from "../src/cydTtsAudio.js";
import { QuestionManager } from "../src/questionManager.js";
import { MockSwarmTransport } from "../src/serialBridge.js";
import { createCompanionServer, type CompanionServer } from "../src/server.js";
import { SwarmStore } from "../src/store.js";
import { SwarmRosterService } from "../src/swarmRoster.js";

describe("Phase 29: Dynamic CYD Button Enable/Disable States & Touch Calibration", () => {
  const tempDirs: string[] = [];
  let server: CompanionServer | null = null;

  function makeTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "swarm-p29-"));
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

  it("preserves disabled:true in compileA2uiSurface and omits disabled when false", () => {
    const surf = compileA2uiSurface(
      {
        surfaceId: "btn_test",
        layout: "card",
        buttons: [
          { id: "a", label: "Enabled", style: "primary", disabled: false },
          { id: "b", label: "Disabled", style: "secondary", disabled: true },
        ],
      },
      1,
    );
    expect(surf.buttons[0]).toEqual({ id: "a", label: "Enabled", style: "primary" });
    expect("disabled" in surf.buttons[0]!).toBe(false);
    expect(surf.buttons[1]).toEqual({ id: "b", label: "Disabled", style: "secondary", disabled: true });
  });

  it("dynamically enables/disables Overview, Brief Me, All Idle, switches Mute style, and guards disabled speak", async () => {
    const store = new SwarmStore();
    const questions = new QuestionManager();
    const roster = new SwarmRosterService({ configPath: join(makeTempDir(), "roster.json") });
    let synthCalls = 0;
    const tts = new CydTtsAudioEngine({
      synthesizeFn: async () => {
        synthCalls += 1;
        return Buffer.alloc(16, 0x80);
      },
    });
    const harness = new CydAgentHarness({ store, questions, roster, tts, dispatch: () => {} });

    // 0 boards -> Overview disabled; Brief Me enabled; Mute is ghost
    const faceEmpty = harness.buildActiveSurface();
    expect(faceEmpty.surfaceId).toBe("swarm_face");
    const byId = (id: string) => harness.buildActiveSurface().buttons.find((b) => b.id === id);
    expect(byId("overview")?.disabled).toBe(true);
    expect(byId("speak")?.disabled).toBeUndefined();
    expect(byId("mute")?.style).toBe("ghost");

    // Add an idle online board -> Overview enabled!
    const mac = "AA:BB:CC:DD:EE:11";
    store.onBoardSeen({
      mac, role: "conductor", slot: 1, mood: "idle",
      showingLabel: false, sleeping: false, rssi: -42, uptime: 1000,
    });
    expect(byId("overview")?.disabled).toBeUndefined();

    // Mute -> Brief Me disabled, Mute style switches to danger, speak action ignored cleanly
    harness.updateSettings({ muted: true });
    expect(byId("speak")?.disabled).toBe(true);
    expect(byId("mute")?.style).toBe("danger");
    expect(byId("mute")?.label).toBe("Unmute");
    await harness.handleAction({ mac, surfaceId: "swarm_face", actionId: "speak" });
    expect(synthCalls).toBe(0);

    // Unmute, disable voiceEnabled -> Brief Me still disabled
    harness.updateSettings({ muted: false, voiceEnabled: false });
    expect(byId("speak")?.disabled).toBe(true);
    expect(byId("mute")?.style).toBe("ghost");

    // Re-enable voice -> Brief Me enabled
    harness.updateSettings({ voiceEnabled: true });
    expect(byId("speak")?.disabled).toBeUndefined();

    // Overview view: all boards idle -> All Idle disabled; non-idle -> All Idle enabled
    harness.updateSettings({ view: "overview" });
    expect(harness.buildActiveSurface().surfaceId).toBe("swarm_overview");
    expect(byId("all_idle")?.disabled).toBe(true);

    store.setBoardState(mac, { mood: "coding" });
    expect(byId("all_idle")?.disabled).toBeUndefined();

    // Alert surface: Brief Me disabled when muted
    store.setBoardState(mac, { mood: "needs_input" });
    harness.updateSettings({ muted: true });
    expect(harness.buildActiveSurface().surfaceId).toBe("swarm_alert");
    expect(byId("speak")?.disabled).toBe(true);
    expect(byId("overview")?.disabled).toBeUndefined();

    harness.dispose();
  });

  it("exposes loopback-only POST /api/cyd/calibrate incrementing calibrateSeq in /api/cyd/sync and /api/cyd/status", async () => {
    const dir = makeTempDir();
    server = createCompanionServer({
      transport: new MockSwarmTransport({ heartbeatMs: 60000 }),
      host: "127.0.0.1",
      port: 0,
      authToken: "cyd-cal-secret",
      configPath: join(dir, "network.json"),
      mcpClientsPath: join(dir, "mcp-clients.json"),
      rosterPath: join(dir, "roster.json"),
      cydTts: new CydTtsAudioEngine({ synthesizeFn: async () => Buffer.alloc(16, 0x80) }),
    });
    const { url } = await server.start();

    // Non-loopback / proxied request rejected with 403
    const proxyRes = await fetch(`${url}/api/cyd/calibrate`, {
      method: "POST",
      headers: { "X-Forwarded-For": "1.2.3.4" },
    });
    expect(proxyRes.status).toBe(403);

    // Loopback POST /api/cyd/calibrate works with no body required
    const cal1 = await fetch(`${url}/api/cyd/calibrate`, { method: "POST" });
    expect(cal1.status).toBe(200);
    expect(await cal1.json()).toEqual({ ok: true, calibrateSeq: 1, online: false });

    // CYD polls /api/cyd/sync -> receives calibrateSeq: 1
    const sync1 = (await (
      await fetch(`${url}/api/cyd/sync?mac=AA:BB:CC:DD:EE:77`, {
        headers: { Authorization: "Bearer cyd-cal-secret" },
      })
    ).json()) as { calibrateSeq: number };
    expect(sync1.calibrateSeq).toBe(1);

    // Second calibration -> calibrateSeq: 2, online: true, reflected in /api/cyd/status
    const cal2 = await fetch(`${url}/api/cyd/calibrate`, { method: "POST" });
    expect(cal2.status).toBe(200);
    expect(await cal2.json()).toEqual({ ok: true, calibrateSeq: 2, online: true });

    const st = (await (await fetch(`${url}/api/cyd/status`)).json()) as { calibrateSeq: number };
    expect(st.calibrateSeq).toBe(2);
  });

  it("keeps CYD rev unchanged across repeated identical super_seen / board_seen heartbeats and bumps on visible changes", () => {
    const store = new SwarmStore();
    const questions = new QuestionManager();
    const roster = new SwarmRosterService({ configPath: join(makeTempDir(), "roster.json") });
    const tts = new CydTtsAudioEngine({ synthesizeFn: async () => Buffer.alloc(16, 0x80) });
    const harness = new CydAgentHarness({ store, questions, roster, tts, dispatch: () => {} });

    const mac = "AA:BB:CC:DD:EE:22";
    store.onBoardSeen({
      mac, role: "conductor", slot: 1, mood: "idle",
      showingLabel: false, sleeping: false, rssi: -45, uptime: 1000,
    });

    const rev0 = harness.buildSyncPayload({ mac }).rev;

    // Repeated super_seen heartbeats & identical board heartbeats must NOT bump rev
    for (let i = 0; i < 5; i += 1) {
      store.onSuperSeen({
        type: "super_seen", mac: "AA:BB:CC:DD:EE:99", role: "super_conductor",
        rssi: -40 - i, snr: 10, battPct: 255, battMv: 0, sessions: 1, uptime: 2000 + i * 2000,
      });
      store.onBoardSeen({
        mac, role: "conductor", slot: 1, mood: "idle",
        showingLabel: false, sleeping: false, rssi: -45 - i, uptime: 1000 + i * 2000,
      });
    }
    expect(harness.buildSyncPayload({ mac }).rev).toBe(rev0);

    // Changing a visible field (board mood / label) MUST bump rev
    store.setBoardState(mac, { mood: "coding", label: "Builder" });
    const rev1 = harness.buildSyncPayload({ mac }).rev;
    expect(rev1).toBeGreaterThan(rev0);

    // Subsequent identical super_seen heartbeats stay pinned at rev1
    store.onSuperSeen({
      type: "super_seen", mac: "AA:BB:CC:DD:EE:99", role: "super_conductor",
      rssi: -42, snr: 9, battPct: 255, battMv: 0, sessions: 1, uptime: 20000,
    });
    expect(harness.buildSyncPayload({ mac }).rev).toBe(rev1);

    harness.dispose();
  });
});
