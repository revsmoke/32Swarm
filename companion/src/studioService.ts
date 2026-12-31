import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { generateOrbStudioHeader } from "./studioCodegen.js";
import { lintStudioScreen } from "./studioLinter.js";
import { createStarterProject, DEVICE_PROFILES } from "./studioProfiles.js";
import {
  STUDIO_DEVICE_IDS,
  type StudioDeviceId,
  type StudioDeviceProfile,
  type StudioLintIssue,
  type StudioProjectDoc,
  type StudioScreen,
} from "./studioTypes.js";
import { sanitizeStudioProject, sanitizeStudioScreen, serializeStudioYaml } from "./studioYaml.js";

export interface StudioServiceOptions {
  studioDir?: string;
  repoRoot: string;
  logger?: (line: string) => void;
}

export interface StudioLintSummary {
  byScreen: Record<string, StudioLintIssue[]>;
  errorCount: number;
  warnCount: number;
}

export class StudioService {
  private readonly studioDir: string;
  private readonly repoRoot: string;
  private readonly logger: ((line: string) => void) | undefined;
  private readonly listeners = new Set<() => void>();
  private nextPreviewRev = 0;
  private activePreviewRev = 0;
  private previewScreen: StudioScreen | null = null;

  constructor(options: StudioServiceOptions) {
    this.studioDir =
      options.studioDir?.trim() ||
      process.env.SWARM_STUDIO_DIR?.trim() ||
      join(homedir(), ".config", "swarm-faces", "studio");
    this.repoRoot = options.repoRoot;
    this.logger = options.logger;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const cb of this.listeners) cb();
  }

  getDevices(): StudioDeviceProfile[] {
    return STUDIO_DEVICE_IDS.map((id) => DEVICE_PROFILES[id]);
  }

  private projectFilePath(deviceId: StudioDeviceId): string {
    return join(this.studioDir, `${deviceId}.json`);
  }

  private writeSecureJson(filePath: string, payload: unknown): void {
    const dir = dirname(filePath);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
    try { chmodSync(dir, 0o700); } catch { /* ignore */ }
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
    try { chmodSync(tmp, 0o600); } catch { /* ignore */ }
    renameSync(tmp, filePath);
  }

  loadProject(deviceId: StudioDeviceId): StudioProjectDoc {
    const filePath = this.projectFilePath(deviceId);
    if (existsSync(filePath)) {
      try {
        const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
        const clean = sanitizeStudioProject(deviceId, parsed);
        if (clean.ok) return clean.project;
      } catch {
        // Fall back to clean starter project if file is corrupted
      }
    }
    return createStarterProject(deviceId);
  }

  lintProject(project: StudioProjectDoc): StudioLintSummary {
    const profile = DEVICE_PROFILES[project.deviceId];
    const byScreen: Record<string, StudioLintIssue[]> = {};
    let errorCount = 0;
    let warnCount = 0;
    for (const s of project.screens) {
      const issues = lintStudioScreen(s, profile);
      byScreen[s.id] = issues;
      for (const i of issues) {
        if (i.severity === "error") errorCount += 1;
        else warnCount += 1;
      }
    }
    return { byScreen, errorCount, warnCount };
  }

  saveProject(
    deviceId: StudioDeviceId,
    raw: unknown,
  ): { ok: true; project: StudioProjectDoc; lint: StudioLintSummary } | { ok: false; error: string } {
    const sanitized = sanitizeStudioProject(deviceId, raw);
    if (!sanitized.ok) return sanitized;
    this.writeSecureJson(this.projectFilePath(deviceId), sanitized.project);
    const lint = this.lintProject(sanitized.project);
    this.emit();
    return { ok: true, project: sanitized.project, lint };
  }

  resetProject(deviceId: StudioDeviceId): { ok: true; project: StudioProjectDoc; lint: StudioLintSummary } {
    const starter = createStarterProject(deviceId);
    this.writeSecureJson(this.projectFilePath(deviceId), starter);
    const lint = this.lintProject(starter);
    this.emit();
    return { ok: true, project: starter, lint };
  }

  exportProject(deviceId: StudioDeviceId, format: "json" | "yaml"): { contentType: string; body: string } {
    const project = this.loadProject(deviceId);
    if (format === "yaml") {
      return { contentType: "text/yaml; charset=utf-8", body: serializeStudioYaml(project) };
    }
    return { contentType: "application/json; charset=utf-8", body: `${JSON.stringify(project, null, 2)}\n` };
  }

  getStudioRev(): number {
    return this.activePreviewRev;
  }

  getPreview(): { rev: number; screen: StudioScreen } | null {
    if (this.activePreviewRev <= 0 || !this.previewScreen) return null;
    return { rev: this.activePreviewRev, screen: structuredClone(this.previewScreen) };
  }

  setOrbPreview(input: { screen?: unknown; screenId?: string }): { ok: true; studioRev: number; screen: StudioScreen } | { ok: false; error: string } {
    let resolved: StudioScreen | null = null;
    if (input.screen !== undefined) {
      resolved = sanitizeStudioScreen(input.screen, 0);
    } else {
      const proj = this.loadProject("orb_amoled_175");
      const found =
        (input.screenId ? proj.screens.find((s) => s.id === input.screenId) : undefined) ??
        proj.screens.find((s) => s.id === proj.activeScreenId) ??
        proj.screens[0];
      resolved = found ? structuredClone(found) : null;
    }
    if (!resolved) return { ok: false, error: "Could not resolve a valid screen for Orb preview" };
    this.nextPreviewRev += 1;
    this.activePreviewRev = this.nextPreviewRev;
    this.previewScreen = resolved;
    this.logger?.(`[32swarm] [studio] live Orb preview rev=${this.activePreviewRev} screen=${resolved.id}`);
    this.emit();
    return { ok: true, studioRev: this.activePreviewRev, screen: structuredClone(resolved) };
  }

  clearOrbPreview(): void {
    if (this.activePreviewRev === 0 && !this.previewScreen) return;
    this.activePreviewRev = 0;
    this.previewScreen = null;
    this.logger?.("[32swarm] [studio] cleared live Orb preview");
    this.emit();
  }

  bakeProject(
    deviceId: StudioDeviceId,
    options: { force?: boolean; reset?: boolean } = {},
  ):
    | { ok: true; path: string; bakedEnabled: boolean; screenCount: number }
    | { ok: false; statusCode: 400; error: string; lint?: StudioLintSummary } {
    if (deviceId !== "orb_amoled_175") {
      return { ok: false, statusCode: 400, error: `Firmware baking is currently supported only for orb_amoled_175` };
    }
    const project = this.loadProject(deviceId);
    if (!options.reset) {
      const lint = this.lintProject(project);
      if (lint.errorCount > 0 && !options.force) {
        return {
          ok: false,
          statusCode: 400,
          error: `Refused to bake: ${lint.errorCount} error-severity lint issue(s). Fix them or pass { force: true }.`,
          lint,
        };
      }
    }
    const header = generateOrbStudioHeader(project, { reset: Boolean(options.reset) });
    const outPath = join(this.repoRoot, "src", "orb", "OrbStudioLayout.h");
    const outDir = dirname(outPath);
    if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });
    writeFileSync(outPath, header, "utf8");
    const bakedEnabled = !options.reset;
    this.logger?.(`[32swarm] [studio] ${bakedEnabled ? "baked" : "reset"} src/orb/OrbStudioLayout.h`);
    return {
      ok: true,
      path: "src/orb/OrbStudioLayout.h",
      bakedEnabled,
      screenCount: bakedEnabled ? project.screens.length : 0,
    };
  }

  getSummary() {
    return {
      studioRev: this.activePreviewRev,
      previewScreenId: this.previewScreen?.id ?? null,
    };
  }
}
