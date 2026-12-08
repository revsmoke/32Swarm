import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MockSwarmTransport,
  SerialConductorTransport,
  type SerialPortLike,
} from "../src/serialBridge.js";
import type { ConductorMessage } from "../src/protocol.js";

class FakeSerialPort extends EventEmitter implements SerialPortLike {
  isOpen = false;
  written: string[] = [];
  closed = false;

  open(): void {
    this.isOpen = true;
    this.emit("open");
  }

  write(data: string, cb?: (err?: Error | null) => void): boolean {
    this.written.push(data);
    cb?.(null);
    return true;
  }

  close(cb?: (err?: Error | null) => void): void {
    this.isOpen = false;
    this.closed = true;
    this.emit("close");
    cb?.(null);
  }
}

describe("MockSwarmTransport", () => {
  it("emits 4 boards including Conductor B8:F8:62:37:52:D0 and reflects commands", async () => {
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    const received: ConductorMessage[] = [];
    transport.onMessage((msg) => received.push(msg));

    expect(transport.status()).toEqual({
      mode: "mock",
      connected: true,
      port: "mock://swarm-4",
    });

    const seen = received.filter((m) => m.type === "board_seen");
    expect(seen).toHaveLength(4);
    expect(seen[0]).toMatchObject({
      mac: "B8:F8:62:37:52:D0",
      role: "conductor",
      slot: 1,
    });

    // Reflects set_board command
    transport.send({
      type: "set_board",
      mac: "B8:F8:62:38:61:64",
      slot: 2,
      mood: "coding",
      label: "Coder",
      subtext: "Testing",
      identify: false,
    });
    const last = received[received.length - 1];
    expect(last).toMatchObject({
      type: "board_seen",
      mac: "B8:F8:62:38:61:64",
      mood: "coding",
    });

    // Supports simulated physical button trigger
    transport.triggerMockButton("B8:F8:62:38:61:64", "double");
    expect(received[received.length - 1]).toMatchObject({
      type: "button",
      mac: "B8:F8:62:38:61:64",
      gesture: "double",
    });

    await transport.close();
  });
});

