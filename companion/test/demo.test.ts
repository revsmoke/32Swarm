import { afterEach, describe, expect, it, vi } from "vitest";
import { SwarmDemoController } from "../src/demo.js";
import { SwarmStore } from "../src/store.js";
import type { DaemonCommand } from "../src/protocol.js";

describe("SwarmDemoController", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  function createFourBoardStore(): SwarmStore {
    const store = new SwarmStore(() => 1000);
    const boards = [
      ["B8:F8:62:37:52:D0", "conductor", 1],
      ["B8:F8:62:38:61:64", "satellite", 2],
      ["B8:F8:62:38:61:65", "satellite", 3],
      ["B8:F8:62:38:61:66", "satellite", 4],
    ] as const;
    for (const [mac, role, slot] of boards) {
      store.handleMessage({
        type: "board_seen",
        mac,
        role,
        slot,
        mood: "idle",
        showingLabel: false,
        sleeping: false,
        rssi: role === "conductor" ? 0 : -45,
        uptime: 1000,
      });
    }
    return store;
  }

  it("cycles all 4 boards through thinking, coding, needs_input, done, and idle phases", () => {
    vi.useFakeTimers();
    const store = createFourBoardStore();
    const sent: DaemonCommand[] = [];
    const demo = new SwarmDemoController(store, (cmd) => sent.push(cmd), 3500);

    expect(demo.isRunning()).toBe(false);
    demo.start();
    expect(demo.isRunning()).toBe(true);

    // Step 0 applies immediately
    const labels0 = store.getBoards().map((b) => b.label);
    expect(labels0).toEqual(["Architect", "Coder", "TestRunner", "Reviewer"]);
    expect(store.getBoards()[0]?.mood).toBe("thinking");

    const seenMoods = new Set<string>();
    const collectMoods = () => {
      for (const b of store.getBoards()) seenMoods.add(b.mood);
    };
    collectMoods();

    // Advance through full choreography
    for (let step = 0; step < 7; step++) {
      vi.advanceTimersByTime(3500);
      collectMoods();
    }

    expect(seenMoods.has("thinking")).toBe(true);
    expect(seenMoods.has("coding")).toBe(true);
    expect(seenMoods.has("needs_input")).toBe(true);
    expect(seenMoods.has("done")).toBe(true);
    expect(seenMoods.has("idle")).toBe(true);
    expect(sent.length).toBeGreaterThanOrEqual(16);

    const countBeforeStop = sent.length;
    demo.stop();
    expect(demo.isRunning()).toBe(false);

    vi.advanceTimersByTime(10000);
    expect(sent.length).toBe(countBeforeStop);
  });
});
