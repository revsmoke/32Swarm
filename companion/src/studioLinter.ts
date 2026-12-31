import {
  MAX_STUDIO_ELEMENTS,
  type StudioDeviceProfile,
  type StudioElement,
  type StudioLintIssue,
  type StudioScreen,
} from "./studioTypes.js";

const DIRECT_TOUCH_KINDS = new Set(["pill_button", "stepper", "toggle", "slider"]);
const CIRCULAR_BOUND_KINDS = new Set(["arc", "orbital_ring", "radar"]);
const SKIP_TEXT_CLIP_KINDS = new Set(["arc", "orbital_ring", "dots", "face", "radar"]);
const MIN_HITBOX_GAP_PX = 4;

function isDirectTouchControl(el: StudioElement): boolean {
  if (el.interactive === false) return false;
  return DIRECT_TOUCH_KINDS.has(el.kind) || el.interactive === true && !CIRCULAR_BOUND_KINDS.has(el.kind);
}

function maxCornerDistFromCenter(el: StudioElement, cx: number, cy: number): number {
  if (CIRCULAR_BOUND_KINDS.has(el.kind)) {
    const ecx = el.x + el.w / 2;
    const ecy = el.y + el.h / 2;
    const er = Math.max(el.radius ?? 0, Math.min(el.w, el.h) / 2);
    return Math.hypot(ecx - cx, ecy - cy) + er;
  }
  const cr = Math.max(0, Math.min(el.radius ?? 0, el.w / 2, el.h / 2));
  const inset = cr * (1 - Math.SQRT1_2);
  const corners: Array<[number, number]> = [
    [el.x + inset, el.y + inset],
    [el.x + el.w - inset, el.y + inset],
    [el.x + inset, el.y + el.h - inset],
    [el.x + el.w - inset, el.y + el.h - inset],
  ];
  let maxD = 0;
  for (const [px, py] of corners) {
    const d = Math.hypot(px - cx, py - cy);
    if (d > maxD) maxD = d;
  }
  return maxD;
}

export function lintStudioScreen(
  screen: StudioScreen,
  profile: StudioDeviceProfile,
): StudioLintIssue[] {
  const issues: StudioLintIssue[] = [];
  const elements = Array.isArray(screen.elements) ? screen.elements : [];

  if (elements.length > MAX_STUDIO_ELEMENTS) {
    issues.push({
      severity: "error",
      code: "ELEMENT_LIMIT",
      elementId: screen.id,
      message: `Screen has ${elements.length} elements (max ${MAX_STUDIO_ELEMENTS})`,
    });
  }

  const cx = profile.width / 2;
  const cy = profile.height / 2;
  const bezelR = profile.radius ?? Math.min(profile.width, profile.height) / 2;
  const safeR = profile.safeRadius ?? Math.max(0, bezelR - profile.safePad);
  const touchControls: StudioElement[] = [];

  for (const el of elements) {
    let outsideBezel = false;
    if (profile.shape === "circle") {
      const maxD = maxCornerDistFromCenter(el, cx, cy);
      if (maxD > bezelR + 0.5) {
        outsideBezel = true;
        issues.push({
          severity: "error",
          code: "OUTSIDE_BEZEL",
          elementId: el.id,
          message: `"${el.id}" extends past circular bezel (r=${Math.round(maxD)} > ${bezelR}px)`,
        });
      } else if (el.kind !== "arc" && maxD > safeR + 0.5) {
        issues.push({
          severity: "warn",
          code: "OUTSIDE_SAFE_ZONE",
          elementId: el.id,
          message: `"${el.id}" extends past safe zone (r=${Math.round(maxD)} > ${safeR}px)`,
        });
      }
    } else {
      if (el.x < 0 || el.y < 0 || el.x + el.w > profile.width || el.y + el.h > profile.height) {
        outsideBezel = true;
        issues.push({
          severity: "error",
          code: "OUTSIDE_BEZEL",
          elementId: el.id,
          message: `"${el.id}" extends outside ${profile.width}x${profile.height} display bounds`,
        });
      } else if (
        el.x < profile.safePad ||
        el.y < profile.safePad ||
        el.x + el.w > profile.width - profile.safePad ||
        el.y + el.h > profile.height - profile.safePad
      ) {
        issues.push({
          severity: "warn",
          code: "OUTSIDE_SAFE_ZONE",
          elementId: el.id,
          message: `"${el.id}" enters ${profile.safePad}px outer edge margin`,
        });
      }
    }

    if (profile.hasTouch && isDirectTouchControl(el)) {
      touchControls.push(el);
      const minDim = Math.min(el.w, el.h);
      if (profile.minTouchPx > 0 && minDim < profile.minTouchPx) {
        const mm = (minDim / profile.pxPerMm).toFixed(1);
        const targetMm = (profile.minTouchPx / profile.pxPerMm).toFixed(1);
        issues.push({
          severity: "warn",
          code: "TOUCH_TOO_SMALL",
          elementId: el.id,
          message: `"${el.id}" is ${el.w}x${el.h}px (${mm}mm < ${targetMm}mm min fingertip target)`,
        });
      }
      if (el.kind === "slider" && profile.swipeNav && screen.swipeNav !== false) {
        issues.push({
          severity: "warn",
          code: "SWIPE_CONFLICT",
          elementId: el.id,
          message: `"${el.id}" slider conflicts with Left/Right swipe nav — use a tactile stepper`,
        });
      }
    }

    const label = (el.label ?? "").trim();
    if (label && !SKIP_TEXT_CLIP_KINDS.has(el.kind) && !outsideBezel) {
      const size = el.textSize ?? 1;
      const estW = label.length * 6 * size;
      const innerW = Math.max(0, el.w - 12);
      if (estW > innerW) {
        issues.push({
          severity: "warn",
          code: "TEXT_CLIP",
          elementId: el.id,
          message: `"${el.id}" label "${label}" (~${estW}px) exceeds inner width (${innerW}px)`,
        });
      }
    }
  }

  for (let i = 0; i < touchControls.length; i += 1) {
    const a = touchControls[i]!;
    for (let j = i + 1; j < touchControls.length; j += 1) {
      const b = touchControls[j]!;
      const overlap =
        a.x < b.x + b.w + MIN_HITBOX_GAP_PX &&
        a.x + a.w + MIN_HITBOX_GAP_PX > b.x &&
        a.y < b.y + b.h + MIN_HITBOX_GAP_PX &&
        a.y + a.h + MIN_HITBOX_GAP_PX > b.y;
      if (overlap) {
        issues.push({
          severity: "error",
          code: "HITBOX_OVERLAP",
          elementId: a.id,
          relatedId: b.id,
          message: `"${a.id}" and "${b.id}" touch hitboxes overlap (min ${MIN_HITBOX_GAP_PX}px gap)`,
        });
      }
    }
  }

  return issues;
}