describe("SerialConductorTransport", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("sends conductor_hello every 1000ms, parses chunked JSON lines, ignores # debug lines, and reconnects", async () => {
    vi.useFakeTimers();
    const createdPorts: FakeSerialPort[] = [];
    const transport = new SerialConductorTransport({
      portPath: "/dev/cu.usbmodem3101",
      baudRate: 115200,
      heartbeatMs: 1000,
      reconnectDelayMs: 2000,
      portFactory: () => {
        const p = new FakeSerialPort();
        createdPorts.push(p);
        return p;
      },
    });

    const received: ConductorMessage[] = [];
    transport.onMessage((msg) => received.push(msg));

    expect(createdPorts).toHaveLength(1);
    const firstPort = createdPorts[0]!;
    firstPort.open();

    expect(transport.status().connected).toBe(true);
    // Immediate conductor_hello on open + every 1000ms
    expect(firstPort.written[0]).toBe('{"type":"conductor_hello","tick":1}\n');
    vi.advanceTimersByTime(2000);
    expect(firstPort.written).toContain('{"type":"conductor_hello","tick":2}\n');
    expect(firstPort.written).toContain('{"type":"conductor_hello","tick":3}\n');

    // Chunked serial read with debug line and valid JSON line
    firstPort.emit("data", Buffer.from("# boot ok\n{\"type\":\"board_seen\",\"mac\":\"B8:F8:62:37:52:D0\","));
    firstPort.emit(
      "data",
      Buffer.from(
        '"role":"conductor","slot":1,"mood":"idle","showingLabel":false,"sleeping":false,"rssi":0,"uptime":500}\n',
      ),
    );

    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      type: "board_seen",
      mac: "B8:F8:62:37:52:D0",
      role: "conductor",
    });

    // Send command over serial (advance past heartbeat pacing window first)
    vi.advanceTimersByTime(50);
    transport.send({
      type: "broadcast_mood",
      mood: "thinking",
      label: "Swarm",
      subtext: "Syncing",
    });
    expect(firstPort.written[firstPort.written.length - 1]).toBe(
      '{"type":"broadcast_mood","mood":"thinking","label":"Swarm","subtext":"Syncing"}\n',
    );

    // Simulate USB unplug -> schedules reconnect after 2000ms
    firstPort.emit("close");
    expect(transport.status().connected).toBe(false);
    vi.advanceTimersByTime(2000);
    expect(createdPorts).toHaveLength(2);

    await transport.close();
  });

  it("paces burst of 4 synchronous set_board writes by txPaceMs (default 45ms)", async () => {
    vi.useFakeTimers();
    const createdPorts: FakeSerialPort[] = [];
    const transport = new SerialConductorTransport({
      portPath: "/dev/cu.usbmodem3101",
      heartbeatMs: 60000,
      txPaceMs: 45,
      portFactory: () => {
        const p = new FakeSerialPort();
        createdPorts.push(p);
        return p;
      },
    });

    const port = createdPorts[0]!;
    port.open();
    // Wait for initial conductor_hello pacing cooldown to clear
    vi.advanceTimersByTime(50);
    port.written.length = 0;

    const macs = [
      "B8:F8:62:37:52:D0",
      "B8:F8:62:38:61:64",
      "B8:F8:62:38:61:65",
      "B8:F8:62:38:61:66",
    ];
    for (let i = 0; i < macs.length; i++) {
      transport.send({
        type: "set_board",
        mac: macs[i]!,
        slot: i + 1,
        mood: "coding",
        label: `Agent${i + 1}`,
        subtext: "Working",
        identify: false,
      });
    }

    // 1st writes immediately, 2..4 wait in paced queue
    expect(port.written).toHaveLength(1);
    expect(JSON.parse(port.written[0]!).mac).toBe(macs[0]);

    vi.advanceTimersByTime(44);
    expect(port.written).toHaveLength(1);

    vi.advanceTimersByTime(1);
    expect(port.written).toHaveLength(2);
    expect(JSON.parse(port.written[1]!).mac).toBe(macs[1]);

    vi.advanceTimersByTime(45);
    expect(port.written).toHaveLength(3);
    expect(JSON.parse(port.written[2]!).mac).toBe(macs[2]);

    vi.advanceTimersByTime(45);
    expect(port.written).toHaveLength(4);
    expect(JSON.parse(port.written[3]!).mac).toBe(macs[3]);

    await transport.close();
  });

  it("coalesces queued conductor_hello and non-identify same-MAC set_board commands", async () => {
    vi.useFakeTimers();
    const createdPorts: FakeSerialPort[] = [];
    const transport = new SerialConductorTransport({
      portPath: "/dev/cu.usbmodem3101",
      heartbeatMs: 60000,
      txPaceMs: 40,
      portFactory: () => {
        const p = new FakeSerialPort();
        createdPorts.push(p);
        return p;
      },
    });

    const port = createdPorts[0]!;
    port.open();
    vi.advanceTimersByTime(50);
    port.written.length = 0;

    // 1st write enters pacing window immediately
    transport.send({ type: "broadcast_mood", mood: "idle" });
    expect(port.written).toHaveLength(1);

    // Queue multiple conductor_hello heartbeats -> should keep only tick 12
    transport.send({ type: "conductor_hello", tick: 10 });
    transport.send({ type: "conductor_hello", tick: 11 });
    transport.send({ type: "conductor_hello", tick: 12 });

    // Queue multiple set_board for same MAC (identify: false) -> should coalesce to "done"
    transport.send({
      type: "set_board",
      mac: "B8:F8:62:38:61:64",
      slot: 2,
      mood: "thinking",
      label: "Coder",
      subtext: "Step 1",
      identify: false,
    });
    transport.send({
      type: "set_board",
      mac: "B8:F8:62:38:61:64",
      slot: 2,
      mood: "done",
      label: "Coder",
      subtext: "Step 2",
      identify: false,
    });

    // Queue an identify: true command for another MAC + subsequent non-identify -> identify preserved
    transport.send({
      type: "set_board",
      mac: "B8:F8:62:38:61:65",
      slot: 3,
      mood: "idle",
      label: "Tester",
      subtext: "Ping",
      identify: true,
    });
    transport.send({
      type: "set_board",
      mac: "B8:F8:62:38:61:65",
      slot: 3,
      mood: "coding",
      label: "Tester",
      subtext: "Running",
      identify: false,
    });

    vi.advanceTimersByTime(500);

    const parsed = port.written.map((line) => JSON.parse(line));
    const hellos = parsed.filter((m) => m.type === "conductor_hello");
    expect(hellos).toEqual([{ type: "conductor_hello", tick: 12 }]);

    const mac64 = parsed.filter((m) => m.mac === "B8:F8:62:38:61:64");
    expect(mac64).toHaveLength(1);
    expect(mac64[0]).toMatchObject({ mood: "done", subtext: "Step 2" });

    const mac65 = parsed.filter((m) => m.mac === "B8:F8:62:38:61:65");
    expect(mac65).toHaveLength(2);
    expect(mac65[0].identify).toBe(true);
    expect(mac65[1].mood).toBe("coding");

    await transport.close();
  });

  it("clears pending TX queue and timers cleanly on disconnect and close", async () => {
    vi.useFakeTimers();
    const createdPorts: FakeSerialPort[] = [];
    const transport = new SerialConductorTransport({
      portPath: "/dev/cu.usbmodem3101",
      heartbeatMs: 60000,
      reconnectDelayMs: 2000,
      txPaceMs: 45,
      portFactory: () => {
        const p = new FakeSerialPort();
        createdPorts.push(p);
        return p;
      },
    });

    const firstPort = createdPorts[0]!;
    firstPort.open();
    vi.advanceTimersByTime(50);
    firstPort.written.length = 0;

    for (let i = 0; i < 4; i++) {
      transport.send({
        type: "set_board",
        mac: `B8:F8:62:38:61:6${i}`,
        slot: i + 1,
        mood: "thinking",
        label: "A",
        subtext: "B",
        identify: false,
      });
    }
    expect(firstPort.written).toHaveLength(1);

    // Disconnect drops pending queue immediately
    firstPort.emit("close");
    vi.advanceTimersByTime(500);
    expect(firstPort.written).toHaveLength(1);

    // Reconnect and open 2nd port
    vi.advanceTimersByTime(1500);
    expect(createdPorts).toHaveLength(2);
    const secondPort = createdPorts[1]!;
    secondPort.open();
    vi.advanceTimersByTime(50);
    secondPort.written.length = 0;

    for (let i = 0; i < 4; i++) {
      transport.send({
        type: "set_board",
        mac: `B8:F8:62:38:61:6${i}`,
        slot: i + 1,
        mood: "done",
        label: "A",
        subtext: "B",
        identify: false,
      });
    }
    expect(secondPort.written).toHaveLength(1);

    await transport.close();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(500);
    expect(secondPort.written).toHaveLength(1);
  });

  it("auto-detects USB port dynamically on connect and re-resolves new port after unplug/renumber", async () => {
    vi.useFakeTimers();
    const openedPaths: string[] = [];
    const createdPorts: FakeSerialPort[] = [];
    const availableQueue: Array<string | null> = [
      null,
      "/dev/cu.usbmodem11301",
      "/dev/cu.usbmodem14201",
    ];

    const transport = new SerialConductorTransport({
      portPath: "auto",
      heartbeatMs: 60000,
      reconnectDelayMs: 500,
      portResolver: async () => availableQueue.shift() ?? null,
      portFactory: (path) => {
        openedPaths.push(path);
        const p = new FakeSerialPort();
        createdPorts.push(p);
        return p;
      },
    });

    // 1. Initially scanning with no board plugged in
    await vi.advanceTimersByTimeAsync(0);
    expect(transport.status().connected).toBe(false);
    expect(transport.status().port).toBe("auto (scanning…)");
    expect(openedPaths).toEqual([]);

    // 2. Board plugged in on next reconnect scan -> resolves /dev/cu.usbmodem11301
    await vi.advanceTimersByTimeAsync(500);
    expect(openedPaths).toEqual(["/dev/cu.usbmodem11301"]);
    expect(transport.status().port).toBe("/dev/cu.usbmodem11301");
    createdPorts[0]!.open();
    expect(transport.status().connected).toBe(true);

    // 3. Unplugged & macOS renumbers USB port -> reconnect re-resolves /dev/cu.usbmodem14201
    createdPorts[0]!.emit("close");
    expect(transport.status().connected).toBe(false);
    await vi.advanceTimersByTimeAsync(500);
    expect(openedPaths).toEqual(["/dev/cu.usbmodem11301", "/dev/cu.usbmodem14201"]);
    expect(transport.status().port).toBe("/dev/cu.usbmodem14201");
    createdPorts[1]!.open();
    expect(transport.status().connected).toBe(true);

    await transport.close();
  });

  it("fails over when preferredMac unplugs and auto-reclaims preferredMac with conductor_demote when replugged", async () => {
    vi.useFakeTimers();
    const opened: Array<{ path: string; port: FakeSerialPort }> = [];
    let currentResolved: { path: string; reason: "preferred_mac" | "auto_first" } | null = {
      path: "/dev/cu.usbmodem11301",
      reason: "preferred_mac",
    };

    const transport = new SerialConductorTransport({
      portPath: "auto",
      heartbeatMs: 60000,
      reconnectDelayMs: 400,
      preferredWatchMs: 500,
      portResolver: async () => currentResolved,
      portFactory: (path) => {
        const p = new FakeSerialPort();
        opened.push({ path, port: p });
        return p;
      },
    });

    // 1. Starts connected on preferred Heltec port
    await vi.advanceTimersByTimeAsync(0);
    expect(opened.map((o) => o.path)).toEqual(["/dev/cu.usbmodem11301"]);
    opened[0]!.port.open();
    expect(transport.isUsbConnectedToPreferred()).toBe(true);

    // 2. Preferred unplugs -> fails over to fallback C3 board /dev/cu.usbmodem11201
    currentResolved = { path: "/dev/cu.usbmodem11201", reason: "auto_first" };
    opened[0]!.port.emit("close");
    await vi.advanceTimersByTimeAsync(400);
    expect(opened.map((o) => o.path)).toEqual([
      "/dev/cu.usbmodem11301",
      "/dev/cu.usbmodem11201",
    ]);
    opened[1]!.port.open();
    expect(transport.isUsbConnectedToPreferred()).toBe(false);

    // 3. Preferred plugs back in (even on a renumbered USB port!) -> watchdog sends conductor_demote to fallback & reclaims!
    currentResolved = { path: "/dev/cu.usbmodem14201", reason: "preferred_mac" };
    await vi.advanceTimersByTimeAsync(500);
    expect(opened[1]!.port.written).toContain('{"type":"conductor_demote"}\n');
    expect(opened[1]!.port.closed).toBe(true);
    expect(opened.map((o) => o.path)).toEqual([
      "/dev/cu.usbmodem11301",
      "/dev/cu.usbmodem11201",
      "/dev/cu.usbmodem14201",
    ]);
    opened[2]!.port.open();
    expect(transport.isUsbConnectedToPreferred()).toBe(true);

    await transport.close();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("yields fallback USB to Wi-Fi Conductor with conductor_demote, ignores fallback while active, and reclaims USB on preferred plug-in", async () => {
    vi.useFakeTimers();
    const opened: Array<{ path: string; port: FakeSerialPort }> = [];
    let currentResolved: { path: string; reason: "preferred_mac" | "auto_first" } | null = {
      path: "/dev/cu.usbmodem11201",
      reason: "auto_first",
    };

    const transport = new SerialConductorTransport({
      portPath: "auto",
      heartbeatMs: 60000,
      reconnectDelayMs: 400,
      preferredWatchMs: 500,
      portResolver: async () => currentResolved,
      portFactory: (path) => {
        const p = new FakeSerialPort();
        opened.push({ path, port: p });
        return p;
      },
    });

    await vi.advanceTimersByTimeAsync(0);
    opened[0]!.port.open();
    expect(opened[0]!.path).toBe("/dev/cu.usbmodem11201");

    // Wi-Fi Conductor checks in -> demotes & closes fallback USB port!
    transport.yieldToWifiConductor("90:70:69:84:D9:48", 2000);
    expect(opened[0]!.port.written).toContain('{"type":"conductor_demote"}\n');
    expect(opened[0]!.port.closed).toBe(true);
    expect(transport.isWifiConductorActive()).toBe(true);
    expect(transport.status()).toMatchObject({
      connected: true,
      port: "wifi (D9:48)",
      wifiConductorActive: true,
    });

    // Watchdog runs while Wi-Fi is active -> does NOT reconnect to fallback C3!
    await vi.advanceTimersByTimeAsync(1000);
    expect(opened).toHaveLength(1);

    // Preferred plugs back into USB -> immediately reclaims USB priority over Wi-Fi!
    currentResolved = { path: "/dev/cu.usbmodem11301", reason: "preferred_mac" };
    await vi.advanceTimersByTimeAsync(500);
    expect(transport.isWifiConductorActive()).toBe(false);
    expect(opened).toHaveLength(2);
    expect(opened[1]!.path).toBe("/dev/cu.usbmodem11301");
    opened[1]!.port.open();
    expect(transport.isUsbConnectedToPreferred()).toBe(true);

    await transport.close();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("recheckPreferredNow() immediately demotes old primary and switches to newly chosen primary (or watches until plugged in)", async () => {
    vi.useFakeTimers();
    const opened: Array<{ path: string; port: FakeSerialPort }> = [];
    let currentResolved: { path: string; reason: "preferred_mac" | "super_fallback" } | null = {
      path: "/dev/cu.usbmodem11301",
      reason: "preferred_mac",
    };

    const transport = new SerialConductorTransport({
      portPath: "auto",
      heartbeatMs: 60000,
      reconnectDelayMs: 400,
      preferredWatchMs: 500,
      portResolver: async () => currentResolved,
      portFactory: (path) => {
        const p = new FakeSerialPort();
        opened.push({ path, port: p });
        return p;
      },
    });

    await vi.advanceTimersByTimeAsync(0);
    opened[0]!.port.open();
    expect(transport.isUsbConnectedToPreferred()).toBe(true);

    // 1. User switches primary to Board B (currently plugged in on /dev/cu.usbmodem11401)
    currentResolved = { path: "/dev/cu.usbmodem11401", reason: "preferred_mac" };
    transport.recheckPreferredNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(opened[0]!.port.written).toContain('{"type":"conductor_demote"}\n');
    expect(opened[0]!.port.closed).toBe(true);
    expect(opened.map((o) => o.path)).toEqual(["/dev/cu.usbmodem11301", "/dev/cu.usbmodem11401"]);
    opened[1]!.port.open();
    expect(transport.isUsbConnectedToPreferred()).toBe(true);

    // 2. User switches primary to Board C (currently UNPLUGGED -> resolver returns Board B as super_fallback)
    currentResolved = { path: "/dev/cu.usbmodem11401", reason: "super_fallback" };
    transport.recheckPreferredNow();
    await vi.advanceTimersByTimeAsync(0);
    expect(transport.isUsbConnectedToPreferred()).toBe(false);

    // 3. Board C plugs in on /dev/cu.usbmodem14901 -> 500ms watchdog automatically reclaims!
    currentResolved = { path: "/dev/cu.usbmodem14901", reason: "preferred_mac" };
    await vi.advanceTimersByTimeAsync(500);
    expect(opened[1]!.port.written).toContain('{"type":"conductor_demote"}\n');
    expect(opened[2]!.path).toBe("/dev/cu.usbmodem14901");

    await transport.close();
    expect(vi.getTimerCount()).toBe(0);
  });
});
