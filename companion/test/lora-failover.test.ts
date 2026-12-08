import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { NetworkAdminService } from "../src/networkAdmin.js";
import { MockSwarmTransport } from "../src/serialBridge.js";
import { createCompanionServer, type CompanionServer } from "../src/server.js";
import { SwarmStore } from "../src/store.js";

describe("Phase 18: LoRa Super-Node Failover, Primary Selector & Offline Pruning", () => {
  let server: CompanionServer | null = null;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
  });

  it("promotes preferredConductorMac over Wi-Fi on GET /api/remote/sync, yields fallback USB, and drains queued commands", async () => {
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

  it("immediately marks previous super_conductor offline without flapping on pruneOffline and prunes stale super-nodes at 14s", () => {
    let now = 10_000;
    const store = new SwarmStore(() => now);
    const macA = "90:70:69:84:D9:48";
    const macB = "90:70:69:83:77:A8";

    store.handleMessage({
      type: "super_seen",
      mac: macA,
      role: "super_conductor",
      rssi: 0,
      snr: 0,
      battPct: 255,
      battMv: 0,
      sessions: 1,
      uptime: 5000,
    });
    expect(store.getSuperNodes().find((n) => n.mac === macA)?.online).toBe(true);

    // Failover board B checks in as super_conductor -> A is IMMEDIATELY marked offline!
    now = 12_000;
    store.handleMessage({
      type: "super_seen",
      mac: macB,
      role: "super_conductor",
      rssi: 0,
      snr: 0,
      battPct: 255,
      battMv: 0,
      sessions: 1,
      uptime: 6000,
    });
    expect(store.getSuperNodes().find((n) => n.mac === macB)).toMatchObject({
      role: "super_conductor",
      online: true,
    });
    expect(store.getSuperNodes().find((n) => n.mac === macA)?.online).toBe(false);

    // M1 Regression: calling pruneOffline() 3s later MUST NOT resurrect displaced node A back to online: true!
    now = 15_000;
    expect(store.pruneOffline()).toBe(false);
    expect(store.getSuperNodes().find((n) => n.mac === macA)?.online).toBe(false);
    expect(store.getSuperNodes().find((n) => n.mac === macB)?.online).toBe(true);

    // If board B goes silent for 15s -> pruneOffline(10000) marks it offline (superCutoff = 14s)!
    now = 27_000;
    expect(store.pruneOffline(10_000)).toBe(true);
    expect(store.getSuperNodes().find((n) => n.mac === macB)?.online).toBe(false);
  });
});
