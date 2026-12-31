# 32Swarm Face Studio — WYSIWYG Device Interface Editor Specification

**Date:** 2026-12-31  
**Workspace URL:** `http://127.0.0.1:4242/studio` (linked from Mission Control top bar & `#orb-panel`)  
**Primary Target (v1):** **32Swarm Orb** (`orb_amoled_175`, Waveshare `466×466` round AMOLED, `266 PPI`, capacitive touch)  
**Extensible Device Profiles:** CYD (`cyd_28_commander`, `320×240` TFT, `142 PPI`), Heltec V4.3 (`heltec_v4_super`, `128×64` mono OLED), 0.42" C3 Face (`esp32c3_oled`, `72×40` mono OLED)  
**Status:** Spec Review Approved — Ready for User Sign-Off

---

## 1. Product Vision & Goals

**32Swarm Face Studio** is a browser-based WYSIWYG interface designer built directly into the 32Swarm Companion web app. It lets you visually design, resize, constrain, preview, export, and firmware-bake screens for every display-equipped Swarm Face — adapting automatically to each device's physical geometry, color depth, pixel density (`PPI`), and input model (touch vs button-only).

### Core Workflows (All Supported in v1 for Swarm Orb)
1. **Visual Design & Ergonomic Linting (`/studio`):** 3-pane workspace with drag/resize/snap canvas, live circular bezel & safe-zone ring (`r ≤ 215 px`), real-world `mm` fingertip size checker (`≥ 5.0 mm`), hitbox overlap & horizontal swipe-conflict warnings, `1:1 Physical Size` vs `1.25× / 1.5× / 2×` zoom toggle, Undo/Redo, and live Mood/Theme/Power preview.
2. **1-Second Interactive Live Preview on Real Hardware:** Clicking **Live Preview on Orb** pushes the active screen's compact declarative layout (`≤ 16` elements, `< 2 KB` JSON) via `POST /api/studio/preview/orb`. The physical Swarm Orb fetches `GET /api/orb/studio` on its next `1.5 s` poll and renders your exact layout on its `466×466` PSRAM AMOLED — with working touch buttons, steppers, and toggles — without reflashing!
3. **Portable Export / Import & AI-Agent Interop:** Auto-persisted outside the git repo at `~/.config/swarm-faces/studio/<deviceId>.json` (`0700`/`0600`, overridable via `SWARM_STUDIO_DIR` / `CompanionServerOptions.studioDir`), 1-click Copy/Download **JSON** or **YAML** (plus file Import), and exposed via MCP resources `swarm://studio/<deviceId>` so AI agents can read, critique, or edit layouts directly.
4. **Bake & Flash to Firmware:** Clicking **Bake & Flash** calls `POST /api/studio/bake/orb_amoled_175` (generating `src/orb/OrbStudioLayout.h` with deterministic C++17 `constexpr` layout tables compiled into Flash so custom designs persist offline!), then triggers the existing `POST /api/flash/start` route (using the Orb USB port discovered via `GET /api/network/status`) and polls `GET /api/flash/status` so `flashRoutes.ts` locks, activity-feed events, and post-flash handling stay 100% unified!

---

## 2. Device-Adaptive Profile Registry (`companion/src/studioProfiles.ts`)

One editing state (`StudioProjectDoc`) exists per device ID. Switching devices adapts the canvas shape, aspect ratio, color depth, component palette, constraint linter rules, and starter templates automatically:

| `deviceId` | Name | Resolution | Shape & Safe Bounds | True PPI & Min Touch | Input & Color | Live Preview / Bake Status (v1) |
|---|---|---|---|---|---|---|
| `orb_amoled_175` | **Swarm Orb 1.75"** | `466 × 466` | Circle `R=233`, Safe `R=215` | `266 PPI` (`10.47 px/mm`), min `52 px` (`5.0 mm`) | Capacitive touch + Swipe L/R · 16-bit AMOLED (`#000000` true black) | **Full:** 5 starter views + Live Wi-Fi Preview + Bake & Flash |
| `cyd_28_commander` | **CYD 2.8" Commander** | `320 × 240` | Rect `pad=6 px` | `142 PPI` (`5.59 px/mm`), min `28 px` (`5.0 mm`) | Resistive touch · 16-bit RGB565 TFT | Starter template + Design/Lint/JSON+YAML export |
| `heltec_v4_super` | **Heltec V4.3 Super** | `128 × 64` | Rect `pad=2 px` | `150 PPI`, non-touch | 1-bit Monochrome OLED · Button nav | Starter template + Design/Lint/JSON+YAML export (touch checks off) |
| `esp32c3_oled` | **0.42" C3 Swarm Face** | `72 × 40` | Rect `pad=1 px` | `196 PPI`, non-touch | 1-bit Monochrome OLED · Button nav | Starter template + Design/Lint/JSON+YAML export (touch checks off) |

