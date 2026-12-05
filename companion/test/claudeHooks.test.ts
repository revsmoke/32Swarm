import { describe, expect, it } from "vitest";
import { translateClaudeHookPayload } from "../src/claudeHooks.js";

describe("translateClaudeHookPayload", () => {
  it("derives short CC:<repo> agent name (<=15 chars) from cwd basename or defaults to CC:Claude", () => {
    expect(
      translateClaudeHookPayload({
        hook_event_name: "SessionStart",
        session_id: "abc-123",
        cwd: "/Users/dev/esp32-c3-oled",
      }),
    ).toEqual({
      agent: "CC:esp32-c3-ole",
      state: "idle",
      subtext: "Ready",
      hookEvent: "SessionStart",
      sessionId: "abc-123",
      releaseSession: false,
    });

    const longCwd = translateClaudeHookPayload({
      hook_event_name: "UserPromptSubmit",
      cwd: "/tmp/super-extremely-long-repository-name/",
    });
    expect(longCwd?.agent.startsWith("CC:")).toBe(true);
    expect(longCwd?.agent.length).toBeLessThanOrEqual(15);
    expect(longCwd?.state).toBe("thinking");
    expect(longCwd?.subtext).toBe("Thinking...");

    const noCwd = translateClaudeHookPayload({
      hook_event_name: "UserPromptSubmit",
    });
    expect(noCwd?.agent).toBe("CC:Claude");
  });

  it("maps PreToolUse coding vs non-coding tools, PostToolUse, and PostToolUseFailure", () => {
    for (const tool of ["Edit", "Write", "MultiEdit", "NotebookEdit", "Bash"]) {
      const res = translateClaudeHookPayload({
        hook_event_name: "PreToolUse",
        tool_name: tool,
        session_id: "s1",
      });
      expect(res).toMatchObject({ state: "coding", subtext: tool, sessionId: "s1" });
    }

    expect(
      translateClaudeHookPayload({
        hook_event_name: "PreToolUse",
        tool_name: "Read",
      }),
    ).toMatchObject({ state: "thinking", subtext: "Read" });

    expect(
      translateClaudeHookPayload({
        hook_event_name: "PreToolUse",
      }),
    ).toMatchObject({ state: "thinking", subtext: "Tool" });

    expect(
      translateClaudeHookPayload({
        hook_event_name: "PostToolUse",
        tool_name: "Bash",
      }),
    ).toMatchObject({ state: "thinking", subtext: "Reviewing" });

    expect(
      translateClaudeHookPayload({
        hook_event_name: "PostToolUseFailure",
        tool_name: "Bash",
      }),
    ).toMatchObject({ state: "error", subtext: "Bash err" });

    expect(
      translateClaudeHookPayload({
        hook_event_name: "PostToolUseFailure",
      }),
    ).toMatchObject({ state: "error", subtext: "Tool err" });
  });

  it("maps PermissionRequest, Notification variants, Stop/SubagentStop, and SessionEnd", () => {
    expect(
      translateClaudeHookPayload({
        hook_event_name: "PermissionRequest",
        tool_name: "Bash",
      }),
    ).toMatchObject({ state: "needs_input", subtext: "Allow Bash?" });

    expect(
      translateClaudeHookPayload({
        hook_event_name: "PermissionRequest",
      }),
    ).toMatchObject({ state: "needs_input", subtext: "Approve?" });

    expect(
      translateClaudeHookPayload({
        hook_event_name: "Notification",
        notification_type: "permission_prompt",
      }),
    ).toMatchObject({ state: "needs_input", subtext: "Needs input" });

    expect(
      translateClaudeHookPayload({
        hook_event_name: "Notification",
        notification_type: "elicitation_dialog",
      }),
    ).toMatchObject({ state: "needs_input", subtext: "Needs input" });

    expect(
      translateClaudeHookPayload({
        hook_event_name: "Notification",
        notification_type: "idle_prompt",
      }),
    ).toMatchObject({ state: "needs_input", subtext: "Waiting..." });

    expect(
      translateClaudeHookPayload({
        hook_event_name: "Notification",
        notification_type: "other",
      }),
    ).toMatchObject({ state: "needs_input", subtext: "Notice" });

    expect(
      translateClaudeHookPayload({ hook_event_name: "Stop" }),
    ).toMatchObject({ state: "done", subtext: "Finished!" });

    expect(
      translateClaudeHookPayload({ hook_event_name: "SubagentStop" }),
    ).toMatchObject({ state: "done", subtext: "Finished!" });

    expect(
      translateClaudeHookPayload({
        hook_event_name: "SessionEnd",
        session_id: "s-end",
      }),
    ).toEqual({
      agent: "CC:Claude",
      state: "idle",
      subtext: "Ended",
      hookEvent: "SessionEnd",
      sessionId: "s-end",
      releaseSession: true,
    });
  });

  it("returns null for unknown events or invalid payloads", () => {
    expect(translateClaudeHookPayload(null)).toBeNull();
    expect(translateClaudeHookPayload("hello")).toBeNull();
    expect(translateClaudeHookPayload({})).toBeNull();
    expect(translateClaudeHookPayload({ hook_event_name: "FutureEvent" })).toBeNull();
  });
});
