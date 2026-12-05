import { describe, expect, it } from "vitest";
import { translateAntigravityHookPayload } from "../src/antigravityHooks.js";

describe("translateAntigravityHookPayload", () => {
  it("derives AGY:<basename> agent name (<=15 chars) from cwd or workspacePaths, falling back to Antigravity", () => {
    expect(
      translateAntigravityHookPayload({
        hookEventName: "SessionStart",
        conversationId: "conv-1234",
        cwd: "/Users/dev/mapbox",
      }),
    ).toEqual({
      agent: "AGY:mapbox",
      state: "idle",
      subtext: "Ready",
      hookEvent: "SessionStart",
      sessionId: "conv-1234",
      releaseSession: false,
    });

    const fromWs = translateAntigravityHookPayload({
      hookEventName: "PreInvocation",
      conversationId: "conv-5678",
      workspacePaths: ["/Users/dev/esp32-c3-oled"],
    });
    expect(fromWs).toEqual({
      agent: "AGY:esp32-c3-ol", // max 15 chars
      state: "thinking",
      subtext: "Thinking...",
      hookEvent: "PreInvocation",
      sessionId: "conv-5678",
      releaseSession: false,
    });
    expect(fromWs?.agent.length).toBeLessThanOrEqual(15);

    const fallback = translateAntigravityHookPayload({
      hookEventName: "PreInvocation",
    });
    expect(fallback?.agent).toBe("Antigravity");
  });

  it("maps PostToolUse for errors, ask_question, coding tools, and other tools", () => {
    expect(
      translateAntigravityHookPayload({
        hookEventName: "PostToolUse",
        toolCall: { name: "run_command" },
        error: "exit code 1",
      }),
    ).toMatchObject({ state: "error", subtext: "run_command err" });

    expect(
      translateAntigravityHookPayload({
        hookEventName: "PostToolUse",
        error: "boom",
      }),
    ).toMatchObject({ state: "error", subtext: "Tool err" });

    expect(
      translateAntigravityHookPayload({
        hookEventName: "PostToolUse",
        toolCall: { name: "ask_question" },
      }),
    ).toMatchObject({ state: "needs_input", subtext: "Question" });

    for (const tool of ["write_file", "edit_file", "run_command"]) {
      expect(
        translateAntigravityHookPayload({
          hookEventName: "PostToolUse",
          toolCall: { name: tool },
        }),
      ).toMatchObject({ state: "coding", subtext: tool });
    }

    expect(
      translateAntigravityHookPayload({
        hookEventName: "PostToolUse",
        toolCall: { name: "read_file" },
      }),
    ).toMatchObject({ state: "thinking", subtext: "read_file" });

    expect(
      translateAntigravityHookPayload({
        hookEventName: "PostToolUse",
      }),
    ).toMatchObject({ state: "thinking", subtext: "Tool" });
  });

  it("maps Stop (normal vs ERROR) and ignores unknown or invalid payloads", () => {
    expect(
      translateAntigravityHookPayload({
        hookEventName: "Stop",
        conversationId: "c1",
      }),
    ).toMatchObject({ state: "done", subtext: "Finished!", hookEvent: "Stop" });

    expect(
      translateAntigravityHookPayload({
        hookEventName: "Stop",
        terminationReason: "ERROR",
      }),
    ).toMatchObject({ state: "error", subtext: "Error" });

    expect(
      translateAntigravityHookPayload({
        hookEventName: "Stop",
        error: "network timeout",
      }),
    ).toMatchObject({ state: "error", subtext: "Error" });

    expect(translateAntigravityHookPayload(null)).toBeNull();
    expect(translateAntigravityHookPayload({})).toBeNull();
    expect(translateAntigravityHookPayload({ hookEventName: "UnknownEvent" })).toBeNull();
  });
});