---

## 3. Unified Declarative Layout Schema (`StudioProjectDoc`)

Shared by Browser Canvas, Constraint Linter, JSON/YAML Exporter, Orb Live Preview wire format, and C++17 Firmware Codegen (`src/orb/OrbStudioLayout.h`):

```ts
export type StudioDeviceId = "orb_amoled_175" | "cyd_28_commander" | "heltec_v4_super" | "esp32c3_oled";
export type StudioElementKind =
  | "face" | "arc" | "orbital_ring" | "pill_button" | "stepper"
  | "text" | "metric" | "clock" | "radar" | "toggle" | "panel" | "dots" | "slider";

export interface StudioElement {
  id: string;                  // unique within screen, max 19 chars ASCII slug
  kind: StudioElementKind;
  x: number; y: number;        // top-left bounding box in device pixels (int16)
  w: number; h: number;        // width & height in device pixels (int16)
  label?: string;              // display text / prefix, max 23 chars
  sublabel?: string;           // secondary text / fallback value, max 23 chars
  actionId?: string;           // "speak"|"mute"|"brightness"|"widget:speakerGain"|"theme"|"chime"|"view:next"|custom, max 23 chars
  style?: "primary" | "secondary" | "success" | "danger" | "ghost";
  accent?: "cyan" | "emerald" | "amber" | "lime" | "rose" | "indigo" | "white";
  textSize?: 1 | 2 | 3;        // Arduino_GFX font scale (1=6x8, 2=12x16, 3=18x24)
  radius?: number;             // corner radius or circle/arc radius
  startDeg?: number;           // arc start angle (0°=3 o'clock, matching OrbDisplay::drawThickArc)
  endDeg?: number;             // arc end angle
  thickness?: number;          // arc thickness px
  step?: number;               // stepper increment (default 15)
  binding?: string;            // "mood"|"headline"|"subtext"|"battery"|"brightness"|"volume"|"theme"|"time"|"date"|"link"|"health"|"tiles"
  interactive?: boolean;       // defaults true for pill_button/stepper/toggle/slider/orbital_ring/radar
  visibleInMoods?: string[];   // empty/omitted = all moods (bitmask 0x7F); subset maps bits 0..6 for SwarmMood
}

export interface StudioScreen {
  id: string;                  // "orb"|"swarm"|"card"|"watch"|"deck"|custom slug (max 15 chars)
  name: string;                // "Orb Core", "Voice Walkie", etc. (max 23 chars)
  builtIn?: boolean;
  swipeNav?: boolean;          // default true on Orb (enables horizontal swipe-conflict lint)
  bg?: "theme" | "black";      // "black" forces #000000 true-black AMOLED
  elements: StudioElement[];   // capped at MAX_STUDIO_ELEMENTS = 16
}

export interface StudioProjectDoc {
  schemaVersion: 1;
  deviceId: StudioDeviceId;
  name: string;
  updatedMs: number;
  activeScreenId: string;
  previewMood: "idle" | "thinking" | "coding" | "needs_input" | "done" | "error" | "sleep";
  previewTheme: "console" | "amber" | "phosphor" | "daylight";
  previewPower: "active" | "dim_watch";
  screens: StudioScreen[];     // capped at MAX_STUDIO_SCREENS = 8
}
```

### Compact C++17 Literal Structs & Memory Budget (`lib/core/OrbStudioTypes.h/.cpp`)
- **Limits:** `MAX_STUDIO_SCREENS = 8`, `MAX_STUDIO_ELEMENTS = 16`.
- **Literal C++17 Structs (`constexpr`-safe, zero heap allocation):**
  - `OrbStudioElement`: fixed `char id[20]`, `char label[24]`, `char sublabel[24]`, `char actionId[24]`, `OrbStudioKind kind`, `OrbStudioBinding binding`, `A2uiButtonStyle style`, `A2uiAccent accent`, `int16_t x, y, w, h, radius, startDeg, endDeg`, `uint8_t textSize, thickness, step, moodMask` (bits `0..6` for `Idle..Sleep`; `0x7F` = all moods), `bool interactive` (~116 B per element).
  - `OrbStudioScreen`: fixed `char id[16]`, `char name[24]`, `bool forceBlackBg`, `uint8_t elementCount`, `OrbStudioElement elements[16]` (**~1.9 KB** total).
  - Single static global `gStudioPreviewScreen` in BSS (`~1.9 KB`) holds live preview; baked `constexpr OrbStudioScreen kBakedScreens[]` lives in Flash (`rodata`, 0 RAM!).
