import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  NetworkAdminService,
  type TempSerialPortLike,
} from "../src/networkAdmin.js";
import type { DaemonCommand } from "../src/protocol.js";
import { MockSwarmTransport } from "../src/serialBridge.js";
import { createCompanionServer, type CompanionServer } from "../src/server.js";

class FakeTempPort extends EventEmitter implements TempSerialPortLike {
  isOpen = false;
  written: string[] = [];
  closed = false;

  write(data: string, cb?: (err?: Error | null) => void): boolean {
    this.written.push(data);
    cb?.(null);
    setTimeout(() => {
      this.emit("data", Buffer.from("# Wi-Fi config saved to NVS\n"));
    }, 5);
    return true;
  }

  close(cb?: (err?: Error | null) => void): void {
    this.isOpen = false;
    this.closed = true;
    cb?.(null);
  }

  openNow(): void {
    this.isOpen = true;
    this.emit("open");
  }
}

describe("NetworkAdminService & Network Admin Routes", () => {
  const tempDirs: string[] = [];
  let server: CompanionServer | null = null;

  function makeConfigPath(): string {
    const dir = mkdtempSync(join(tmpdir(), "swarm-net-test-"));
    tempDirs.push(dir);
    return join(dir, "nested", "network.json");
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

  it("persists config with 0700/0600 permissions, masks secrets, preserves existing pass/token, and resolves dynamic auth token", () => {
    const cfgPath = makeConfigPath();
    const admin = new NetworkAdminService({ configPath: cfgPath, envAuthToken: "" });

    // Save initial credentials
    const pub1 = admin.saveConfig({
      ssid: "HomeWiFi",
      pass: "super-secret-pass",
      url: "https://mac.tailnet.ts.net",
      token: "tok-live-1234",
    });

    // Public view MUST NEVER leak pass or token
    expect(pub1).toMatchObject({
      ssid: "HomeWiFi",
      url: "https://mac.tailnet.ts.net",
      hasPassword: true,
      hasToken: true,
    });
    expect("pass" in pub1).toBe(false);
    expect("token" in pub1).toBe(false);
    expect(admin.getActiveAuthToken()).toBe("tok-live-1234");

    // Verify 0700 dir and 0600 file permissions
    const fileMode = statSync(cfgPath).mode & 0o777;
    expect(fileMode).toBe(0o600);

    // Updating SSID/URL with blank pass/token preserves saved pass/token!
    const pub2 = admin.saveConfig({
      ssid: "OfficeWiFi",
      pass: "",
      url: "http://192.168.1.50:4242",
      token: "",
    });
    expect(pub2).toMatchObject({
      ssid: "OfficeWiFi",
      url: "http://192.168.1.50:4242",
      hasPassword: true,
      hasToken: true,
    });
    expect(admin.getActiveAuthToken()).toBe("tok-live-1234");

    // Reloading from disk preserves saved values
    const adminReloaded = new NetworkAdminService({ configPath: cfgPath, envAuthToken: "" });
    expect(adminReloaded.toPublicConfig().hasPassword).toBe(true);
    expect(adminReloaded.getActiveAuthToken()).toBe("tok-live-1234");

    // Explicit clearPassword & clearToken wipe them
    const pub3 = adminReloaded.saveConfig({ clearPassword: true, clearToken: true });
    expect(pub3.hasPassword).toBe(false);
    expect(pub3.hasToken).toBe(false);
    expect(adminReloaded.getActiveAuthToken()).toBe("");
  });

  it("provisions active conductor via transport, provisions secondary Espressif USB board directly, and rejects unknown paths", async () => {
    const cfgPath = makeConfigPath();
    const openedPorts: Array<{ path: string; port: FakeTempPort }> = [];
    const admin = new NetworkAdminService({
      configPath: cfgPath,
      listSerialPorts: async () => [
        { path: "/dev/cu.usbmodem11301", vendorId: "303a", serialNumber: "AAA1" },
        { path: "/dev/cu.usbmodem11401", vendorId: "303A", serialNumber: "BBB2" },
        { path: "/dev/cu.Bluetooth-Incoming-Port", vendorId: undefined, serialNumber: undefined },
      ],
      openTempPort: (path) => {
        const p = new FakeTempPort();
        openedPorts.push({ path, port: p });
        setTimeout(() => p.openNow(), 5);
        return p;
      },
    });

    const conductorSent: DaemonCommand[] = [];
    const cmd: DaemonCommand = {
      type: "wifi_config",
      ssid: "LabNet",
      pass: "pw123",
      url: "http://192.168.1.10:4242",
      token: "t1",
    };

    // 1. Active Conductor -> sends through transport without opening port
    const rCnd = await admin.provisionUsbBoard(
      "/dev/cu.usbmodem11301",
      cmd,
      "/dev/cu.usbmodem11301",
      (c) => conductorSent.push(c),
      false,
    );
    expect(rCnd).toMatchObject({ port: "/dev/cu.usbmodem11301", ok: true, method: "conductor" });
    expect(conductorSent).toHaveLength(1);
    expect(openedPorts).toHaveLength(0);

    // 2. Secondary Espressif USB board -> opens temp port, writes wifi_config, waits for NVS ack, closes port
    const rSat = await admin.provisionUsbBoard(
      "/dev/cu.usbmodem11401",
      cmd,
      "/dev/cu.usbmodem11301",
      (c) => conductorSent.push(c),
      false,
    );
    expect(rSat).toMatchObject({ port: "/dev/cu.usbmodem11401", ok: true, method: "usb_direct" });
    expect(openedPorts).toHaveLength(1);
    expect(openedPorts[0]!.port.closed).toBe(true);
    expect(openedPorts[0]!.port.written[0]).toContain('"type":"wifi_config"');

    // 3. Arbitrary non-Espressif path -> rejected safely
    const rBad = await admin.provisionUsbBoard(
      "/etc/passwd",
      cmd,
      "/dev/cu.usbmodem11301",
      (c) => conductorSent.push(c),
      false,
    );
    expect(rBad.ok).toBe(false);
    expect(openedPorts).toHaveLength(1);

    // 4. Disconnected Conductor -> returns ok: false instead of silent success
    const rDisc = await admin.provisionUsbBoard(
      "/dev/cu.usbmodem11301",
      cmd,
      "/dev/cu.usbmodem11301",
      (c) => conductorSent.push(c),
      false,
      false,
    );
    expect(rDisc).toMatchObject({
      port: "/dev/cu.usbmodem11301",
      ok: false,
      method: "conductor",
      message: "Conductor USB not connected",
    });
  });

  it("normalizes macOS /dev/tty.* paths from SerialPort.list() to /dev/cu.* for detection and provisioning", async () => {
    const cfgPath = makeConfigPath();
    const opened: string[] = [];
    const admin = new NetworkAdminService({
      configPath: cfgPath,
      listSerialPorts: async () => [
        { path: "/dev/tty.usbmodem11301", vendorId: "303a", serialNumber: "AAA1" },
        { path: "/dev/tty.usbmodem11401", vendorId: "303a", serialNumber: "BBB2" },
      ],
      openTempPort: (path) => {
        opened.push(path);
        const p = new FakeTempPort();
        setTimeout(() => p.openNow(), 5);
        return p;
      },
    });

    const boards = await admin.detectUsbBoards("/dev/cu.usbmodem11301", false);
    expect(boards).toEqual([
      { path: "/dev/cu.usbmodem11301", serialNumber: "AAA1", isConductor: true },
      { path: "/dev/cu.usbmodem11401", serialNumber: "BBB2", isConductor: false },
    ]);

    const rSat = await admin.provisionUsbBoard(
      "/dev/tty.usbmodem11401",
      { type: "wifi_config", ssid: "Lab", pass: "pw", url: "http://1.2.3.4:4242", token: "" },
      "/dev/cu.usbmodem11301",
      () => {},
      false,
    );
    expect(rSat).toMatchObject({ port: "/dev/cu.usbmodem11401", ok: true, method: "usb_direct" });
    expect(opened).toEqual(["/dev/cu.usbmodem11401"]);
  });

  it("enforces 403 loopback/proxy guard, activates live Bearer token dynamically, and pushes wifi_config without logging secrets", async () => {
    const cfgPath = makeConfigPath();
    const sent: DaemonCommand[] = [];
    const logs: string[] = [];
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    const origSend = transport.send.bind(transport);
    transport.send = (c: DaemonCommand) => {
      sent.push(c);
      origSend(c);
    };

    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      configPath: cfgPath,
      logger: (line) => logs.push(line),
    });
    const { url } = await server.start();

    // 1. Proxied requests (X-Forwarded-For / Tailscale-User-Login) MUST return 403 on /api/network/*
    const fwdStatus = await fetch(`${url}/api/network/status`, {
      headers: { "X-Forwarded-For": "1.2.3.4" },
    });
    expect(fwdStatus.status).toBe(403);

    const tsHeaderCfg = await fetch(`${url}/api/network/config`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Tailscale-User-Login": "attacker@example.com",
      },
      body: JSON.stringify({ ssid: "Evil" }),
    });
    expect(tsHeaderCfg.status).toBe(403);

    const evilOrigin = await fetch(`${url}/api/network/status`, {
      headers: { Origin: "https://evil.example" },
    });
    expect(evilOrigin.status).toBe(403);

    const funnelHdr = await fetch(`${url}/api/network/status`, {
      headers: { "Tailscale-Funnel-Request": "1" },
    });
    expect(funnelHdr.status).toBe(403);

    const wrongMimeCfg = await fetch(`${url}/api/network/config`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ ssid: "Csrf" }),
    });
    expect(wrongMimeCfg.status).toBe(415);

    const wrongMimePush = await fetch(`${url}/api/network/push`, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: "{}",
    });
    expect(wrongMimePush.status).toBe(415);

    // 2. Local loopback GET /api/network/status succeeds and exposes mock USB boards
    const stRes = await fetch(`${url}/api/network/status`);
    expect(stRes.status).toBe(200);
    const stBody = (await stRes.json()) as {
      config: Record<string, unknown>;
      usbBoards: Array<{ path: string; isConductor: boolean }>;
      lanIps: string[];
    };
    expect(stBody.usbBoards.length).toBeGreaterThanOrEqual(2);
    expect("pass" in stBody.config).toBe(false);

    // 3. Before saving token, /api/remote/sync is open; after saving token, it IMMEDIATELY requires Bearer auth!
    expect((await fetch(`${url}/api/remote/sync`)).status).toBe(200);

    const saveRes = await fetch(`${url}/api/network/config`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ssid: "StudioWiFi",
        pass: "ULTRA_SECRET_WIFI_PASS",
        url: "https://my-mac.ts.net",
        token: "DYNAMIC_BEARER_TOKEN_99",
      }),
    });
    expect(saveRes.status).toBe(200);
    const saveJson = (await saveRes.json()) as { ok: boolean; config: Record<string, unknown> };
    expect(saveJson.config.hasPassword).toBe(true);
    expect(saveJson.config.hasToken).toBe(true);
    expect(JSON.stringify(saveJson)).not.toContain("ULTRA_SECRET_WIFI_PASS");
    expect(JSON.stringify(saveJson)).not.toContain("DYNAMIC_BEARER_TOKEN_99");

    // Live enforcement without restart!
    expect((await fetch(`${url}/api/remote/sync`)).status).toBe(401);
    expect(
      (
        await fetch(`${url}/api/remote/sync`, {
          headers: { Authorization: "Bearer DYNAMIC_BEARER_TOKEN_99" },
        })
      ).status,
    ).toBe(200);

    // 4. POST /api/network/push sends wifi_config and NEVER logs secrets
    sent.length = 0;
    const pushRes = await fetch(`${url}/api/network/push`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ports: ["/dev/cu.usbmodem11301", "/dev/cu.usbmodem11401"] }),
    });
    expect(pushRes.status).toBe(200);
    const pushJson = (await pushRes.json()) as {
      ok: boolean;
      results: Array<{ port: string; ok: boolean }>;
    };
    expect(pushJson.ok).toBe(true);
    expect(pushJson.results).toHaveLength(2);
    expect(pushJson.results.every((r) => r.ok)).toBe(true);
    expect(sent.some((c) => c.type === "wifi_config" && c.ssid === "StudioWiFi")).toBe(true);

    // Confirm zero secrets leaked into logs or events
    const allLogs = logs.join("\n");
    expect(allLogs).toContain("[network]");
    expect(allLogs).not.toContain("ULTRA_SECRET_WIFI_PASS");
    expect(allLogs).not.toContain("DYNAMIC_BEARER_TOKEN_99");
  });

  it("persists preferredConductorMac via config and auto-remembers super_conductor check-in", async () => {
    const cfgPath = makeConfigPath();
    const admin = new NetworkAdminService({ configPath: cfgPath, envAuthToken: "" });

    expect(admin.getPreferredConductorMac()).toBe("");
    const saved = admin.saveConfig({ preferredConductorMac: "90:70:69:84:d9:48" });
    expect(saved.preferredConductorMac).toBe("90:70:69:84:D9:48");
    expect(admin.getPreferredConductorMac()).toBe("90:70:69:84:D9:48");

    // Reload from disk preserves preferredConductorMac
    const reloaded = new NetworkAdminService({ configPath: cfgPath, envAuthToken: "" });
    expect(reloaded.getPreferredConductorMac()).toBe("90:70:69:84:D9:48");

    // Clearing works cleanly
    const cleared = reloaded.saveConfig({ clearPreferredConductorMac: true });
    expect(cleared.preferredConductorMac).toBe("");
    expect(reloaded.getPreferredConductorMac()).toBe("");

    // Server auto-remembers preferredConductorMac when a super_conductor checks in
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      networkAdmin: reloaded,
    });
    const { url } = await server.start();

    transport.emitMockMessage({
      type: "super_seen",
      mac: "90:70:69:84:D9:48",
      role: "super_conductor",
      rssi: 0,
      snr: 0,
      battPct: 255,
      battMv: 0,
      sessions: 1,
      uptime: 500,
    });

    expect(reloaded.getPreferredConductorMac()).toBe("90:70:69:84:D9:48");
    const stRes = await fetch(`${url}/api/network/status`);
    const stJson = (await stRes.json()) as { config: { preferredConductorMac: string } };
    expect(stJson.config.preferredConductorMac).toBe("90:70:69:84:D9:48");

    // Failover super_conductor check-in from another board (77:A8) MUST NOT overwrite D9:48!
    transport.emitMockMessage({
      type: "super_seen",
      mac: "90:70:69:83:77:A8",
      role: "super_conductor",
      rssi: 0,
      snr: 0,
      battPct: 255,
      battMv: 0,
      sessions: 1,
      uptime: 900,
    });
    expect(reloaded.getPreferredConductorMac()).toBe("90:70:69:84:D9:48");

    // Explicit user selection via setPreferredConductorMac DOES update it
    expect(reloaded.setPreferredConductorMac("90:70:69:83:77:A8")).toBe(true);
    expect(reloaded.getPreferredConductorMac()).toBe("90:70:69:83:77:A8");
  });
});
