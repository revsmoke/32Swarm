import type { IncomingMessage, ServerResponse } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { sendJson } from "../httpUtils.js";
import { isLoopbackAdminRequest } from "../networkRoutes.js";
import { createSwarmMcpServer, type SwarmMcpDeps } from "./swarmMcpServer.js";

const LOCALHOST_HOST_RE = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

export function isLocalMcpRequest(req: IncomingMessage): boolean {
  if (!isLoopbackAdminRequest(req)) return false;
  const hostHeader = req.headers.host;
  if (typeof hostHeader !== "string" || !LOCALHOST_HOST_RE.test(hostHeader.trim())) {
    return false;
  }
  return true;
}

export async function handleMcpRoute(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  deps: SwarmMcpDeps,
): Promise<boolean> {
  if (pathname !== "/mcp") return false;

  if (!isLocalMcpRequest(req)) {
    sendJson(req, res, 403, { error: "Forbidden: MCP endpoint is strictly localhost-only" });
    return true;
  }

  if (method !== "POST" && method !== "GET" && method !== "DELETE") {
    sendJson(req, res, 405, { error: "Method not allowed" });
    return true;
  }

  const mcpServer = createSwarmMcpServer(deps);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
  });

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    void transport.close().catch(() => {});
    void mcpServer.close().catch(() => {});
  };
  res.on("close", cleanup);

  try {
    await mcpServer.connect(transport);
    await transport.handleRequest(req, res);
  } catch (err) {
    cleanup();
    if (!res.headersSent) {
      sendJson(req, res, 500, {
        jsonrpc: "2.0",
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : "Internal MCP server error",
        },
        id: null,
      });
    }
  }
  return true;
}