- **Baked Header (`src/orb/OrbStudioLayout.h`):** Generated by `studioCodegen.ts` to `join(repoRoot, "src/orb/OrbStudioLayout.h")` with `#define ORB_STUDIO_BAKED_ENABLED 0|1` and `constexpr size_t ORB_STUDIO_BAKED_COUNT`. Checked-in stub ships with `ORB_STUDIO_BAKED_ENABLED 0`; `{ reset: true }` on `POST /api/studio/bake/orb_amoled_175` cleanly restores the `0` stub.

---

## 4. Constraint Linter Engine (`companion/src/studioLinter.ts` + `companion/public/studio/studio-linter.js`)

Pure, deterministic `lintStudioScreen(screen, profile)` returning `StudioLintIssue[]` (`severity: "error" | "warn"`, `code`, `elementId`, `relatedId?`, `message`). Implemented in `companion/src/studioLinter.ts` and mirrored in a dedicated `< 160`-line browser module `companion/public/studio/studio-linter.js`, with automated parity tests in `companion/test/studioLinter.test.ts` running identical fixtures against both!

1. **`OUTSIDE_BEZEL` (`error`):** Any bounding corner (accounting for rounded-pill corner arcs when `radius > 0`) extends beyond circular radius `R` (or outside `[0..W, 0..H]` on rectangular displays).
2. **`OUTSIDE_SAFE_ZONE` (`warn`):** Element extends past circular safe radius `R_safe = 215` (or rectangular inset margin) — amber dashed canvas highlight.
3. **`TOUCH_TOO_SMALL` (`warn`):** On touch-enabled devices (`profile.hasTouch`), any interactive element (`pill_button`, `stepper`, `toggle`, `slider`) has `w < minTouchPx` or `h < minTouchPx` (`52 px` = `5.0 mm` at `266 PPI` on Orb), showing exact calculated `mm`. Suppressed automatically on non-touch OLED boards (`heltec_v4_super`, `esp32c3_oled`).
4. **`HITBOX_OVERLAP` (`error`):** Two interactive elements (including `4 px` minimum gap) overlap — red intersection highlight.
5. **`SWIPE_CONFLICT` (`warn`):** A horizontal `slider` sits on a screen with `swipeNav: true` — recommends a tactile `stepper` instead.
6. **`TEXT_CLIP` (`warn`):** Estimated text width (`label.length * 6 * textSize`) exceeds inner element width (`w - 12`).
7. **`ELEMENT_LIMIT` (`error`):** Screen exceeds `16` elements (`MAX_STUDIO_ELEMENTS`).

---

## 5. Companion API, Persistence, Static Routing, Codegen & MCP

### 5.1 Static Serving & CORS Updates (`companion/src/httpUtils.ts`)
- **`serveStatic()`:** Explicitly map `/studio` and `/studio/` → `studio.html` (avoiding `EISDIR` on `companion/public/studio/`), while safely serving `/studio/*.js` and `/studio.css` under `publicDir + sep`.
- **`corsHeaders()`:** Extend `Access-Control-Allow-Methods` to `GET, POST, PUT, DELETE, OPTIONS` so `PUT /api/studio/project/:deviceId` works cleanly across tools.

### 5.2 Persistence & Service Boundary (`companion/src/studioService.ts`, `studioRoutes.ts`)
- **Storage:** `~/.config/swarm-faces/studio/<deviceId>.json` (`0700` dir, `0600` file), overridable via `SWARM_STUDIO_DIR` env var or `CompanionServerOptions.studioDir` (keeps git working tree clean and tests 100% isolated!).
- **Harness Headroom (`orbAgentHarness.ts` is `469` lines):** `StudioService` owns the active live Orb preview state (`studioRev`, `previewScreen`, `setPreview`, `clearPreview`) and exposes a tiny read-only callback passed into `OrbAgentHarness` (`getStudioRev()` + `onStudioClear()`), keeping `orbAgentHarness.ts < 485` lines!
- **CSRF / Auth Guard:** Every `/api/studio/*` endpoint is **strictly loopback-only** (`403` otherwise), and every `PUT`/`POST` JSON route enforces `Content-Type: application/json` (`415` otherwise), matching `orbRoutes.ts` & `flashRoutes.ts`.

