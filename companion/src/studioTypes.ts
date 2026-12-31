export const STUDIO_DEVICE_IDS = [
  "orb_amoled_175",
  "cyd_28_commander",
  "heltec_v4_super",
  "esp32c3_oled",
] as const;
export type StudioDeviceId = (typeof STUDIO_DEVICE_IDS)[number];

export const STUDIO_ELEMENT_KINDS = [
  "face",
  "arc",
  "orbital_ring",
  "pill_button",
  "stepper",
  "text",
  "metric",
  "clock",
  "radar",
  "toggle",
  "panel",
  "dots",
  "slider",
] as const;
export type StudioElementKind = (typeof STUDIO_ELEMENT_KINDS)[number];

export const STUDIO_BINDINGS = [
  "mood",
  "headline",
  "subtext",
  "battery",
  "brightness",
  "volume",
  "theme",
  "time",
  "date",
  "link",
  "health",
  "tiles",
] as const;
export type StudioBinding = (typeof STUDIO_BINDINGS)[number];

export const STUDIO_MOODS = [
  "idle",
  "thinking",
  "coding",
  "needs_input",
  "done",
  "error",
  "sleep",
] as const;
export type StudioMood = (typeof STUDIO_MOODS)[number];

export const STUDIO_THEMES = ["console", "amber", "phosphor", "daylight"] as const;
export type StudioTheme = (typeof STUDIO_THEMES)[number];

export const STUDIO_STYLES = ["primary", "secondary", "success", "danger", "ghost"] as const;
export type StudioButtonStyle = (typeof STUDIO_STYLES)[number];

export const STUDIO_ACCENTS = ["cyan", "emerald", "amber", "lime", "rose", "indigo", "white"] as const;
export type StudioAccent = (typeof STUDIO_ACCENTS)[number];

export const MAX_STUDIO_SCREENS = 8;
export const MAX_STUDIO_ELEMENTS = 16;

export interface StudioElement {
  id: string;
  kind: StudioElementKind;
  x: number;
  y: number;
  w: number;
  h: number;
  label?: string;
  sublabel?: string;
  actionId?: string;
  style?: StudioButtonStyle;
  accent?: StudioAccent;
  textSize?: 1 | 2 | 3;
  radius?: number;
  startDeg?: number;
  endDeg?: number;
  thickness?: number;
  step?: number;
  binding?: StudioBinding;
  interactive?: boolean;
  visibleInMoods?: StudioMood[];
}

export interface StudioScreen {
  id: string;
  name: string;
  builtIn?: boolean;
  swipeNav?: boolean;
  bg?: "theme" | "black";
  elements: StudioElement[];
}

export interface StudioProjectDoc {
  schemaVersion: 1;
  deviceId: StudioDeviceId;
  name: string;
  updatedMs: number;
  activeScreenId: string;
  previewMood: StudioMood;
  previewTheme: StudioTheme;
  previewPower: "active" | "dim_watch";
  screens: StudioScreen[];
}

export interface StudioDeviceProfile {
  deviceId: StudioDeviceId;
  name: string;
  width: number;
  height: number;
  shape: "circle" | "rect";
  radius?: number;
  safeRadius?: number;
  safePad: number;
  ppi: number;
  pxPerMm: number;
  minTouchPx: number;
  hasTouch: boolean;
  swipeNav: boolean;
  colorMode: "rgb565_amoled" | "rgb565_tft" | "mono_1bit";
  supportsLivePreview: boolean;
  supportsBake: boolean;
  allowedKinds: readonly StudioElementKind[];
  starterScreens: StudioScreen[];
}

export type StudioLintCode =
  | "OUTSIDE_BEZEL"
  | "OUTSIDE_SAFE_ZONE"
  | "TOUCH_TOO_SMALL"
  | "HITBOX_OVERLAP"
  | "SWIPE_CONFLICT"
  | "TEXT_CLIP"
  | "ELEMENT_LIMIT";

export interface StudioLintIssue {
  severity: "error" | "warn";
  code: StudioLintCode;
  elementId: string;
  relatedId?: string;
  message: string;
}

export function isStudioDeviceId(val: unknown): val is StudioDeviceId {
  return typeof val === "string" && (STUDIO_DEVICE_IDS as readonly string[]).includes(val);
}

export function isStudioElementKind(val: unknown): val is StudioElementKind {
  return typeof val === "string" && (STUDIO_ELEMENT_KINDS as readonly string[]).includes(val);
}

export function isStudioBinding(val: unknown): val is StudioBinding {
  return typeof val === "string" && (STUDIO_BINDINGS as readonly string[]).includes(val);
}

export function isStudioMood(val: unknown): val is StudioMood {
  return typeof val === "string" && (STUDIO_MOODS as readonly string[]).includes(val);
}

export function isStudioTheme(val: unknown): val is StudioTheme {
  return typeof val === "string" && (STUDIO_THEMES as readonly string[]).includes(val);
}

export function isStudioStyle(val: unknown): val is StudioButtonStyle {
  return typeof val === "string" && (STUDIO_STYLES as readonly string[]).includes(val);
}

export function isStudioAccent(val: unknown): val is StudioAccent {
  return typeof val === "string" && (STUDIO_ACCENTS as readonly string[]).includes(val);
}
