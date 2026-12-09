import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { SwarmMcpDeps } from "./swarmMcpServer.js";

const AnyObj = z.record(z.unknown());

function okResult(structuredContent: Record<string, unknown>, summary?: string) {
  return {
    content: [{ type: "text" as const, text: summary ?? JSON.stringify(structuredContent, null, 2) }],
    structuredContent,
  };
}

export function registerSwarmQuestionTools(server: McpServer, deps: SwarmMcpDeps): void {
  const { store, transport, questions } = deps;

  // 12. swarm_ask_question
  server.registerTool(
    "swarm_ask_question",
    {
      title: "Ask Interactive Hardware Question",
      description:
        "Sends a Yes/No or multiple-choice (2-4 options) question to physical ESP32-C3 OLEDs, Heltec V4.3 LoRa Super-Nodes, and Mission Control HUD. By default waits for the first physical button press or HUD click and returns the chosen answer.",
      inputSchema: {
        prompt: z.string().min(1).max(80).describe("Short question prompt (<=15 chars shown on OLED)"),
        options: z
          .array(z.string().min(1).max(24))
          .min(2)
          .max(4)
          .optional()
          .describe('2 to 4 answer choices (default ["Yes", "No"])'),
        target: z
          .union([z.string(), z.number()])
          .optional()
          .describe('"all", "super", board slot number, or MAC (default "all")'),
        timeoutMs: z
          .number()
          .int()
          .min(5000)
          .max(300000)
          .optional()
          .describe("Timeout in ms before expiring (5000..300000, default 60000)"),
        waitForAnswer: z
          .boolean()
          .optional()
          .describe("Wait for physical/HUD answer before returning (default true)"),
      },
      outputSchema: {
        ok: z.boolean(),
        question: AnyObj.optional(),
        error: z.string().optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async (args) => {
      try {
        const { question, waitForResolution } = questions.askQuestion(
          {
            prompt: args.prompt,
            ...(args.options !== undefined ? { options: args.options } : {}),
            ...(args.target !== undefined ? { target: args.target } : {}),
            ...(args.timeoutMs !== undefined ? { timeoutMs: args.timeoutMs } : {}),
          },
          store,
          (cmd) => transport.send(cmd),
        );
        const shouldWait = args.waitForAnswer !== false;
        const finalQ = shouldWait ? await waitForResolution : question;
        return okResult({ ok: true, question: finalQ as unknown as Record<string, unknown> });
      } catch (err) {
        return okResult({
          ok: false,
          error: err instanceof Error ? err.message : "Failed to ask question",
        });
      }
    },
  );

  // 13. swarm_get_question_status
  server.registerTool(
    "swarm_get_question_status",
    {
      title: "Get Hardware Question Status",
      description:
        "Returns status/answer for a specific hardware question ID or the currently active and recent hardware questions.",
      inputSchema: {
        id: z.number().int().min(1).optional().describe("Optional question ID"),
      },
      outputSchema: {
        ok: z.boolean(),
        question: AnyObj.optional(),
        activeQuestion: AnyObj.nullable().optional(),
        questions: z.array(AnyObj).optional(),
        error: z.string().optional(),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async (args) => {
      if (args.id !== undefined) {
        const q = questions.getQuestion(args.id);
        if (!q) return okResult({ ok: false, error: `Question #${args.id} not found` });
        return okResult({ ok: true, question: q as unknown as Record<string, unknown> });
      }
      return okResult({
        ok: true,
        activeQuestion: (questions.getActiveQuestion() as unknown as Record<string, unknown>) ?? null,
        questions: questions.listQuestions() as unknown as Array<Record<string, unknown>>,
      });
    },
  );
}