### 5.3 REST Endpoints (`companion/src/studioRoutes.ts` & `orbRoutes.ts`)
- **Admin Endpoints (loopback-only):**
  - `GET /api/studio/devices` → returns all 4 `DEVICE_PROFILES`.
  - `GET /api/studio/project/:deviceId` → loads saved project (or auto-seeds starter screens matching current firmware!).
  - `PUT /api/studio/project/:deviceId` → validates & atomically saves `StudioProjectDoc`, returns `{ ok, project, lint }`.
  - `POST /api/studio/project/:deviceId/reset` → restores starter templates cleanly.
  - `GET /api/studio/project/:deviceId/export?format=json|yaml` → returns formatted JSON or clean YAML (`studioYaml.ts`, zero npm deps).
  - `POST /api/studio/preview/orb` → sets active live preview screen (`{ screen }` or `{ screenId }`) or clears (`{ clear: true }`), bumping `studioRev` and notifying SSE/WS snapshots.
  - `POST /api/studio/bake/:deviceId` → generates `join(repoRoot, "src/orb/OrbStudioLayout.h")` via `studioCodegen.ts` (`orb_amoled_175` only in v1; refuses if `error`-severity lint issues exist unless `{ force: true }`; supports `{ reset: true }` to unbake back to `ORB_STUDIO_BAKED_ENABLED 0`). To flash after baking, `/studio` discovers the Orb USB port from `GET /api/network/status` (auto-selecting `boardKind === "orb"`), calls `POST /api/flash/start` (`{ port, env: "orb_amoled_175" }`), and polls `GET /api/flash/status`!
- **Device Endpoint (Bearer-protected, in `orbRoutes.ts`):**
  - `GET /api/orb/studio` → returns `{ ok: true, rev, screen }` (bounded `< 3 KB` JSON) whenever `studioRev > 0` (announced via `studioRev` in `GET /api/orb/sync`).

### 5.4 MCP Integration (`companion/src/mcp/swarmMcpStudio.ts` + `swarmMcpResources.ts` + `stdioServer.ts`)
- **4 Concrete Resources:** `swarm://studio/orb_amoled_175`, `swarm://studio/cyd_28_commander`, `swarm://studio/heltec_v4_super`, `swarm://studio/esp32c3_oled` (matching existing static URI conventions in `swarmMcpResources.ts`).
- **2 Tools (registered in BOTH Streamable HTTP `swarmMcpServer.ts` and `stdioServer.ts`):**
  - `swarm_studio_get_project` (`deviceId`) — returns saved project + live lint summary.
  - `swarm_studio_push_preview` (`screenId?`, `clear?`) — activates or clears live Studio preview on the physical Orb.

---

## 6. Orb Firmware Integration (`src/orb/` & `lib/core/`)

- **Line-Count Hygiene:** Extract touch/button action dispatch out of `src/orb/main_orb.cpp` (`499` lines) into `src/orb/OrbInputActions.h` so `main_orb.cpp` drops to `~370` lines and every firmware file stays strictly `< 460` lines.
- **Render Precedence (Deterministic):**
  1. `Identify Overlay` (highest priority)
  2. `Active Swarm Question` (never blocked by preview!)
  3. `Live Studio Preview` (`gStudioPreviewActive && gStudioPreviewScreen.elementCount > 0`)
  4. `Baked Studio Screens` (when `ORB_STUDIO_BAKED_ENABLED == 1`, cycling `0..ORB_STUDIO_BAKED_COUNT-1` via swipe/buttons)
  5. `Built-in 5 Orb Views` (`orb`, `swarm`, `card`, `watch`, `deck`)
- **Swipe & Action Behavior During Live Preview:**
  - Swiping Left/Right while Live Studio Preview is active **cleanly exits Live Preview** locally AND posts `actionId: "studio:clear"` to Companion (which resets `studioRev = 0` so the next `1.5 s` poll does NOT snap the preview back!).
  - Tapping a `Stepper` element's left third (`−`) or right third (`+`) applies `±step` locally (for `brightness` clamped `[25, 100]` or `widget:speakerGain` clamped `[0, 100]`) and posts the updated absolute value to `/api/orb/action` — identical to built-in Deck steppers!
  - `view:next` action advances `gViewIdx = (gViewIdx + 1) % viewCount` cleanly on both Orb and `OrbAgentHarness`.
- **Bounded Sync Fetch (`src/orb/OrbWifiSync.cpp`):**
  - `parseOrbSyncExtras` reads `studioRev`. When `studioRev > 0 && studioRev != gLoadedStudioRev`, `gWifi.fetchStudioScreen(gStudioPreviewScreen)` calls `GET /api/orb/studio` using strict `WiFiClient`-before-`HTTPClient` + `http.setReuse(false)` with a `<= 4096 B` bounded response check. When `studioRev == 0`, clears `gStudioPreviewActive = false`.

