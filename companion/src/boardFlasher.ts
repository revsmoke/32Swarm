import { spawn, type SpawnOptions } from "node:child_process";
import type { EventEmitter } from "node:events";
import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { UsbBoardPort } from "./networkAdmin.js";
import { normalizeMacSerialPath } from "./portDiscovery.js";

export const FLASH_TARGETS = [
  { env: "esp32c3_oled", label: '0.42" ESP32-C3 Swarm Face' },
  { env: "heltec_v4_super", label: "Heltec V4.3 Super-Node" },
  { env: "cyd_28_commander", label: '2.8" CYD Color Touch Commander' },
  { env: "orb_amoled_175", label: '1.75" Round AMOLED Swarm Orb (GPS)' },
] as const;

export type FlashTargetEnv = (typeof FLASH_TARGETS)[number]["env"];
export type FlashJobStatus = "idle" | "running" | "succeeded" | "failed";
export type FlashJobPhase = "idle" | "building" | "connecting" | "writing" | "verifying" | "done" | "error";

export interface FlashJobState {
  id: number;
  status: FlashJobStatus;
  phase: FlashJobPhase;
  progressPct: number;
  port: string;
  mac: string;
  displayName: string;
  env: FlashTargetEnv | "";
  startedMs: number;
  finishedMs: number;
  exitCode: number | null;
  error: string;
  logs: string[];
}

export interface SpawnChildLike extends EventEmitter {
  stdout: EventEmitter | null;
  stderr: EventEmitter | null;
  kill?(signal?: NodeJS.Signals | number): boolean;
}

export type SpawnFn = (command: string, args: readonly string[], options: SpawnOptions) => SpawnChildLike;

export interface BoardFlasherOptions {
  pioBin?: string;
  projectRoot?: string;
  spawnFn?: SpawnFn;
  onFlashSucceeded?: (info: { mac: string; env: FlashTargetEnv; port: string }) => void;
}

export interface StartFlashParams {
  port: unknown;
  env: unknown;
  usbBoards: readonly UsbBoardPort[];
  isMock: boolean;
  onFinished?: (job: FlashJobState) => void;
}

export type StartFlashResult =
  | { ok: true; job: FlashJobState }
  | { ok: false; statusCode: 400 | 404 | 409 | 503; error: string };

