import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { NetworkAdminService } from "../src/networkAdmin.js";
import { parseConductorLine, serializeDaemonCommand } from "../src/protocol.js";
import { MockSwarmTransport } from "../src/serialBridge.js";
import { createCompanionServer, type CompanionServer } from "../src/server.js";
import {
  evaluateEsp32WifiCompatibility,
  inspectMacWifi,
  mergeWifiCandidates,
  type Esp32WifiAp,
  type MacWifiInfo,
} from "../src/wifiInspector.js";

describe("Phase 16: Wi-Fi protocol, inspector, compatibility checker & /api/network/scan", () => {
  const tempDirs: string[] = [];
  let server: CompanionServer | null = null;

  function makeConfigPath(): string {
    const dir = mkdtempSync(join(tmpdir(), "swarm-wifi-test-"));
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

  it("serializes wifi_scan and parses wifi_ap / wifi_scan_done conductor lines", () => {
    expect(serializeDaemonCommand({ type: "wifi_scan" })).toBe('{"type":"wifi_scan"}\n');

    expect(
      parseConductorLine('{"type":"wifi_ap","ssid":"Home-2.4G","rssi":-54,"ch":6,"auth":"WPA2_PSK"}'),
    ).toEqual({
      type: "wifi_ap",
      ssid: "Home-2.4G",
      rssi: -54,
      ch: 6,
      auth: "WPA2_PSK",
    });

    expect(parseConductorLine('{"type":"wifi_scan_done","count":10}')).toEqual({
      type: "wifi_scan_done",
      count: 10,
    });

    // Empty SSID rejected cleanly
    expect(parseConductorLine('{"type":"wifi_ap","ssid":"","rssi":-60,"ch":1,"auth":"OPEN"}')).toBeNull();
  });

  it("inspects macOS Wi-Fi including <redacted> fallback to top preferred SSID and 6GHz system_profiler band", async () => {
    const execMock = async (cmd: string, args: string[]) => {
      if (cmd === "networksetup") {
        return [
          "Preferred networks on en0:",
          "\tHome-MLO",
          "\tHome-2.4G",
          "\tOffice-5G",
        ].join("\n");
      }
      if (cmd === "ipconfig") {
        return [
          "<dictionary> {",
          "  LinkStatusActive : TRUE",
          "  SSID : <redacted>",
          "  Security : WPA3_SAE",
          "}",
        ].join("\n");
      }
      if (cmd === "system_profiler" && args[0] === "SPAirPortDataType") {
        return [
          "Wi-Fi:",
          "      Interfaces:",
          "        en0:",
          "          Status: Connected",
          "          Current Network Information:",
          "            <redacted>:",
          "              PHY Mode: 802.11be",
          "              Channel: 101 (6GHz, 160MHz)",
          "              Security: WPA3 Personal",
        ].join("\n");
      }
      throw new Error(`Unexpected cmd: ${cmd}`);
    };

    const mac = await inspectMacWifi(execMock, "darwin");
    expect(mac).toEqual({
      currentSsid: "Home-MLO",
      currentInferred: true,
      currentBand: "6GHz",
      currentChannel: 101,
      currentSecurity: "WPA3 Personal",
      preferredSsids: ["Home-MLO", "Home-2.4G", "Office-5G"],
    });

    // Non-macOS fails gracefully
    const linux = await inspectMacWifi(execMock, "linux");
    expect(linux).toEqual({
      currentSsid: null,
      currentInferred: false,
      currentBand: null,
      currentChannel: null,
      currentSecurity: null,
      preferredSsids: [],
    });
  });

  it("evaluates ESP32 compatibility across 5/6GHz/MLO, Enterprise, >32B, WPA3-only, WEP, Open/Captive, Ch13, non-ASCII, weak RSSI, and verified OK", () => {
    // 1. Confirmed 6 GHz -> incompatible
    const r6g = evaluateEsp32WifiCompatibility({
      ssid: "Home-MLO",
      source: "mac",
      isCurrentMac: true,
      band: "6GHz",
      channel: 101,
      auth: "WPA3 Personal",
    });
    expect(r6g.level).toBe("incompatible");
    expect(r6g.reasons.some((r) => r.includes("2.4 GHz"))).toBe(true);
    expect(r6g.reasons.some((r) => r.includes("WPA3-only"))).toBe(true);

    // 2. 5G suffix not seen by ESP32 -> incompatible
    expect(
      evaluateEsp32WifiCompatibility({
        ssid: "Office-5G",
        source: "mac",
        seenByEsp32: false,
      }).level,
    ).toBe("incompatible");

    // 3. Enterprise 802.1X & eduroam -> incompatible
    expect(
      evaluateEsp32WifiCompatibility({
        ssid: "Corp-Enterprise",
        source: "esp32",
        channel: 11,
        rssi: -64,
        auth: "WPA2_ENTERPRISE",
        seenByEsp32: true,
      }).level,
    ).toBe("incompatible");
    expect(
      evaluateEsp32WifiCompatibility({ ssid: "eduroam", source: "mac" }).level,
    ).toBe("incompatible");

    // 4. > 32 bytes UTF-8 -> incompatible
    expect(
      evaluateEsp32WifiCompatibility({
        ssid: "A".repeat(33),
        source: "custom",
      }).level,
    ).toBe("incompatible");

    // 5. WPA3-only vs WPA2/WPA3 transitional
    const wpa3Only = evaluateEsp32WifiCompatibility({
      ssid: "ModernNet",
      source: "esp32",
      channel: 6,
      rssi: -50,
      auth: "WPA3_PSK",
      seenByEsp32: true,
    });
    expect(wpa3Only.level).toBe("warn");
    expect(wpa3Only.reasons[0]).toContain("WPA3-only");

    const wpa23 = evaluateEsp32WifiCompatibility({
      ssid: "Home-2.4G",
      source: "esp32",
      channel: 6,
      rssi: -50,
      auth: "WPA2_WPA3_PSK",
      seenByEsp32: true,
    });
    expect(wpa23.level).toBe("ok");

    // 6. WEP -> warn
    expect(
      evaluateEsp32WifiCompatibility({
        ssid: "OldRouter",
        source: "esp32",
        channel: 1,
        rssi: -60,
        auth: "WEP",
        seenByEsp32: true,
      }).level,
    ).toBe("warn");

    // 7. Open / Captive -> warn
    expect(
      evaluateEsp32WifiCompatibility({
        ssid: "Guest-Open",
        source: "esp32",
        channel: 1,
        rssi: -70,
        auth: "OPEN",
        seenByEsp32: true,
      }).level,
    ).toBe("warn");

    // 8. Channel 13 -> warn
    const ch13 = evaluateEsp32WifiCompatibility({
      ssid: "EuroNet",
      source: "esp32",
      channel: 13,
      rssi: -55,
      auth: "WPA2_PSK",
      seenByEsp32: true,
    });
    expect(ch13.level).toBe("warn");
    expect(ch13.reasons[0]).toContain("Channel 13");

    // 9. Curly apostrophe -> warn
    const nonAscii = evaluateEsp32WifiCompatibility({
      ssid: "Alex\u2019s WiFi",
      source: "custom",
    });
    expect(nonAscii.level).toBe("warn");
    expect(nonAscii.reasons[0]).toContain("non-ASCII");

    // 10. Weak RSSI -> warn
    const weak = evaluateEsp32WifiCompatibility({
      ssid: "FarGarage",
      source: "esp32",
      channel: 6,
      rssi: -88,
      auth: "WPA2_PSK",
      seenByEsp32: true,
    });
    expect(weak.level).toBe("warn");
    expect(weak.reasons[0]).toContain("-88 dBm");

    // 11. Not heard by ESP32 scan -> warn
    const notHeard = evaluateEsp32WifiCompatibility({
      ssid: "RemoteOffice",
      source: "mac",
      seenByEsp32: false,
      esp32ScanAvailable: true,
    });
    expect(notHeard.level).toBe("warn");
    expect(notHeard.reasons[0]).toContain("Not heard");

    // 12. Verified 2.4 GHz WPA2_PSK -> ok
    const okVerified = evaluateEsp32WifiCompatibility({
      ssid: "Home-2.4G",
      source: "esp32",
      channel: 6,
      rssi: -52,
      auth: "WPA2_PSK",
      seenByEsp32: true,
    });
    expect(okVerified.level).toBe("ok");
    expect(okVerified.reasons[0]).toContain("Verified 2.4 GHz");
  });

  it("merges Mac & ESP32 APs, defaults to saved or Mac current SSID, and picks strongest ok 2.4 GHz alternative", () => {
    const mac: MacWifiInfo = {
      currentSsid: "Home-MLO",
      currentInferred: true,
      currentBand: "6GHz",
      currentChannel: 101,
      currentSecurity: "WPA3 Personal",
      preferredSsids: ["Home-MLO", "Home-2.4G"],
    };
    const espAps: Esp32WifiAp[] = [
      { ssid: "Home-2.4G", rssi: -52, ch: 6, auth: "WPA2_PSK" },
      { ssid: "Corp-Secure", rssi: -64, ch: 11, auth: "WPA2_ENTERPRISE" },
      { ssid: "Guest-Open", rssi: -78, ch: 1, auth: "OPEN" },
    ];

    const unsaved = mergeWifiCandidates(mac, espAps, "", 1234);
    expect(unsaved.defaultSsid).toBe("Home-MLO");
    expect(unsaved.recommendedAlternative).toBe("Home-2.4G");
    const mlo = unsaved.networks.find((n) => n.ssid === "Home-MLO");
    expect(mlo?.compat.level).toBe("incompatible");
    const home24 = unsaved.networks.find((n) => n.ssid === "Home-2.4G");
    expect(home24?.compat.level).toBe("ok");
    expect(home24?.seenByEsp32).toBe(true);

    const saved = mergeWifiCandidates(mac, espAps, "Home-2.4G", 1234);
    expect(saved.defaultSsid).toBe("Home-2.4G");
  });

  it("protects POST /api/network/scan with loopback 403 & MIME 415 guards and returns live mock 2.4 GHz APs", async () => {
    const cfgPath = makeConfigPath();
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    const networkAdmin = new NetworkAdminService({
      configPath: cfgPath,
      execCmd: async (cmd) => {
        if (cmd === "networksetup") return "Preferred networks on en0:\n\tHome-MLO\n\tHome-2.4G\n";
        if (cmd === "ipconfig") return "LinkStatusActive : TRUE\nSSID : <redacted>\n";
        if (cmd === "system_profiler") {
          return "Current Network Information:\n  <redacted>:\n    Channel: 101 (6GHz, 160MHz)\n    Security: WPA3 Personal\n";
        }
        throw new Error("not installed");
      },
    });
    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      networkAdmin,
    });
    const { url } = await server.start();

    // 403 on proxy / cross-origin
    expect(
      (
        await fetch(`${url}/api/network/scan`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Forwarded-For": "1.2.3.4" },
          body: "{}",
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await fetch(`${url}/api/network/scan`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
          body: "{}",
        })
      ).status,
    ).toBe(403);

    // 415 on non-JSON Content-Type
    expect(
      (
        await fetch(`${url}/api/network/scan`, {
          method: "POST",
          headers: { "Content-Type": "text/plain" },
          body: "{}",
        })
      ).status,
    ).toBe(415);

    // 200 live scan via MockSwarmTransport -> returns 3 realistic APs + compatibility
    const scanRes = await fetch(`${url}/api/network/scan`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    expect(scanRes.status).toBe(200);
    const scanJson = (await scanRes.json()) as {
      ok: boolean;
      wifi: {
        espScanCount: number;
        recommendedAlternative: string | null;
        networks: Array<{ ssid: string; seenByEsp32: boolean; compat: { level: string } }>;
      };
    };
    expect(scanJson.ok).toBe(true);
    expect(scanJson.wifi.espScanCount).toBe(3);
    expect(scanJson.wifi.recommendedAlternative).toBe("Home-2.4G");
    expect(scanJson.wifi.networks.find((n) => n.ssid === "Home-2.4G")?.compat.level).toBe("ok");
    expect(scanJson.wifi.networks.find((n) => n.ssid === "Corp-Secure")?.compat.level).toBe(
      "incompatible",
    );
    expect(scanJson.wifi.networks.find((n) => n.ssid === "Guest-Open")?.compat.level).toBe("warn");

    // Subsequent GET /api/network/status includes cached wifi summary
    const statusRes = await fetch(`${url}/api/network/status`);
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as { wifi?: { espScanCount: number } };
    expect(statusJson.wifi?.espScanCount).toBe(3);
  });
});