---

## 7. Browser WYSIWYG Workspace (`/studio`)

Modular vanilla ES modules (zero bundler, zero `innerHTML`, every file `< 480` lines):
- **`companion/public/studio.html`** + **`studio.css`**: 3-pane `Operate`-mode industrial workspace following `impeccable` craft floor (zero nested cards, zero eyebrow kickers, zero flat neon halos, high-contrast `:focus-visible`).
  - **Top Toolbar:** `← Mission Control` · Device Switcher · Mood/Theme/Power pills · Zoom (`1:1 mm` / `1.25×` / `1.5×` / `2×`) · Snap Grid (`4 px` / `8 px` / Center) · Undo/Redo (`⌘Z` / `⇧⌘Z`) · **Live Preview on Orb** (`Preview` / `Clear`) · **Export (JSON / YAML / Import)** · **Bake & Flash** (with USB port selector auto-picking Orb + live flash progress bar) · Keyboard Shortcuts help (`?`).
  - **Left Pane (`248 px`):** Screen list (5 Orb starter templates + `+ New Screen` + Duplicate/Delete) & device-filtered Component Palette.
  - **Center Stage:** Interactive `<canvas id="studio-canvas">` inside an authentic device bezel, rendered on state changes (no redundant idle RAF loop!):
    - Pointer-capture drag & 8-handle resize (`setPointerCapture` / `lostpointercapture`, `event.button === 0`, `touch-action: none`, `-webkit-user-select: none; user-select: none`, `4 px` drag threshold, `Escape` cancels in-progress drag/resize, center/grid snap guides).
    - Keyboard movement (`Arrow` = `1 px`, `Shift+Arrow` = `10 px`, `Delete`/`Backspace` removes element) + numeric `x/y/w/h` inputs + `aria-live="polite"` move/lint announcer.
    - Visual constraint overlays: circular safe-zone ring (`r=215`), `mm` dimension callouts on selection, red/amber lint highlights.
  - **Right Pane (`300 px`):** Element Properties Inspector + Live Constraint Linter list + Flash Progress status.
- **JS Modules (`companion/public/studio/`):** `studio-state.js`, `studio-linter.js`, `studio-canvas.js`, `studio-inspector.js`, `studio-app.js` (each `< 450` lines).
- **Mission Control Link (`companion/public/index.html`):** Crisp `Face Studio` button in Mission Control header + `Design in Studio` button inside `#orb-panel`.

---

## 8. Security & Test-Driven Verification Plan

1. **Native C++17 Unity Tests (`pio test -e native`):** `test_orb_studio` covering `parseOrbStudioScreenJson` (all element kinds, bounds, `<= 16` cap, `moodMask`), `hitTestStudioScreen` (pills, stepper `−`/`+`, toggles, orbital nodes), and `parseOrbSyncExtras` `studioRev`.
2. **Companion Vitest Suite (`npm --prefix companion test`):**
   - `studioLinter.test.ts`: all 7 lint codes + exact parity test between `studioLinter.ts` and `companion/public/studio/studio-linter.js`.
   - `studioCodegen.test.ts`: C++17 `OrbStudioLayout.h` emission, C-string escaping against code injection, `{ reset: true }` unbake, YAML export validity.
   - `studioRoutes.test.ts`: isolated temp `studioDir`/`repoRoot`, loopback `403`, `Content-Type` `415`, CORS `PUT`, `GET /studio` serving `studio.html`, Live Preview `studioRev` + `/api/orb/studio` Bearer check, `studio:clear` + `view:next` actions, and MCP `swarm_studio_*` tools/resources.
   - `firmwareHttpLifetime.test.ts`: automatically enforces `WiFiClient`-before-`HTTPClient` + `setReuse(false)` on new `OrbWifiSync::fetchStudioScreen`.
3. **Browser Playwright Tests (`companion/test/studio.browser.sh` + `hud.browser.sh`) & `impeccable detect --json --changed` (`[]`):**
   - Verifies `/studio` loads with `0` console errors, switches all 4 devices, selects & nudges an element, triggers live lint warnings, exports JSON & YAML, pushes Live Preview, and runs Bake dry-run cleanly in an isolated temp dir.
4. **Live Hardware Verification on `<orb-usb-port>`:**
   - Flash updated `orb_amoled_175` with `OrbStudioRenderer`, push a Live Preview screen via `/api/studio/preview/orb`, verify live `/api/orb/status` & `/api/orb/studio` sync with `0` panics and healthy heap/PSRAM!
