import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { serializeDaemonCommand, type DaemonCommand } from "../src/protocol.js";
import {
  MockSwarmTransport,
  SerialConductorTransport,
  type SerialPortLike,
} from "../src/serialBridge.js";
import { createCompanionServer, type CompanionServer } from "../src/server.js";
import { SwarmStore } from "../src/store.js";

class FakePort extends EventEmitter implements SerialPortLike {
  isOpen = false;
  written: string[] = [];
  open() {
    this.isOpen = true;
    this.emit("open");
  }
  write(data: string, cb?: (err?: Error | null) => void) {
    this.written.push(data);
    cb?.(null);
    return true;
  }
  close(cb?: (err?: Error | null) => void) {
    this.isOpen = false;
    cb?.(null);
  }
}

describe("Phase 17: Micro-Messages end-to-end", () => {
  let server: CompanionServer | null = null;

  afterEach(async () => {
    vi.useRealTimers();
    if (server) {
      await server.close();
      server = null;
    }
  });

  it("serializes micro_message command cleanly with ASCII & length bounds", () => {
    const line = serializeDaemonCommand({
      type: "micro_message",
      mac: "ff:ff:ff:ff:ff:ff",
      title: "Build Alert Overlength",
      text: "Deploy finished successfully in 12s!",
      mood: "done",
      durationMs: 8000,
    });
    const parsed = JSON.parse(line);
    expect(parsed).toEqual({
      type: "micro_message",
      mac: "FF:FF:FF:FF:FF:FF",
      title: "Build Alert Ove",
      text: "Deploy finished suc",
      mood: "done",
      durationMs: 8000,
    });
  });

  it("applies micro-messages to all, super, slot, or MAC, clamps durationMs, and preserves across heartbeats until expiry", () => {
    let now = 10_000;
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
      type: "super_seen",
      mac: "90:70:69:83:77:A8",
      role: "super_satellite",
      rssi: -45,
      snr: 9.5,
      battPct: 90,
      battMv: 4050,
      sessions: 1,
      uptime: 1000,
    });

    // 1. Broadcast to "all" with out-of-range durationMs -> clamped to 1500..30000
    const resAll = store.sendMicroMessage({
      target: "all",
      title: "Heads Up",
      text: "Coffee break in 5m",
      mood: "done",
      durationMs: 99999,
    });
    expect(resAll).not.toBeNull();
    expect(resAll!.durationMs).toBe(30000);
    expect(resAll!.command).toMatchObject({
      type: "micro_message",
      mac: "FF:FF:FF:FF:FF:FF",
      title: "Heads Up",
      durationMs: 30000,
    });
    expect(store.getBoards()[0]!.microMessage).toMatchObject({
      title: "Heads Up",
      text: "Coffee break in 5m",
      expiresAtMs: 40_000,
    });
    expect(store.getSuperNodes()[0]!.microMessage).toMatchObject({
      title: "Heads Up",
      text: "Coffee break in 5m",
      expiresAtMs: 40_000,
    });

    // Heartbeats before expiry preserve microMessage
    now = 25_000;
    store.handleMessage({
      type: "board_seen",
      mac: "B8:F8:62:37:52:D0",
      role: "conductor",
      slot: 1,
      mood: "idle",
      showingLabel: false,
      sleeping: false,
      rssi: 0,
      uptime: 16000,
    });
    store.handleMessage({
      type: "super_seen",
      mac: "90:70:69:83:77:A8",
      role: "super_satellite",
      rssi: -45,
      snr: 9.5,
      battPct: 89,
      battMv: 4040,
      sessions: 1,
      uptime: 16000,
    });
    expect(store.getBoards()[0]!.microMessage?.title).toBe("Heads Up");
    expect(store.getSuperNodes()[0]!.microMessage?.title).toBe("Heads Up");

    // 2. Target specific slot (1) with low durationMs -> clamped to 1500
    const resSlot = store.sendMicroMessage({
      target: 1,
      text: "Slot 1 ping",
      durationMs: 200,
    });
    expect(resSlot?.durationMs).toBe(1500);
    expect(resSlot?.command).toMatchObject({
      type: "micro_message",
      mac: "B8:F8:62:37:52:D0",
      title: "MSG",
    });

    // 3. Target "super"
    const resSuper = store.sendMicroMessage({
      target: "super",
      title: "LoRa",
      text: "Pocket check",
    });
    expect(resSuper?.durationMs).toBe(8000);
    expect(store.getSuperNodes()[0]!.microMessage?.title).toBe("LoRa");

    // Activity event recorded with kind: "message"
    expect(store.getEvents()[0]).toMatchObject({
      kind: "message",
      target: "super",
      title: "LoRa",
      text: "Pocket check",
      durationMs: 8000,
    });
  });

  it("protects micro_message commands from coalescing and overflow eviction in SerialConductorTransport", async () => {
    vi.useFakeTimers();
    const port = new FakePort();
    const transport = new SerialConductorTransport({
      portPath: "/dev/cu.usbmodem11301",
      heartbeatMs: 60000,
      txPaceMs: 20,
      portFactory: () => port,
    });
    port.open();
    vi.advanceTimersByTime(30);
    port.written.length = 0;

    // Trigger pacing window
    transport.send({ type: "broadcast_mood", mood: "idle" });
    // Queue 2 distinct micro_messages + 70 filler commands to exceed MAX_TX_QUEUE_SIZE (64)
    transport.send({
      type: "micro_message",
      mac: "FF:FF:FF:FF:FF:FF",
      title: "M1",
      text: "First msg",
      durationMs: 5000,
    });
    transport.send({
      type: "micro_message",
      mac: "FF:FF:FF:FF:FF:FF",
      title: "M2",
      text: "Second msg",
      durationMs: 5000,
    });
    for (let i = 0; i < 70; i++) {
      transport.send({ type: "broadcast_mood", mood: i % 2 === 0 ? "thinking" : "coding" });
    }

    vi.advanceTimersByTime(2500);
    const msgs = port.written
      .map((l) => JSON.parse(l) as DaemonCommand)
      .filter((c) => c.type === "micro_message");
    expect(msgs).toHaveLength(2);
    await transport.close();
  });

  it("POST /api/boards/message sends micro_message, logs [msg], and broadcasts WS event", async () => {
    const logs: string[] = [];
    const sent: DaemonCommand[] = [];
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    const origSend = transport.send.bind(transport);
    transport.send = (c) => {
      sent.push(c);
      origSend(c);
    };

    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      logger: (l) => logs.push(l),
    });
    const { url, port } = await server.start();

    const wsEvents: Array<Record<string, unknown>> = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.on("message", (raw) => {
      const m = JSON.parse(raw.toString()) as Record<string, unknown>;
      if (m.type === "event" && m.event) wsEvents.push(m.event as Record<string, unknown>);
    });
    await new Promise<void>((res, rej) => {
      ws.once("open", () => res());
      ws.once("error", rej);
    });

    const bad = await fetch(`${url}/api/boards/message`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Empty" }),
    });
    expect(bad.status).toBe(400);

    const res = await fetch(`${url}/api/boards/message`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        target: "all",
        title: "Deploy",
        text: "v2.1 live in prod!",
        mood: "done",
        durationMs: 8000,
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; target: string; durationMs: number };
    expect(body).toMatchObject({ ok: true, target: "all", durationMs: 8000 });
    expect(sent.some((c) => c.type === "micro_message" && c.title === "Deploy")).toBe(true);

    await new Promise((r) => setTimeout(r, 30));
    expect(wsEvents.some((e) => e.kind === "message" && e.title === "Deploy")).toBe(true);
    expect(logs.some((l) => l.includes("[msg]") && l.includes("Deploy"))).toBe(true);
    ws.close();
  });
});
