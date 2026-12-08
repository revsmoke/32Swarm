import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { MockSwarmTransport } from "../src/serialBridge.js";
import { createCompanionServer, type CompanionServer } from "../src/server.js";

const HOOKS_DIR = resolve(fileURLToPath(new URL("../../hooks", import.meta.url)));
const SWARM_FACE = resolve(HOOKS_DIR, "swarm-face");
const CLAUDE_HOOK = resolve(HOOKS_DIR, "claude-hook.sh");
const ANTIGRAVITY_HOOK = resolve(HOOKS_DIR, "antigravity-hook.sh");
const AGY_HOOK = resolve(HOOKS_DIR, "agy-hook.sh");
const CODEX_HOOK = resolve(HOOKS_DIR, "codex-hook.sh");
const SWARM_DAEMON = resolve(HOOKS_DIR, "swarm-daemon");

function runCmd(
  cmd: string,
  args: string[],
  options: { env?: NodeJS.ProcessEnv; input?: string } = {},
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(cmd, args, {
      env: options.env ?? process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (d) => {
      stdout += d;
    });
    child.stderr.on("data", (d) => {
      stderr += d;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      resolvePromise({ status: code, stdout, stderr });
    });
    if (options.input !== undefined) {
      child.stdin.write(options.input);
    }
    child.stdin.end();
  });
}

