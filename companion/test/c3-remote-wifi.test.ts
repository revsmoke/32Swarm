import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { IncomingMessage, ServerResponse } from "node:http";
import { parseConductorObject } from "../src/protocol.js";
import { handleRemoteRoute } from "../src/remoteRoutes.js";
import { MockSwarmTransport } from "../src/serialBridge.js";
import { createCompanionServer, type CompanionServer } from "../src/server.js";
import { SwarmStore } from "../src/store.js";

function makeFakeReqRes(url: string, authHeader?: string) {
  let status = 0;
  let body = "";
  const req = {
    url,
    method: "GET",
    headers: authHeader ? { authorization: authHeader } : {},
    socket: { remoteAddress: "127.0.0.1" },
  } as unknown as IncomingMessage;
  const res = {
    writeHead(code: number) {
      status = code;
      return this;
    },
    end(chunk?: string) {
      if (chunk) body += chunk;
    },
  } as unknown as ServerResponse;
  return {
    req,
    res,
    result: () => ({ status, json: body ? JSON.parse(body) : null }),
  };
}

describe("Phase 19: ESP32-C3 Remote Wi-Fi / Tailscale Fallback", () => {
  let server: CompanionServer | null = null;
  let tempDir: string | null = null;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  async function startTestServer(authToken = "c3-secret-token") {
    tempDir = mkdtempSync(join(tmpdir(), "swarm-p19-"));
    const transport = new MockSwarmTransport();
    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      authToken,
      configPath: join(tempDir, "network.json"),
      mcpClientsPath: join(tempDir, "mcp-clients.json"),
    });
    const started = await server.start();
    return { baseUrl: started.url, authToken, store: server.store };
  }

  it("enforces Bearer auth (401) and MAC validation (400) on GET /api/remote/board", async () => {
    const { baseUrl, authToken } = await startTestServer();

    const noAuth = await fetch(`${baseUrl}/api/remote/board?mac=AA:BB:CC:DD:EE:01`);
    expect(noAuth.status).toBe(401);

    const badAuth = await fetch(`${baseUrl}/api/remote/board?mac=AA:BB:CC:DD:EE:01`, {
      headers: { Authorization: "Bearer wrong-token" },
    });
    expect(badAuth.status).toBe(401);

    const missingMac = await fetch(`${baseUrl}/api/remote/board`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    expect(missingMac.status).toBe(400);

    const badMac = await fetch(`${baseUrl}/api/remote/board?mac=NOT-A-MAC`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    expect(badMac.status).toBe(400);
  });

  it("auto-registers a remote C3 with transport='wifi', assigns a slot, and returns flat JSON", async () => {
    const { baseUrl, authToken, store } = await startTestServer();
    const mac = "AA:BB:CC:DD:EE:01";

    const res = await fetch(
      `${baseUrl}/api/remote/board?mac=${encodeURIComponent(mac.toLowerCase())}&slot=0&mood=idle&showLabel=1&sleeping=0&rssi=-54&uptime=12345`,
      { headers: { Authorization: `Bearer ${authToken}` } },
    );
    expect(res.status).toBe(200);
    const payload = (await res.json()) as Record<string, unknown>;

    // Strictly flat JSON (no nested objects/arrays) for lightweight C++ parser
    for (const value of Object.values(payload)) {
      expect(typeof value).not.toBe("object");
    }

    expect(payload).toMatchObject({
      ok: true,
      mood: "idle",
      label: "",
      subtext: "",
      identifySeq: 0,
      identifyActive: false,
      microMsgSeq: 0,
      microMsgTitle: "",
      microMsgText: "",
      microMsgMood: "done",
      microMsgMs: 0,
    });
    expect(typeof payload.tick).toBe("number");
    expect(Number(payload.slot)).toBeGreaterThanOrEqual(1);

    const board = store.getBoard(mac);
    expect(board).toMatchObject({
      mac,
      role: "satellite",
      transport: "wifi",
      online: true,
      showingLabel: true,
      sleeping: false,
      rssi: -54,
      uptime: 12345,
    });
  });

  it("syncs mood, label, subtext, identifySeq, and micro-messages without clobbering desired state", async () => {
    const { baseUrl, authToken, store } = await startTestServer();
    const mac1 = "AA:BB:CC:DD:EE:01";
    const mac2 = "AA:BB:CC:DD:EE:02";
    const headers = { Authorization: `Bearer ${authToken}` };

    // Register two remote C3 boards
    await fetch(`${baseUrl}/api/remote/board?mac=${mac1}&slot=2&rssi=-55`, { headers });
    await fetch(`${baseUrl}/api/remote/board?mac=${mac2}&slot=3&rssi=-61`, { headers });

    // Update board 1 mood/label/subtext via API
    const stateRes = await fetch(`${baseUrl}/api/boards/${encodeURIComponent(mac1)}/state`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mood: "coding", label: "CC:Auth", subtext: "Edit src/auth.ts" }),
    });
    expect(stateRes.status).toBe(200);

    // Poll with mood=idle from board -> daemon remains authoritative for desired mood
    const poll1 = await (
      await fetch(`${baseUrl}/api/remote/board?mac=${mac1}&mood=idle&rssi=-51`, { headers })
    ).json();
    expect(poll1).toMatchObject({
      ok: true,
      mood: "coding",
      label: "CC:Auth",
      subtext: "Edit src/auth.ts",
      identifySeq: 0,
      identifyActive: false,
    });
    expect(store.getBoard(mac1)?.rssi).toBe(-51);

    // Identify board 1 twice -> identifySeq increments monotonically
    await fetch(`${baseUrl}/api/boards/${encodeURIComponent(mac1)}/state`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identify: true }),
    });
    const pollId1 = await (await fetch(`${baseUrl}/api/remote/board?mac=${mac1}`, { headers })).json();
    expect(pollId1.identifySeq).toBe(1);
    expect(pollId1.identifyActive).toBe(true);

    store.identifyBoard(mac1);
    const pollId2 = await (await fetch(`${baseUrl}/api/remote/board?mac=${mac1}`, { headers })).json();
    expect(pollId2.identifySeq).toBe(2);
    expect(pollId2.identifyActive).toBe(true);

    // Broadcast micro-message ("all") -> both C3 boards receive it
    const msgAll = await fetch(`${baseUrl}/api/boards/message`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        target: "all",
        title: "Deploy",
        text: "v2.1 live!",
        mood: "done",
        durationMs: 8000,
      }),
    });
    expect(msgAll.status).toBe(200);

    const pollMsg1 = await (await fetch(`${baseUrl}/api/remote/board?mac=${mac1}`, { headers })).json();
    const pollMsg2 = await (await fetch(`${baseUrl}/api/remote/board?mac=${mac2}`, { headers })).json();
    expect(pollMsg1).toMatchObject({
      microMsgTitle: "Deploy",
      microMsgText: "v2.1 live!",
      microMsgMood: "done",
    });
    expect(pollMsg1.microMsgSeq).toBeGreaterThanOrEqual(1);
    expect(pollMsg1.microMsgMs).toBeGreaterThanOrEqual(1000);
    expect(pollMsg1.microMsgMs).toBeLessThanOrEqual(8000);
    expect(pollMsg2.microMsgSeq).toBe(pollMsg1.microMsgSeq);

    // Targeted micro-message only updates board 2
    await fetch(`${baseUrl}/api/boards/message`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        target: mac2,
        title: "Ping",
        text: "Only board 2",
        mood: "needs_input",
        durationMs: 5000,
      }),
    });
    const afterTarget1 = await (await fetch(`${baseUrl}/api/remote/board?mac=${mac1}`, { headers })).json();
    const afterTarget2 = await (await fetch(`${baseUrl}/api/remote/board?mac=${mac2}`, { headers })).json();
    expect(afterTarget1.microMsgSeq).toBe(pollMsg1.microMsgSeq);
    expect(afterTarget1.microMsgTitle).toBe("Deploy");
    expect(afterTarget2.microMsgSeq).toBeGreaterThan(pollMsg1.microMsgSeq);
    expect(afterTarget2.microMsgTitle).toBe("Ping");
    expect(afterTarget2.microMsgText).toBe("Only board 2");
    expect(afterTarget2.microMsgMood).toBe("needs_input");
  });

  it("handles remote C3 button_event payloads on POST /api/remote/event including ACK", async () => {
    const { baseUrl, authToken, store } = await startTestServer();
    const mac = "AA:BB:CC:DD:EE:09";
    const headers = { Authorization: `Bearer ${authToken}`, "Content-Type": "application/json" };

    // Register remote C3 and assign an alerting session
    await fetch(`${baseUrl}/api/remote/board?mac=${mac}&slot=2`, {
      headers: { Authorization: `Bearer ${authToken}` },
    });
    store.applyAgentUpdate({
      agent: "CC:Alert",
      state: "needs_input",
      subtext: "Approve?",
      mac,
      sessionId: "remote-c3-ses-1",
    });
    expect(store.getBoard(mac)?.mood).toBe("needs_input");

    // Unauthorized button_event is rejected
    const unauth = await fetch(`${baseUrl}/api/remote/event`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "button_event",
        mac,
        gesture: "double",
        showLabel: false,
        sleeping: false,
        acked: true,
      }),
    });
    expect(unauth.status).toBe(401);

    // Authorized remote C3 double-click ACK clears needs_input -> idle and logs activity
    const ackRes = await fetch(`${baseUrl}/api/remote/event`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        type: "button_event",
        mac,
        gesture: "double",
        showLabel: false,
        sleeping: false,
        acked: true,
      }),
    });
    expect(ackRes.status).toBe(200);
    expect(store.getBoard(mac)?.mood).toBe("idle");
    expect(store.getSession("remote-c3-ses-1")?.mood).toBe("idle");
    const lastEv = store.getEvents()[0];
    expect(lastEv).toMatchObject({
      kind: "button",
      mac,
      gesture: "double",
      acked: true,
    });

    // Click with showLabel: true updates showingLabel
    const clickRes = await fetch(`${baseUrl}/api/remote/event`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        type: "button_event",
        mac,
        gesture: "click",
        showLabel: true,
        sleeping: false,
        acked: false,
      }),
    });
    expect(clickRes.status).toBe(200);
    expect(store.getBoard(mac)?.showingLabel).toBe(true);
  });

  it("tracks identifyActive / microMsg expiry deterministically and distinguishes usb/espnow/wifi transport", async () => {
    let now = 10_000;
    const store = new SwarmStore(() => now);
    let tick = 0;

    // USB conductor vs ESP-NOW satellite transport tagging
    store.handleMessage({
      type: "board_seen",
      mac: "11:22:33:44:55:01",
      role: "conductor",
      slot: 1,
      mood: "idle",
      showingLabel: false,
      sleeping: false,
      rssi: 0,
      uptime: 500,
    });
    store.handleMessage({
      type: "board_seen",
      mac: "11:22:33:44:55:02",
      role: "satellite",
      slot: 2,
      mood: "idle",
      showingLabel: false,
      sleeping: false,
      rssi: -42,
      uptime: 500,
    });
    expect(store.getBoard("11:22:33:44:55:01")?.transport).toBe("usb");
    expect(store.getBoard("11:22:33:44:55:02")?.transport).toBe("espnow");

    const wifiMac = "11:22:33:44:55:03";
    const poll = async () => {
      const { req, res, result } = makeFakeReqRes(`/api/remote/board?mac=${wifiMac}&rssi=-60`);
      const handled = await handleRemoteRoute("GET", "/api/remote/board", req, res, {
        store,
        sendCommand: () => {},
        nextTick: () => ++tick,
      });
      expect(handled).toBe(true);
      return result();
    };

    const first = await poll();
    expect(first.status).toBe(200);
    expect(store.getBoard(wifiMac)?.transport).toBe("wifi");

    // Trigger identify & micro-message at now = 10_000
    store.identifyBoard(wifiMac);
    store.sendMicroMessage({ target: wifiMac, title: "Alert", text: "Check build", durationMs: 5000 });

    now = 11_000;
    const active = await poll();
    expect(active.json).toMatchObject({
      identifySeq: 1,
      identifyActive: true,
      microMsgSeq: 1,
      microMsgTitle: "Alert",
      microMsgText: "Check build",
      microMsgMood: "done",
      microMsgMs: 4000,
    });

    // After identify expires (2500ms) but micro-message still active (remaining 500ms -> clamps to 1000ms)
    now = 14_500;
    const mid = await poll();
    expect(mid.json.identifySeq).toBe(1);
    expect(mid.json.identifyActive).toBe(false);
    expect(mid.json.microMsgSeq).toBe(1);
    expect(mid.json.microMsgMs).toBe(1000);

    // After micro-message expires (15_000) -> resets to zeroes/empty
    now = 15_001;
    const expired = await poll();
    expect(expired.json).toMatchObject({
      identifySeq: 1,
      identifyActive: false,
      microMsgSeq: 0,
      microMsgTitle: "",
      microMsgText: "",
      microMsgMood: "done",
      microMsgMs: 0,
    });

    // Parser supports button_event alias directly
    expect(
      parseConductorObject({
        type: "button_event",
        mac: wifiMac,
        gesture: "double",
        showLabel: true,
        sleeping: false,
        acked: true,
      }),
    ).toEqual({
      type: "button",
      mac: wifiMac,
      gesture: "double",
      showingLabel: true,
      sleeping: false,
      acked: true,
    });
  });
});
