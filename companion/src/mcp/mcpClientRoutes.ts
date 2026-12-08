import type { IncomingMessage, ServerResponse } from "node:http";
import { readJsonBody, sendJson } from "../httpUtils.js";
import { isSwarmMood } from "../protocol.js";
import type { Transport } from "../serialBridge.js";
import type { SwarmStore } from "../store.js";
import { extractConciseMcpText, type McpClientManager } from "./mcpClientManager.js";
import { isLocalMcpRequest } from "./mcpRoutes.js";

export interface McpClientRouteContext {
  mcpClients: McpClientManager;
  store: SwarmStore;
  transport: Transport;
  logger?: (line: string) => void;
}

function isJsonContentType(req: IncomingMessage): boolean {
  const ct = req.headers["content-type"];
  return typeof ct === "string" && ct.trim().toLowerCase().startsWith("application/json");
}

function maybePipeToBoards(
  sendToBoards: unknown,
  result: unknown,
  fallbackTitle: string,
  ctx: McpClientRouteContext,
): boolean {
  if (!sendToBoards || typeof sendToBoards !== "object" || Array.isArray(sendToBoards)) {
    return false;
  }
  const opts = sendToBoards as Record<string, unknown>;
  const text = extractConciseMcpText(result);
  if (!text) return false;
  const target =
    typeof opts.target === "string" || typeof opts.target === "number" ? opts.target : "all";
  const title = typeof opts.title === "string" && opts.title.trim() ? opts.title.trim() : fallbackTitle;
  const mood = isSwarmMood(opts.mood) ? opts.mood : undefined;
  const durationMs = typeof opts.durationMs === "number" ? opts.durationMs : undefined;
  const sent = ctx.store.sendMicroMessage({
    target,
    title,
    text,
    ...(mood ? { mood } : {}),
    ...(durationMs ? { durationMs } : {}),
  });
  if (!sent) return false;
  ctx.transport.send(sent.command);
  return true;
}

export async function handleMcpClientRoute(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  ctx: McpClientRouteContext,
): Promise<boolean> {
  if (pathname !== "/api/mcp-clients" && !pathname.startsWith("/api/mcp-clients/")) {
    return false;
  }

  if (!isLocalMcpRequest(req)) {
    sendJson(req, res, 403, { error: "Forbidden: MCP client admin is strictly localhost-only" });
    return true;
  }

  if (method === "GET" && pathname === "/api/mcp-clients") {
    sendJson(req, res, 200, { ok: true, servers: ctx.mcpClients.listServers() });
    return true;
  }

  if (method === "POST" && !isJsonContentType(req)) {
    sendJson(req, res, 415, { error: "Content-Type must be application/json" });
    return true;
  }

  if (method === "POST" && pathname === "/api/mcp-clients") {
    const body = await readJsonBody(req);
    if (!body || typeof body.name !== "string" || typeof body.transport !== "string") {
      sendJson(req, res, 400, { error: "Required: 'name' and 'transport'" });
      return true;
    }
    try {
      const server = ctx.mcpClients.addServer({
        name: body.name,
        transport: body.transport as "streamable-http" | "stdio",
        ...(typeof body.url === "string" ? { url: body.url } : {}),
        ...(body.headers && typeof body.headers === "object"
          ? { headers: body.headers as Record<string, string> }
          : {}),
        ...(typeof body.command === "string" ? { command: body.command } : {}),
        ...(Array.isArray(body.args) ? { args: body.args as string[] } : {}),
        ...(body.env && typeof body.env === "object"
          ? { env: body.env as Record<string, string> }
          : {}),
      });
      ctx.logger?.(`[swarm-faces] [mcp-client] added ${server.name} (${server.transport})`);
      sendJson(req, res, 201, { ok: true, server });
    } catch (err) {
      sendJson(req, res, 400, { error: err instanceof Error ? err.message : "Invalid MCP server" });
    }
    return true;
  }

  const idDelete = /^\/api\/mcp-clients\/([^/]+)$/.exec(pathname);
  if (method === "DELETE" && idDelete) {
    let id: string;
    try {
      id = decodeURIComponent(idDelete[1] ?? "");
    } catch {
      sendJson(req, res, 400, { error: "Malformed server id" });
      return true;
    }
    const removed = await ctx.mcpClients.removeServer(id);
    if (!removed) {
      sendJson(req, res, 404, { error: "MCP server not found" });
      return true;
    }
    sendJson(req, res, 200, { ok: true, removed: id });
    return true;
  }

  const actionMatch = /^\/api\/mcp-clients\/([^/]+)\/(connect|disconnect|tools\/call|resources\/read)$/.exec(pathname);
  if (method === "POST" && actionMatch) {
    let id: string;
    try {
      id = decodeURIComponent(actionMatch[1] ?? "");
    } catch {
      sendJson(req, res, 400, { error: "Malformed server id" });
      return true;
    }
    const action = actionMatch[2];
    const body = (await readJsonBody(req)) ?? {};

    try {
      if (action === "connect") {
        const server = await ctx.mcpClients.connect(id);
        ctx.logger?.(`[swarm-faces] [mcp-client] connected ${server.name} (${server.tools.length} tools)`);
        sendJson(req, res, 200, { ok: true, server });
        return true;
      }
      if (action === "disconnect") {
        const server = await ctx.mcpClients.disconnect(id);
        if (!server) {
          sendJson(req, res, 404, { error: "MCP server not found" });
          return true;
        }
        sendJson(req, res, 200, { ok: true, server });
        return true;
      }
      if (action === "tools/call") {
        const toolName = typeof body.name === "string" ? body.name.trim() : "";
        if (!toolName) {
          sendJson(req, res, 400, { error: "Required: 'name'" });
          return true;
        }
        const toolArgs =
          body.arguments && typeof body.arguments === "object" && !Array.isArray(body.arguments)
            ? (body.arguments as Record<string, unknown>)
            : {};
        const result = await ctx.mcpClients.callTool(id, toolName, toolArgs);
        const pipedToBoards = maybePipeToBoards(body.sendToBoards, result, toolName.slice(0, 15), ctx);
        sendJson(req, res, 200, { ok: true, result, pipedToBoards });
        return true;
      }
      if (action === "resources/read") {
        const uri = typeof body.uri === "string" ? body.uri.trim() : "";
        if (!uri) {
          sendJson(req, res, 400, { error: "Required: 'uri'" });
          return true;
        }
        const result = await ctx.mcpClients.readResource(id, uri);
        const pipedToBoards = maybePipeToBoards(body.sendToBoards, result, "MCP Res", ctx);
        sendJson(req, res, 200, { ok: true, result, pipedToBoards });
        return true;
      }
    } catch (err) {
      sendJson(req, res, 400, { error: err instanceof Error ? err.message : "MCP client action failed" });
      return true;
    }
  }

  return false;
}
