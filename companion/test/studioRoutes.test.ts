import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { CydTtsAudioEngine } from "../src/cydTtsAudio.js";
import { NetworkAdminService } from "../src/networkAdmin.js";
import { MockSwarmTransport } from "../src/serialBridge.js";
import { createCompanionServer, type CompanionServer } from "../src/server.js";

describe("Phase 34: 32Swarm Face Studio Routes, Static /studio, Orb Preview & MCP", () => {
  const tempDirs: string[] = [];
  let server: CompanionServer | null = null;

  function makeTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "swarm-studio-test-"));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(async () => {
    if (server) { await server.close(); server = null; }
    while (tempDirs.length > 0) {
      const d = tempDirs.pop();
      if (d) rmSync(d, { recursive: true, force: true });
    }
  });

  it("serves /studio HTML, enforces loopback 403 / 415 / CORS PUT, persists projects, and bakes OrbStudioLayout.h into isolated repoRoot", async () => {
    const dir = makeTempDir();
    const fakeRepo = join(dir, "repo");
    const studioDir = join(dir, "studio");
    mkdirSync(join(fakeRepo, "src", "orb"), { recursive: true });

    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    server = createCompanionServer({
      transport, host: "127.0.0.1", port: 0, authToken: "studio-tok",
      repoRoot: fakeRepo, studioDir,
      configPath: join(dir, "net.json"), rosterPath: join(dir, "roster.json"),
      cydTts: new CydTtsAudioEngine({ synthesizeFn: async () => Buffer.from([128, 160, 128, 96]) }),
    });
    const { url } = await server.start();

    // 1. Static /studio and /studio/ serve studio.html (NOT EISDIR 404)
    const html1 = await fetch(`${url}/studio`);
    expect(html1.status).toBe(200);
    expect(await html1.text()).toContain('id="studio-canvas"');
    expect((await fetch(`${url}/studio/`)).status).toBe(200);

    // 2. CORS OPTIONS advertises PUT
    const optRes = await fetch(`${url}/api/studio/project/orb_amoled_175`, {
      method: "OPTIONS", headers: { Origin: "http://127.0.0.1:4242" },
    });
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get("access-control-allow-methods")).toContain("PUT");

    // 3. Loopback-only 403 and 415 MIME guard
    expect((await fetch(`${url}/api/studio/devices`, { headers: { "X-Forwarded-For": "9.9.9.9" } })).status).toBe(403);
    expect((await fetch(`${url}/api/studio/project/orb_amoled_175`, {
      method: "PUT", headers: { "Content-Type": "text/plain" }, body: "{}",
    })).status).toBe(415);

    // 4. Devices & starter project GET -> PUT -> export JSON/YAML -> reset
    const devBody = (await (await fetch(`${url}/api/studio/devices`)).json()) as { devices: Array<{ deviceId: string }> };
    expect(devBody.devices.map((d) => d.deviceId)).toEqual([
      "orb_amoled_175", "cyd_28_commander", "heltec_v4_super", "esp32c3_oled",
    ]);

    const proj1 = (await (await fetch(`${url}/api/studio/project/orb_amoled_175`)).json()) as {
      ok: boolean; project: { name: string; screens: Array<{ id: string; elements: unknown[] }> };
    };
    expect(proj1.ok).toBe(true);
    expect(proj1.project.screens).toHaveLength(5);

    proj1.project.name = "Pocket Orb Custom";
    const putRes = await fetch(`${url}/api/studio/project/orb_amoled_175`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(proj1.project),
    });
    expect(putRes.status).toBe(200);
    const savedPath = join(studioDir, "orb_amoled_175.json");
    expect(existsSync(savedPath)).toBe(true);
    expect(statSync(savedPath).mode & 0o777).toBe(0o600);

    const yamlRes = await fetch(`${url}/api/studio/project/orb_amoled_175/export?format=yaml`);
    expect(yamlRes.status).toBe(200);
    expect(await yamlRes.text()).toContain('name: "Pocket Orb Custom"');

    // 5. Bake refuses on error lint unless force:true, writes to fakeRepo/src/orb/OrbStudioLayout.h, and reset unbakes
    const badProj = structuredClone(proj1.project);
    (badProj.screens[0]!.elements as Array<Record<string, unknown>>).push({
      id: "oob", kind: "pill_button", x: 0, y: 0, w: 60, h: 58, label: "OOB",
    });
    await fetch(`${url}/api/studio/project/orb_amoled_175`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(badProj),
    });
    expect((await fetch(`${url}/api/studio/bake/orb_amoled_175`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
    })).status).toBe(400);

    const forceBake = await fetch(`${url}/api/studio/bake/orb_amoled_175`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ force: true }),
    });
    expect(forceBake.status).toBe(200);
    const bakedFile = join(fakeRepo, "src", "orb", "OrbStudioLayout.h");
    expect(readFileSync(bakedFile, "utf8")).toContain("#define ORB_STUDIO_BAKED_ENABLED 1");

    const resetBake = await fetch(`${url}/api/studio/bake/orb_amoled_175`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reset: true }),
    });
    expect(resetBake.status).toBe(200);
    expect(readFileSync(bakedFile, "utf8")).toContain("#define ORB_STUDIO_BAKED_ENABLED 0");
  });

  it("syncs Live Studio Preview on Orb (studioRev, Bearer /api/orb/studio, studio:clear, view:next) and exposes MCP tools/resources", async () => {
    const dir = makeTempDir();
    const studioDir = join(dir, "studio");
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    server = createCompanionServer({
      transport, host: "127.0.0.1", port: 0, authToken: "orb-prev-tok",
      studioDir, networkAdmin: new NetworkAdminService({ configPath: join(dir, "net.json"), envAuthToken: "orb-prev-tok" }),
      cydTts: new CydTtsAudioEngine({ synthesizeFn: async () => Buffer.from([128, 128]) }),
    });
    const { url } = await server.start();
    const auth = { Authorization: "Bearer orb-prev-tok" };

    // Before preview: /api/orb/studio requires Bearer (401) and returns 404 when inactive
    expect((await fetch(`${url}/api/orb/studio`)).status).toBe(401);
    expect((await fetch(`${url}/api/orb/studio`, { headers: auth })).status).toBe(404);

    // Push preview via Studio API -> sync announces studioRev > 0 and /api/orb/studio returns screen
    const prevRes = await fetch(`${url}/api/studio/preview/orb`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ screenId: "deck" }),
    });
    expect(prevRes.status).toBe(200);
    const prevBody = (await prevRes.json()) as { ok: boolean; studioRev: number };
    expect(prevBody.studioRev).toBeGreaterThan(0);

    const sync1 = (await (await fetch(`${url}/api/orb/sync?mac=AA:BB:CC:DD:EE:75`, { headers: auth })).json()) as { studioRev: number };
    expect(sync1.studioRev).toBe(prevBody.studioRev);

    const studioPayload = (await (await fetch(`${url}/api/orb/studio`, { headers: auth })).json()) as {
      ok: boolean; rev: number; screen: { id: string; elements: unknown[] };
    };
    expect(studioPayload.ok).toBe(true);
    expect(studioPayload.rev).toBe(prevBody.studioRev);
    expect(studioPayload.screen.id).toBe("deck");

    // Swipe-exit action `studio:clear` resets studioRev -> 0; `view:next` cycles view
    const clearAct = (await (await fetch(`${url}/api/orb/action`, {
      method: "POST", headers: { "Content-Type": "application/json", ...auth },
      body: JSON.stringify({ surfaceId: "orb_studio", actionId: "studio:clear" }),
    })).json()) as { sync: { studioRev: number } };
    expect(clearAct.sync.studioRev).toBe(0);
    expect((await fetch(`${url}/api/orb/studio`, { headers: auth })).status).toBe(404);

    const nextAct = (await (await fetch(`${url}/api/orb/action`, {
      method: "POST", headers: { "Content-Type": "application/json", ...auth },
      body: JSON.stringify({ surfaceId: "orb_core", actionId: "view:next" }),
    })).json()) as { sync: { orbView: string } };
    expect(nextAct.sync.orbView).toBe("swarm");

    // MCP tools & 4 resources
    const client = new Client({ name: "studio-mcp-test", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`)));

    const projCall = await client.callTool({ name: "swarm_studio_get_project", arguments: { deviceId: "orb_amoled_175" } });
    expect((projCall.structuredContent as { ok: boolean; project: { deviceId: string } })).toMatchObject({
      ok: true, project: { deviceId: "orb_amoled_175" },
    });

    const pushCall = await client.callTool({ name: "swarm_studio_push_preview", arguments: { screenId: "watch" } });
    expect((pushCall.structuredContent as { ok: boolean; studioRev: number }).studioRev).toBeGreaterThan(0);

    const resOrb = await client.readResource({ uri: "swarm://studio/orb_amoled_175" });
    expect(JSON.parse((resOrb.contents[0] as { text: string }).text).deviceId).toBe("orb_amoled_175");

    // [MEDIUM-1]: studio:clear must clear studioRev WITHOUT dismissing an active inbox preset card
    await fetch(`${url}/api/orb/preset`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ presetId: "deploy_gate" }),
    });
    const beforeClear = (await (await fetch(`${url}/api/orb/status`)).json()) as {
      studioRev: number; activeSurface: { surfaceId: string };
    };
    expect(beforeClear.studioRev).toBeGreaterThan(0);
    const activePresetId = beforeClear.activeSurface.surfaceId;

    const clearWhilePreset = (await (await fetch(`${url}/api/orb/action`, {
      method: "POST", headers: { "Content-Type": "application/json", ...auth },
      body: JSON.stringify({ surfaceId: activePresetId, actionId: "studio:clear" }),
    })).json()) as { sync: { studioRev: number; surfaceId: string } };
    expect(clearWhilePreset.sync.studioRev).toBe(0);
    expect(clearWhilePreset.sync.surfaceId).toBe(activePresetId);
    expect((await fetch(`${url}/api/orb/studio`, { headers: auth })).status).toBe(404);

    await client.close();
  });
});
