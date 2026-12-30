# 32Swarm Orb — Design Specification

**Date:** 2026-12-29  
**Device:** Waveshare `ESP32-S3-Touch-AMOLED-1.75-G` (SKU `31264`, ESP32-S3R8, 8 MB OPI PSRAM, 16 MB Flash)  
**PlatformIO Target:** `[env:orb_amoled_175]`  
**Status:** Spec Review Approved — Ready for User Sign-Off

---

## 1. Vision & Role in 32Swarm

The **32Swarm Orb** is a pocket-watch / palm-sized **Super Swarm Face** that complements the desktop 2.8" CYD Commander, the dual-radio Heltec V4.3 LoRa Super-Nodes, and the 0.42" ESP32-C3 OLED Swarm Faces.

- **Form Factor & Personality:** Always-On Pocket Watch Commander. On USB power it acts as a vivid, 60 fps true-black circular AMOLED swarm centerpiece; unplugged on its 3.7 V LiPo battery it auto-dims into a minimalist low-power AMOLED watch face (backed by the onboard `PCF85063` RTC) and wakes immediately on touch, side button, or incoming Swarm alert/question.
- **Swarm Citizenship:** Speaks **both** 2.4 GHz **Wi-Fi / Tailscale HTTPS** (full A2UI v0.9 + TTS + voice + telemetry) **and** **ESP-NOW Ch 1** (`65`-byte `SwarmPacket` frames, automatic fallback when Wi-Fi is unreachable, direct interoperability with Heltec Super-Nodes and C3 Faces).
- **Shared A2UI Ecosystem:** Integrates with 32Swarm's existing A2UI v0.9 engine so HUD cards, presets, interactive multi-choice questions, and the 4 themes (`Console`, `Amber`, `Phosphor`, `Daylight`) work across **both** the CYD and the Orb — rendered natively for the `466×466` circular viewport — while adding Orb-exclusive radial views (Orbital Swarm Ring, Watch Face, Voice PTT, GPS Radar).

---

## 2. Verified Hardware Architecture (SKU 31264)

### 2.1 Pin, Bus & PlatformIO Configuration

