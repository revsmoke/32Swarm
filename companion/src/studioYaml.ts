import { sanitizeAscii } from "./protocol.js";
import { createStarterProject } from "./studioProfiles.js";
import {
  isStudioAccent,
  isStudioBinding,
  isStudioElementKind,
  isStudioMood,
  isStudioStyle,
  isStudioTheme,
  MAX_STUDIO_ELEMENTS,
  MAX_STUDIO_SCREENS,
  type StudioDeviceId,
  type StudioElement,
  type StudioMood,
  type StudioProjectDoc,
  type StudioScreen,
} from "./studioTypes.js";

function sanitizeSlug(raw: unknown, maxLen: number, fallback: string): string {
  const s = typeof raw === "string" ? raw.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") : "";
  return (s || fallback).slice(0, maxLen);
}

function sanitizeLabel(raw: unknown, maxLen: number): string | undefined {
  if (typeof raw !== "string") return undefined;
  const clean = sanitizeAscii(raw.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim(), maxLen);
  return clean || undefined;
}

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const n = typeof raw === "number" ? raw : Number(raw);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
}

export function sanitizeStudioElement(raw: unknown, idx: number): StudioElement | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (!isStudioElementKind(obj.kind)) return null;

  const id = sanitizeSlug(obj.id, 19, `el_${idx + 1}`);
  const x = clampInt(obj.x, -512, 1024, 0);
  const y = clampInt(obj.y, -512, 1024, 0);
  const w = clampInt(obj.w, 4, 1024, 60);
  const h = clampInt(obj.h, 4, 1024, 40);

  const label = sanitizeLabel(obj.label, 23);
  const sublabel = sanitizeLabel(obj.sublabel, 23);
  const actionId = sanitizeLabel(obj.actionId, 23);
  const textSize = obj.textSize === 1 || obj.textSize === 2 || obj.textSize === 3 ? obj.textSize : undefined;
  const radius = obj.radius !== undefined ? clampInt(obj.radius, 0, 512, 0) : undefined;
  const startDeg = obj.startDeg !== undefined ? clampInt(obj.startDeg, -360, 720, 0) : undefined;
  const endDeg = obj.endDeg !== undefined ? clampInt(obj.endDeg, -360, 720, 360) : undefined;
  const thickness = obj.thickness !== undefined ? clampInt(obj.thickness, 1, 32, 6) : undefined;
  const step = obj.step !== undefined ? clampInt(obj.step, 1, 50, 15) : undefined;
  const moods = Array.isArray(obj.visibleInMoods)
    ? Array.from(new Set(obj.visibleInMoods.filter((m): m is StudioMood => isStudioMood(m))))
    : undefined;

  return {
    id,
    kind: obj.kind,
    x,
    y,
    w,
    h,
    ...(label ? { label } : {}),
    ...(sublabel ? { sublabel } : {}),
    ...(actionId ? { actionId } : {}),
    ...(isStudioStyle(obj.style) ? { style: obj.style } : {}),
    ...(isStudioAccent(obj.accent) ? { accent: obj.accent } : {}),
    ...(textSize ? { textSize } : {}),
    ...(radius !== undefined ? { radius } : {}),
    ...(startDeg !== undefined ? { startDeg } : {}),
    ...(endDeg !== undefined ? { endDeg } : {}),
    ...(thickness !== undefined ? { thickness } : {}),
    ...(step !== undefined ? { step } : {}),
    ...(isStudioBinding(obj.binding) ? { binding: obj.binding } : {}),
    ...(typeof obj.interactive === "boolean" ? { interactive: obj.interactive } : {}),
    ...(moods && moods.length > 0 ? { visibleInMoods: moods } : {}),
  };
}

export function sanitizeStudioScreen(raw: unknown, idx = 0): StudioScreen | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = sanitizeSlug(obj.id, 15, `screen_${idx + 1}`);
  const name = sanitizeLabel(obj.name, 23) ?? `Screen ${idx + 1}`;
  const rawEls = Array.isArray(obj.elements) ? obj.elements : [];
  const seenIds = new Set<string>();
  const elements: StudioElement[] = [];

  for (let i = 0; i < rawEls.length && elements.length < MAX_STUDIO_ELEMENTS + 8; i += 1) {
    const el = sanitizeStudioElement(rawEls[i], i);
    if (!el) continue;
    let uniqueId = el.id;
    let suffix = 2;
    while (seenIds.has(uniqueId)) {
      uniqueId = `${el.id.slice(0, 16)}_${suffix++}`;
    }
    seenIds.add(uniqueId);
    elements.push({ ...el, id: uniqueId });
  }

  return {
    id,
    name,
    ...(typeof obj.builtIn === "boolean" ? { builtIn: obj.builtIn } : {}),
    ...(typeof obj.swipeNav === "boolean" ? { swipeNav: obj.swipeNav } : {}),
    ...(obj.bg === "black" || obj.bg === "theme" ? { bg: obj.bg } : {}),
    elements,
  };
}

