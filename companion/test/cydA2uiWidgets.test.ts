import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { compileA2uiSurface } from "../src/a2uiCatalog.js";
import { CydAgentHarness } from "../src/cydAgentHarness.js";
import { CydTtsAudioEngine } from "../src/cydTtsAudio.js";
import type { DaemonCommand } from "../src/protocol.js";
import { QuestionManager } from "../src/questionManager.js";
import { SwarmStore } from "../src/store.js";
import { SwarmRosterService } from "../src/swarmRoster.js";

describe("Phase 30: A2UI v0.9 Interactive Widgets, 4-Tab Commander & Face Detail", () => {
  const tempDirs: string[] = [];

  function makeHarness(opts: { onDispatch?: (cmd: DaemonCommand) => void; demoRef?: { running: boolean } } = {}) {
    const dir = mkdtempSync(join(tmpdir(), "swarm-p30-"));
    tempDirs.push(dir);
    const store = new SwarmStore();
    const questions = new QuestionManager();
    const roster = new SwarmRosterService({ configPath: join(dir, "roster.json") });
    const tts = new CydTtsAudioEngine({ synthesizeFn: async () => Buffer.alloc(16, 0x80) });
    const demoRef = opts.demoRef ?? { running: false };
    const harness = new CydAgentHarness({
      store,
      questions,
      roster,
      tts,
      dispatch: opts.onDispatch ?? (() => {}),
      isDemoRunning: () => demoRef.running,
      setDemoRunning: (running) => { demoRef.running = running; },
    });
    return { store, harness, demoRef };
  }

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) rmSync(dir, { recursive: true, force: true });
    }
  });

  it("compiles A2UI v0.9 MetricRow, Toggle, CheckBox, Slider, and EventFeed components with @path bindings", () => {
    const surf = compileA2uiSurface(
      {
        surfaceId: "v09_demo",
        layout: "widgets",
        activeTab: "widgets",
        dataModel: {
          voiceOn: true,
          checksPass: 0,
          gain: 140,
          metrics: [
            { label: "TESTS", value: "114/114", accent: "emerald" },
            { label: "BUILD", value: "OK", accent: "cyan" },
          ],
          feed: [{ tag: "CC", text: "Coder finished tests", accent: "lime" }],
        },
        components: [
          { type: "MetricRow", metrics: "@path:/metrics" },
          { type: "Toggle", id: "voice", label: "Voice", value: "@path:/voiceOn", accent: "cyan" },
          { type: "CheckBox", id: "chk", label: "Tests Pass", value: "@path:/checksPass" },
          { type: "Slider", id: "vol", label: "Gain", value: "@path:/gain", accent: "amber" },
          { type: "EventFeed", items: "@path:/feed" },
        ],
      },
      7,
    );
    expect(surf.layout).toBe("widgets");
    expect(surf.activeTab).toBe("widgets");
    expect(surf.metrics).toEqual([
      { label: "TESTS", value: "114/114", accent: "emerald" },
      { label: "BUILD", value: "OK", accent: "cyan" },
    ]);
    expect(surf.widgets).toEqual([
      { id: "voice", kind: "toggle", label: "Voice", value: 1, accent: "cyan" },
      { id: "chk", kind: "check", label: "Tests Pass", value: 0 },
      { id: "vol", kind: "slider", label: "Gain", value: 100, accent: "amber" },
    ]);
    expect(surf.feedItems).toEqual([{ tag: "CC", text: "Coder finished tests", accent: "lime" }]);
  });

  it("navigates Face, Swarm, Feed, Deck tabs and drills into Face Detail via tile:0 with identify/mood actions", async () => {
    const cmds: DaemonCommand[] = [];
    const { store, harness } = makeHarness({ onDispatch: (c) => cmds.push(c) });
    const boardMac = "AA:BB:CC:DD:EE:01";
    const cydMac = "AA:BB:CC:DD:EE:77";
    store.onBoardSeen({
      mac: boardMac, role: "conductor", slot: 1, mood: "coding",
      showingLabel: false, sleeping: false, rssi: -46, uptime: 5000,
    });
    store.setBoardState(boardMac, { label: "Architect", mood: "coding" });
    store.recordActivityEvent({
      kind: "hook", mac: boardMac, slot: 1, label: "CC:repo", hookEvent: "PreToolUse", mood: "coding", subtext: "Edit",
    });

    // Face tab: activeTab "face" + 3 KPI metrics (FACES, BUSY, ALERTS)
    const face = harness.buildActiveSurface();
    expect(face.activeTab).toBe("face");
    expect(face.metrics?.map((m) => `${m.label}:${m.value}`)).toEqual(["FACES:1", "BUSY:1", "ALERTS:0"]);

    // Feed tab -> shows latest activity events
    const feedRes = await harness.handleAction({ mac: cydMac, surfaceId: "swarm_face", actionId: "tab:feed" });
    expect(feedRes.sync.layout).toBe("feed");
    expect(feedRes.sync.activeTab).toBe("feed");
    expect(feedRes.sync.feedItems?.length).toBeGreaterThan(0);

    // Swarm overview tab -> tile:0 drills into Face Detail
    await harness.handleAction({ mac: cydMac, surfaceId: "swarm_feed", actionId: "tab:overview" });
    const detRes = await harness.handleAction({ mac: cydMac, surfaceId: "swarm_overview", actionId: "tile:0" });
    expect(detRes.sync.surfaceId).toBe("swarm_detail");
    expect(detRes.sync.activeTab).toBe("overview");
    expect(detRes.sync.metrics?.map((m) => m.label)).toEqual(["SLOT", "LINK", "RSSI"]);

    // Detail actions: Identify, Thinking, Idle, Back
    cmds.length = 0;
    const idRes = await harness.handleAction({ mac: cydMac, surfaceId: "swarm_detail", actionId: "detail_identify" });
    expect(idRes.sync.chime).toBe("ack");
    expect(cmds.some((c) => c.type === "set_board" && c.identify === true)).toBe(true);

    await harness.handleAction({ mac: cydMac, surfaceId: "swarm_detail", actionId: "detail_thinking" });
    expect(store.getBoard(boardMac)?.mood).toBe("thinking");

    await harness.handleAction({ mac: cydMac, surfaceId: "swarm_detail", actionId: "detail_idle" });
    expect(store.getBoard(boardMac)?.mood).toBe("idle");

    const backRes = await harness.handleAction({ mac: cydMac, surfaceId: "swarm_detail", actionId: "tab:overview" });
    expect(backRes.sync.surfaceId).toBe("swarm_overview");

    harness.dispose();
  });

  it("handles Deck widget controls (voice, chimes, demo, volume clamped 25..70) and custom card in-place widget toggle", async () => {
    const demoRef = { running: false };
    const { harness } = makeHarness({ demoRef });
    const mac = "AA:BB:CC:DD:EE:02";

    // Switch to Deck (widgets) tab
    const deckRes = await harness.handleAction({ mac, surfaceId: "swarm_face", actionId: "tab:widgets" });
    expect(deckRes.sync.layout).toBe("widgets");
    expect(deckRes.sync.activeTab).toBe("widgets");
    expect(deckRes.sync.widgets?.map((w) => w.id)).toEqual(["voice", "chimes", "demo", "volume"]);
    expect(deckRes.sync.speakerGain).toBe(55);

    // Toggle voice OFF, chimes OFF, demo ON, volume clamped high (99 -> 70) & low (5 -> 25)
    await harness.handleAction({ mac, surfaceId: "swarm_deck", actionId: "widget:voice", payload: { text: "0" } });
    expect(harness.getStatus().voiceEnabled).toBe(false);

    await harness.handleAction({ mac, surfaceId: "swarm_deck", actionId: "widget:chimes", payload: { text: "0" } });
    expect(harness.getStatus().chimesEnabled).toBe(false);

    await harness.handleAction({ mac, surfaceId: "swarm_deck", actionId: "widget:demo", payload: { text: "1" } });
    expect(demoRef.running).toBe(true);

    const hiVol = await harness.handleAction({ mac, surfaceId: "swarm_deck", actionId: "widget:volume", payload: { text: "99" } });
    expect(hiVol.sync.speakerGain).toBe(70);

    const loVol = await harness.handleAction({ mac, surfaceId: "swarm_deck", actionId: "widget:volume", payload: { text: "5" } });
    expect(loVol.sync.speakerGain).toBe(25);
    expect(harness.getStatus().speakerGain).toBe(25);

    // Custom A2UI card widget toggles in-place WITHOUT dismissing the card!
    harness.updateSettings({ chimesEnabled: true });
    const { waitForAction } = harness.pushCustomSurface({
      surfaceId: "deploy_card",
      layout: "card",
      title: "DEPLOY READY",
      widgets: [{ id: "tests_ok", kind: "check", label: "Tests Passing", value: 0 }],
      buttons: [{ id: "ship", label: "Ship", style: "success" }],
    });

    const wRes = await harness.handleAction({
      mac, surfaceId: "deploy_card", actionId: "widget:tests_ok", payload: { text: "1" },
    });
    expect(wRes.sync.surfaceId).toBe("deploy_card");
    expect(wRes.sync.widgets?.[0]?.value).toBe(1);
    expect(wRes.sync.chime).toBe("ack");

    // Clicking a footer button resolves & clears the custom card
    const shipRes = await harness.handleAction({ mac, surfaceId: "deploy_card", actionId: "ship" });
    expect(shipRes.sync.surfaceId).not.toBe("deploy_card");
    expect((await waitForAction)?.actionId).toBe("ship");

    harness.dispose();
  });
});
