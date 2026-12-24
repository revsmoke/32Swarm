import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { compileA2uiSurface } from "../src/a2uiCatalog.js";
import { FLASH_TARGETS } from "../src/boardFlasher.js";
import { CydAgentHarness } from "../src/cydAgentHarness.js";
import { CydTtsAudioEngine, stripWavHeaderToPcm } from "../src/cydTtsAudio.js";
import { enrichUsbBoards } from "../src/networkRoutes.js";
import { listFlashableUsbPorts, resolveConductorPort } from "../src/portDiscovery.js";
import type { DaemonCommand } from "../src/protocol.js";
import { QuestionManager } from "../src/questionManager.js";
import { MockSwarmTransport } from "../src/serialBridge.js";
import { createCompanionServer, type CompanionServer } from "../src/server.js";
import { SwarmStore } from "../src/store.js";
import { SwarmRosterService } from "../src/swarmRoster.js";

describe("Phase 25: CYD 2.8\" Mobile AI Commander (A2UI + Audio + Harness + MCP)", () => {
  const tempDirs: string[] = [];
  let server: CompanionServer | null = null;

  function makeTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "swarm-cyd-test-"));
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

  it("compiles a2ui.org declarative components + @path bindings into flat capped CydA2uiSurface", () => {
    const surface = compileA2uiSurface(
      {
        surfaceId: "deploy_card",
        layout: "card",
        accent: "cyan",
        components: [
          { type: "Header", title: "@path:/title", badge: "@path:/badge" },
          { type: "FaceHero", mood: "@path:/mood" },
          { type: "Text", role: "headline", text: "@path:/headline" },
          { type: "Text", role: "subtext", text: "@path:/subtext" },
          { type: "Text", role: "body", text: "@path:/body" },
          { type: "ProgressBar", value: "@path:/pct" },
          { type: "SwarmStrip", tiles: "@path:/tiles" },
          { type: "ActionRow", buttons: "@path:/buttons" },
        ],
        dataModel: {
          title: "DEPLOY GATE 🚀",
          badge: "PROD",
          mood: "coding",
          headline: "Release v2.5 Ready",
          subtext: "All 100 tests green",
          body: "Tap Ship to deploy or Hold to cancel.",
          pct: 84,
          tiles: Array.from({ length: 10 }, (_, i) => ({
            slot: i + 1,
            label: `Agent-${i + 1}`,
            mood: "coding",
          })),
          buttons: [
            { id: "ship", label: "Ship It", style: "success" },
            { id: "dry", label: "Dry Run", style: "secondary" },
            { id: "hold", label: "Hold", style: "danger" },
            { id: "logs", label: "Logs", style: "ghost" },
            { id: "extra", label: "Dropped", style: "primary" },
          ],
        },
      },
      12,
    );

    expect(surface).toMatchObject({
      rev: 12,
      surfaceId: "deploy_card",
      layout: "card",
      title: "DEPLOY GATE",
      badge: "PROD",
      mood: "coding",
      accent: "cyan",
      headline: "Release v2.5 Ready",
      subtext: "All 100 tests green",
      progress: 84,
    });
    expect(surface.tiles).toHaveLength(8);
    expect(surface.buttons).toHaveLength(4);
    expect(surface.buttons[0]).toEqual({ id: "ship", label: "Ship It", style: "success" });
  });

  it("strips WAV headers to raw 8-bit PCM, enforces 45056-byte cap, and keeps last 8 clips", async () => {
    const wavHeader = Buffer.alloc(44);
    wavHeader.write("RIFF", 0);
    wavHeader.write("WAVE", 8);
    wavHeader.write("data", 36);
    wavHeader.writeUInt32LE(50000, 40);
    const pcmBody = Buffer.alloc(50000, 0x80);
    const fullWav = Buffer.concat([wavHeader, pcmBody]);

    const stripped = stripWavHeaderToPcm(fullWav);
    expect(stripped.length).toBe(45056);
    expect(stripped[0]).toBe(0x80);

    const engine = new CydTtsAudioEngine({
      synthesizeFn: async (text) => Buffer.from(`PCM:${text}`, "ascii"),
    });
    for (let i = 1; i <= 10; i++) {
      const clip = await engine.synthesize(`Clip ${i}`);
      expect(clip.id).toBe(i);
    }
    // Last 8 clips retained (3..10); 1 & 2 evicted
    expect(engine.getClip(1)).toBeUndefined();
    expect(engine.getClip(2)).toBeUndefined();
    expect(engine.getClip(10)?.pcm.toString("ascii")).toBe("PCM:Clip 10");
  });

  it("enforces priority ladder (question -> custom A2UI -> alert -> face/overview) and handles touch actions", async () => {
    const dir = makeTempDir();
    let now = 10_000;
    const store = new SwarmStore(() => now);
    store.onBoardSeen({
      mac: "AA:BB:CC:DD:00:02",
      role: "satellite",
      slot: 2,
      mood: "coding",
      showingLabel: false,
      sleeping: false,
      rssi: -46,
      uptime: 1000,
    });
    store.setBoardState("AA:BB:CC:DD:00:02", { mood: "coding", label: "CC:Core", subtext: "Edit" });

    const questions = new QuestionManager(() => now);
    const roster = new SwarmRosterService({ configPath: join(dir, "roster.json"), now: () => now });
    const tts = new CydTtsAudioEngine({
      synthesizeFn: async (t) => Buffer.from(t.slice(0, 16), "ascii"),
    });
    const sent: DaemonCommand[] = [];
    const harness = new CydAgentHarness({
      store,
      questions,
      roster,
      tts,
      dispatch: (c) => sent.push(c),
      now: () => now,
    });

    try {
      // 4. Default live face view -> toggle overview -> back to face
      const sFace = harness.buildSyncPayload({ mac: "CC:DD:EE:FF:00:99", rssi: -52 });
      expect(sFace.layout).toBe("face");
      expect(sFace.surfaceId).toBe("swarm_face");
      expect(sFace.mood).toBe("coding");

      await harness.handleAction({ mac: "CC:DD:EE:FF:00:99", surfaceId: "swarm_face", actionId: "overview" });
      expect(harness.buildSyncPayload({ mac: "CC:DD:EE:FF:00:99" }).layout).toBe("overview");

      // 3. Active alert overrides face/overview; ack_alert clears it
      store.setBoardState("AA:BB:CC:DD:00:02", { mood: "needs_input", label: "CC:Core", subtext: "Allow?" });
      const sAlert = harness.buildSyncPayload({ mac: "CC:DD:EE:FF:00:99" });
      expect(sAlert.surfaceId).toBe("swarm_alert");
      expect(sAlert.layout).toBe("card");
      await harness.handleAction({ mac: "CC:DD:EE:FF:00:99", surfaceId: "swarm_alert", actionId: "ack_alert" });
      expect(store.getBoard("AA:BB:CC:DD:00:02")?.mood).toBe("idle");

      // 2. Custom A2UI surface overrides alert/face and resolves waitForAction on tap!
      const { surface: customS, waitForAction } = harness.pushCustomSurface({
        surfaceId: "custom_gate",
        layout: "card",
        title: "APPROVAL",
        headline: "Run E2E?",
        buttons: [
          { id: "run", label: "Run", style: "success" },
          { id: "skip", label: "Skip", style: "ghost" },
        ],
        ttlMs: 30000,
      });
      expect(customS.surfaceId).toBe("custom_gate");
      expect(harness.buildSyncPayload({ mac: "CC:DD:EE:FF:00:99" }).surfaceId).toBe("custom_gate");

      // 1. Active Pending Question has HIGHEST priority even over custom A2UI!
      const { question: q } = questions.askQuestion(
        { prompt: "Deploy v2.5?", options: ["Ship", "Hold"], target: "all" },
        store,
        (c) => sent.push(c),
      );
      const sQ = harness.buildSyncPayload({ mac: "CC:DD:EE:FF:00:99" });
      expect(sQ.surfaceId).toBe("swarm_question");
      expect(sQ.accent).toBe("amber");
      expect(sQ.buttons.map((b) => b.id)).toEqual(["opt:0", "opt:1", "cancel"]);

      // Tapping opt:0 resolves the active question via CYD Commander!
      await harness.handleAction({ mac: "CC:DD:EE:FF:00:99", surfaceId: "swarm_question", actionId: "opt:0" });
      expect(questions.getQuestion(q.id)).toMatchObject({
        status: "answered",
        answerIndex: 0,
        answerText: "Ship",
        answeredBy: "CYD Commander",
        answeredVia: "wifi",
      });

      // Custom A2UI re-appears after question resolves; tapping "run" resolves waitForAction!
      await harness.handleAction({ mac: "CC:DD:EE:FF:00:99", surfaceId: "custom_gate", actionId: "run" });
      expect(await waitForAction).toMatchObject({ surfaceId: "custom_gate", actionId: "run" });
    } finally {
      harness.dispose();
      questions.dispose();
    }
  });

  it("detects CH340 & CP2102 USB-UART ports for CYD without hijacking Conductor auto-discovery and exposes cyd_28_commander target", async () => {
    expect(FLASH_TARGETS.some((t) => t.env === "cyd_28_commander")).toBe(true);

    const mockPorts = [
      { path: "/dev/tty.usbserial-110", vendorId: "1a86", productId: "7523", serialNumber: "" },
      { path: "/dev/tty.usbserial-220", vendorId: "10c4", productId: "ea60", serialNumber: "" },
      { path: "/dev/tty.usbmodem11301", vendorId: "303a", productId: "1001", serialNumber: "AAA1" },
    ];
    const flashable = await listFlashableUsbPorts(async () => mockPorts);
    expect(flashable.map((p) => [p.path, p.usbChip])).toEqual([
      ["/dev/cu.usbmodem11301", "espressif"],
      ["/dev/cu.usbserial-110", "ch340"],
      ["/dev/cu.usbserial-220", "cp2102"],
    ]);

    // Default Conductor auto-discovery MUST still pick Espressif (never CH340/CP2102!)
    const cnd = await resolveConductorPort({ explicitPort: "auto", listPorts: async () => mockPorts });
    expect(cnd?.path).toBe("/dev/cu.usbmodem11301");

    const enriched = enrichUsbBoards(
      flashable.map((f) => ({ path: f.path, serialNumber: f.serialNumber, isConductor: false, usbChip: f.usbChip })),
      [],
      [],
    );
    expect(enriched.find((b) => b.path === "/dev/cu.usbserial-110")?.displayName).toBe(
      "CYD / USB-UART (usbserial-110)",
    );
  });

  it("enforces Bearer auth on /api/cyd/sync|audio|action, loopback guards on /api/cyd/a2ui|speak, and MCP swarm_cyd_* round-trip", async () => {
    const dir = makeTempDir();
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    const tts = new CydTtsAudioEngine({
      synthesizeFn: async (text) => Buffer.from(`RAW_PCM_${text.slice(0, 10)}`, "ascii"),
    });

    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      authToken: "cyd-bearer-secret",
      configPath: join(dir, "network.json"),
      mcpClientsPath: join(dir, "mcp-clients.json"),
      rosterPath: join(dir, "roster.json"),
      cydTts: tts,
    });
    const { url } = await server.start();

    // Bearer auth enforced on /api/cyd/sync, /api/cyd/audio/:id, /api/cyd/action
    expect((await fetch(`${url}/api/cyd/sync?mac=AA:BB:CC:DD:EE:99`)).status).toBe(401);
    expect(
      (await fetch(`${url}/api/cyd/sync?mac=AA:BB:CC:DD:EE:99`, {
        headers: { Authorization: "Bearer cyd-bearer-secret" },
      })).status,
    ).toBe(200);

    // Loopback 403 & 415 guards on /api/cyd/a2ui and /api/cyd/speak
    expect(
      (await fetch(`${url}/api/cyd/a2ui`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "8.8.8.8" },
        body: "{}",
      })).status,
    ).toBe(403);
    expect(
      (await fetch(`${url}/api/cyd/speak`, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: "hi",
      })).status,
    ).toBe(415);

    // MCP tools: swarm_cyd_speak -> audio served over Bearer-protected GET /api/cyd/audio/:id
    const client = new Client({ name: "vitest-cyd-mcp", version: "1.0.0" });
    const clientTransport = new StreamableHTTPClientTransport(new URL(`${url}/mcp`));
    await client.connect(clientTransport);

    try {
      const speakRes = await client.callTool({
        name: "swarm_cyd_speak",
        arguments: { text: "Build green!", chime: "done" },
      });
      const speakSc = speakRes.structuredContent as { ok: boolean; audioId: number; audioLen: number };
      expect(speakSc.ok).toBe(true);
      expect(speakSc.audioId).toBeGreaterThan(0);

      expect((await fetch(`${url}/api/cyd/audio/${speakSc.audioId}`)).status).toBe(401);
      const audioRes = await fetch(`${url}/api/cyd/audio/${speakSc.audioId}`, {
        headers: { Authorization: "Bearer cyd-bearer-secret" },
      });
      expect(audioRes.status).toBe(200);
      expect(audioRes.headers.get("x-sample-rate")).toBe("8000");
      expect(Buffer.from(await audioRes.arrayBuffer()).toString("ascii")).toContain("RAW_PCM_");

      // MCP swarm_cyd_render_a2ui with waitForAction: true resolved by POST /api/cyd/action!
      const renderPromise = client.callTool({
        name: "swarm_cyd_render_a2ui",
        arguments: {
          surfaceId: "mcp_confirm",
          layout: "card",
          title: "MCP GATE",
          headline: "Proceed?",
          buttons: [
            { id: "yes", label: "Yes", style: "success" },
            { id: "no", label: "No", style: "danger" },
          ],
          waitForAction: true,
          ttlMs: 15000,
        },
      });
      await new Promise((r) => setTimeout(r, 40));

      const tapRes = await fetch(`${url}/api/cyd/action`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer cyd-bearer-secret",
        },
        body: JSON.stringify({ mac: "AA:BB:CC:DD:EE:99", surfaceId: "mcp_confirm", actionId: "yes" }),
      });
      expect(tapRes.status).toBe(200);

      const renderResult = await renderPromise;
      expect(renderResult.structuredContent).toMatchObject({
        ok: true,
        action: { surfaceId: "mcp_confirm", actionId: "yes" },
      });

      const statusRes = await client.callTool({ name: "swarm_cyd_status", arguments: {} });
      expect((statusRes.structuredContent as { online: boolean }).online).toBe(true);

      const resRead = await client.readResource({ uri: "swarm://cyd" });
      expect(JSON.parse((resRead.contents[0] as { text: string }).text)).toMatchObject({
        online: true,
      });
    } finally {
      await client.close();
    }
  });

  it("keeps companion authoritative for view/muted against stale sync polls and preserves string payload on POST /api/cyd/action", async () => {
    const dir = makeTempDir();
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    const tts = new CydTtsAudioEngine({ synthesizeFn: async () => Buffer.alloc(16, 0x80) });
    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      authToken: "cyd-auth-m1",
      configPath: join(dir, "network.json"),
      mcpClientsPath: join(dir, "mcp-clients.json"),
      rosterPath: join(dir, "roster.json"),
      cydTts: tts,
    });
    const { url } = await server.start();

    // Set view="overview" and muted=false via loopback settings endpoint
    const setRes = await fetch(`${url}/api/cyd/settings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ view: "overview", muted: false }),
    });
    expect(setRes.status).toBe(200);

    // Stale CYD poll sending view=face&muted=1 MUST NOT overwrite companion settings!
    const syncRes = await fetch(
      `${url}/api/cyd/sync?mac=AA:BB:CC:DD:EE:99&rssi=-55&view=face&muted=1`,
      { headers: { Authorization: "Bearer cyd-auth-m1" } },
    );
    expect(syncRes.status).toBe(200);
    expect(await syncRes.json()).toMatchObject({ layout: "overview", muted: false });

    const stRes = (await (await fetch(`${url}/api/cyd/status`)).json()) as {
      view: string;
      muted: boolean;
    };
    expect(stRes).toMatchObject({ view: "overview", muted: false });

    // String payload from firmware formatCydActionJson ("payload": "Yes") preserved as { text: "Yes" }!
    const actRes = await fetch(`${url}/api/cyd/action`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer cyd-auth-m1" },
      body: JSON.stringify({
        mac: "AA:BB:CC:DD:EE:99",
        surfaceId: "swarm_overview",
        actionId: "face",
        payload: "Yes",
      }),
    });
    expect(actRes.status).toBe(200);
    const stAfter = (await (await fetch(`${url}/api/cyd/status`)).json()) as {
      lastAction: { payload?: Record<string, unknown> } | null;
    };
    expect(stAfter.lastAction?.payload).toEqual({ text: "Yes" });
  });

  it("renders swarm_identify + identify chime, dismisses on Found Me, and returns online on speak", async () => {
    const dir = makeTempDir();
    server = createCompanionServer({
      transport: new MockSwarmTransport({ heartbeatMs: 60000 }), host: "127.0.0.1", port: 0, authToken: "cyd-id-secret",
      configPath: join(dir, "network.json"), mcpClientsPath: join(dir, "mcp-clients.json"), rosterPath: join(dir, "roster.json"),
      cydTts: new CydTtsAudioEngine({ synthesizeFn: async () => Buffer.alloc(16, 0x80) }),
    });
    const { url } = await server.start();
    const auth = { Authorization: "Bearer cyd-id-secret" };

    // Before CYD polls -> POST /api/cyd/speak reports online: false
    const speakOff = await fetch(`${url}/api/cyd/speak`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "Hello offline" }) });
    expect(speakOff.status).toBe(200);
    expect(await speakOff.json()).toMatchObject({ ok: true, online: false });

    const cydMac = "AA:BB:CC:DD:EE:77";
    server.store.onBoardSeen({ mac: cydMac, role: "satellite", slot: 7, mood: "idle", showingLabel: false, sleeping: false, rssi: -50, uptime: 2000 });
    expect((await fetch(`${url}/api/cyd/sync?mac=${encodeURIComponent(cydMac)}`, { headers: auth })).status).toBe(200);
    const speakOn = await fetch(`${url}/api/cyd/speak`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chime: "done" }) });
    expect(await speakOn.json()).toMatchObject({ ok: true, online: true });

    // Trigger Identify Board on CYD -> swarm_identify + one-shot identify chime
    expect((await fetch(`${url}/api/boards/${encodeURIComponent(cydMac)}/state`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ identify: true }) })).status).toBe(200);
    const idSync = (await (await fetch(`${url}/api/cyd/sync?mac=${encodeURIComponent(cydMac)}`, { headers: auth })).json()) as { surfaceId: string; layout: string; title: string; headline: string; chime: string; chimeId: number; buttons: Array<{ id: string; label: string; style: string }> };
    expect(idSync).toMatchObject({ surfaceId: "swarm_identify", layout: "card", title: "IDENTIFY BOARD", headline: "<< IDENTIFY >>", chime: "identify", buttons: [{ id: "dismiss", label: "Found Me", style: "primary" }] });
    server.store.setBoardState(server.store.getBoards()[0]!.mac, { mood: "thinking" });
    expect(((await (await fetch(`${url}/api/cyd/sync?mac=${encodeURIComponent(cydMac)}`, { headers: auth })).json()) as { chimeId: number }).chimeId).toBe(idSync.chimeId);

    // Tapping "Found Me" (dismiss) clears swarm_identify immediately and fires "ack" chime
    const disRes = await fetch(`${url}/api/cyd/action`, { method: "POST", headers: { "Content-Type": "application/json", ...auth }, body: JSON.stringify({ mac: cydMac, surfaceId: "swarm_identify", actionId: "dismiss" }) });
    expect(disRes.status).toBe(200);
    const disBody = (await disRes.json()) as { ok: boolean; handled?: boolean; message?: string; sync: { surfaceId: string; chime: string } };
    expect(disBody).toMatchObject({ ok: true, handled: true, message: "Identify dismissed" });
    expect(disBody.sync.surfaceId).not.toBe("swarm_identify");
    expect(disBody.sync.chime).toBe("ack");
  });

  it("auto-bumps swarm_identify back to normal surface when identifyUntilMs expires", () => {
    vi.useFakeTimers();
    try {
      const store = new SwarmStore();
      const harness = new CydAgentHarness({
        store, questions: new QuestionManager(), roster: new SwarmRosterService({ configPath: join(makeTempDir(), "r.json") }),
        tts: new CydTtsAudioEngine({ synthesizeFn: async () => Buffer.alloc(8, 0x80) }), dispatch: () => {},
      });
      const mac = "AA:BB:CC:DD:EE:88";
      store.onBoardSeen({ mac, role: "satellite", slot: 7, mood: "idle", showingLabel: false, sleeping: false, rssi: -48, uptime: 1000 });
      harness.buildSyncPayload({ mac });
      let bumps = 0;
      harness.subscribe(() => { bumps += 1; });
      store.setBoardState(mac, { identify: true });
      expect(harness.getStatus().activeSurface.surfaceId).toBe("swarm_identify");
      const beforeExpire = bumps;
      vi.advanceTimersByTime(6500);
      expect(bumps).toBeGreaterThan(beforeExpire);
      expect(harness.getStatus().activeSurface.surfaceId).toBe("swarm_face");
      harness.dispose();
    } finally { vi.useRealTimers(); }
  });
});
