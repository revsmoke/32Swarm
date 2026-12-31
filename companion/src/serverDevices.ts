import type { IncomingMessage, ServerResponse } from "node:http";
import type { BoardFlasherService } from "./boardFlasher.js";
import type { CydAgentHarness } from "./cydAgentHarness.js";
import { handleCydRoute } from "./cydRoutes.js";
import type { SwarmDemoController } from "./demo.js";
import { handleFlashRoute } from "./flashRoutes.js";
import type { McpClientManager } from "./mcp/mcpClientManager.js";
import { handleMcpClientRoute } from "./mcp/mcpClientRoutes.js";
import { handleMcpRoute } from "./mcp/mcpRoutes.js";
import type { NetworkAdminService } from "./networkAdmin.js";
import { handleNetworkRoute } from "./networkRoutes.js";
import type { OrbAgentHarness } from "./orbAgentHarness.js";
import { handleOrbRoute } from "./orbRoutes.js";
import type { DaemonCommand, LoraEventRecord } from "./protocol.js";
import type { QuestionManager } from "./questionManager.js";
import { handleQuestionRoute } from "./questionRoutes.js";
import { handleRemoteRoute } from "./remoteRoutes.js";
import { handlePostFlashAutoEnroll, handleRosterRoute } from "./rosterRoutes.js";
import type { Transport } from "./serialBridge.js";
import type { SwarmStore } from "./store.js";
import { handleStudioRoute } from "./studioRoutes.js";
import type { StudioService } from "./studioService.js";
import type { SuperBoardSyncTracker } from "./superBoardSync.js";
import type { SwarmRosterService } from "./swarmRoster.js";
import type { WifiCommandQueue } from "./wifiCommandQueue.js";

export interface DeviceServicesContext {
  store: SwarmStore;
  demo: SwarmDemoController;
  transport: Transport;
  commandTransport: Transport;
  networkAdmin: NetworkAdminService;
  mcpClients: McpClientManager;
  boardFlasher: BoardFlasherService;
  roster: SwarmRosterService;
  questions: QuestionManager;
  cyd: CydAgentHarness;
  orb: OrbAgentHarness;
  studio: StudioService;
  superSync: SuperBoardSyncTracker;
  wifiCommandQueue: WifiCommandQueue;
  postFlashTimers: Set<ReturnType<typeof setTimeout>>;
  repoRoot: string;
  getBoundPort: () => number;
  allowLan: boolean;
  logDir?: string;
  logger?: (line: string) => void;
  onRemotePing?: (ev: LoraEventRecord) => void;
  dispatchCommand: (cmd: DaemonCommand) => void;
  nextTick: () => number;
  broadcastSnapshot: () => void;
}

export function getKnownDeviceMacs(ctx: Pick<DeviceServicesContext, "cyd" | "orb">): {
  orbMac?: string;
  cydMac?: string;
} {
  const orbMac = ctx.orb.getStatus().mac;
  const cydMac = ctx.cyd.getStatus().mac;
  return {
    ...(orbMac ? { orbMac } : {}),
    ...(cydMac ? { cydMac } : {}),
  };
}

export function getExcludedConductorMacs(ctx: Pick<DeviceServicesContext, "cyd" | "orb">): string[] {
  const out: string[] = [];
  const orbMac = ctx.orb.getStatus().mac;
  const cydMac = ctx.cyd.getStatus().mac;
  if (orbMac) out.push(orbMac);
  if (cydMac) out.push(cydMac);
  return out;
}

export function buildServerSnapshot(ctx: DeviceServicesContext) {
  return {
    boards: ctx.store.getBoards(),
    virtualSessions: ctx.store.getVirtualSessions(),
    superNodes: ctx.store.getSuperNodes(),
    removedNodes: ctx.roster.getRemovedNodes(),
    preferredConductorMac: ctx.networkAdmin.getPreferredConductorMac(),
    activeQuestion: ctx.questions.getActiveQuestion(),
    questions: ctx.questions.listQuestions(),
    cyd: ctx.cyd.getStatus(),
    orb: ctx.orb.getStatus(),
    studio: ctx.studio.getSummary(),
    events: ctx.store.getEvents(),
    demoRunning: ctx.demo.isRunning(),
    transport: ctx.transport.status(),
  };
}

