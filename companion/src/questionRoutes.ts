import type { IncomingMessage, ServerResponse } from "node:http";
import { readJsonBody, sendJson } from "./httpUtils.js";
import type { DaemonCommand } from "./protocol.js";
import type { QuestionManager } from "./questionManager.js";
import type { SwarmStore } from "./store.js";

export interface QuestionRouteContext {
  store: SwarmStore;
  questions: QuestionManager;
  dispatch: (cmd: DaemonCommand) => void;
}

export async function handleQuestionRoute(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  ctx: QuestionRouteContext,
): Promise<boolean> {
  if (method === "GET" && pathname === "/api/questions") {
    sendJson(req, res, 200, {
      questions: ctx.questions.listQuestions(),
      activeQuestion: ctx.questions.getActiveQuestion(),
    });
    return true;
  }

  const getMatch = /^\/api\/questions\/(\d+)$/.exec(pathname);
  if (method === "GET" && getMatch) {
    const id = Number.parseInt(getMatch[1] ?? "0", 10);
    const question = ctx.questions.getQuestion(id);
    if (!question) {
      sendJson(req, res, 404, { error: "Question not found" });
      return true;
    }
    sendJson(req, res, 200, { question });
    return true;
  }

  if (method === "POST" && pathname === "/api/questions") {
    const body = await readJsonBody(req);
    if (!body || typeof body.prompt !== "string" || !body.prompt.trim()) {
      sendJson(req, res, 400, { error: "Required: non-empty 'prompt'" });
      return true;
    }
    if (body.options !== undefined) {
      if (
        !Array.isArray(body.options) ||
        body.options.length < 2 ||
        body.options.length > 4 ||
        !body.options.every((o) => typeof o === "string" && o.trim().length > 0)
      ) {
        sendJson(req, res, 400, { error: "Field 'options' must be 2 to 4 non-empty strings" });
        return true;
      }
    }
    try {
      const { question, waitForResolution } = ctx.questions.askQuestion(
        {
          prompt: body.prompt,
          ...(Array.isArray(body.options) ? { options: body.options as string[] } : {}),
          ...(typeof body.target === "string" || typeof body.target === "number"
            ? { target: body.target }
            : {}),
          ...(typeof body.timeoutMs === "number" ? { timeoutMs: body.timeoutMs } : {}),
        },
        ctx.store,
        ctx.dispatch,
      );
      if (body.wait === true) {
        const resolved = await waitForResolution;
        sendJson(req, res, 200, { ok: true, question: resolved });
        return true;
      }
      sendJson(req, res, 201, { ok: true, question });
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to create question";
      sendJson(req, res, msg.includes("Target") ? 404 : 400, { error: msg });
      return true;
    }
  }

  const answerMatch = /^\/api\/questions\/(\d+)\/answer$/.exec(pathname);
  if (method === "POST" && answerMatch) {
    const id = Number.parseInt(answerMatch[1] ?? "0", 10);
    const existing = ctx.questions.getQuestion(id);
    if (!existing) {
      sendJson(req, res, 404, { error: "Question not found" });
      return true;
    }
    if (existing.status !== "pending") {
      sendJson(req, res, 409, { error: `Question already ${existing.status}`, question: existing });
      return true;
    }
    const body = await readJsonBody(req);
    if (!body) {
      sendJson(req, res, 400, { error: "Invalid JSON body" });
      return true;
    }
    const cancelled = Boolean(body.cancelled);
    const index = typeof body.index === "number" && Number.isFinite(body.index) ? Math.floor(body.index) : 0;
    if (!cancelled && (index < 0 || index >= existing.options.length)) {
      sendJson(req, res, 400, { error: `Option index out of range (0..${existing.options.length - 1})` });
      return true;
    }
    const resolved = ctx.questions.resolveQuestion(
      id,
      { index, cancelled, answeredBy: "Mission Control HUD", via: "hud" },
      ctx.store,
      ctx.dispatch,
    );
    if (!resolved) {
      sendJson(req, res, 409, { error: "Question already resolved" });
      return true;
    }
    sendJson(req, res, 200, { ok: true, question: resolved });
    return true;
  }

  return false;
}
