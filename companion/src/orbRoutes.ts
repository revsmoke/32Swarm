import type { IncomingMessage, ServerResponse } from "node:http";
import { isA2uiTheme, type A2uiSurfaceInput } from "./a2uiCatalog.js";
import { A2UI_PRESET_IDS, isA2uiPresetId } from "./a2uiLibrary.js";
import type { CydAgentHarness, CydChimeKind } from "./cydAgentHarness.js";
import { CYD_AUDIO_SAMPLE_RATE } from "./cydTtsAudio.js";
import { corsHeaders, readJsonBody, sendJson } from "./httpUtils.js";
import { isLoopbackAdminRequest } from "./networkRoutes.js";
import { isOrbView, type OrbAgentHarness } from "./orbAgentHarness.js";
import { isAuthorizedBearer } from "./remoteRoutes.js";
import type { StudioService } from "./studioService.js";

export interface OrbRouteContext {
  orb: OrbAgentHarness;
  cyd?: CydAgentHarness;
  studio?: StudioService;
  authToken?: string;
}

function isJsonContentType(req: IncomingMessage): boolean {
  const ct = req.headers["content-type"];
  return typeof ct === "string" && ct.trim().toLowerCase().startsWith("application/json");
}

function parseBoolParam(raw: string | null): boolean | undefined {
  if (raw === null) return undefined;
  const v = raw.trim().toLowerCase();
  if (v === "1" || v === "true") return true;
  if (v === "0" || v === "false") return false;
  return undefined;
}

function parseIntParam(raw: string | null): number | undefined {
  if (raw === null) return undefined;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : undefined;
}

