import type { IncomingMessage, ServerResponse } from "node:http";
import { FLASH_TARGETS, type BoardFlasherService, type FlashTargetEnv } from "./boardFlasher.js";
import { readJsonBody, sendJson } from "./httpUtils.js";
import type { NetworkAdminService } from "./networkAdmin.js";
import { enrichUsbBoards, isLoopbackAdminRequest } from "./networkRoutes.js";
import type { Transport } from "./serialBridge.js";
import type { SwarmStore } from "./store.js";

export interface FlashRouteContext {
  flasher: BoardFlasherService;
  networkAdmin: NetworkAdminService;
  transport: Transport;
  store: SwarmStore;
  getKnownDeviceMacs?: () => { orbMac?: string; cydMac?: string };
  onFlashSucceeded?: (info: { mac: string; env: FlashTargetEnv; port: string }) => void;
  logger?: (line: string) => void;
}

function isJsonContentType(req: IncomingMessage): boolean {
  const ct = req.headers["content-type"];
  return typeof ct === "string" && ct.trim().toLowerCase().startsWith("application/json");
}

export async function handleFlashRoute(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  ctx: FlashRouteContext,
): Promise<boolean> {
  if (!pathname.startsWith("/api/flash/")) {
    return false;
  }

  if (!isLoopbackAdminRequest(req)) {
    sendJson(req, res, 403, { error: "Forbidden: firmware flasher is local loopback only" });
    return true;
  }

  const transportStatus = ctx.transport.status();
  const isMock = transportStatus.mode === "mock";

  if (method === "GET" && pathname === "/api/flash/status") {
    sendJson(req, res, 200, {
      ok: true,
      pioAvailable: ctx.flasher.isPioAvailable(isMock),
      targets: FLASH_TARGETS,
      job: ctx.flasher.getJob(),
    });
    return true;
  }

  if (method === "POST" && pathname === "/api/flash/start") {
    if (!isJsonContentType(req)) {
      sendJson(req, res, 415, { error: "Content-Type must be application/json" });
      return true;
    }
    const body = await readJsonBody(req);
    if (!body) {
      sendJson(req, res, 400, { error: "Invalid JSON body" });
      return true;
    }

    const rawBoards = await ctx.networkAdmin.detectUsbBoards(transportStatus.port, isMock);
    const usbBoards = enrichUsbBoards(
      rawBoards,
      ctx.store.getBoards(),
      ctx.store.getSuperNodes(),
      ctx.getKnownDeviceMacs?.(),
    );

    const result = ctx.flasher.startFlash({
      port: body.port,
      env: body.env,
      usbBoards,
      isMock,
      onFinished: (doneJob) => {
        ctx.logger?.(
          `[32swarm] [flash] ${doneJob.status} ${doneJob.env} -> ${doneJob.displayName}${doneJob.error ? ` (${doneJob.error})` : ""}`,
        );
        ctx.store.recordActivityEvent({
          kind: "agent",
          mac: doneJob.mac || "USB",
          slot: 0,
          label: "Flasher",
          mood: doneJob.status === "succeeded" ? "done" : "error",
          subtext:
            doneJob.status === "succeeded"
              ? `Flashed ${doneJob.env}`
              : doneJob.error.slice(0, 19) || "Flash failed",
        });
        if (doneJob.status === "succeeded" && doneJob.env) {
          ctx.onFlashSucceeded?.({ mac: doneJob.mac, env: doneJob.env, port: doneJob.port });
        }
      },
    });

    if (!result.ok) {
      sendJson(req, res, result.statusCode, { error: result.error });
      return true;
    }

    ctx.logger?.(
      `[32swarm] [flash] started ${result.job.env} -> ${result.job.displayName} (${result.job.port})`,
    );
    sendJson(req, res, 202, { ok: true, job: result.job });
    return true;
  }

  return false;
}
