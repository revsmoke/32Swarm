import type { IncomingMessage, ServerResponse } from "node:http";
import { isA2uiTheme, type A2uiSurfaceInput } from "./a2uiCatalog.js";
import { A2UI_PRESET_IDS, A2UI_WIDGET_CATALOG, isA2uiPresetId } from "./a2uiLibrary.js";
import type { CydAgentHarness, CydChimeKind } from "./cydAgentHarness.js";
import { CYD_AUDIO_SAMPLE_RATE } from "./cydTtsAudio.js";
import { corsHeaders, readJsonBody, sendJson } from "./httpUtils.js";
import { isLoopbackAdminRequest } from "./networkRoutes.js";
import { isAuthorizedBearer } from "./remoteRoutes.js";

export interface CydRouteContext {
  cyd: CydAgentHarness;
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

export async function handleCydRoute(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  ctx: CydRouteContext,
): Promise<boolean> {
  if (!pathname.startsWith("/api/cyd/")) return false;

  // --- Remote CYD Device Endpoints (Bearer-protected) ---
  if (method === "GET" && pathname === "/api/cyd/sync") {
    if (!isAuthorizedBearer(req, ctx.authToken)) {
      sendJson(req, res, 401, { error: "Unauthorized" });
      return true;
    }
    const sp = new URL(req.url ?? "/api/cyd/sync", "http://127.0.0.1").searchParams;
    const rssi = parseIntParam(sp.get("rssi"));
    const boot = parseIntParam(sp.get("boot"));
    const up = parseIntParam(sp.get("up"));
    const heap = parseIntParam(sp.get("heap"));
    const minHeap = parseIntParam(sp.get("minHeap"));
    const stack = parseIntParam(sp.get("stack"));
    const rst = sp.get("rst") ?? undefined;
    const payload = ctx.cyd.buildSyncPayload({
      mac: sp.get("mac") ?? undefined,
      ...(rssi !== undefined ? { rssi } : {}),
      view: sp.get("view") ?? undefined,
      muted: parseBoolParam(sp.get("muted")),
      ...(boot !== undefined ? { boot } : {}),
      ...(rst !== undefined ? { rst } : {}),
      ...(up !== undefined ? { up } : {}),
      ...(heap !== undefined ? { heap } : {}),
      ...(minHeap !== undefined ? { minHeap } : {}),
      ...(stack !== undefined ? { stack } : {}),
    });
    sendJson(req, res, 200, payload);
    return true;
  }

  const audioMatch = /^\/api\/cyd\/audio\/(\d+)$/.exec(pathname);
  if (method === "GET" && audioMatch) {
    if (!isAuthorizedBearer(req, ctx.authToken)) {
      sendJson(req, res, 401, { error: "Unauthorized" });
      return true;
    }
    const id = Number.parseInt(audioMatch[1] ?? "0", 10);
    const pcm = ctx.cyd.getAudioClip(id);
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

  if (method === "POST" && pathname === "/api/cyd/action") {
    // Allow either valid Bearer token OR local loopback HUD clicks!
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
    const result = await ctx.cyd.handleAction({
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
    sendJson(req, res, 403, { error: "Forbidden: CYD commander admin is local loopback only" });
    return true;
  }

  if (method === "GET" && pathname === "/api/cyd/status") {
    sendJson(req, res, 200, { ok: true, ...ctx.cyd.getStatus() });
    return true;
  }

  if (method === "GET" && pathname === "/api/cyd/catalog") {
    sendJson(req, res, 200, { ok: true, catalog: A2UI_WIDGET_CATALOG, presets: [...A2UI_PRESET_IDS] });
    return true;
  }

  if (method === "POST" && pathname === "/api/cyd/calibrate") {
    const calibrateSeq = ctx.cyd.requestTouchCalibration();
    sendJson(req, res, 200, { ok: true, calibrateSeq, online: ctx.cyd.getStatus().online });
    return true;
  }

  if (
    method === "POST" &&
    (pathname === "/api/cyd/a2ui" ||
      pathname === "/api/cyd/preset" ||
      pathname === "/api/cyd/speak" ||
      pathname === "/api/cyd/settings")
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

    if (pathname === "/api/cyd/preset") {
      if (!isA2uiPresetId(body.presetId)) {
        sendJson(req, res, 400, { error: `Unknown presetId (expected one of: ${A2UI_PRESET_IDS.join(", ")})` });
        return true;
      }
      const { surface } = ctx.cyd.pushPreset(body.presetId);
      sendJson(req, res, 200, { ok: true, surface, status: ctx.cyd.getStatus() });
      return true;
    }

    if (pathname === "/api/cyd/a2ui") {
      if (body.clear === true || body.clearAll === true) {
        ctx.cyd.clearCustomSurface(null, true);
        sendJson(req, res, 200, { ok: true, cleared: true, status: ctx.cyd.getStatus() });
        return true;
      }
      const { surface, waitForAction } = isA2uiPresetId(body.presetId)
        ? ctx.cyd.pushPreset(body.presetId)
        : ctx.cyd.pushCustomSurface(
            body as unknown as A2uiSurfaceInput & { ttlMs?: number; chime?: CydChimeKind },
          );
      if (typeof body.speak === "string" && body.speak.trim()) {
        void ctx.cyd.speak(body.speak).catch(() => {});
      }
      if (body.waitForAction === true) {
        const action = await waitForAction;
        sendJson(req, res, 200, { ok: true, surface, action });
        return true;
      }
      sendJson(req, res, 200, { ok: true, surface });
      return true;
    }

    if (pathname === "/api/cyd/speak") {
      const chime = typeof body.chime === "string" ? (body.chime as CydChimeKind) : undefined;
      const online = ctx.cyd.getStatus().online;
      if (typeof body.text === "string" && body.text.trim()) {
        const resSpeak = await ctx.cyd.speak(body.text, chime);
        sendJson(req, res, 200, { ok: true, online, ...resSpeak });
        return true;
      }
      if (chime && chime !== "none") {
        ctx.cyd.triggerChime(chime);
        sendJson(req, res, 200, { ok: true, online, chime, status: ctx.cyd.getStatus() });
        return true;
      }
      const resSpeak = await ctx.cyd.speak(undefined, "chime");
      sendJson(req, res, 200, { ok: true, online, ...resSpeak });
      return true;
    }

    ctx.cyd.updateSettings({
      ...(typeof body.voiceEnabled === "boolean" ? { voiceEnabled: body.voiceEnabled } : {}),
      ...(typeof body.chimesEnabled === "boolean" ? { chimesEnabled: body.chimesEnabled } : {}),
      ...(typeof body.muted === "boolean" ? { muted: body.muted } : {}),
      ...(body.view === "face" || body.view === "overview" || body.view === "feed" || body.view === "widgets"
        ? { view: body.view }
        : {}),
      ...(typeof body.speakerGain === "number" ? { speakerGain: body.speakerGain } : {}),
      ...(isA2uiTheme(body.theme) ? { theme: body.theme } : {}),
    });
    sendJson(req, res, 200, { ok: true, status: ctx.cyd.getStatus() });
    return true;
  }

  return false;
}