export async function handleOrbRoute(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  ctx: OrbRouteContext,
): Promise<boolean> {
  if (!pathname.startsWith("/api/orb/")) return false;

  // --- Remote Orb Device Endpoints (Bearer-protected) ---
  if (method === "GET" && pathname === "/api/orb/sync") {
    if (!isAuthorizedBearer(req, ctx.authToken)) {
      sendJson(req, res, 401, { error: "Unauthorized" });
      return true;
    }
    const sp = new URL(req.url ?? "/api/orb/sync", "http://127.0.0.1").searchParams;
    const rssi = parseIntParam(sp.get("rssi"));
    const battPct = parseIntParam(sp.get("battPct"));
    const battMv = parseIntParam(sp.get("battMv"));
    const bright = parseIntParam(sp.get("bright"));
    const boot = parseIntParam(sp.get("boot"));
    const up = parseIntParam(sp.get("up"));
    const heap = parseIntParam(sp.get("heap"));
    const minHeap = parseIntParam(sp.get("minHeap"));
    const psram = parseIntParam(sp.get("psram"));
    const stack = parseIntParam(sp.get("stack"));
    const payload = ctx.orb.buildSyncPayload({
      mac: sp.get("mac") ?? undefined,
      ...(rssi !== undefined ? { rssi } : {}),
      view: sp.get("view") ?? undefined,
      muted: parseBoolParam(sp.get("muted")),
      ...(battPct !== undefined ? { battPct } : {}),
      ...(battMv !== undefined ? { battMv } : {}),
      chg: parseBoolParam(sp.get("chg")),
      usb: parseBoolParam(sp.get("usb")),
      pwrState: sp.get("pwrState") ?? undefined,
      ...(bright !== undefined ? { bright } : {}),
      ...(boot !== undefined ? { boot } : {}),
      rst: sp.get("rst") ?? undefined,
      ...(up !== undefined ? { up } : {}),
      ...(heap !== undefined ? { heap } : {}),
      ...(minHeap !== undefined ? { minHeap } : {}),
      ...(psram !== undefined ? { psram } : {}),
      ...(stack !== undefined ? { stack } : {}),
    });
    sendJson(req, res, 200, payload);
    return true;
  }

  if (method === "GET" && pathname === "/api/orb/studio") {
    if (!isAuthorizedBearer(req, ctx.authToken)) {
      sendJson(req, res, 401, { error: "Unauthorized" });
      return true;
    }
    const preview = ctx.studio?.getPreview() ?? null;
    if (!preview) {
      sendJson(req, res, 404, { error: "No active Studio preview" });
      return true;
    }
    sendJson(req, res, 200, { ok: true, rev: preview.rev, screen: preview.screen });
    return true;
  }

  const audioMatch = /^\/api\/orb\/audio\/(\d+)$/.exec(pathname);
  if (method === "GET" && audioMatch) {
    if (!isAuthorizedBearer(req, ctx.authToken)) {
      sendJson(req, res, 401, { error: "Unauthorized" });
      return true;
    }
    const id = Number.parseInt(audioMatch[1] ?? "0", 10);
    const pcm = ctx.orb.getAudioClip(id);
    if (!pcm) {
      sendJson(req, res, 404, { error: "Audio clip not found" });
      return true;
    }
    res.writeHead(200, {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(pcm.length),
      "X-Sample-Rate": String(CYD_AUDIO_SAMPLE_RATE),
      "Cache-Control": "no-store",
      ...corsHeaders(req),
    });
    res.end(pcm);
    return true;
  }

  if (method === "POST" && pathname === "/api/orb/action") {
    if (!isAuthorizedBearer(req, ctx.authToken) && !isLoopbackAdminRequest(req)) {
      sendJson(req, res, 401, { error: "Unauthorized" });
      return true;
    }
    const body = await readJsonBody(req);
    if (!body || typeof body.actionId !== "string" || !body.actionId.trim()) {
      sendJson(req, res, 400, { error: "Required: non-empty 'actionId'" });
      return true;
    }
    const actionPayload =
      body.payload && typeof body.payload === "object" && !Array.isArray(body.payload)
        ? (body.payload as Record<string, unknown>)
        : typeof body.payload === "string" && body.payload.trim()
          ? { text: body.payload.trim().slice(0, 64) }
          : undefined;
    const result = await ctx.orb.handleAction({
      ...(typeof body.mac === "string" ? { mac: body.mac } : {}),
      surfaceId: typeof body.surfaceId === "string" ? body.surfaceId : "unknown",
      actionId: body.actionId,
      ...(actionPayload ? { payload: actionPayload } : {}),
    });
    sendJson(req, res, 200, result);
    return true;
  }

  // --- Local Admin / HUD Endpoints (Loopback-only) ---
  if (!isLoopbackAdminRequest(req)) {
    sendJson(req, res, 403, { error: "Forbidden: Swarm Orb admin is local loopback only" });
    return true;
  }

  if (method === "GET" && pathname === "/api/orb/status") {
    sendJson(req, res, 200, { ok: true, ...ctx.orb.getStatus() });
    return true;
  }

  if (
    method === "POST" &&
    (pathname === "/api/orb/a2ui" ||
      pathname === "/api/orb/preset" ||
      pathname === "/api/orb/speak" ||
      pathname === "/api/orb/settings")
  ) {
    if (!isJsonContentType(req)) {
      sendJson(req, res, 415, { error: "Content-Type must be application/json" });
      return true;
    }
    const body = await readJsonBody(req);
    if (!body) {
      sendJson(req, res, 400, { error: "Invalid JSON body" });
      return true;
    }
    const targetBoth = body.target === "all";

    if (pathname === "/api/orb/preset") {
      if (!isA2uiPresetId(body.presetId)) {
        sendJson(req, res, 400, { error: `Unknown presetId (expected one of: ${A2UI_PRESET_IDS.join(", ")})` });
        return true;
      }
      const { surface } = ctx.orb.pushPreset(body.presetId);
      if (targetBoth) ctx.cyd?.pushPreset(body.presetId);
      sendJson(req, res, 200, { ok: true, target: targetBoth ? "all" : "orb", surface, status: ctx.orb.getStatus() });
      return true;
    }

    if (pathname === "/api/orb/a2ui") {
      if (body.clear === true || body.clearAll === true) {
        ctx.orb.clearCustomSurface(null, true);
        if (targetBoth) ctx.cyd?.clearCustomSurface(null, true);
        sendJson(req, res, 200, { ok: true, cleared: true, status: ctx.orb.getStatus() });
        return true;
      }
      const surfaceInput = body as unknown as A2uiSurfaceInput & { ttlMs?: number; chime?: CydChimeKind };
      const { surface, waitForAction } = isA2uiPresetId(body.presetId)
        ? ctx.orb.pushPreset(body.presetId)
        : ctx.orb.pushCustomSurface(surfaceInput);
      if (targetBoth && ctx.cyd) {
        if (isA2uiPresetId(body.presetId)) ctx.cyd.pushPreset(body.presetId);
        else ctx.cyd.pushCustomSurface(surfaceInput);
      }
      if (typeof body.speak === "string" && body.speak.trim()) {
        void ctx.orb.speak(body.speak).catch(() => {});
      }
      if (body.waitForAction === true) {
        const action = await waitForAction;
        sendJson(req, res, 200, { ok: true, target: targetBoth ? "all" : "orb", surface, action });
        return true;
      }
      sendJson(req, res, 200, { ok: true, target: targetBoth ? "all" : "orb", surface });
      return true;
    }

    if (pathname === "/api/orb/speak") {
      const chime = typeof body.chime === "string" ? (body.chime as CydChimeKind) : undefined;
      const online = ctx.orb.getStatus().online;
      if (typeof body.text === "string" && body.text.trim()) {
        const resSpeak = await ctx.orb.speak(body.text, chime);
        sendJson(req, res, 200, { ok: true, online, ...resSpeak });
        return true;
      }
      if (chime && chime !== "none") {
        ctx.orb.triggerChime(chime);
        sendJson(req, res, 200, { ok: true, online, chime, status: ctx.orb.getStatus() });
        return true;
      }
      const resSpeak = await ctx.orb.speak(undefined, "chime");
      sendJson(req, res, 200, { ok: true, online, ...resSpeak });
      return true;
    }

    ctx.orb.updateSettings({
      ...(typeof body.voiceEnabled === "boolean" ? { voiceEnabled: body.voiceEnabled } : {}),
      ...(typeof body.chimesEnabled === "boolean" ? { chimesEnabled: body.chimesEnabled } : {}),
      ...(typeof body.muted === "boolean" ? { muted: body.muted } : {}),
      ...(isOrbView(body.view) ? { view: body.view } : {}),
      ...(typeof body.brightness === "number" ? { brightness: body.brightness } : {}),
      ...(typeof body.speakerGain === "number" ? { speakerGain: body.speakerGain } : {}),
      ...(isA2uiTheme(body.theme) ? { theme: body.theme } : {}),
    });
    sendJson(req, res, 200, { ok: true, status: ctx.orb.getStatus() });
    return true;
  }

  return false;
}
