import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { NetworkAdminService } from "../src/networkAdmin.js";
import type { DaemonCommand } from "../src/protocol.js";
import { MockSwarmTransport } from "../src/serialBridge.js";
import { createCompanionServer, type CompanionServer } from "../src/server.js";

describe("Phase 19.1 UX Polish: Auto-Managed Bearer Token & Friendly USB Board Naming", () => {
  const tempDirs: string[] = [];
  let server: CompanionServer | null = null;

  function makeConfigPath(): string {
    const dir = mkdtempSync(join(tmpdir(), "swarm-p19-1-"));
    tempDirs.push(dir);
    return join(dir, "network.json");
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

  it("auto-generates a 24-byte hex Bearer token on saveConfig({ ssid, url }) when blank and supports rotateToken", () => {
    const cfgPath = makeConfigPath();
    const admin = new NetworkAdminService({ configPath: cfgPath, envAuthToken: "" });

    expect(admin.getActiveAuthToken()).toBe("");
    expect(admin.toPublicConfig().hasToken).toBe(false);

    // Saving ssid/url with blank token auto-generates a 48-char hex token and persists it
    const pub1 = admin.saveConfig({ ssid: "LabWiFi", url: "https://mac.tailnet.ts.net" });
    expect(pub1.hasToken).toBe(true);
    expect("token" in pub1).toBe(false);

    const tok1 = admin.getActiveAuthToken();
    expect(tok1).toMatch(/^[0-9a-f]{48}$/);

    // Reloading from disk preserves the auto-generated token
    const reloaded = new NetworkAdminService({ configPath: cfgPath, envAuthToken: "" });
    expect(reloaded.getActiveAuthToken()).toBe(tok1);

    // Subsequent saveConfig without rotateToken keeps the same token
    reloaded.saveConfig({ ssid: "LabWiFi2" });
    expect(reloaded.getActiveAuthToken()).toBe(tok1);

    // rotateToken: true generates a brand-new different 48-char hex token
    const pubRot = reloaded.saveConfig({ rotateToken: true });
    expect(pubRot.hasToken).toBe(true);
    expect("token" in pubRot).toBe(false);
    const tok2 = reloaded.getActiveAuthToken();
    expect(tok2).toMatch(/^[0-9a-f]{48}$/);
    expect(tok2).not.toBe(tok1);

    // Explicit clearToken: true still clears the token even when ssid/url exist
    const pubClr = reloaded.saveConfig({ clearToken: true });
    expect(pubClr.hasToken).toBe(false);
    expect(reloaded.getActiveAuthToken()).toBe("");
  });

  it("auto-generates Bearer token on POST /api/network/push when blank, accepts boards alias, and supports POST /api/network/config rotateToken", async () => {
    const cfgPath = makeConfigPath();
    const sent: DaemonCommand[] = [];
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    const origSend = transport.send.bind(transport);
    transport.send = (c: DaemonCommand) => {
      sent.push(c);
      origSend(c);
    };

    const admin = new NetworkAdminService({ configPath: cfgPath, envAuthToken: "" });
    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      networkAdmin: admin,
    });
    const { url } = await server.start();

    expect(admin.getActiveAuthToken()).toBe("");

    // Push with clear !== true and blank token -> auto-generates token and includes it in wifi_config!
    // Also tests `boards` alias for `ports`.
    const pushRes = await fetch(`${url}/api/network/push`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ boards: ["/dev/cu.usbmodem11301"] }),
    });
    expect(pushRes.status).toBe(200);
    const pushJson = (await pushRes.json()) as { ok: boolean; results: Array<{ ok: boolean }> };
    expect(pushJson.ok).toBe(true);

    const autoToken = admin.getActiveAuthToken();
    expect(autoToken).toMatch(/^[0-9a-f]{48}$/);
    const wifiCmd = sent.find((c) => c.type === "wifi_config");
    expect(wifiCmd).toBeDefined();
    if (wifiCmd && wifiCmd.type === "wifi_config") {
      expect(wifiCmd.token).toBe(autoToken);
    }

    // Remote endpoint now requires the auto-generated Bearer token
    expect((await fetch(`${url}/api/remote/sync`)).status).toBe(401);
    expect(
      (
        await fetch(`${url}/api/remote/sync`, {
          headers: { Authorization: `Bearer ${autoToken}` },
        })
      ).status,
    ).toBe(200);

    // POST /api/network/config with { rotateToken: true } rotates without leaking raw token
    const rotRes = await fetch(`${url}/api/network/config`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rotateToken: true }),
    });
    expect(rotRes.status).toBe(200);
    const rotJson = (await rotRes.json()) as { ok: boolean; config: Record<string, unknown> };
    expect(rotJson.config.hasToken).toBe(true);
    expect("token" in rotJson.config).toBe(false);

    const rotatedToken = admin.getActiveAuthToken();
    expect(rotatedToken).toMatch(/^[0-9a-f]{48}$/);
    expect(rotatedToken).not.toBe(autoToken);
    expect(JSON.stringify(rotJson)).not.toContain(rotatedToken);
  });

  it("enriches GET /api/network/status usbBoards with mac, displayName, and boardKind for Super-Nodes, C3 boards, and unmatched USB boards", async () => {
    const cfgPath = makeConfigPath();
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    // Force status mode to serial so detectUsbBoards uses our custom listSerialPorts
    const origStatus = transport.status.bind(transport);
    transport.status = () => ({
      ...origStatus(),
      mode: "serial",
      port: "/dev/cu.usbmodem101",
    });

    const admin = new NetworkAdminService({
      configPath: cfgPath,
      envAuthToken: "",
      listSerialPorts: async () => [
        { path: "/dev/cu.usbmodem101", vendorId: "303a", serialNumber: "90:70:69:84:D9:48" },
        { path: "/dev/cu.usbmodem102", vendorId: "303a", serialNumber: "9070698377A8" },
        { path: "/dev/cu.usbmodem103", vendorId: "303a", serialNumber: "B8:F8:62:37:52:D0" },
        { path: "/dev/cu.usbmodem104", vendorId: "303a", serialNumber: "UNKNOWN-SN" },
      ],
    });

    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      networkAdmin: admin,
    });
    const { url } = await server.start();

    // Populate Super-Conductor, Super-Satellite, and C3 Desk Face in SwarmStore
    server.store.onSuperSeen({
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
    server.store.onSuperSeen({
      type: "super_seen",
      mac: "90:70:69:83:77:A8",
      role: "super_satellite",
      rssi: -45,
      snr: 9,
      battPct: 90,
      battMv: 4100,
      sessions: 1,
      uptime: 500,
    });
    server.store.onBoardSeen({
      mac: "B8:F8:62:37:52:D0",
      role: "conductor",
      slot: 1,
      mood: "coding",
      showingLabel: false,
      sleeping: false,
      rssi: 0,
      uptime: 500,
    });

    const res = await fetch(`${url}/api/network/status`);
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      usbBoards: Array<{
        path: string;
        mac?: string;
        displayName?: string;
        boardKind?: string;
      }>;
    };

    const byPath = new Map(data.usbBoards.map((b) => [b.path, b]));
    expect(byPath.get("/dev/cu.usbmodem101")).toMatchObject({
      mac: "90:70:69:84:D9:48",
      displayName: "SUPER-CND · D9:48",
      boardKind: "super_conductor",
    });
    expect(byPath.get("/dev/cu.usbmodem102")).toMatchObject({
      mac: "90:70:69:83:77:A8",
      displayName: "SUPER-SAT · 77:A8",
      boardKind: "super_satellite",
    });
    expect(byPath.get("/dev/cu.usbmodem103")).toMatchObject({
      mac: "B8:F8:62:37:52:D0",
      displayName: "Board #1 · 52:D0",
      boardKind: "board",
    });
    expect(byPath.get("/dev/cu.usbmodem104")).toMatchObject({
      displayName: "USB Board (usbmodem104)",
      boardKind: "usb",
    });
    expect(byPath.get("/dev/cu.usbmodem104")?.mac).toBeUndefined();
  });

  it("returns actionable warnings on POST /api/network/push for blank SSID/URL and localhost-only LAN URLs, and [] when valid + allowLan", async () => {
    const cfgPath = makeConfigPath();
    const admin = new NetworkAdminService({ configPath: cfgPath, envAuthToken: "" });
    server = createCompanionServer({
      transport: new MockSwarmTransport({ heartbeatMs: 60000 }),
      host: "127.0.0.1",
      port: 0,
      allowLan: false,
      networkAdmin: admin,
    });
    const { url } = await server.start();

    // 1. Blank SSID + blank URL -> both warnings returned (still 200 OK for backwards compatibility)
    const blankRes = await fetch(`${url}/api/network/push`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ports: ["/dev/cu.usbmodem11301"] }),
    });
    expect(blankRes.status).toBe(200);
    const blankJson = (await blankRes.json()) as { ok: boolean; warnings: string[] };
    expect(blankJson.ok).toBe(true);
    expect(blankJson.warnings).toEqual([
      "Wi-Fi SSID is blank — boards need an SSID to join Wi-Fi.",
      "Companion URL is blank or invalid — boards need an http:// or https:// URL to reach this Mac.",
    ]);

    // 2. Valid SSID + LAN URL while allowLan: false -> LAN-off warning returned
    admin.saveConfig({ ssid: "Home-2.4G", url: "http://192.168.1.50:4242" });
    const lanOffRes = await fetch(`${url}/api/network/push`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ports: ["/dev/cu.usbmodem11301"] }),
    });
    expect(lanOffRes.status).toBe(200);
    const lanOffJson = (await lanOffRes.json()) as { ok: boolean; warnings: string[] };
    expect(lanOffJson.warnings).toEqual([
      "Mac LAN access is OFF (localhost-only) — restart daemon with --lan so home Wi-Fi boards can connect.",
    ]);

    // 3. Same valid SSID + LAN URL with allowLan: true -> zero warnings!
    await server.close();
    server = createCompanionServer({
      transport: new MockSwarmTransport({ heartbeatMs: 60000 }),
      host: "127.0.0.1",
      port: 0,
      allowLan: true,
      networkAdmin: admin,
    });
    const { url: lanUrl } = await server.start();
    const okRes = await fetch(`${lanUrl}/api/network/push`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ports: ["/dev/cu.usbmodem11301"] }),
    });
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as { ok: boolean; warnings: string[] };
    expect(okJson.ok).toBe(true);
    expect(okJson.warnings).toEqual([]);
  });

  it("toggles Tailscale Funnel ON/OFF via POST /api/network/tailscale/funnel, falls back to reset, blocks proxy requests, and surfaces stderr", async () => {
    const cfgPath = makeConfigPath();
    let funnelOn = false;
    let failOffOnce = true;
    let failNextWithStderr = "";
    const calls: Array<{ cmd: string; args: string[] }> = [];

    const admin = new NetworkAdminService({
      configPath: cfgPath,
      envAuthToken: "",
      execCmd: async (cmd, args) => {
        calls.push({ cmd, args });
        if (cmd === "tailscale" && args[0] === "status") {
          return JSON.stringify({
            BackendState: "Running",
            Self: { DNSName: "mac.tailnet.ts.net.", TailscaleIPs: ["100.64.1.2"] },
          });
        }
        if (cmd === "tailscale" && args[0] === "funnel" && args[1] === "status") {
          return funnelOn ? "https://mac.tailnet.ts.net (Funnel on)\n|-- / proxy http://127.0.0.1:4242\n" : "No serve config\n";
        }
        if (cmd === "tailscale" && args[0] === "funnel" && args.includes("--bg")) {
          if (failNextWithStderr) {
            const err = Object.assign(new Error("Command failed"), { stderr: failNextWithStderr });
            failNextWithStderr = "";
            throw err;
          }
          funnelOn = true;
          return "";
        }
        if (cmd === "tailscale" && args[0] === "funnel" && args.includes("off")) {
          if (failOffOnce) {
            failOffOnce = false;
            throw new Error("old syntax unsupported");
          }
          funnelOn = false;
          return "";
        }
        if (cmd === "tailscale" && args[0] === "funnel" && args[1] === "reset") {
          funnelOn = false;
          return "";
        }
        return "";
      },
    });

    server = createCompanionServer({
      transport: new MockSwarmTransport({ heartbeatMs: 60000 }),
      host: "127.0.0.1",
      port: 0,
      networkAdmin: admin,
    });
    const { url, port } = await server.start();

    // 1. Proxied / non-loopback request is rejected with 403
    const proxyRes = await fetch(`${url}/api/network/tailscale/funnel`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "1.2.3.4" },
      body: JSON.stringify({ enabled: true }),
    });
    expect(proxyRes.status).toBe(403);

    // 2. Enable Funnel -> runs `tailscale funnel --bg --yes <port>` and returns ok: true, funnelActive: true
    const onRes = await fetch(`${url}/api/network/tailscale/funnel`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: true }),
    });
    expect(onRes.status).toBe(200);
    const onJson = (await onRes.json()) as { ok: boolean; tailscale: { funnelActive: boolean }; message: string };
    expect(onJson.ok).toBe(true);
    expect(onJson.tailscale.funnelActive).toBe(true);
    expect(calls.some((c) => c.cmd === "tailscale" && c.args.join(" ") === `funnel --bg --yes ${port}`)).toBe(true);

    // 3. Disable Funnel -> tries `funnel --https=443 off`, falls back to `funnel reset`, returns funnelActive: false
    const offRes = await fetch(`${url}/api/network/tailscale/funnel`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: false }),
    });
    expect(offRes.status).toBe(200);
    const offJson = (await offRes.json()) as { ok: boolean; tailscale: { funnelActive: boolean } };
    expect(offJson.ok).toBe(true);
    expect(offJson.tailscale.funnelActive).toBe(false);
    expect(calls.some((c) => c.args.join(" ") === "funnel --https=443 off")).toBe(true);
    expect(calls.some((c) => c.args.join(" ") === "funnel reset")).toBe(true);

    // 4. CLI stderr error surfaces cleanly as 502 with ok: false and stderr text
    failNextWithStderr = "Funnel is not enabled on your tailnet. Visit https://login.tailscale.com/f/funnel";
    const errRes = await fetch(`${url}/api/network/tailscale/funnel`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: true }),
    });
    expect(errRes.status).toBe(502);
    const errJson = (await errRes.json()) as { ok: boolean; message: string };
    expect(errJson.ok).toBe(false);
    expect(errJson.message).toContain("Funnel is not enabled on your tailnet");
  });
});
