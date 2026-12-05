import { basename } from "node:path";
import {
  MAX_LABEL_LEN,
  MAX_SUBTEXT_LEN,
  sanitizeAscii,
  type SwarmMood,
} from "./protocol.js";

export interface TranslatedClaudeHook {
  agent: string;
  state: SwarmMood;
  subtext: string;
  hookEvent: string;
  sessionId?: string;
  releaseSession: boolean;
}

const CODING_TOOLS = new Set([
  "Edit",
  "Write",
  "MultiEdit",
  "NotebookEdit",
  "Bash",
]);

function deriveAgentName(cwd: unknown): string {
  if (typeof cwd === "string") {
    const trimmed = cwd.trim().replace(/[\\/]+$/, "");
    if (trimmed) {
      const base = sanitizeAscii(basename(trimmed), MAX_LABEL_LEN).trim();
      if (base) return sanitizeAscii(`CC:${base}`, MAX_LABEL_LEN);
    }
  }
  return "CC:Claude";
}

function cleanToolName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return sanitizeAscii(raw.trim(), MAX_SUBTEXT_LEN);
}

export function translateClaudeHookPayload(
  payload: unknown,
): TranslatedClaudeHook | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return null;
  }

  const obj = payload as Record<string, unknown>;
  const eventName =
    typeof obj.hook_event_name === "string" ? obj.hook_event_name.trim() : "";
  if (!eventName) return null;

  const agent = deriveAgentName(obj.cwd);
  const sessionId =
    typeof obj.session_id === "string" && obj.session_id.trim()
      ? obj.session_id.trim().slice(0, 64)
      : undefined;
  const toolName = cleanToolName(obj.tool_name);

  let state: SwarmMood;
  let subtext: string;
  let releaseSession = false;

  switch (eventName) {
    case "SessionStart":
      state = "idle";
      subtext = "Ready";
      break;
    case "UserPromptSubmit":
      state = "thinking";
      subtext = "Thinking...";
      break;
    case "PreToolUse":
      if (toolName && CODING_TOOLS.has(toolName)) {
        state = "coding";
        subtext = toolName;
      } else {
        state = "thinking";
        subtext = toolName || "Tool";
      }
      break;
    case "PostToolUse":
      state = "thinking";
      subtext = "Reviewing";
      break;
    case "PostToolUseFailure":
      state = "error";
      subtext = toolName ? `${toolName} err` : "Tool err";
      break;
    case "PermissionRequest":
      state = "needs_input";
      subtext = toolName ? `Allow ${toolName}?` : "Approve?";
      break;
    case "Notification": {
      const ntype =
        typeof obj.notification_type === "string" ? obj.notification_type.trim() : "";
      state = "needs_input";
      if (ntype === "permission_prompt" || ntype === "elicitation_dialog") {
        subtext = "Needs input";
      } else if (ntype === "idle_prompt") {
        subtext = "Waiting...";
      } else {
        subtext = "Notice";
      }
      break;
    }
    case "Stop":
    case "SubagentStop":
      state = "done";
      subtext = "Finished!";
      break;
    case "SessionEnd":
      state = "idle";
      subtext = "Ended";
      releaseSession = true;
      break;
    default:
      return null;
  }

  return {
    agent,
    state,
    subtext: sanitizeAscii(subtext, MAX_SUBTEXT_LEN),
    hookEvent: eventName,
    ...(sessionId !== undefined ? { sessionId } : {}),
    releaseSession,
  };
}
