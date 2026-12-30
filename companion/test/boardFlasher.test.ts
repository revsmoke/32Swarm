import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  BoardFlasherService,
  parsePioProgressLine,
  type SpawnChildLike,
} from "../src/boardFlasher.js";
import { NetworkAdminService } from "../src/networkAdmin.js";
import { MockSwarmTransport } from "../src/serialBridge.js";
import { createCompanionServer, type CompanionServer } from "../src/server.js";

class FakeChildProcess extends EventEmitter implements SpawnChildLike {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  kill() {
    return true;
  }
}

describe("Phase 21: One-Click USB Firmware Flasher", () => {
  const tempDirs: string[] = [];
  let server: CompanionServer | null = null;

  function makeConfigPath(): string {
    const dir = mkdtempSync(join(tmpdir(), "swarm-p21-"));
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

  it("parses PlatformIO / esptool progress lines accurately and strips ANSI escape codes", () => {
    expect(parsePioProgressLine("\x1B[32mCompiling .pio/build/main.cpp.o\x1B[0m", "idle", 0)).toEqual({
      phase: "building",
      progressPct: 15,
      cleanLine: "Compiling .pio/build/main.cpp.o",
    });
    expect(parsePioProgressLine("Connecting........", "building", 15)).toEqual({
      phase: "connecting",
      progressPct: 30,
      cleanLine: "Connecting........",
    });
    const w0 = parsePioProgressLine("Writing at 0x00010000... (0 %)", "connecting", 30);
    expect(w0.phase).toBe("writing");
    expect(w0.progressPct).toBe(35);

    const w50 = parsePioProgressLine("Writing at 0x00020000... (50 %)", "writing", 35);
    expect(w50.phase).toBe("writing");
    expect(w50.progressPct).toBeGreaterThanOrEqual(60);
    expect(w50.progressPct).toBeLessThanOrEqual(66);

    const w100 = parsePioProgressLine("Writing at 0x00040000... (100 %)", "writing", 64);
    expect(w100.phase).toBe("writing");
    expect(w100.progressPct).toBe(92);

    expect(parsePioProgressLine("Hash of data verified.", "writing", 92)).toEqual({
      phase: "verifying",
      progressPct: 96,
      cleanLine: "Hash of data verified.",
    });
  });

  it("enforces loopback/proxy 403, MIME 415, allowlist 400, unknown port 404, active Conductor 409, and single-flight 409", async () => {
    const cfgPath = makeConfigPath();
    const spawned: Array<{ bin: string; args: string[]; opts: Record<string, unknown>; child: FakeChildProcess }> = [];
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    const origStatus = transport.status.bind(transport);
    transport.status = () => ({
      ...origStatus(),
      mode: "serial",
      port: "/dev/cu.usbmodem101",
      connected: true,
    });

    const networkAdmin = new NetworkAdminService({
      configPath: cfgPath,
      envAuthToken: "",
      execCmd: async () => "",
      listSerialPorts: async () => [
        { path: "/dev/cu.usbmodem101", vendorId: "303a", serialNumber: "AA:BB:CC:DD:11:01" },
        { path: "/dev/cu.usbmodem102", vendorId: "303a", serialNumber: "AA:BB:CC:DD:22:02" },
      ],
    });
    const boardFlasher = new BoardFlasherService({
      pioBin: "/usr/bin/fake-pio",
      projectRoot: "/tmp/fake-repo",
      spawnFn: (bin, args, opts) => {
        const child = new FakeChildProcess();
        spawned.push({ bin, args: [...args], opts: opts as Record<string, unknown>, child });
        return child;
      },
    });

    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      networkAdmin,
      boardFlasher,
    });
    const { url } = await server.start();

    // 1. Loopback / proxy / cross-origin guards (403)
    expect(
      (await fetch(`${url}/api/flash/status`, { headers: { "X-Forwarded-For": "1.2.3.4" } })).status,
    ).toBe(403);
    expect(
      (
        await fetch(`${url}/api/flash/start`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
          body: JSON.stringify({ port: "/dev/cu.usbmodem102", env: "esp32c3_oled" }),
        })
      ).status,
    ).toBe(403);

    // 2. Non-JSON Content-Type -> 415
    expect(
      (
        await fetch(`${url}/api/flash/start`, {
          method: "POST",
          headers: { "Content-Type": "text/plain" },
          body: "{}",
        })
      ).status,
    ).toBe(415);

    // 3. GET /api/flash/status succeeds on loopback without leaking raw pio path
    const stRes = await fetch(`${url}/api/flash/status`);
    expect(stRes.status).toBe(200);
    const stJson = (await stRes.json()) as {
      ok: boolean;
      pioAvailable: boolean;
      targets: Array<{ env: string; label: string }>;
      job: { status: string };
    };
    expect(stJson.ok).toBe(true);
    expect(stJson.pioAvailable).toBe(true);
    expect(stJson.targets.map((t) => t.env)).toEqual([
      "esp32c3_oled",
      "heltec_v4_super",
      "cyd_28_commander",
      "orb_amoled_175",
    ]);
    expect(stJson.job.status).toBe("idle");
    expect(JSON.stringify(stJson)).not.toContain("/usr/bin/fake-pio");

    // 4. Invalid env or bad port format -> 400
    expect(
      (
        await fetch(`${url}/api/flash/start`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ port: "/dev/cu.usbmodem102", env: "evil_env; rm -rf /" }),
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await fetch(`${url}/api/flash/start`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ port: "/etc/passwd", env: "esp32c3_oled" }),
        })
      ).status,
    ).toBe(400);

    // 5. Unrecognized USB port -> 404
    expect(
      (
        await fetch(`${url}/api/flash/start`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ port: "/dev/cu.usbmodem999", env: "esp32c3_oled" }),
        })
      ).status,
    ).toBe(404);

    // 6. Active USB Conductor refusal -> 409
    const cndRes = await fetch(`${url}/api/flash/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ port: "/dev/cu.usbmodem101", env: "esp32c3_oled" }),
    });
    expect(cndRes.status).toBe(409);
    const cndJson = (await cndRes.json()) as { error: string };
    expect(cndJson.error).toContain("active USB Conductor");

    // 7. Valid secondary board starts flash (202), uses shell: false, and locks single-flight (409)
    const startRes = await fetch(`${url}/api/flash/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ port: "/dev/cu.usbmodem102", env: "esp32c3_oled" }),
    });
    expect(startRes.status).toBe(202);
    expect(spawned).toHaveLength(1);
    expect(spawned[0]!.bin).toBe("/usr/bin/fake-pio");
    expect(spawned[0]!.args).toEqual([
      "run",
      "-e",
      "esp32c3_oled",
      "-t",
      "upload",
      "--upload-port",
      "/dev/cu.usbmodem102",
    ]);
    expect(spawned[0]!.opts.shell).toBe(false);

    // Second concurrent flash attempt rejected with 409
    const dupRes = await fetch(`${url}/api/flash/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ port: "/dev/cu.usbmodem102", env: "esp32c3_oled" }),
    });
    expect(dupRes.status).toBe(409);

    // Stream live stdout/stderr through building -> connecting -> writing -> verifying -> succeeded
    const child = spawned[0]!.child;
    child.stdout.emit("data", Buffer.from("Building in release mode\nConnecting.....\n"));
    let poll = (await (await fetch(`${url}/api/flash/status`)).json()) as {
      job: { status: string; phase: string; progressPct: number; logs: string[] };
    };
    expect(poll.job.status).toBe("running");
    expect(poll.job.phase).toBe("connecting");
    expect(poll.job.progressPct).toBe(30);

    child.stdout.emit("data", Buffer.from("Writing at 0x00020000... (50 %)\rHash of data verified.\n"));
    poll = (await (await fetch(`${url}/api/flash/status`)).json()) as typeof poll;
    expect(poll.job.phase).toBe("verifying");
    expect(poll.job.progressPct).toBe(96);

    child.emit("close", 0);
    poll = (await (await fetch(`${url}/api/flash/status`)).json()) as typeof poll;
    expect(poll.job.status).toBe("succeeded");
    expect(poll.job.phase).toBe("done");
    expect(poll.job.progressPct).toBe(100);
  });

  it("handles non-zero exit failure, 503 when pio is missing, and log ring-buffer capping", async () => {
    const cfgPath = makeConfigPath();
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    const origStatus = transport.status.bind(transport);
    transport.status = () => ({ ...origStatus(), mode: "serial", port: "/dev/cu.usbmodem101", connected: true });

    const networkAdmin = new NetworkAdminService({
      configPath: cfgPath,
      envAuthToken: "",
      execCmd: async () => "",
      listSerialPorts: async () => [
        { path: "/dev/cu.usbmodem102", vendorId: "303a", serialNumber: "AA:BB:CC:DD:22:02" },
      ],
    });

    // 1. Missing pio -> 503
    const missingPioFlasher = new BoardFlasherService({ pioBin: "" });
    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      networkAdmin,
      boardFlasher: missingPioFlasher,
    });
    const started1 = await server.start();
    const unavailRes = await fetch(`${started1.url}/api/flash/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ port: "/dev/cu.usbmodem102", env: "esp32c3_oled" }),
    });
    expect(unavailRes.status).toBe(503);
    await server.close();
    server = null;

    // 2. Non-zero exit failure + 45-line ring buffer cap
    let childRef: FakeChildProcess | null = null;
    const failingFlasher = new BoardFlasherService({
      pioBin: "/usr/bin/fake-pio",
      spawnFn: () => {
        childRef = new FakeChildProcess();
        return childRef;
      },
    });
    const res = failingFlasher.startFlash({
      port: "/dev/cu.usbmodem102",
      env: "esp32c3_oled",
      isMock: false,
      usbBoards: [{ path: "/dev/cu.usbmodem102", serialNumber: "AA:BB:CC:DD:22:02", isConductor: false }],
    });
    expect(res.ok).toBe(true);

    // Emit 60 lines + error line
    const bigChunk = Array.from({ length: 60 }, (_, i) => `log-line-${i} ${"x".repeat(250)}`).join("\n");
    childRef!.stderr.emit("data", Buffer.from(`${bigChunk}\nA fatal error occurred: Wrong chip detected\n`));
    childRef!.emit("close", 2);

    const job = failingFlasher.getJob();
    expect(job.status).toBe("failed");
    expect(job.phase).toBe("error");
    expect(job.exitCode).toBe(2);
    expect(job.error).toContain("Wrong chip");
    expect(job.logs.length).toBeLessThanOrEqual(45);
    expect(job.logs.every((l) => l.length <= 200)).toBe(true);
  });

  it("runs fast built-in Mock Mode flash simulation to succeeded", async () => {
    const cfgPath = makeConfigPath();
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    server = createCompanionServer({
      transport,
      host: "127.0.0.1",
      port: 0,
      configPath: cfgPath,
    });
    const { url } = await server.start();

    const startRes = await fetch(`${url}/api/flash/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ port: "/dev/cu.usbmodem11401", env: "esp32c3_oled" }),
    });
    expect(startRes.status).toBe(202);

    let jobStatus = "running";
    let progressPct = 0;
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 50));
      const st = (await (await fetch(`${url}/api/flash/status`)).json()) as {
        job: { status: string; progressPct: number };
      };
      jobStatus = st.job.status;
      progressPct = st.job.progressPct;
      if (jobStatus === "succeeded" || jobStatus === "failed") break;
    }
    expect(jobStatus).toBe("succeeded");
    expect(progressPct).toBe(100);
  });
});