| Subsystem | Chip / Interface | Pins / I²C Address | Notes |
|---|---|---|---|
| **MCU / Memory** | ESP32-S3R8 (`qio_opi`) | 16 MB Flash, 8 MB OPI PSRAM | Native USB-C CDC (`ARDUINO_USB_MODE=1`, `ARDUINO_USB_CDC_ON_BOOT=1`, `ARDUINO_LOOP_STACK_SIZE=16384`) |
| **Display** | `CO5300` 1.75" Round AMOLED (`466×466`, QSPI) | `SCK=38`, `D0..D3=4,5,6,7`, `CS=12`, `RST=39` | `Arduino_CO5300(bus, 39, 0, 466, 466, 6, 0)` (**`col_offset1 = 6`** centers the circular panel); rendered via `434 KB` 16-bit PSRAM `Arduino_Canvas(466, 466)` so every QSPI flush is full-frame even-aligned (`CASET`/`RASET` 2-pixel alignment requirement) |
| **Shared I²C Bus** | `Wire` (`400 kHz`) | `SDA=15`, `SCL=14` | Initialized **once** in `main_orb.cpp` (`Wire.begin(15, 14, 400000)`) before any I²C peripheral driver |
| **PMIC / Battery** | `AXP2101` (`lewisxhe/XPowersLib`) | I²C `0x34` | **Must initialize first:** configure SKU 31264 power rails (`ALDO1`/`ALDO2`/`ALDO3` for display, touch, audio/peripherals) and enable battery/VBUS ADCs (`enableBattVoltageMeasure`, `enableBattDetection`, `enableVbusVoltageMeasure`) before Display/Touch/Codec init |
| **Capacitive Touch** | `CST9217` (lightweight direct `Wire` driver) | I²C `0x5A`, `INT=11`, `RST=40` | Direct `Wire` register driver avoids `SensorLib` conflicts on `arduino-esp32 @ 3.3.12`; single-tap + swipe gestures; power rail kept on in `ScreenOff` so `INT=11` wakes immediately |
| **RTC** | `PCF85063` (lightweight direct `Wire` driver) | I²C `0x51` | Battery-backed BCD timekeeping; auto-synced from Companion `serverEpoch` |
| **I/O Expander** | `TCA9554` (lightweight direct `Wire` driver) | I²C `0x20` | Board utility lines (`P7` = LC76G GPS reset) |
| **Speaker Codec** | `ES8311` + `NS4150B` Amp | I²C `0x18`, I²S `MCLK=42, BCLK=9, WS=45, DOUT=8`, `PA_CTRL=46` | ESP-IDF 5.x `driver/i2s_std.h` (NOT legacy `driver/i2s.h`), `MCLK = 256 × 16000 = 4.096 MHz`, Philips 2-slot stereo; `PA_CTRL` `LOW` when idle |
| **Dual-Mic ADC** | `ES7210` (AEC) | I²C `0x40`, I²S `DIN=10` (4-slot TDM) | Used in Milestone 2 (Two-Way Voice) |
| **GNSS / GPS** | `LC76G` + Ceramic Ant | UART `TX=17` (MCU→GPS), `RX=18` (GPS→MCU), `RST=TCA9554 P7` | Used in Milestone 3 (GPS Radar & Geofence) |
| **MicroSD / TF** | `SD_MMC` 1-bit | `CLK=2`, `CMD=1`, `D0=3` | Used in Milestone 3 (GPX + event logs + audio cache) |
| **6-Axis IMU** | `QMI8658` | I²C `0x6B` | Optional raise-to-wake in Milestone 4 |
| **Buttons** | `BOOT` + `PWR` | `GPIO 0` (`BOOT`), `AXP2101` IRQ (`PWR`) | Wake / quick view toggle / future PTT trigger |

#### PlatformIO Configuration (`platformio.ini`)
- Update `[env:esp32c3_oled]` filter: `build_src_filter = +<*> -<s3/> -<cyd/> -<orb/>` (prevents `src/orb/` from breaking C3 builds!).
- Add `[env:orb_amoled_175]`:
  - `platform = espressif32`, `board = esp32-s3-devkitc-1`, `framework = arduino`
  - `board_build.mcu = esp32s3`, `board_build.f_cpu = 240000000L`, `board_build.flash_mode = qio`, `board_build.f_flash = 80000000L`, `board_upload.flash_size = 16MB`, `board_build.partitions = default_16MB.csv`, `board_build.arduino.memory_type = qio_opi`, `board_build.psram_type = opi`
  - `build_src_filter = +<orb/>`
  - `build_flags = -DARDUINO_USB_MODE=1 -DARDUINO_USB_CDC_ON_BOOT=1 -DBOARD_HAS_PSRAM -DARDUINO_LOOP_STACK_SIZE=16384`
  - `lib_deps = moononournation/GFX Library for Arduino@^1.5.5`, `lewisxhe/XPowersLib@^0.2.7` (with lightweight direct `Wire` drivers for `CST9217`, `PCF85063`, `TCA9554`, `ES8311` so zero heavy third-party conflicts occur on `arduino-esp32 @ 3.3.12`).

### 2.2 Selected Architecture (Approach A)

