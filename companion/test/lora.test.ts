import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MockSwarmTransport,
  SerialConductorTransport,
  type SerialPortLike,
} from "../src/serialBridge.js";
import { createCompanionServer, type CompanionServer } from "../src/server.js";
import { SwarmStore } from "../src/store.js";
import type { DaemonCommand } from "../src/protocol.js";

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
    this.emit("close");
    cb?.(null);
  }
}

describe("Phase 9 LoRa Super-Nodes & Remote Actions", () => {
  let server: CompanionServer | null = null;

  afterEach(async () => {
    vi.useRealTimers();
    if (server) {
      await server.close();
      server = null;
    }
  });

  it("tracks super_seen nodes and handles remote_action ack/ping/promote/sleep with suffix sid match", () => {
    let now = 1000;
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
      mood: "idle",
      showingLabel: false,
      sleeping: false,
      rssi: -45,
      uptime: 1000,
    });

    // Register Super-Satellite
    store.handleMessage({
      type: "super_seen",
      mac: "90:70:69:83:77:A8",
      role: "super_satellite",
      rssi: -42,
      snr: 10.5,
      battPct: 88,
      battMv: 4060,
      sessions: 2,
      uptime: 5000,
    });
    expect(store.getSuperNodes()).toHaveLength(1);
    expect(store.getSuperNodes()[0]).toMatchObject({
      mac: "90:70:69:83:77:A8",
      role: "super_satellite",
      rssi: -42,
      snr: 10.5,
      battPct: 88,
      online: true,
    });

    // Create 2 physical sessions + 1 virtual session with full UUIDs
    const uuid1 = "aaaaaaaa-1111-2222-3333-111111111111";
    const uuid2 = "bbbbbbbb-1111-2222-3333-222222222222";
    const uuid3 = "cccccccc-1111-2222-3333-333333333333";
    store.applyAgentUpdate({ agent: "Repo1", state: "thinking", sessionId: uuid1 });
    store.applyAgentUpdate({ agent: "Repo2", state: "needs_input", subtext: "Allow?", sessionId: uuid2 });
    store.applyAgentUpdate({ agent: "Repo3", state: "coding", subtext: "Edit", sessionId: uuid3 });

    // 1. ACK via 11-char trailing suffix of uuid2 -> resets needs_input to idle
    now = 2000;
    const ackRes = store.onRemoteAction({
      type: "remote_action",
      mac: "90:70:69:83:77:A8",
      sid: uuid2.slice(-11),
      action: "ack",
      rssi: -44,
      snr: 9.5,
    });
    expect(ackRes.commands.some((c) => c.type === "set_board" && c.mood === "idle")).toBe(true);
    expect(ackRes.commands.some((c) => c.type === "session_sync" && c.mood === "idle")).toBe(true);
    expect(store.getBoard("B8:F8:62:38:61:64")?.mood).toBe("idle");
    expect(store.getEvents()[0]).toMatchObject({
      kind: "lora",
      action: "ack",
      label: "Repo2",
      rssi: -44,
      snr: 9.5,
    });

    // 2. SLEEP toggles sleep <-> idle
    now = 2100;
    store.onRemoteAction({
      type: "remote_action",
      mac: "90:70:69:83:77:A8",
      sid: uuid2.slice(-11),
      action: "sleep",
      rssi: -44,
      snr: 9.5,
    });
    expect(store.getBoard("B8:F8:62:38:61:64")?.mood).toBe("sleep");

    // 3. PROMOTE virtual uuid3 onto Board #1 (displacing uuid1 to Virtual!)
    now = 2200;
    const promRes = store.onRemoteAction({
      type: "remote_action",
      mac: "90:70:69:83:77:A8",
      sid: uuid3.slice(-11),
      action: "promote",
      rssi: -41,
      snr: 11.0,
    });
    expect(store.getBoard("B8:F8:62:37:52:D0")?.sessionId).toBe(uuid3);
    expect(store.getVirtualSessions().map((v) => v.sessionId)).toContain(uuid1);
    expect(promRes.commands.some((c) => c.type === "set_board")).toBe(true);

    // 4. PING records lora ping event
    now = 2300;
    const pingRes = store.onRemoteAction({
      type: "remote_action",
      mac: "90:70:69:83:77:A8",
      sid: uuid3.slice(-11),
      action: "ping",
      rssi: -40,
      snr: 11.5,
    });
    expect(pingRes.event).toMatchObject({ kind: "lora", action: "ping", label: "Repo3" });

    // 5. Super-Node identify lasts 6000 ms (matching 6s physical Heltec OLED identify)
    now = 3000;
    const supId = store.identifySuperNode("90:70:69:83:77:A8");
    expect(supId?.node.identifyUntilMs).toBe(9000);
  });

  it("coalesces queued session_sync commands by sid in SerialConductorTransport", async () => {
    vi.useFakeTimers();
    const ports: FakePort[] = [];
    const transport = new SerialConductorTransport({
      portPath: "/dev/cu.usbmodem3101",
      heartbeatMs: 60000,
      txPaceMs: 40,
      portFactory: () => {
        const p = new FakePort();
        ports.push(p);
        return p;
      },
    });
    const port = ports[0]!;
    port.open();
    vi.advanceTimersByTime(50);
    port.written.length = 0;

    // First write enters pacing window
    transport.send({ type: "broadcast_mood", mood: "idle" });
    // Queue 3 rapid session_sync updates for same sid -> should coalesce to latest
    transport.send({
      type: "session_sync",
      sid: "ses-alpha",
      slot: 1,
      mood: "thinking",
      label: "Repo",
      subtext: "Step 1",
    });
    transport.send({
      type: "session_sync",
      sid: "ses-alpha",
      slot: 1,
      mood: "coding",
      label: "Repo",
      subtext: "Step 2",
    });
    transport.send({
      type: "session_sync",
      sid: "ses-alpha",
      slot: 1,
      mood: "done",
      label: "Repo",
      subtext: "Step 3",
    });

    vi.advanceTimersByTime(300);
    const syncs = port.written
      .map((l) => JSON.parse(l))
      .filter((m) => m.type === "session_sync");
    expect(syncs).toHaveLength(1);
    expect(syncs[0]).toMatchObject({ sid: "ses-alpha", mood: "done", subtext: "Step 3" });
    await transport.close();
  });

  it("exposes /api/super, /api/remote/sync, /api/remote/event with Bearer auth and emits session_sync/remove", async () => {
    const sent: DaemonCommand[] = [];
    const logs: string[] = [];
    const pings: string[] = [];
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    const origSend = transport.send.bind(transport);
    transport.send = (cmd: DaemonCommand) => {
      sent.push(cmd);
      origSend(cmd);
    };

    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      authToken: "super-secret-token",
      logger: (l) => logs.push(l),
      onRemotePing: (ev) => pings.push(ev.label),
    });
    const { url } = await server.start();

    // /api/health stays unauthenticated
    expect((await fetch(`${url}/api/health`)).status).toBe(200);

    // MockSwarmTransport emits simulated super_seen -> GET /api/super shows it
    const superJson = (await (await fetch(`${url}/api/super`)).json()) as {
      superNodes: Array<{ mac: string; battPct: number; rssi: number; snr: number }>;
    };
    expect(superJson.superNodes).toHaveLength(1);
    expect(superJson.superNodes[0]).toMatchObject({
      mac: "90:70:69:83:77:A8",
      rssi: -42,
      snr: 10.5,
      battPct: 88,
    });

    // /api/remote/* rejects missing or wrong Bearer token with 401
    expect((await fetch(`${url}/api/remote/sync`)).status).toBe(401);
    expect(
      (
        await fetch(`${url}/api/remote/sync`, {
          headers: { Authorization: "Bearer wrong-token" },
        })
      ).status,
    ).toBe(401);

    // Send Claude hook -> emits session_sync command!
    await fetch(`${url}/api/hooks/claude`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hook_event_name: "PermissionRequest",
        tool_name: "Bash",
        session_id: "uuid-9999-remote-test",
        cwd: "/Users/dev/pocket-repo",
      }),
    });
    expect(sent.some((c) => c.type === "session_sync" && c.label === "CC:pocket-repo")).toBe(true);

    // Authenticated GET /api/remote/sync returns compact sessions + tick
    const syncRes = await fetch(`${url}/api/remote/sync`, {
      headers: { Authorization: "Bearer super-secret-token" },
    });
    expect(syncRes.status).toBe(200);
    const syncBody = (await syncRes.json()) as {
      tick: number;
      sessions: Array<{ sid: string; label: string; mood: string; slot: number }>;
    };
    expect(typeof syncBody.tick).toBe("number");
    expect(syncBody.sessions.some((s) => s.label === "CC:pocket-repo" && s.mood === "needs_input")).toBe(true);

    // Authenticated POST /api/remote/event accepts remote_action ping & ack
    const pingEvRes = await fetch(`${url}/api/remote/event`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer super-secret-token",
      },
      body: JSON.stringify({
        type: "remote_action",
        mac: "90:70:69:83:77:A8",
        sid: "remote-test",
        action: "ping",
        rssi: -46,
        snr: 9.0,
      }),
    });
    expect(pingEvRes.status).toBe(200);
    expect(pings).toEqual(["CC:pocket-repo"]);
    expect(logs.some((l) => l.includes("[lora]") && l.includes("ping"))).toBe(true);

    // Authenticated POST /api/remote/event accepts idle-Pocket ping with empty sid: ""
    const idlePingRes = await fetch(`${url}/api/remote/event`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer super-secret-token",
      },
      body: JSON.stringify({
        type: "remote_action",
        mac: "90:70:69:83:77:A8",
        sid: "",
        action: "ping",
        rssi: -48,
        snr: 8.5,
      }),
    });
    expect(idlePingRes.status).toBe(200);
    expect(pings).toEqual(["CC:pocket-repo", "Pocket"]);
    expect(server.store.getEvents()[0]).toMatchObject({
      kind: "lora",
      action: "ping",
      label: "Pocket",
    });

    // SessionEnd emits session_remove!
    sent.length = 0;
    await fetch(`${url}/api/hooks/claude`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hook_event_name: "SessionEnd",
        session_id: "uuid-9999-remote-test",
        cwd: "/Users/dev/pocket-repo",
      }),
    });
    expect(sent.some((c) => c.type === "session_remove")).toBe(true);

    // POST /api/super/:mac/identify -> 400 on malformed URI, 404 on unknown MAC, 200 on known Super-Node
    expect((await fetch(`${url}/api/super/%E0%A4%A/identify`, { method: "POST" })).status).toBe(400);
    expect(
      (await fetch(`${url}/api/super/${encodeURIComponent("AA:BB:CC:DD:EE:FF")}/identify`, { method: "POST" })).status,
    ).toBe(404);

    sent.length = 0;
    const idRes = await fetch(
      `${url}/api/super/${encodeURIComponent("90:70:69:83:77:A8")}/identify`,
      { method: "POST" },
    );
    expect(idRes.status).toBe(200);
    const idBody = (await idRes.json()) as { ok: boolean; node: { mac: string; identifyUntilMs?: number } };
    expect(idBody.ok).toBe(true);
    expect(idBody.node.mac).toBe("90:70:69:83:77:A8");
    expect(typeof idBody.node.identifyUntilMs).toBe("number");
    expect(sent).toContainEqual({ type: "super_identify", mac: "90:70:69:83:77:A8" });
    expect(server.store.getEvents()[0]).toMatchObject({
      kind: "lora",
      action: "identify",
      mac: "90:70:69:83:77:A8",
    });
    expect(logs.some((l) => l.includes("[lora]") && l.includes("identify"))).toBe(true);

    // Sync fix: POST /api/boards/:mac/state with { identify: true } on a Super-Conductor MAC
    // also sets superNode.identifyUntilMs and emits super_identify so both cards flash in unison
    const cndMac = "B8:F8:62:37:52:D0";
    server.store.handleMessage({
      type: "super_seen",
      mac: cndMac,
      role: "super_conductor",
      rssi: 0,
      snr: 0,
      battPct: 255,
      battMv: 0,
      sessions: 1,
      uptime: 5000,
    });
    sent.length = 0;
    const syncIdRes = await fetch(`${url}/api/boards/${encodeURIComponent(cndMac)}/state`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identify: true }),
    });
    expect(syncIdRes.status).toBe(200);
    const cndSuper = server.store.getSuperNodes().find((n) => n.mac === cndMac);
    expect(typeof cndSuper?.identifyUntilMs).toBe("number");
    expect(sent).toContainEqual({ type: "super_identify", mac: cndMac });
  });

  it("promotes preferredConductorMac over Wi-Fi on GET /api/remote/sync, yields fallback USB, and drains queued commands", async () => {
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { NetworkAdminService } = await import("../src/networkAdmin.js");

    const dir = mkdtempSync(join(tmpdir(), "swarm-wifi-cnd-"));
    try {
      const admin = new NetworkAdminService({ configPath: join(dir, "network.json") });
      admin.saveConfig({ preferredConductorMac: "90:70:69:84:D9:48" });

      let yieldedMac = "";
      let wifiActive = false;
      const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
      const extendedTransport = Object.assign(transport, {
        yieldToWifiConductor(mac: string) {
          yieldedMac = mac;
          wifiActive = true;
        },
        isWifiConductorActive: () => wifiActive,
        isUsbConnectedToPreferred: () => false,
      });

      server = createCompanionServer({
        transport: extendedTransport,
        host: "127.0.0.1",
        port: 0,
        networkAdmin: admin,
      });
      const { url } = await server.start();

      // Non-preferred satellite sync -> promoteConductor: false
      const satRes = await fetch(`${url}/api/remote/sync?mac=90:70:69:83:77:A8`);
      expect(satRes.status).toBe(200);
      expect(await satRes.json()).toMatchObject({ promoteConductor: false, commands: [] });
      expect(yieldedMac).toBe("");

      // Preferred Super-Conductor sync -> yields fallback USB, marks super_conductor online, promoteConductor: true!
      const prefRes1 = await fetch(
        `${url}/api/remote/sync?mac=90:70:69:84:D9:48&battPct=85&battMv=4020&sessions=2`,
      );
      expect(prefRes1.status).toBe(200);
      expect(await prefRes1.json()).toMatchObject({ promoteConductor: true, commands: [] });
      expect(yieldedMac).toBe("90:70:69:84:D9:48");
      expect(
        server.store
          .getSuperNodes()
          .find((n) => n.mac === "90:70:69:84:D9:48" && n.role === "super_conductor" && n.online),
      ).toMatchObject({ battPct: 85, battMv: 4020 });

      // Queue micro_message & super_identify while Wi-Fi Conductor is active -> drained on next sync!
      await fetch(`${url}/api/boards/message`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target: "all", title: "WiFi", text: "Hello over Wi-Fi!" }),
      });
      await fetch(`${url}/api/super/${encodeURIComponent("90:70:69:83:77:A8")}/identify`, {
        method: "POST",
      });

      const prefRes2 = await fetch(`${url}/api/remote/sync?mac=90:70:69:84:D9:48`);
      const sync2 = (await prefRes2.json()) as {
        promoteConductor: boolean;
        commands: Array<{ type: string; title?: string }>;
      };
      expect(sync2.promoteConductor).toBe(true);
      expect(sync2.commands.some((c) => c.type === "micro_message" && c.title === "WiFi")).toBe(true);
      expect(sync2.commands.some((c) => c.type === "super_identify")).toBe(true);

      // Queue is drained cleanly after read
      const prefRes3 = await fetch(`${url}/api/remote/sync?mac=90:70:69:84:D9:48`);
      expect((await prefRes3.json()).commands).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("POST /api/super/:mac/primary enforces 403/415, sets preferredConductorMac, triggers recheckPreferredNow, and exposes it in /api/super & /api/boards", async () => {
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { NetworkAdminService } = await import("../src/networkAdmin.js");

    const dir = mkdtempSync(join(tmpdir(), "swarm-primary-btn-"));
    try {
      const admin = new NetworkAdminService({ configPath: join(dir, "network.json") });
      let recheckCount = 0;
      const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
      const extendedTransport = Object.assign(transport, {
        recheckPreferredNow() {
          recheckCount += 1;
        },
      });

      server = createCompanionServer({
        transport: extendedTransport,
        host: "127.0.0.1",
        port: 0,
        networkAdmin: admin,
      });
      const { url } = await server.start();

      const satMac = "90:70:69:83:77:A8";
      const targetUrl = `${url}/api/super/${encodeURIComponent(satMac)}/primary`;

      // 403 on proxy / cross-origin
      expect(
        (
          await fetch(targetUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Forwarded-For": "1.2.3.4" },
            body: "{}",
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await fetch(targetUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
            body: "{}",
          })
        ).status,
      ).toBe(403);

      // 415 on non-JSON Content-Type
      expect(
        (
          await fetch(targetUrl, {
            method: "POST",
            headers: { "Content-Type": "text/plain" },
            body: "{}",
          })
        ).status,
      ).toBe(415);

      // 404 on unknown Super-Node
      expect(
        (
          await fetch(`${url}/api/super/${encodeURIComponent("AA:BB:CC:DD:EE:FF")}/primary`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: "{}",
          })
        ).status,
      ).toBe(404);

      // 200 on known Super-Node -> sets preferredConductorMac and triggers recheckPreferredNow()!
      const okRes = await fetch(targetUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      expect(okRes.status).toBe(200);
      expect(await okRes.json()).toMatchObject({ ok: true, preferredConductorMac: satMac });
      expect(admin.getPreferredConductorMac()).toBe(satMac);
      expect(recheckCount).toBe(1);

      // Exposed in GET /api/super & GET /api/boards
      expect((await (await fetch(`${url}/api/super`)).json()).preferredConductorMac).toBe(satMac);
      expect((await (await fetch(`${url}/api/boards`)).json()).preferredConductorMac).toBe(satMac);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
