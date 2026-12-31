import type { IncomingMessage, ServerResponse } from "node:http";
import { corsHeaders, readJsonBody, sendJson } from "./httpUtils.js";
import { isLoopbackAdminRequest } from "./networkRoutes.js";
import type { StudioService } from "./studioService.js";
import { isStudioDeviceId } from "./studioTypes.js";

export interface StudioRouteContext {
  studio: StudioService;
}

function isJsonContentType(req: IncomingMessage): boolean {
  const ct = req.headers["content-type"];
  return typeof ct === "string" && ct.trim().toLowerCase().startsWith("application/json");
}

export async function handleStudioRoute(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  ctx: StudioRouteContext,
): Promise<boolean> {
  if (!pathname.startsWith("/api/studio/")) return false;

  if (!isLoopbackAdminRequest(req)) {
    sendJson(req, res, 403, { error: "Forbidden: 32Swarm Face Studio is local loopback only" });
    return true;
  }

  if (method === "GET" && pathname === "/api/studio/devices") {
    sendJson(req, res, 200, { ok: true, devices: ctx.studio.getDevices() });
    return true;
  }

  if (method === "POST" && pathname === "/api/studio/preview/orb") {
    if (!isJsonContentType(req)) {
      sendJson(req, res, 415, { error: "Content-Type must be application/json" });
      return true;
    }
    const body = await readJsonBody(req);
    if (!body) {
      sendJson(req, res, 400, { error: "Invalid JSON body" });
      return true;
    }
    if (body.clear === true) {
      ctx.studio.clearOrbPreview();
      sendJson(req, res, 200, { ok: true, cleared: true, studioRev: 0 });
      return true;
    }
    const result = ctx.studio.setOrbPreview({
      ...(body.screen !== undefined ? { screen: body.screen } : {}),
      ...(typeof body.screenId === "string" ? { screenId: body.screenId } : {}),
    });
    if (!result.ok) {
      sendJson(req, res, 400, { error: result.error });
      return true;
    }
    sendJson(req, res, 200, result);
    return true;
  }

  const bakeMatch = /^\/api\/studio\/bake\/([^/]+)$/.exec(pathname);
  if (method === "POST" && bakeMatch) {
    if (!isJsonContentType(req)) {
      sendJson(req, res, 415, { error: "Content-Type must be application/json" });
      return true;
    }
    const deviceId = bakeMatch[1] ?? "";
    if (!isStudioDeviceId(deviceId)) {
      sendJson(req, res, 400, { error: `Unknown studio deviceId "${deviceId}"` });
      return true;
    }
    const body = await readJsonBody(req);
    if (!body) {
      sendJson(req, res, 400, { error: "Invalid JSON body" });
      return true;
    }
    const result = ctx.studio.bakeProject(deviceId, {
      force: body.force === true,
      reset: body.reset === true,
    });
    if (!result.ok) {
      sendJson(req, res, result.statusCode, { error: result.error, ...(result.lint ? { lint: result.lint } : {}) });
      return true;
    }
    sendJson(req, res, 200, result);
    return true;
  }

  const exportMatch = /^\/api\/studio\/project\/([^/]+)\/export$/.exec(pathname);
  if (method === "GET" && exportMatch) {
    const deviceId = exportMatch[1] ?? "";
    if (!isStudioDeviceId(deviceId)) {
      sendJson(req, res, 400, { error: `Unknown studio deviceId "${deviceId}"` });
      return true;
    }
    const sp = new URL(req.url ?? pathname, "http://127.0.0.1").searchParams;
    const fmt = (sp.get("format") ?? "json").toLowerCase() === "yaml" ? "yaml" : "json";
    const exported = ctx.studio.exportProject(deviceId, fmt);
    res.writeHead(200, {
      "Content-Type": exported.contentType,
      "Content-Disposition": `attachment; filename="32swarm-${deviceId}.${fmt}"`,
      "Cache-Control": "no-store",
      ...corsHeaders(req),
    });
    res.end(exported.body);
    return true;
  }

  const resetMatch = /^\/api\/studio\/project\/([^/]+)\/reset$/.exec(pathname);
  if (method === "POST" && resetMatch) {
    if (!isJsonContentType(req)) {
      sendJson(req, res, 415, { error: "Content-Type must be application/json" });
      return true;
    }
    const deviceId = resetMatch[1] ?? "";
    if (!isStudioDeviceId(deviceId)) {
      sendJson(req, res, 400, { error: `Unknown studio deviceId "${deviceId}"` });
      return true;
    }
    sendJson(req, res, 200, ctx.studio.resetProject(deviceId));
    return true;
  }

  const projMatch = /^\/api\/studio\/project\/([^/]+)$/.exec(pathname);
  if (projMatch) {
    const deviceId = projMatch[1] ?? "";
    if (!isStudioDeviceId(deviceId)) {
      sendJson(req, res, 400, { error: `Unknown studio deviceId "${deviceId}"` });
      return true;
    }
    if (method === "GET") {
      const project = ctx.studio.loadProject(deviceId);
      sendJson(req, res, 200, {
        ok: true,
        project,
        lint: ctx.studio.lintProject(project),
        preview: ctx.studio.getSummary(),
      });
      return true;
    }
    if (method === "PUT") {
      if (!isJsonContentType(req)) {
        sendJson(req, res, 415, { error: "Content-Type must be application/json" });
        return true;
      }
      const body = await readJsonBody(req);
      if (!body) {
        sendJson(req, res, 400, { error: "Invalid JSON body" });
        return true;
      }
      const saved = ctx.studio.saveProject(deviceId, body);
      if (!saved.ok) {
        sendJson(req, res, 400, { error: saved.error });
        return true;
      }
      sendJson(req, res, 200, saved);
      return true;
    }
  }

  return false;
}