- **Graphics:** `Arduino_GFX` (`Arduino_ESP32QSPI` + `Arduino_CO5300` with `col_offset1 = 6`) rendering into a full-frame `466×466` 16-bit PSRAM canvas (`434,312` B out of `8 MB` OPI PSRAM). Full-frame atomic pushes satisfy `CO5300`'s 2-pixel alignment hardware constraint with **zero flicker, zero tearing, and true-black `#000000` AMOLED efficiency**.
- **Shared Core Logic:** Pure C++17 modules in `lib/core/` (`A2uiMicro`, `A2uiWidgets`, `A2uiTelemetry`, `SwarmNodeState`, `QuestionState`, plus new `OrbGeometry` & `OrbPowerState`) remain 100% platform-agnostic and unit-tested under `pio test -e native`.
- **Lifetime & Networking Safety:** Every firmware HTTP helper strictly follows the verified `WiFiClient`/`WiFiClientSecure`-before-`HTTPClient` + `http.setReuse(false)` rule enforced by `companion/test/firmwareHttpLifetime.test.ts`.
- **File Size Discipline:** Every source/test file stays strictly `< 500` lines.

---

## 3. Four-Milestone Vertical-Slice Roadmap

1. **Milestone 1 *(this spec's build target)* — Orb Foundation + Radial AMOLED A2UI + `ES8311` Chimes + Battery/RTC + HUD/MCP:**
   - `AXP2101` PMIC + battery/USB telemetry, `CO5300` 466×466 PSRAM canvas, `CST9217` tap/swipe touch, `PCF85063` RTC, `ES8311` speaker chimes + TTS playback, Wi-Fi/Tailscale + ESP-NOW Ch 1 fallback, 5 circular views, Always-On Watch Mode, Companion `/api/orb/*` routes + shared A2UI bridge, HUD `#orb-panel` with round clickable canvas mirror, `boardFlasher` target, USB discovery safety guards, and MCP tools/resources.
2. **Milestone 2 — Two-Way Voice Walkie-Talkie (`ES7210` + `ES8311` + Hybrid Companion Voice Brain):**
   - Hold-to-talk captures 16 kHz mono PCM from `ES7210` into PSRAM → POSTs to `/api/orb/voice` → Hybrid Companion Voice Brain (fast local Mac STT + deterministic Swarm commands + macOS TTS out-of-the-box, with optional Gemini/LLM conversational agent when API key is configured) → spoken reply via `ES8311`.
3. **Milestone 3 — Field GPS Radar, Geofence & MicroSD Flight Recorder (`LC76G` + `SD_MMC`):**
   - NMEA parser (`lib/core/GpsNmea`), Home-Base Haversine distance & bearing radar dial, automatic `At Desk` / `Away` geofence badge in HUD/MCP, and GPX + Swarm event flight recorder on microSD.
4. **Milestone 4 — BLE Proximity & Smart Power Polish (`BLE 5` + optional `QMI8658` raise-to-wake):**
   - BLE proximity awareness (Mac/phone beacon), adaptive LiPo sleep tuning, and final craft polish.

---

## 4. Milestone 1 Detailed Design

### 4.1 Circular UI & 5 Swipeable Views (`466×466`, Radius `233 px`)

All interactive touch zones stay strictly inside the safe circular inset (`r ≤ 215 px`) with an outer `8 px` perimeter arc reserved for live status/battery telemetry. Left/right swipe cycles views; tapping perimeter indicators or buttons triggers actions immediately with an `ES8311` tap chime.

1. **View 1 — `orb` (Orb Core — Default Active View):**
   - **Outer Arc (`r=224..230`):** Split glowing arc — top sweep shows LiPo battery `%` (emerald/amber/rose, pulsing gently when charging), bottom sweep shows active task progress or Swarm pulse.
   - **Orbital Swarm Ring (`r=194`):** Up to 8 active Swarm Faces / Super-Nodes orbit at evenly spaced angles as mood-colored glowing pips with short `#slot` / tag callouts (tapping a pip sends `tile:<idx>` to inspect that Face).
   - **Center Core (`r=138`):** Large, expressive, true-black AMOLED Swarm Face (`OrbFaceArt`) reacting to the dominant swarm mood (`Idle`, `Thinking`, `Coding`, `NeedsInput`, `Done`, `Error`, `Sleep`), plus compact headline/subtext and bottom pill buttons (`Brief Me` → action `speak`, `Mute` → action `mute`).
2. **View 2 — `swarm` (Swarm Radar):**
   - Concentric radar rings (`r=75, 145, 205`) with up to 8 tappable circular node badges arranged radially (`#slot`, short label, mood color ring). Tapping any node sends `tile:<idx>` to inspect/identify that Swarm Face.
3. **View 3 — `card` (A2UI Surface & Interactive Questions — Auto-Foregrounded on Incoming Question/Alert):**
   - Renders any A2UI v0.9 surface pushed from Companion HUD or MCP: title pill at top arc, headline + wrapped body in the wide center chord (`x: 56..410`), optional KPI metric pills / radial progress ring / interactive widgets (`toggle`, `check`, `slider`, `segmented`), stack pager (`< 1/3 >`) when multiple inbox cards exist, and circular-chord action buttons at the bottom (supporting up to 4 buttons for multi-choice Swarm Questions).
4. **View 4 — `watch` (Always-On Pocket Watch Face):**
   - Pure `#000000` background, crisp large `HH:MM` digital time + date from `PCF85063` RTC (works 100% offline), thin seconds/mood halo arc around the rim, tiny battery `%` + link icon (`WIFI` / `NOW` / `OFFLINE`).
5. **View 5 — `deck` (Orb Controls & Health):**
   - Circular-framed controls for Brightness (`25–100%`), Speaker Volume (`0–100%` / Mute), Theme Selector (`Console | Amber | Phosphor | Daylight`), Link Info (`Wi-Fi RSSI` / `ESP-NOW`), Battery (`%`, `mV`, `USB/BAT`), and live health (`Up`, `Boot #`, `Heap`, `PSRAM`).

### 4.2 Always-On Pocket Companion Power State Machine (`lib/core/OrbPowerState`)

Pure C++17 state machine unit-tested under `pio test -e native`:

| Power Source | Idle Timer | State | Display / Radio Behavior | Poll Cadence | Wake Triggers |
|---|---|---|---|---|---|
| **USB (`VBUS` present)** | Any | `Active` | User brightness (default `85%`), `WiFi.setSleep(false)` | `1.5 s` Wi-Fi / live ESP-NOW | — |
| **Battery (unplugged)** | `0..25 s` | `Active` | User brightness (default `75%`), `WiFi.setSleep(false)` | `2.0 s` | — |
| **Battery (unplugged)** | `25 s..180 s` | `DimWatch` | Auto-switches to `watch` face at `18%` brightness (`#000000` bg), `WiFi.setSleep(false)` | `4.0 s` | Tap, `BOOT`/`PWR`, incoming Question/Alert/Identify/Micro-Message |
| **Battery (unplugged)** | `> 180 s` | `ScreenOff` | `CO5300` display sleep (`0%`), **`WiFi.setSleep(true)` modem sleep** (NOT `esp_deep_sleep` — keeps live sync & instant wake), `CST9217` power rail stays powered so `INT=11` wakes immediately | `8.0 s` | Tap (`INT=11`), `BOOT`/`PWR`, incoming Question/Alert/Identify |

- **Low-battery guard (`battPct ≤ 10%` on battery):** Caps active brightness at `40%`, skips non-critical chimes, shows amber/rose battery halo.

### 4.3 Audio Chimes & TTS Playback (`src/orb/OrbAudio.h/.cpp` — Milestone 1)

- Initializes `ES8311` (`0x18`) over shared `Wire` + ESP-IDF 5.x **`driver/i2s_std.h`** TX channel (`16 kHz`, 16-bit, Philips 2-slot stereo duplicating mono sample to L/R, `MCLK = 256 × 16000 = 4.096 MHz`, pins `MCLK=42, BCLK=9, WS=45, DOUT=8`).
- Gates `PA_CTRL` (`GPIO 46`) `HIGH` immediately before playback and `LOW` 30 ms after ramp-down to zero (eliminating idle hiss and battery draw).
- Synthesizes smooth pop-free 16-bit sine chimes (`boot`, `tap`, `chime`, `done`, `thinking`, `alert`, `question`, `error`, `ack`, `identify`).
- Supports `playPcm8k(uint8_t* data, size_t len)`: converts `CydTtsAudioEngine`'s unsigned 8-bit 8 kHz PCM via `(int16_t(u8) - 128) << 8`, applies `speakerGainPct_`, and linearly upsamples 2× to `16 kHz` stereo so `/api/orb/audio/:id` spoken briefings work on Day 1!

### 4.4 Firmware Module Layout (`src/orb/` & `lib/core/`)

Every file strictly `< 500` lines:

- **`lib/core/OrbGeometry.h/.cpp`** *(native-testable)*:
  - Polar-to-Cartesian orbital placement (`computeOrbitalNodes`), circular chord safe-width math (`chordWidthAtY`), circular hit-testing (`hitTestCircle`, `hitTestOrbButtons`, `classifyOrbSwipe`), `OrbPowerState` state machine, and **`parseOrbSyncExtras(json, OrbSyncExtras&)`** (parses `serverEpoch`, `brightness`, `orbView` cleanly without mutating `A2uiMicro.h` for CYD).
- **`src/orb/OrbBoard.h`**: Verified pin constants, I²C addresses, `AXP2101` PMIC rail/ADC init + battery/USB/PWR-button reader, lightweight `Wire` drivers for `PCF85063` RTC and `TCA9554` I/O expander.
- **`src/orb/OrbDisplay.h/.cpp`**: `Arduino_ESP32QSPI` + `Arduino_CO5300(bus, 39, 0, 466, 466, 6, 0)` + PSRAM `Arduino_Canvas(466, 466)` wrapper, hardware brightness control, panel sleep/wake, crisp thick arc & circle primitives.
- **`src/orb/OrbTouch.h/.cpp`**: Lightweight direct `Wire` driver for `CST9217` (`0x5A`, `INT=11`, `RST=40`) + tap/swipe gesture detector with debounce.
- **`src/orb/OrbAudio.h/.cpp`**: `ES8311` (`0x18`) I²C setup + `driver/i2s_std.h` TX + `PA_CTRL=46` gating + pop-free chimes + 8-bit 8 kHz → 16-bit 16 kHz TTS playback.
- **`src/orb/OrbFaceArt.h`** & **`src/orb/OrbA2uiRenderer.h/.cpp`**: True-black AMOLED face art + 5 circular views (`orb`, `swarm`, `card`, `watch`, `deck`) + full-circle pulsing Identify overlay + NVS theme support (`Console`, `Amber`, `Phosphor`, `Daylight`).
- **`src/orb/OrbWifiSync.h/.cpp`**: NVS Wi-Fi/URL/token storage with exact USB CDC `wifi_config` JSON handler emitting **`# Wi-Fi config saved to NVS`** verbatim (matching `networkAdmin.ts:465` ACK contract!), safe `WiFiClient`/`WiFiClientSecure`-before-`HTTPClient` + `setReuse(false)` polling against `/api/orb/sync`, action posting to `/api/orb/action`, TTS fetch from `/api/orb/audio/:id`, and `PCF85063` RTC epoch sync.
- **`src/orb/OrbEspNowFallback.h/.cpp`**: 2.4 GHz ESP-NOW Ch 1 fallback (`SwarmPacket` receive/hello/question-answer), cleanly `deinit()`ed before STA Wi-Fi connects and restored after 3 Wi-Fi failures.
- **`src/orb/main_orb.cpp`**: Thin orchestrator initializing `Wire.begin(15, 14, 400000)` once → `AXP2101` → Display → Touch → RTC → Audio → Wi-Fi/ESP-NOW → Power State Machine → Renderer + 30 s `# ORB health ...` USB CDC heartbeat.

### 4.5 Companion, Web HUD, USB Safety & MCP Integration

- **Diagnostics Extension (`companion/src/cydDiagnostics.ts`):** Add optional `psram` / `psramFree` field to `CydDiagnosticsSample` & `CydDiagnosticsState` so both CYD and Orb share one clean reboot/health tracker.
- **Companion Harness & Routes (`companion/src/orbAgentHarness.ts`, `companion/src/orbRoutes.ts`):**
  - Reuses `a2uiCatalog.ts`, `a2uiLibrary.ts`, `cydInboxStack.ts`, `cydDiagnostics.ts`, `cydTtsAudio.ts`, and `cydWidgetActions.ts`.
  - **Device Endpoints (Bearer-protected):**
    - `GET /api/orb/sync?...&battPct=&battMv=&chg=&usb=&pwrState=&bright=&rst=&boot=&up=&heap=&minHeap=&psram=&stack=` → returns `CydSyncPayload` + `serverEpoch` + `brightness` + `orbView`.
    - `POST /api/orb/action` (Bearer OR loopback HUD click) → handles circular view switches, orbital tile taps, question answers, widget mutations, `speak`, `mute`, `brightness`, and `theme`.
    - `GET /api/orb/audio/:id` → serves cached 8 kHz PCM TTS clips.
  - **Admin HUD Endpoints (loopback-only — mirrors CYD's 5-route KISS pattern):**
    - `GET /api/orb/status`
    - `POST /api/orb/a2ui` (custom A2UI surface push; accepts `target?: "orb" | "all"`)
    - `POST /api/orb/preset` (5 A2UI library presets; accepts `target?: "orb" | "all"`)
    - `POST /api/orb/speak` (spoken briefing or chime)
    - `POST /api/orb/settings` (`view`, `theme`, `brightness`, `speakerGain`, `muted`, `chimesEnabled`, `voiceEnabled`)
  - **Server Modularity (`companion/src/server.ts` is already 490 lines):** Extract route/snapshot delegation helpers into `companion/src/serverDevices.ts` so `server.ts` stays comfortably `< 450` lines!
- **USB `VID 0x303A` Coexistence & Flasher Safety (Critical):**
  - **`portDiscovery.ts`:** Accept `excludedMacs?: readonly string[]` in `resolveConductorPort` so a plugged-in Swarm Orb (or CYD) with Espressif `VID 0x303A` can **never** hijack the Heltec Super-Conductor serial slot via `auto_first`.
  - **`rosterRoutes.ts`:** Update `handlePostFlashAutoEnroll` to skip C3/Super roster enrollment when `env === "orb_amoled_175"` or `env === "cyd_28_commander"`.
  - **`networkRoutes.ts`:** Update `enrichUsbBoards()` to recognize known `orbMac` (`boardKind: "orb"`, label `SWARM ORB · XX:XX`) and `cydMac` alongside Super-Nodes and C3 Faces.
  - **`boardFlasher.ts`:** Add `{ env: "orb_amoled_175", label: '1.75" Round AMOLED Swarm Orb (GPS)' }` to `FLASH_TARGETS`.
- **Mission Control Web HUD (`companion/public/`):**
  - Dedicated `#orb-panel` console card with a crisp circular HiDPI `<canvas id="orb-canvas">` mirror (`orb-canvas-renderer.js` + `orb-panel.js`) where clicking orbital pips, views, or buttons triggers real `/api/orb/action` calls.
  - Displays live battery pill (`87% · CHG` / `USB`), link pill (`WIFI LIVE` / `ESP-NOW`), power state (`ACTIVE` / `WATCH` / `SLEEP`), quick view controls (`Orb` · `Swarm` · `Watch` · `Deck`), `Brief Me`, `Chime`, `Speak Aloud`, brightness slider, A2UI preset buttons (with `Push to Both` option), and compact health strip (`Up`, `Boot #`, `Reset`, `Heap`, `PSRAM`, `Reboots`).
- **32Swarm MCP Server (`companion/src/mcp/swarmMcpOrb.ts`):**
  - Registers `swarm_orb_status`, `swarm_orb_surface` (with `target?: "orb" | "all"`), `swarm_orb_speak`, `swarm_orb_chime`, and resource `swarm://orb/status` alongside existing `companion/src/mcp/` modules.

---

## 5. Error Handling, Resilience & Verification Strategy

### 5.1 Hardware & Runtime Fault Tolerance
- **AXP2101 Bring-Up Guard:** If `AXP2101` fails I²C init, log diagnostic error on USB CDC and continue booting Wi-Fi/serial without crashing so the board remains flashable and debuggable.
- **PSRAM Canvas Guard:** Verify `Arduino_Canvas::begin()` succeeds in OPI PSRAM; if allocation ever fails, log diagnostic error, mark `displayReady_ = false` (never push odd-aligned unbuffered primitives to `CO5300`), and keep Wi-Fi/audio/serial alive.
- **ES8311 I²C/I²S Guard:** If audio codec fails init or speaker is unplugged, mark `audioReady_ = false` and skip playback cleanly with `PA_CTRL` kept `LOW`.
- **Wi-Fi ↔ ESP-NOW Resilience:** 3 consecutive Wi-Fi/HTTP failures cleanly disconnect STA, restore ESP-NOW Ch 1, and retry Wi-Fi every `15 s`.
- **Watchdog & Reboot Telemetry:** Persists `bootCount` in NVS `"swarm_diag"`, reports `rst`, `boot`, `up`, `heap`, `minHeap`, `psram`, `stack` on every sync, triggers automatic `ORB REBOOT` alerts in HUD Activity Feed + `~/Library/Logs/32swarm.log`.

### 5.2 Test-Driven Verification Plan
1. **Native C++17 Unity Tests (`pio test -e native`):**
   - `test_orb_geometry`: orbital node angles/positions stay inside `r ≤ 215`, chord widths, swipe classification, circular button hit-testing, `parseOrbSyncExtras`, and `OrbPowerState` transitions (`USB`, `Battery Active -> DimWatch -> ScreenOff`, alert wake, low-battery cap).
2. **Companion Vitest Suite (`npm --prefix companion test`):**
   - `orbAgentHarness.test.ts`: `/api/orb/sync` telemetry + `serverEpoch` + battery/power/PSRAM parsing, reboot detection, action handling (`view`, `tile`, `widget`, `question`, `speak`, `brightness`, `theme`), shared A2UI preset + `target: "all"`, loopback/Bearer auth guards, `portDiscovery` Orb-MAC exclusion, and `rosterRoutes` post-flash skip.
   - `firmwareHttpLifetime.test.ts`: automatically enforces `WiFiClient`-before-`HTTPClient` + `setReuse(false)` on `src/orb/OrbWifiSync.cpp`.
   - `mcp.test.ts` & `boardFlasher.test.ts`: MCP Orb tools/resources + `orb_amoled_175` flash target.
3. **Browser Playwright Test (`bash companion/test/hud.browser.sh`) & `impeccable detect --json --changed` (`[]`):**
   - Verifies `#orb-panel`, circular `#orb-canvas`, click interaction, battery/health strip, and 0 console errors.
4. **Live Hardware Verification on USB-C (`/dev/cu.usbmodem*`):**
   - Flash `[env:orb_amoled_175]`, confirm `AXP2101` battery reading, centered round `466×466` AMOLED display (`col_offset1 = 6`), `CST9217` touch/swipe, `ES8311` boot/tap chimes + TTS, `PCF85063` RTC sync, USB Wi-Fi provisioning from HUD, live `/api/orb/status`, and zero panics!