const VALID_PORT_RE = /^\/dev\/(cu|tty)\.[A-Za-z0-9._-]+$/;
const ANSI_RE = /\x1B\[[0-9;?]*[ -/]*[@-~]/g;
const WRITING_PCT_RE = /Writing at 0x[0-9a-fA-F]+\.\.\.\s*\((\d+)\s*%\)/;
const ESPTOOL_MAC_RE = /\bMAC:\s*([0-9a-fA-F]{2}(?::[0-9a-fA-F]{2}){5})\b/;
const ERR_LINE_RE = /wrong chip|chip.*mismatch|serial.*busy|resource busy|could not open port|failed to connect|fatal error|\*\*\* \[upload\]|error:/i;
const MAX_LOG_LINES = 45;
const MAX_LINE_LEN = 200;

export function isValidFlashEnv(value: unknown): value is FlashTargetEnv {
  return typeof value === "string" && FLASH_TARGETS.some((t) => t.env === value);
}

export function isValidUsbPortPath(value: unknown): value is string {
  return typeof value === "string" && VALID_PORT_RE.test(value.trim());
}

export function stripAnsi(raw: string): string {
  return raw.replace(ANSI_RE, "");
}

export function parsePioProgressLine(
  rawLine: string,
  currentPhase: FlashJobPhase,
  currentPct: number,
): { phase: FlashJobPhase; progressPct: number; cleanLine: string } {
  const cleanLine = stripAnsi(rawLine).trim().slice(0, MAX_LINE_LEN);
  if (!cleanLine) return { phase: currentPhase, progressPct: currentPct, cleanLine: "" };

  const writeMatch = WRITING_PCT_RE.exec(cleanLine);
  if (writeMatch) {
    const rawPct = Math.max(0, Math.min(100, Number.parseInt(writeMatch[1] ?? "0", 10)));
    const mapped = Math.round(35 + (rawPct / 100) * 57);
    return { phase: "writing", progressPct: Math.max(currentPct, mapped), cleanLine };
  }
  if (/Hash of data verified|Hard resetting/i.test(cleanLine)) {
    return { phase: "verifying", progressPct: Math.max(currentPct, 96), cleanLine };
  }
  if (/Connecting\.|Serial port|Chip is/i.test(cleanLine)) {
    return { phase: "connecting", progressPct: Math.max(currentPct, 30), cleanLine };
  }
  if (/Building|Compiling|Linking/i.test(cleanLine)) {
    return { phase: "building", progressPct: Math.max(currentPct, 15), cleanLine };
  }
  return { phase: currentPhase, progressPct: currentPct, cleanLine };
}

function isExecutable(filePath: string): boolean {
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function summarizeError(logs: readonly string[], exitCode: number | null, fallback?: string): string {
  for (let i = logs.length - 1; i >= 0; i--) {
    const line = logs[i] ?? "";
    if (ERR_LINE_RE.test(line)) return line;
  }
  return fallback || `Flash failed (exit code ${exitCode ?? "unknown"})`;
}

function makeIdleJob(): FlashJobState {
  return {
    id: 0, status: "idle", phase: "idle", progressPct: 0,
    port: "", mac: "", displayName: "", env: "",
    startedMs: 0, finishedMs: 0, exitCode: null, error: "", logs: [],
  };
}

export class BoardFlasherService {
  private readonly explicitPioBin?: string;
  private readonly projectRoot: string;
  private readonly spawnFn: SpawnFn;
  private readonly onFlashSucceeded?: (info: { mac: string; env: FlashTargetEnv; port: string }) => void;
  private job: FlashJobState = makeIdleJob();
  private nextJobId = 0;
  private activeChild: SpawnChildLike | null = null;
  private mockTimers: Array<ReturnType<typeof setTimeout>> = [];

  constructor(options: BoardFlasherOptions = {}) {
    if (options.pioBin !== undefined) this.explicitPioBin = options.pioBin;
    this.projectRoot = options.projectRoot ?? resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
    this.spawnFn = options.spawnFn ?? ((cmd, args, opts) => spawn(cmd, args, opts) as unknown as SpawnChildLike);
    if (options.onFlashSucceeded) this.onFlashSucceeded = options.onFlashSucceeded;
  }

  private resolvePioBin(): string | null {
    if (this.explicitPioBin !== undefined) {
      const trimmed = this.explicitPioBin.trim();
      return trimmed ? trimmed : null;
    }
    const candidates: string[] = [];
    if (process.env.SWARM_PIO_BIN?.trim()) candidates.push(process.env.SWARM_PIO_BIN.trim());
    candidates.push(join(homedir(), ".local", "bin", "pio"), "/opt/homebrew/bin/pio", "/usr/local/bin/pio");
    for (const dir of (process.env.PATH ?? "").split(":")) {
      if (dir.trim()) candidates.push(join(dir.trim(), "pio"));
    }
    return candidates.find(isExecutable) ?? null;
  }

  isPioAvailable(isMock = false): boolean {
    return isMock || this.resolvePioBin() !== null;
  }

  getJob(): FlashJobState {
    return { ...this.job, logs: [...this.job.logs] };
  }

  dispose(): void {
    for (const t of this.mockTimers) clearTimeout(t);
    this.mockTimers = [];
    try { this.activeChild?.kill?.("SIGTERM"); } catch { /* ignore */ }
    this.activeChild = null;
  }

  private pushLog(rawLine: string): void {
    const parsed = parsePioProgressLine(rawLine, this.job.phase, this.job.progressPct);
    if (!parsed.cleanLine) return;
    const macMatch = ESPTOOL_MAC_RE.exec(parsed.cleanLine);
    if (macMatch?.[1] && !this.job.mac) {
      this.job.mac = macMatch[1].toUpperCase();
    }
    this.job.phase = parsed.phase;
    this.job.progressPct = parsed.progressPct;
    this.job.logs.push(parsed.cleanLine);
    if (this.job.logs.length > MAX_LOG_LINES) {
      this.job.logs.splice(0, this.job.logs.length - MAX_LOG_LINES);
    }
  }

  startFlash(params: StartFlashParams): StartFlashResult {
    if (!isValidFlashEnv(params.env)) return { ok: false, statusCode: 400, error: "Invalid firmware target env" };
    if (!isValidUsbPortPath(params.port)) return { ok: false, statusCode: 400, error: "Invalid USB serial port path" };
    if (this.job.status === "running") return { ok: false, statusCode: 409, error: "A firmware flash is already running" };

    const normPort = normalizeMacSerialPath(params.port.trim());
    const board = params.usbBoards.find((b) => normalizeMacSerialPath(b.path) === normPort);
    if (!board) return { ok: false, statusCode: 404, error: "USB board not found among connected Espressif devices" };
    if (board.isConductor && !params.isMock) {
      return {
        ok: false,
        statusCode: 409,
        error: "Cannot flash the active USB Conductor while connected. Switch Primary Conductor or unplug it first.",
      };
    }

    const pioBin = params.isMock ? "mock-pio" : this.resolvePioBin();
    if (!pioBin) {
      return { ok: false, statusCode: 503, error: "PlatformIO CLI (pio) not found. Install pio or set SWARM_PIO_BIN." };
    }

    this.job = {
      id: ++this.nextJobId, status: "running", phase: "building", progressPct: 8,
      port: normPort, mac: board.mac ?? "",
      displayName: board.displayName ?? normPort.replace(/^\/dev\/(?:cu|tty)\./, ""),
      env: params.env, startedMs: Date.now(), finishedMs: 0, exitCode: null, error: "",
      logs: [`Starting ${params.env} flash to ${board.displayName ?? normPort}...`],
    };

    if (params.isMock) {
      this.runMockFlash(params.onFinished);
      return { ok: true, job: this.getJob() };
    }

    const enrichedPath = `${join(homedir(), ".local", "bin")}:/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ""}`;
    const child = this.spawnFn(
      pioBin,
      ["run", "-e", params.env, "-t", "upload", "--upload-port", normPort],
      { cwd: this.projectRoot, shell: false, env: { ...process.env, PATH: enrichedPath } },
    );
    this.activeChild = child;

    let partial = "";
    let finished = false;
    const consume = (chunk: Buffer | string) => {
      partial += typeof chunk === "string" ? chunk : chunk.toString("utf8");
      const parts = partial.split(/\r\n|\n|\r/);
      partial = parts.pop() ?? "";
      for (const line of parts) this.pushLog(line);
    };
    const finalize = (code: number | null, errMsg?: string) => {
      if (finished) return;
      finished = true;
      this.activeChild = null;
      if (partial.trim()) this.pushLog(partial);
      this.job.finishedMs = Date.now();
      this.job.exitCode = code;
      if (code === 0 && !errMsg) {
        this.job.status = "succeeded";
        this.job.phase = "done";
        this.job.progressPct = 100;
        if (this.job.env) {
          this.onFlashSucceeded?.({ mac: this.job.mac, env: this.job.env, port: this.job.port });
        }
      } else {
        this.job.status = "failed";
        this.job.phase = "error";
        this.job.error = summarizeError(this.job.logs, code, errMsg);
      }
      params.onFinished?.(this.getJob());
    };

    child.stdout?.on("data", consume);
    child.stderr?.on("data", consume);
    child.on("error", (err: Error) => finalize(1, err.message));
    child.on("close", (code: number | null) => finalize(code));
    return { ok: true, job: this.getJob() };
  }

  private runMockFlash(onFinished?: (job: FlashJobState) => void): void {
    const steps: Array<[number, string]> = [
      [70, "Building in release mode (mock)"],
      [140, `Connecting to ${this.job.port}... Chip is ESP32-C3 (mock)`],
      [210, "Writing at 0x00010000... (50 %)"],
      [280, "Hash of data verified. Hard resetting via RTS pin..."],
    ];
    for (const [delay, line] of steps) {
      this.mockTimers.push(setTimeout(() => this.pushLog(line), delay));
    }
    this.mockTimers.push(
      setTimeout(() => {
        if (!this.job.mac) {
          const digits = (this.job.port.match(/\d+/g)?.join("") || "01").slice(-2).padStart(2, "0");
          this.job.mac = `AA:BB:CC:DD:F0:${digits}`;
        }
        this.job.status = "succeeded";
        this.job.phase = "done";
        this.job.progressPct = 100;
        this.job.exitCode = 0;
        this.job.finishedMs = Date.now();
        this.mockTimers = [];
        if (this.job.env) {
          this.onFlashSucceeded?.({ mac: this.job.mac, env: this.job.env, port: this.job.port });
        }
        onFinished?.(this.getJob());
      }, 350),
    );
  }
}