describe("hooks CLI and scripts integration", () => {
  let server: CompanionServer | null = null;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
  });

  it("exercises swarm-face set, run (exit 0 & 42), identify, broadcast, demo, status, and claude/antigravity hooks", async () => {
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    server = createCompanionServer({ transport, host: "127.0.0.1", port: 0 });
    const { url } = await server.start();
    const env = { ...process.env, SWARM_FACES_URL: url };

    // 1. swarm-face set with special characters, --slot, --session
    const setRes = await runCmd(
      SWARM_FACE,
      ["set", "BuildBot", "thinking", 'Check "quotes"', "--slot", "2", "--session", "s-cli-2"],
      { env },
    );
    expect(setRes.status).toBe(0);
    const b2 = server.store.getBoards().find((b) => b.slot === 2);
    expect(b2).toMatchObject({
      label: "BuildBot",
      mood: "thinking",
      subtext: 'Check "quotes"',
      sessionId: "s-cli-2",
    });

    // 2. swarm-face run preserving exit 0 -> mood "done"
    const runOk = await runCmd(
      SWARM_FACE,
      ["run", "BuildBot", "--slot", "2", "--", "sh", "-c", "exit 0"],
      { env },
    );
    expect(runOk.status).toBe(0);
    expect(server.store.getBoards().find((b) => b.slot === 2)?.mood).toBe("done");

    // 3. swarm-face run preserving non-zero exit code 42 -> mood "error"
    const runFail = await runCmd(
      SWARM_FACE,
      ["run", "BuildBot", "--slot", "2", "--", "sh", "-c", "exit 42"],
      { env },
    );
    expect(runFail.status).toBe(42);
    expect(server.store.getBoards().find((b) => b.slot === 2)?.mood).toBe("error");

    // 4. swarm-face identify by slot number
    const idRes = await runCmd(SWARM_FACE, ["identify", "3"], { env });
    expect(idRes.status).toBe(0);
    expect(typeof server.store.getBoards().find((b) => b.slot === 3)?.identifyUntilMs).toBe("number");

    // 5. swarm-face broadcast & demo & status
    const bcastRes = await runCmd(SWARM_FACE, ["broadcast", "idle", "Swarm", "Ready"], { env });
    expect(bcastRes.status).toBe(0);
    expect(server.store.getBoards().every((b) => b.mood === "idle")).toBe(true);

    const demoStart = await runCmd(SWARM_FACE, ["demo", "start"], { env });
    expect(demoStart.status).toBe(0);
    expect(server.demo.isRunning()).toBe(true);

    const demoStop = await runCmd(SWARM_FACE, ["demo", "stop"], { env });
    expect(demoStop.status).toBe(0);
    expect(server.demo.isRunning()).toBe(false);

    const statusRes = await runCmd(SWARM_FACE, ["status"], { env });
    expect(statusRes.status).toBe(0);
    expect(statusRes.stdout).toContain("32Swarm (4 Swarm Faces");

    // 6. claude-hook.sh via stdin JSON
    const claudeRes = await runCmd(CLAUDE_HOOK, [], {
      env,
      input: JSON.stringify({
        hook_event_name: "PermissionRequest",
        tool_name: "Bash",
        session_id: "claude-live-1",
        cwd: "/Users/dev/esp32-c3-oled",
      }),
    });
    expect(claudeRes.status).toBe(0);
    const claudeBoard = server.store.getBoards().find((b) => b.sessionId === "claude-live-1");
    expect(claudeBoard).toMatchObject({
      label: "CC:esp32-c3-ole",
      mood: "needs_input",
      subtext: "Allow Bash?",
    });

    // 7. antigravity-hook.sh
    const agRes = await runCmd(
      ANTIGRAVITY_HOOK,
      ["coding", "Antigravity", "Wiring hooks", "ag-live-1"],
      { env },
    );
    expect(agRes.status).toBe(0);
    const agBoard = server.store.getBoards().find((b) => b.sessionId === "ag-live-1");
    expect(agBoard).toMatchObject({
      label: "Antigravity",
      mood: "coding",
      subtext: "Wiring hooks",
    });

    // 8. swarm-face clear resets all boards and clears sessions
    const clearCli = await runCmd(SWARM_FACE, ["clear"], { env });
    expect(clearCli.status).toBe(0);
    expect(
      server.store
        .getBoards()
        .every((b) => b.mood === "idle" && b.label === "" && b.sessionId === undefined),
    ).toBe(true);
  });

  it("fails open cleanly when companion daemon is unreachable", async () => {
    const deadEnv = { ...process.env, SWARM_FACES_URL: "http://127.0.0.1:1" };

    // swarm-face run still runs command and preserves exact exit code even when daemon is down
    const runOk = await runCmd(SWARM_FACE, ["run", "Offline", "--", "sh", "-c", "exit 0"], {
      env: deadEnv,
    });
    expect(runOk.status).toBe(0);

    const runErr = await runCmd(SWARM_FACE, ["run", "Offline", "--", "sh", "-c", "exit 7"], {
      env: deadEnv,
    });
    expect(runErr.status).toBe(7);

    // claude-hook.sh always exits 0
    const claudeOffline = await runCmd(CLAUDE_HOOK, [], {
      env: deadEnv,
      input: '{"hook_event_name":"Stop"}',
    });
    expect(claudeOffline.status).toBe(0);

    // antigravity-hook.sh always exits 0
    const agOffline = await runCmd(ANTIGRAVITY_HOOK, ["thinking", "Antigravity", "Offline"], {
      env: deadEnv,
    });
    expect(agOffline.status).toBe(0);
  });

  it("prevents node -e flag injection when arguments start with -e", async () => {
    const markerPath = `/tmp/swarm-face-injection-check-${process.pid}-${Date.now()}`;
    const payload = `require('fs').writeFileSync(${JSON.stringify(markerPath)}, 'pwned')`;
    const deadEnv = { ...process.env, SWARM_FACES_URL: "http://127.0.0.1:1" };

    // Passing "-e" and JS code to antigravity-hook.sh must NOT execute JS
    const agRes = await runCmd(ANTIGRAVITY_HOOK, ["-e", payload, "subtext", "sess-inj"], {
      env: deadEnv,
    });
    expect(agRes.status).toBe(0);

    // Passing "-e" and JS code to swarm-face must NOT execute JS either
    const cliRes = await runCmd(
      SWARM_FACE,
      ["run", "-e", "--session", payload, "--", "sh", "-c", "exit 0"],
      { env: deadEnv },
    );
    expect(cliRes.status).toBe(0);

    const { existsSync } = await import("node:fs");
    expect(existsSync(markerPath)).toBe(false);
  });

  it("supports instant hooks off|on|status kill switch without hitting the server while disabled", async () => {
    const { existsSync, rmSync } = await import("node:fs");
    const disableFile = `/tmp/swarm-faces-disabled-${process.pid}-${Date.now()}`;
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    server = createCompanionServer({ transport, host: "127.0.0.1", port: 0 });
    const { url } = await server.start();
    const env = {
      ...process.env,
      SWARM_FACES_URL: url,
      SWARM_FACES_DISABLE_FILE: disableFile,
    };

    try {
      // Initially enabled
      const st0 = await runCmd(SWARM_FACE, ["hooks", "status"], { env });
      expect(st0.status).toBe(0);
      expect(st0.stdout).toContain("32Swarm hooks: enabled");

      // Turn hooks off -> creates sentinel
      const offRes = await runCmd(SWARM_FACE, ["hooks", "off"], { env });
      expect(offRes.status).toBe(0);
      expect(offRes.stdout.toLowerCase()).toContain("disabled");
      expect(existsSync(disableFile)).toBe(true);

      const st1 = await runCmd(SWARM_FACE, ["hooks", "status"], { env });
      expect(st1.status).toBe(0);
      expect(st1.stdout.toLowerCase()).toContain("disabled");

      // While disabled, claude-hook.sh & antigravity-hook.sh exit 0 WITHOUT mutating server state
      const claudeSkipped = await runCmd(CLAUDE_HOOK, [], {
        env,
        input: JSON.stringify({
          hook_event_name: "PreToolUse",
          tool_name: "Bash",
          session_id: "should-not-bind",
        }),
      });
      expect(claudeSkipped.status).toBe(0);

      const agSkipped = await runCmd(
        ANTIGRAVITY_HOOK,
        ["coding", "ShouldNotRun", "Blocked", "should-not-bind-ag"],
        { env },
      );
      expect(agSkipped.status).toBe(0);

      expect(server.store.getBoards().find((b) => b.sessionId === "should-not-bind")).toBeUndefined();
      expect(server.store.getBoards().find((b) => b.sessionId === "should-not-bind-ag")).toBeUndefined();

      // Turn hooks back on -> removes sentinel and resumes forwarding immediately
      const onRes = await runCmd(SWARM_FACE, ["hooks", "on"], { env });
      expect(onRes.status).toBe(0);
      expect(onRes.stdout.toLowerCase()).toContain("enabled");
      expect(existsSync(disableFile)).toBe(false);

      const claudeResumed = await runCmd(CLAUDE_HOOK, [], {
        env,
        input: JSON.stringify({
          hook_event_name: "PreToolUse",
          tool_name: "Edit",
          session_id: "resumed-sess",
        }),
      });
      expect(claudeResumed.status).toBe(0);
      expect(server.store.getBoards().find((b) => b.sessionId === "resumed-sess")).toMatchObject({
        mood: "coding",
        subtext: "Edit",
      });
    } finally {
      rmSync(disableFile, { force: true });
    }
  });

  it("runs hooks/agy-hook.sh printing {} on offline, disabled, and live PostToolUse", async () => {
    const { rmSync, writeFileSync } = await import("node:fs");
    const disableFile = `/tmp/swarm-faces-agy-dis-${process.pid}-${Date.now()}`;

    // 1. Offline daemon -> still prints {} and exits 0
    const offRes = await runCmd(AGY_HOOK, [], {
      env: { ...process.env, SWARM_FACES_URL: "http://127.0.0.1:1", SWARM_FACES_DISABLE_FILE: disableFile },
      input: JSON.stringify({ hookEventName: "PreInvocation", conversationId: "agy-off" }),
    });
    expect(offRes.status).toBe(0);
    expect(offRes.stdout.trim()).toBe("{}");

    // Start ephemeral server
    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    server = createCompanionServer({ transport, host: "127.0.0.1", port: 0 });
    const { url } = await server.start();

    try {
      // 2. Disabled via sentinel -> prints {} and sends zero requests
      writeFileSync(disableFile, "");
      const disRes = await runCmd(AGY_HOOK, [], {
        env: { ...process.env, SWARM_FACES_URL: url, SWARM_FACES_DISABLE_FILE: disableFile },
        input: JSON.stringify({
          hookEventName: "PostToolUse",
          conversationId: "agy-disabled",
          toolCall: { name: "write_file" },
          cwd: "/Users/dev/mapbox",
        }),
      });
      expect(disRes.status).toBe(0);
      expect(disRes.stdout.trim()).toBe("{}");
      expect(server.store.getBoards().find((b) => b.sessionId === "agy-disabled")).toBeUndefined();

      // 3. Enabled & online -> delivers live PostToolUse (write_file) and logs AGY:PostToolUse
      rmSync(disableFile, { force: true });
      const liveRes = await runCmd(AGY_HOOK, [], {
        env: { ...process.env, SWARM_FACES_URL: url, SWARM_FACES_DISABLE_FILE: disableFile },
        input: JSON.stringify({
          hookEventName: "PostToolUse",
          conversationId: "agy-live-99",
          toolCall: { name: "write_file" },
          cwd: "/Users/dev/mapbox",
        }),
      });
      expect(liveRes.status).toBe(0);
      expect(liveRes.stdout.trim()).toBe("{}");

      const bound = server.store.getBoards().find((b) => b.sessionId === "agy-live-99");
      expect(bound).toMatchObject({
        label: "AGY:mapbox",
        mood: "coding",
        subtext: "write_file",
      });
      expect(server.store.getEvents()[0]).toMatchObject({
        kind: "hook",
        hookEvent: "AGY:PostToolUse",
        label: "AGY:mapbox",
      });
    } finally {
      rmSync(disableFile, { force: true });
    }
  });

  it("runs hooks/codex-hook.sh with empty stdout on offline, disabled, and live PreToolUse apply_patch", async () => {
    const { rmSync, writeFileSync } = await import("node:fs");
    const disableFile = `/tmp/swarm-faces-cdx-dis-${process.pid}-${Date.now()}`;

    // 1. Offline daemon -> empty stdout and exit 0
    const offRes = await runCmd(CODEX_HOOK, [], {
      env: { ...process.env, SWARM_FACES_URL: "http://127.0.0.1:1", SWARM_FACES_DISABLE_FILE: disableFile },
      input: JSON.stringify({ hook_event_name: "SessionStart", session_id: "cdx-off" }),
    });
    expect(offRes.status).toBe(0);
    expect(offRes.stdout).toBe("");

    const transport = new MockSwarmTransport({ heartbeatMs: 60000 });
    server = createCompanionServer({ transport, host: "127.0.0.1", port: 0 });
    const { url } = await server.start();

    try {
      // 2. Disabled via sentinel -> empty stdout, exit 0, zero requests
      writeFileSync(disableFile, "");
      const disRes = await runCmd(CODEX_HOOK, [], {
        env: { ...process.env, SWARM_FACES_URL: url, SWARM_FACES_DISABLE_FILE: disableFile },
        input: JSON.stringify({
          hook_event_name: "PreToolUse",
          tool_name: "apply_patch",
          session_id: "cdx-disabled",
          cwd: "/Users/dev/32Swarm",
        }),
      });
      expect(disRes.status).toBe(0);
      expect(disRes.stdout).toBe("");
      expect(server.store.getBoards().find((b) => b.sessionId === "cdx-disabled")).toBeUndefined();

      // 3. Enabled & online -> delivers live PreToolUse apply_patch -> coding + CDX:PreToolUse
      rmSync(disableFile, { force: true });
      const liveRes = await runCmd(CODEX_HOOK, [], {
        env: { ...process.env, SWARM_FACES_URL: url, SWARM_FACES_DISABLE_FILE: disableFile },
        input: JSON.stringify({
          hook_event_name: "PreToolUse",
          tool_name: "apply_patch",
          session_id: "cdx-live-42",
          cwd: "/Users/dev/32Swarm",
        }),
      });
      expect(liveRes.status).toBe(0);
      expect(liveRes.stdout).toBe("");

      const bound = server.store.getBoards().find((b) => b.sessionId === "cdx-live-42");
      expect(bound).toMatchObject({
        label: "CDX:32Swarm",
        mood: "coding",
        subtext: "apply_patch",
      });
      expect(server.store.getEvents()[0]).toMatchObject({
        kind: "hook",
        hookEvent: "CDX:PreToolUse",
        label: "CDX:32Swarm",
      });
    } finally {
      rmSync(disableFile, { force: true });
    }
  });

  it("generates valid LaunchAgent XML plist via hooks/swarm-daemon print-plist and --help", async () => {
    const helpRes = await runCmd(SWARM_DAEMON, ["--help"]);
    expect(helpRes.status).toBe(0);
    expect(helpRes.stdout).toContain("install");
    expect(helpRes.stdout).toContain("print-plist");

    const plistRes = await runCmd(SWARM_DAEMON, ["print-plist"]);
    expect(plistRes.status).toBe(0);
    expect(plistRes.stdout).toContain("<string>com.revsmoke.32swarm</string>");
    expect(plistRes.stdout).toContain("<key>CONDUCTOR_PORT</key>");
    expect(plistRes.stdout).toContain("<string>auto</string>");
    expect(plistRes.stdout).toContain("<key>PATH</key>");
    expect(plistRes.stdout).toContain("/opt/homebrew/bin");
    expect(plistRes.stdout).not.toContain("<key>ALLOW_LAN</key>");

    const lanRes = await runCmd(SWARM_DAEMON, ["print-plist", "--lan", "--port", "/dev/cu.usbmodem11301"]);
    expect(lanRes.status).toBe(0);
    expect(lanRes.stdout).toContain("<key>ALLOW_LAN</key>");
    expect(lanRes.stdout).toContain("<string>1</string>");
    expect(lanRes.stdout).toContain("<string>/dev/cu.usbmodem11301</string>");

    if (process.platform === "darwin") {
      const lint = await runCmd("/usr/bin/plutil", ["-lint", "-"], { input: lanRes.stdout });
      expect(lint.status).toBe(0);
    }
  });
});
