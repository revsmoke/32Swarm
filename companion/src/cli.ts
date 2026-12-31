import { execFile } from "node:child_process";
import { NetworkAdminService } from "./networkAdmin.js";
import type { LoraEventRecord } from "./protocol.js";
import { MockSwarmTransport, SerialConductorTransport } from "./serialBridge.js";
import { createCompanionServer } from "./server.js";

const useMock = process.env.MOCK_SWARM === "1" || process.env.MOCK_SWARM === "true";
const allowLan = process.env.ALLOW_LAN === "1" || process.env.ALLOW_LAN === "true";
const host = process.env.HOST ?? (allowLan ? "0.0.0.0" : "127.0.0.1");
const port = Number.parseInt(process.env.PORT ?? "4242", 10) || 4242;
const serialPort = process.env.CONDUCTOR_PORT?.trim() || "auto";
const authToken = process.env.SWARM_AUTH_TOKEN?.trim() || undefined;
const studioDir = process.env.SWARM_STUDIO_DIR?.trim() || undefined;
const repoRoot = process.env.SWARM_REPO_ROOT?.trim() || undefined;
const notifyOnPing = process.env.LORA_NOTIFY !== "0" && process.platform === "darwin";

const networkAdmin = new NetworkAdminService({ envAuthToken: authToken ?? "" });

function notifyMacPing(ev: LoraEventRecord): void {
  if (!notifyOnPing) return;
  const msg = `LoRa PING for ${ev.label} (${ev.rssi} dBm)`;
  execFile(
    "osascript",
    [
      "-e",
      'on run argv\ndisplay notification (item 1 of argv) with title "32Swarm"\nend run',
      "--",
      msg,
    ],
    { timeout: 2000 },
    () => {
      // Non-blocking best-effort notification
    },
  );
}

const knownSuperMacs = new Set<string>();
let excludedMacsFn: () => string[] = () => [];

const transport = useMock
  ? new MockSwarmTransport()
  : new SerialConductorTransport({
      portPath: serialPort,
      baudRate: 115200,
      preferredMac: () =>
        process.env.CONDUCTOR_MAC?.trim() || networkAdmin.getPreferredConductorMac() || undefined,
      fallbackSuperMacs: () => Array.from(knownSuperMacs),
      excludedMacs: () => excludedMacsFn(),
    });

const server = createCompanionServer({
  transport,
  host,
  port,
  allowLan,
  authToken,
  ...(studioDir ? { studioDir } : {}),
  ...(repoRoot ? { repoRoot } : {}),
  networkAdmin,
  logger: console.log,
  onRemotePing: notifyMacPing,
});
excludedMacsFn = () => server.getExcludedConductorMacs();

transport.onMessage((msg) => {
  if (msg.type === "super_seen") knownSuperMacs.add(msg.mac);
});

const { url } = await server.start();
const authLabel = authToken ? ", remote Bearer auth ON" : "";
console.log(
  `[32swarm] Companion HUD running at ${url} (${useMock ? "MOCK 4-board swarm" : `serial ${serialPort}`}${authLabel})`,
);

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n[32swarm] Received ${signal}, shutting down...`);
  await server.close();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
