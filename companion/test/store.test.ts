import { describe, expect, it } from "vitest";
import { SwarmStore } from "../src/store.js";

describe("SwarmStore", () => {
  it("registers boards on board_seen and assigns stable slots with Conductor preferring Slot 1", () => {
    let now = 1000;
    const store = new SwarmStore(() => now);

    // Satellite arrives first with slot 0 -> should reserve slot 1 for conductor and take slot 2
    store.handleMessage({
      type: "board_seen",
      mac: "B8:F8:62:38:61:64",
      role: "satellite",
      slot: 0,
      mood: "idle",
      showingLabel: false,
      sleeping: false,
      rssi: -44,
      uptime: 5000,
    });

    // Conductor arrives second with slot 0 -> gets slot 1
    store.handleMessage({
      type: "board_seen",
      mac: "B8:F8:62:37:52:D0",
      role: "conductor",
      slot: 0,
      mood: "idle",
      showingLabel: false,
      sleeping: false,
      rssi: 0,
      uptime: 6000,
    });

    // Second satellite arrives -> gets slot 3
    store.handleMessage({
      type: "board_seen",
      mac: "B8:F8:62:38:61:65",
      role: "satellite",
      slot: 0,
      mood: "thinking",
      showingLabel: false,
      sleeping: false,
      rssi: -52,
      uptime: 4000,
    });

    const boards = store.getBoards();
    expect(boards.map((b) => [b.slot, b.mac, b.role])).toEqual([
      [1, "B8:F8:62:37:52:D0", "conductor"],
      [2, "B8:F8:62:38:61:64", "satellite"],
      [3, "B8:F8:62:38:61:65", "satellite"],
    ]);

    // Subsequent board_seen preserves stable slot and existing label/subtext
    store.setBoardState("B8:F8:62:38:61:64", {
      label: "Coder",
      subtext: "Editing store.ts",
      mood: "coding",
    });
    now = 2000;
    store.handleMessage({
      type: "board_seen",
      mac: "B8:F8:62:38:61:64",
      role: "satellite",
      slot: 0,
      mood: "coding",
      showingLabel: false,
      sleeping: false,
      rssi: -40,
      uptime: 6000,
    });

    const updated = store.getBoard("B8:F8:62:38:61:64");
    expect(updated?.slot).toBe(2);
    expect(updated?.label).toBe("Coder");
    expect(updated?.subtext).toBe("Editing store.ts");
    expect(updated?.rssi).toBe(-40);
    expect(updated?.lastSeenMs).toBe(2000);
    expect(updated?.online).toBe(true);
  });

  it("handles button events, bounds feed to 50, updates flags, and resets needs_input/error on double ACK", () => {
    let now = 1000;
    const store = new SwarmStore(() => now);
    store.handleMessage({
      type: "board_seen",
      mac: "B8:F8:62:38:61:64",
      role: "satellite",
      slot: 2,
      mood: "needs_input",
      showingLabel: false,
      sleeping: false,
      rssi: -45,
      uptime: 1000,
    });

    // Click toggles showingLabel
    now = 1100;
    store.handleMessage({
      type: "button",
      mac: "B8:F8:62:38:61:64",
      gesture: "click",
      showingLabel: true,
      sleeping: false,
      acked: false,
    });
    expect(store.getBoard("B8:F8:62:38:61:64")?.showingLabel).toBe(true);

    // Double ACK resets needs_input -> idle
    now = 1200;
    store.handleMessage({
      type: "button",
      mac: "B8:F8:62:38:61:64",
      gesture: "double",
      showingLabel: false,
      sleeping: false,
      acked: true,
    });
    expect(store.getBoard("B8:F8:62:38:61:64")?.mood).toBe("idle");

    // Also resets error -> idle
    store.setBoardState("B8:F8:62:38:61:64", { mood: "error" });
    now = 1300;
    store.handleMessage({
      type: "button",
      mac: "B8:F8:62:38:61:64",
      gesture: "double",
      showingLabel: false,
      sleeping: false,
      acked: true,
    });
    expect(store.getBoard("B8:F8:62:38:61:64")?.mood).toBe("idle");

    // Hold toggles sleeping & sleep mood
    now = 1400;
    store.handleMessage({
      type: "button",
      mac: "B8:F8:62:38:61:64",
      gesture: "hold",
      showingLabel: false,
      sleeping: true,
      acked: false,
    });
    expect(store.getBoard("B8:F8:62:38:61:64")?.sleeping).toBe(true);
    expect(store.getBoard("B8:F8:62:38:61:64")?.mood).toBe("sleep");

    // Push 60 more events and verify feed caps at 50 (newest first)
    for (let i = 0; i < 60; i++) {
      now = 2000 + i;
      store.handleMessage({
        type: "button",
        mac: "B8:F8:62:38:61:64",
        gesture: "click",
        showingLabel: i % 2 === 0,
        sleeping: false,
        acked: false,
      });
    }
    const events = store.getEvents();
    expect(events).toHaveLength(50);
    expect(events[0]?.timestampMs).toBe(2059);
  });

  it("routes applyAgentUpdate by mac, slot, existing label, or first available online board", () => {
    const store = new SwarmStore(() => 5000);
    const macs = [
      ["B8:F8:62:37:52:D0", "conductor", 1],
      ["B8:F8:62:38:61:64", "satellite", 2],
      ["B8:F8:62:38:61:65", "satellite", 3],
    ] as const;

    for (const [mac, role, slot] of macs) {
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

    // 1. Target by MAC
    const r1 = store.applyAgentUpdate({
      agent: "Architect",
      state: "thinking",
      subtext: "Planning",
      mac: "b8:f8:62:38:61:65",
    });
    expect(r1 && !r1.virtual ? r1.board.mac : "").toBe("B8:F8:62:38:61:65");
    expect(r1 && !r1.virtual ? r1.command.type : "").toBe("set_board");

    // 2. Target by slot
    const r2 = store.applyAgentUpdate({
      agent: "Coder",
      state: "coding",
      subtext: "Writing code",
      slot: 2,
    });
    expect(r2 && !r2.virtual ? r2.board.mac : "").toBe("B8:F8:62:38:61:64");
    expect(r2 && !r2.virtual ? r2.board.label : "").toBe("Coder");

    // 3. Target by existing label (matches slot 2 even without slot/mac)
    const r3 = store.applyAgentUpdate({
      agent: "Coder",
      state: "done",
      subtext: "Tests pass",
    });
    expect(r3 && !r3.virtual ? r3.board.mac : "").toBe("B8:F8:62:38:61:64");
    expect(r3 && !r3.virtual ? r3.board.mood : "").toBe("done");

    // 4. First available online board (unassigned slot 1 gets Reviewer)
    const r4 = store.applyAgentUpdate({
      agent: "Reviewer",
      state: "needs_input",
      subtext: "Approve PR?",
    });
    expect(r4 && !r4.virtual ? r4.board.mac : "").toBe("B8:F8:62:37:52:D0");
    expect(r4 && !r4.virtual ? r4.board.label : "").toBe("Reviewer");
  });

  it("supports broadcastMood and identifyBoard", () => {
    let now = 10000;
    const store = new SwarmStore(() => now);
    store.handleMessage({
      type: "board_seen",
      mac: "B8:F8:62:37:52:D0",
      role: "conductor",
      slot: 1,
      mood: "idle",
      showingLabel: false,
      sleeping: false,
      rssi: 0,
      uptime: 1000,
    });
    store.handleMessage({
      type: "board_seen",
      mac: "B8:F8:62:38:61:64",
      role: "satellite",
      slot: 2,
      mood: "coding",
      showingLabel: false,
      sleeping: false,
      rssi: -42,
      uptime: 1000,
    });

    const bcast = store.broadcastMood("done", "Swarm", "All green!");
    expect(bcast).toEqual({
      type: "broadcast_mood",
      mood: "done",
      label: "Swarm",
      subtext: "All green!",
    });
    expect(store.getBoards().every((b) => b.mood === "done" && b.label === "Swarm")).toBe(true);

    const idCmd = store.identifyBoard("B8:F8:62:38:61:64");
    expect(idCmd).toMatchObject({
      type: "set_board",
      mac: "B8:F8:62:38:61:64",
      slot: 2,
      identify: true,
    });
    expect(store.getBoard("B8:F8:62:38:61:64")?.identifyUntilMs).toBe(12500);
  });

  it("binds 4 concurrent sessions to slots 1..4 without clobbering, releases cleanly, and falls back to LRU", () => {
    let now = 1000;
    const store = new SwarmStore(() => now);
    const macs = [
      ["B8:F8:62:37:52:D0", "conductor", 1],
      ["B8:F8:62:38:61:64", "satellite", 2],
      ["B8:F8:62:38:61:65", "satellite", 3],
      ["B8:F8:62:38:61:66", "satellite", 4],
    ] as const;

    for (const [mac, role, slot] of macs) {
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

    // 4 concurrent sessions with identical agent name ("Claude") claim Slots 1, 2, 3, 4
    now = 2000;
    const s1 = store.applyAgentUpdate({ agent: "Claude", state: "thinking", sessionId: "sess-1" });
    now = 2100;
    const s2 = store.applyAgentUpdate({ agent: "Claude", state: "coding", sessionId: "sess-2" });
    now = 2200;
    const s3 = store.applyAgentUpdate({ agent: "Claude", state: "needs_input", sessionId: "sess-3" });
    now = 2300;
    const s4 = store.applyAgentUpdate({ agent: "Claude", state: "done", sessionId: "sess-4" });

    expect(
      [s1, s2, s3, s4].map((r) => (r && !r.virtual ? r.board.slot : -1)),
    ).toEqual([1, 2, 3, 4]);
    expect(store.getBoard("B8:F8:62:38:61:64")?.sessionId).toBe("sess-2");

    // Subsequent update for sess-2 stays pinned to Slot 2
    now = 2400;
    const s2Again = store.applyAgentUpdate({
      agent: "Claude",
      state: "done",
      subtext: "Finished",
      sessionId: "sess-2",
    });
    expect(s2Again && !s2Again.virtual ? s2Again.board.slot : -1).toBe(2);
    expect(s2Again && !s2Again.virtual ? s2Again.board.sessionId : "").toBe("sess-2");

    // 5th concurrent session overflows to Virtual Agent Face (does NOT evict Slot 1!)
    now = 2500;
    const s5 = store.applyAgentUpdate({
      agent: "Repo5",
      state: "thinking",
      subtext: "Analyzing",
      sessionId: "sess-5",
      lastEvent: "UserPromptSubmit",
    });
    expect(s5?.virtual).toBe(true);
    if (s5?.virtual) {
      expect(s5.session).toMatchObject({
        sessionId: "sess-5",
        label: "Repo5",
        mood: "thinking",
        subtext: "Analyzing",
        assignedMac: null,
      });
    }
    expect(store.getBoard("B8:F8:62:37:52:D0")?.sessionId).toBe("sess-1");
    expect(store.getVirtualSessions()).toHaveLength(1);

    // Updating virtual session updates it in place without evicting physical boards
    now = 2550;
    const s5Update = store.applyAgentUpdate({
      agent: "Repo5",
      state: "coding",
      subtext: "Edit",
      sessionId: "sess-5",
    });
    expect(s5Update?.virtual).toBe(true);
    expect(store.getVirtualSessions()[0]).toMatchObject({
      sessionId: "sess-5",
      mood: "coding",
      subtext: "Edit",
    });

    // releaseSession clears sessionId on physical board 3, sets idle, and frees Slot 3 for reuse
    now = 2600;
    const released = store.applyAgentUpdate({
      agent: "Claude",
      state: "idle",
      subtext: "Ended",
      sessionId: "sess-3",
      releaseSession: true,
    });
    expect(released && !released.virtual ? released.board.slot : -1).toBe(3);
    expect(released && !released.virtual ? released.board.mood : "").toBe("idle");
    expect(released && !released.virtual ? released.board.sessionId : "x").toBeUndefined();

    // New session claims newly freed Slot 3!
    now = 2700;
    const s6 = store.applyAgentUpdate({
      agent: "Repo6",
      state: "coding",
      sessionId: "sess-6",
    });
    expect(s6 && !s6.virtual ? s6.board.slot : -1).toBe(3);
    expect(s6 && !s6.virtual ? s6.board.sessionId : "").toBe("sess-6");

    // Releasing virtual session removes it cleanly
    now = 2750;
    const relVirtual = store.applyAgentUpdate({
      agent: "Repo5",
      state: "idle",
      subtext: "Ended",
      sessionId: "sess-5",
      releaseSession: true,
    });
    expect(relVirtual?.virtual).toBe(true);
    expect(store.getVirtualSessions()).toHaveLength(0);
  });

  it("swaps two physical boards, promotes/demotes virtual sessions, and dismisses virtual sessions", () => {
    let now = 1000;
    const store = new SwarmStore(() => now);
    const macs = [
      ["B8:F8:62:37:52:D0", "conductor", 1],
      ["B8:F8:62:38:61:64", "satellite", 2],
    ] as const;
    for (const [mac, role, slot] of macs) {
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

    now = 2000;
    store.applyAgentUpdate({ agent: "Alpha", state: "thinking", subtext: "Plan", sessionId: "s-a" });
    now = 2100;
    store.applyAgentUpdate({ agent: "Beta", state: "coding", subtext: "Edit", sessionId: "s-b" });
    now = 2200;
    store.applyAgentUpdate({ agent: "Gamma", state: "needs_input", subtext: "Approve?", sessionId: "s-c" });

    expect(store.getVirtualSessions().map((v) => v.sessionId)).toEqual(["s-c"]);

    // 1. Swap physical Board #1 <-> Board #2
    now = 2300;
    const swapRes = store.swapBoards("B8:F8:62:37:52:D0", "B8:F8:62:38:61:64");
    expect(swapRes?.commands).toHaveLength(2);
    expect(store.getBoard("B8:F8:62:37:52:D0")).toMatchObject({
      label: "Beta",
      mood: "coding",
      subtext: "Edit",
      sessionId: "s-b",
    });
    expect(store.getBoard("B8:F8:62:38:61:64")).toMatchObject({
      label: "Alpha",
      mood: "thinking",
      subtext: "Plan",
      sessionId: "s-a",
    });

    // 2. Promote virtual Gamma (s-c) onto Board #1 -> displaces Beta (s-b) to Virtual!
    now = 2400;
    const assignRes = store.assignSessionToBoard("s-c", "B8:F8:62:37:52:D0");
    expect(assignRes?.commands).toHaveLength(1);
    expect(assignRes?.displacedSession?.sessionId).toBe("s-b");
    expect(store.getBoard("B8:F8:62:37:52:D0")).toMatchObject({
      label: "Gamma",
      mood: "needs_input",
      subtext: "Approve?",
      sessionId: "s-c",
    });
    expect(store.getVirtualSessions().map((v) => [v.sessionId, v.label, v.mood])).toEqual([
      ["s-b", "Beta", "coding"],
    ]);

    // 3. Assigning a session that is already on Board #2 onto Board #1 swaps them
    now = 2500;
    const assignPhys = store.assignSessionToBoard("s-a", "B8:F8:62:37:52:D0");
    expect(assignPhys?.commands).toHaveLength(2);
    expect(store.getBoard("B8:F8:62:37:52:D0")?.sessionId).toBe("s-a");
    expect(store.getBoard("B8:F8:62:38:61:64")?.sessionId).toBe("s-c");

    // 4. Dismiss virtual session s-b
    expect(store.removeVirtualSession("s-b")).toBe(true);
    expect(store.removeVirtualSession("s-a")).toBe(false); // physical board session cannot be removed as virtual
    expect(store.getVirtualSessions()).toHaveLength(0);
  });

  it("records unified hook/agent/button activity events and supports clearAllBoards()", () => {
    let now = 5000;
    const store = new SwarmStore(() => now);
    store.handleMessage({
      type: "board_seen",
      mac: "B8:F8:62:37:52:D0",
      role: "conductor",
      slot: 1,
      mood: "idle",
      showingLabel: false,
      sleeping: false,
      rssi: 0,
      uptime: 1000,
    });

    store.applyAgentUpdate({
      agent: "esp32-c3-oled",
      state: "coding",
      subtext: "Bash",
      sessionId: "ses-99",
    });

    now = 5100;
    const hookEv = store.recordActivityEvent({
      kind: "hook",
      mac: "B8:F8:62:37:52:D0",
      slot: 1,
      label: "esp32-c3-oled",
      hookEvent: "PreToolUse",
      mood: "coding",
      subtext: "Bash",
      sessionId: "ses-99",
    });
    expect(hookEv).toMatchObject({
      kind: "hook",
      hookEvent: "PreToolUse",
      slot: 1,
      mood: "coding",
      subtext: "Bash",
      sessionId: "ses-99",
    });

    now = 5200;
    const agentEv = store.recordActivityEvent({
      kind: "agent",
      mac: "B8:F8:62:37:52:D0",
      slot: 1,
      label: "Build",
      mood: "done",
      subtext: "npm ok",
    });
    expect(agentEv.kind).toBe("agent");

    now = 5300;
    store.handleMessage({
      type: "button",
      mac: "B8:F8:62:37:52:D0",
      gesture: "click",
      showingLabel: true,
      sleeping: false,
      acked: false,
    });

    const events = store.getEvents();
    expect(events.map((e) => e.kind)).toEqual(["button", "agent", "hook"]);

    // clearAllBoards resets all boards to idle, clears sessions/labels/subtext, and logs agent event
    now = 5400;
    const clearCmd = store.clearAllBoards();
    expect(clearCmd).toEqual({
      type: "broadcast_mood",
      mood: "idle",
      label: "",
      subtext: "",
    });
    const cleared = store.getBoard("B8:F8:62:37:52:D0");
    expect(cleared).toMatchObject({
      mood: "idle",
      label: "",
      subtext: "",
      sleeping: false,
    });
    expect(cleared?.sessionId).toBeUndefined();
    expect(store.getEvents()[0]).toMatchObject({
      kind: "agent",
      label: "Swarm",
      mood: "idle",
      subtext: "Cleared",
    });
  });
});