export async function dispatchDeviceRoutes(
  method: string,
  pathname: string,
  req: IncomingMessage,
  res: ServerResponse,
  ctx: DeviceServicesContext,
): Promise<boolean> {
  const authToken = ctx.networkAdmin.getActiveAuthToken() || undefined;
  const knownMacs = () => getKnownDeviceMacs(ctx);
  const rosterCtx = {
    store: ctx.store, roster: ctx.roster, questions: ctx.questions,
    superSync: ctx.superSync, dispatch: ctx.dispatchCommand,
    nextTick: ctx.nextTick, ...(ctx.logger ? { logger: ctx.logger } : {}),
  };

  if (
    await handleMcpRoute(method, pathname, req, res, {
      store: ctx.store, demo: ctx.demo, transport: ctx.commandTransport,
      networkAdmin: ctx.networkAdmin, questions: ctx.questions, roster: ctx.roster,
      cyd: ctx.cyd, orb: ctx.orb, studio: ctx.studio, superSync: ctx.superSync, nextTick: ctx.nextTick,
      repoRoot: ctx.repoRoot, port: ctx.getBoundPort(), allowLan: ctx.allowLan,
      ...(ctx.logDir ? { logDir: ctx.logDir } : {}),
      ...(ctx.logger ? { logger: ctx.logger } : {}),
    })
  ) return true;

  if (await handleStudioRoute(method, pathname, req, res, { studio: ctx.studio })) return true;
  if (await handleCydRoute(method, pathname, req, res, { cyd: ctx.cyd, ...(authToken ? { authToken } : {}) })) return true;
  if (await handleOrbRoute(method, pathname, req, res, { orb: ctx.orb, cyd: ctx.cyd, studio: ctx.studio, ...(authToken ? { authToken } : {}) })) return true;
  if (await handleQuestionRoute(method, pathname, req, res, { store: ctx.store, questions: ctx.questions, dispatch: ctx.dispatchCommand })) return true;
  if (await handleRosterRoute(method, pathname, req, res, rosterCtx)) return true;
  if (await handleMcpClientRoute(method, pathname, req, res, { mcpClients: ctx.mcpClients, store: ctx.store, transport: ctx.commandTransport, ...(ctx.logger ? { logger: ctx.logger } : {}) })) return true;
  if (
    await handleFlashRoute(method, pathname, req, res, {
      flasher: ctx.boardFlasher, networkAdmin: ctx.networkAdmin,
      transport: ctx.commandTransport, store: ctx.store,
      getKnownDeviceMacs: knownMacs,
      onFlashSucceeded: (info) => handlePostFlashAutoEnroll(rosterCtx, info, ctx.postFlashTimers),
      ...(ctx.logger ? { logger: ctx.logger } : {}),
    })
  ) return true;
  if (
    await handleNetworkRoute(method, pathname, req, res, {
      networkAdmin: ctx.networkAdmin, transport: ctx.commandTransport,
      store: ctx.store, port: ctx.getBoundPort(), allowLan: ctx.allowLan,
      getKnownDeviceMacs: knownMacs,
      ...(ctx.logger ? { logger: ctx.logger } : {}),
    })
  ) return true;

  return handleRemoteRoute(method, pathname, req, res, {
    store: ctx.store, questions: ctx.questions, roster: ctx.roster,
    ...(authToken ? { authToken } : {}),
    sendCommand: ctx.dispatchCommand,
    ...(ctx.onRemotePing ? { onRemotePing: ctx.onRemotePing } : {}),
    nextTick: ctx.nextTick,
    getPreferredConductorMac: () => ctx.networkAdmin.getPreferredConductorMac(),
    setPreferredConductorMac: (mac) => ctx.networkAdmin.setPreferredConductorMac(mac),
    recheckPreferredNow: () => ctx.transport.recheckPreferredNow?.(),
    onPrimaryChanged: (mac) => {
      ctx.logger?.(`[32swarm] [transport] Primary SUPER-CND set to ${mac}`);
      ctx.broadcastSnapshot();
    },
    isUsbConnectedToPreferred: () => Boolean(ctx.transport.isUsbConnectedToPreferred?.()),
    yieldToWifiConductor: (mac) => ctx.transport.yieldToWifiConductor?.(mac),
    drainWifiCommands: () => ctx.wifiCommandQueue.drain(),
  });
}