export function sanitizeStudioProject(
  deviceId: StudioDeviceId,
  raw: unknown,
  nowMs = Date.now(),
): { ok: true; project: StudioProjectDoc } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Project body must be a JSON object" };
  }
  const obj = raw as Record<string, unknown>;
  const starter = createStarterProject(deviceId, nowMs);
  const rawScreens = Array.isArray(obj.screens) ? obj.screens : [];
  const screens: StudioScreen[] = [];
  const seenScreens = new Set<string>();

  for (let i = 0; i < rawScreens.length && screens.length < MAX_STUDIO_SCREENS; i += 1) {
    const s = sanitizeStudioScreen(rawScreens[i], i);
    if (!s) continue;
    let uid = s.id;
    let suffix = 2;
    while (seenScreens.has(uid)) uid = `${s.id.slice(0, 12)}_${suffix++}`;
    seenScreens.add(uid);
    screens.push({ ...s, id: uid });
  }

  if (screens.length === 0) {
    return { ok: false, error: "Project must contain at least one valid screen" };
  }

  const activeScreenId =
    typeof obj.activeScreenId === "string" && screens.some((s) => s.id === obj.activeScreenId)
      ? obj.activeScreenId
      : screens[0]!.id;

  return {
    ok: true,
    project: {
      schemaVersion: 1,
      deviceId,
      name: sanitizeLabel(obj.name, 48) ?? starter.name,
      updatedMs: nowMs,
      activeScreenId,
      previewMood: isStudioMood(obj.previewMood) ? obj.previewMood : "idle",
      previewTheme: isStudioTheme(obj.previewTheme) ? obj.previewTheme : "console",
      previewPower: obj.previewPower === "dim_watch" ? "dim_watch" : "active",
      screens,
    },
  };
}

function yamlScalar(val: string | number | boolean): string {
  if (typeof val === "number" || typeof val === "boolean") return String(val);
  if (/^[A-Za-z0-9_./:-]+$/.test(val) && !/^(true|false|null|yes|no|~)$/i.test(val)) {
    return val;
  }
  return JSON.stringify(val);
}

function serializeYamlValue(val: unknown, indent: number): string[] {
  const pad = " ".repeat(indent);
  if (val === null || val === undefined) return [`${pad}null`];
  if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") {
    return [`${pad}${yamlScalar(val)}`];
  }
  if (Array.isArray(val)) {
    if (val.length === 0) return [`${pad}[]`];
    const lines: string[] = [];
    for (const item of val) {
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const entries = Object.entries(item as Record<string, unknown>).filter(([, v]) => v !== undefined);
        if (entries.length === 0) { lines.push(`${pad}- {}`); continue; }
        entries.forEach(([k, v], idx) => {
          const prefix = idx === 0 ? `${pad}- ` : `${pad}  `;
          if (v !== null && typeof v === "object") {
            lines.push(`${prefix}${k}:`);
            lines.push(...serializeYamlValue(v, indent + 4));
          } else {
            lines.push(`${prefix}${k}: ${yamlScalar(v as string | number | boolean)}`);
          }
        });
      } else {
        lines.push(`${pad}- ${yamlScalar(item as string | number | boolean)}`);
      }
    }
    return lines;
  }
  const lines: string[] = [];
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    if (v === undefined) continue;
    if (v !== null && typeof v === "object") {
      if (Array.isArray(v) && v.length === 0) lines.push(`${pad}${k}: []`);
      else {
        lines.push(`${pad}${k}:`);
        lines.push(...serializeYamlValue(v, indent + 2));
      }
    } else {
      lines.push(`${pad}${k}: ${yamlScalar(v as string | number | boolean)}`);
    }
  }
  return lines;
}

export function serializeStudioYaml(project: StudioProjectDoc): string {
  return `${serializeYamlValue(project, 0).join("\n")}\n`;
}
