import { basename } from "node:path";
import {
  MAX_LABEL_LEN,
  MAX_SUBTEXT_LEN,
  sanitizeAscii,
  type SwarmMood,
} from "./protocol.js";

export interface TranslatedAntigravityHook {
  agent: string;
  state: SwarmMood;
  subtext: string;
  hookEvent: string;
  sessionId?: string;
  releaseSession: boolean;
}

const CODING_TOOLS = new Set(["write_file", "edit_file", "run_command"]);

function deriveAgyAgentName(obj: Record<string, unknown>): string {
  const candidates: unknown[] = [obj.cwd];
  if (Array.isArray(obj.workspacePaths) && obj.workspacePaths.length > 0) {
    candidates.push(obj.workspacePaths[0]);
  }
  for (const raw of candidates) {
    if (typeof raw === "string") {
      const trimmed = raw.trim().replace(/[\\/]+$/, "");
      if (trimmed) {
        const base = sanitizeAscii(basename(trimmed), MAX_LABEL_LEN).trim();
        if (base) {
          return sanitizeAscii(`AGY:${base}`, MAX_LABEL_LEN);
        }
      }
    }
  }
  return "Antigravity";
}

function extractToolName(obj: Record<string, unknown>): string {
  const tc = obj.toolCall;
  if (tc && typeof tc === "object" && !Array.isArray(tc)) {
    const name = (tc as Record<string, unknown>).name;
    if (typeof name === "string") {
      return sanitizeAscii(name.trim(), MAX_SUBTEXT_LEN);
    }
  }
  return "";
}

function hasNonEmptyError(obj: Record<string, unknown>): boolean {
  return typeof obj.error === "string" && obj.error.trim().length > 0;
}

export function translateAntigravityHookPayload(
  payload: unknown,
): TranslatedAntigravityHook | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return null;
  }

  const obj = payload as Record<string, unknown>;
  const eventName =
    typeof obj.hookEventName === "string" ? obj.hookEventName.trim() : "";
  if (!eventName) return null;

  const agent = deriveAgyAgentName(obj);
  const sessionId =
    typeof obj.conversationId === "string" && obj.conversationId.trim()
      ? obj.conversationId.trim().slice(0, 64)
      : undefined;
  const toolName = extractToolName(obj);

  let state: SwarmMood;
  let subtext: string;

  switch (eventName) {
    case "SessionStart":
      state = "idle";
      subtext = "Ready";
      break;
    case "PreInvocation":
      state = "thinking";
      subtext = "Thinking...";
      break;
    case "PostToolUse":
      if (hasNonEmptyError(obj)) {
        state = "error";
        subtext = toolName ? `${toolName} err` : "Tool err";
      } else if (toolName === "ask_question") {
        state = "needs_input";
        subtext = "Question";
      } else if (toolName && CODING_TOOLS.has(toolName)) {
        state = "coding";
        subtext = toolName;
      } else {
        state = "thinking";
        subtext = toolName || "Tool";
      }
      break;
    case "Stop": {
      const reason =
        typeof obj.terminationReason === "string"
          ? obj.terminationReason.trim().toUpperCase()
          : "";
      if (reason === "ERROR" || hasNonEmptyError(obj)) {
        state = "error";
        subtext = "Error";
      } else {
        state = "done";
        subtext = "Finished!";
      }
      break;
    }
    default:
      return null;
  }

  return {
    agent,
    state,
    subtext: sanitizeAscii(subtext, MAX_SUBTEXT_LEN),
    hookEvent: eventName,
    ...(sessionId !== undefined ? { sessionId } : {}),
    releaseSession: false,
  };
}
