import { describe, expect, it } from "vitest";
import { translateCodexHookPayload } from "../src/codexHooks.js";

describe("translateCodexHookPayload", () => {
  it("derives CDX:<repo> (<=15 chars) from cwd basename or defaults to CDX:Codex", () => {
    expect(
      translateCodexHookPayload({
        hook_event_name: "SessionStart",
        session_id: "cdx-123",
        cwd: "/Users/dev/32Swarm",
      }),
    ).toEqual({
      agent: "CDX:32Swarm",
      state: "idle",
      subtext: "Ready",
      hookEvent: "SessionStart",
      sessionId: "cdx-123",
      releaseSession: false,
    });

    const longCwd = translateCodexHookPayload({
      hook_event_name: "UserPromptSubmit",
      cwd: "/tmp/super-extremely-long-repository-name/",
    });
    expect(longCwd?.agent.startsWith("CDX:")).toBe(true);
    expect(longCwd?.agent.length).toBeLessThanOrEqual(15);
    expect(longCwd?.state).toBe("thinking");
    expect(longCwd?.subtext).toBe("Thinking...");

    const noCwd = translateCodexHookPayload({
      hook_event_name: "UserPromptSubmit",
    });
    expect(noCwd?.agent).toBe("CDX:Codex");
  });

  it("maps PreToolUse coding vs non-coding tools and PostToolUse", () => {
    for (const tool of [
      "Bash",
      "apply_patch",
      "Edit",
      "Write",
      "MultiEdit",
      "shell",
      "exec_command",
      "write_stdin",
    ]) {
      const res = translateCodexHookPayload({
        hook_event_name: "PreToolUse",
        tool_name: tool,
        session_id: "c1",
      });
      expect(res).toMatchObject({ state: "coding", subtext: tool, sessionId: "c1" });
    }

    expect(
      translateCodexHookPayload({
        hook_event_name: "PreToolUse",
        tool_name: "read_file",
      }),
    ).toMatchObject({ state: "thinking", subtext: "read_file" });

    expect(
      translateCodexHookPayload({
        hook_event_name: "PreToolUse",
      }),
    ).toMatchObject({ state: "thinking", subtext: "Tool" });

    expect(
      translateCodexHookPayload({
        hook_event_name: "PostToolUse",
        tool_name: "apply_patch",
      }),
    ).toMatchObject({ state: "thinking", subtext: "Reviewing" });
  });

  it("maps PermissionRequest, Stop/SubagentStop, Interrupt, SessionEnd, and ignores unknown events", () => {
    expect(
      translateCodexHookPayload({
        hook_event_name: "PermissionRequest",
        tool_name: "shell",
      }),
    ).toMatchObject({ state: "needs_input", subtext: "Allow shell?" });

    expect(
      translateCodexHookPayload({
        hook_event_name: "PermissionRequest",
      }),
    ).toMatchObject({ state: "needs_input", subtext: "Approve?" });

    expect(translateCodexHookPayload({ hook_event_name: "Stop" })).toMatchObject({
      state: "done",
      subtext: "Finished!",
    });

    expect(translateCodexHookPayload({ hook_event_name: "SubagentStop" })).toMatchObject({
      state: "done",
      subtext: "Finished!",
    });

    expect(translateCodexHookPayload({ hook_event_name: "Interrupt" })).toMatchObject({
      state: "idle",
      subtext: "Interrupted",
      releaseSession: false,
    });

    expect(
      translateCodexHookPayload({
        hook_event_name: "SessionEnd",
        session_id: "cdx-end",
      }),
    ).toEqual({
      agent: "CDX:Codex",
      state: "idle",
      subtext: "Ended",
      hookEvent: "SessionEnd",
      sessionId: "cdx-end",
      releaseSession: true,
    });

    expect(translateCodexHookPayload(null)).toBeNull();
    expect(translateCodexHookPayload("bad")).toBeNull();
    expect(translateCodexHookPayload({})).toBeNull();
    expect(translateCodexHookPayload({ hook_event_name: "UnknownEvent" })).toBeNull();
  });
});
