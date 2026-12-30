# 32Swarm Orb (Milestone 1) Implementation Plan

> **For agentic workers:** Use parallel subagents (`Firmware Implementation Engineer` + `Companion & Web HUD Engineer`) for independent tracks, followed by mandatory `QA Reviewer` verification and live hardware flashing. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Bring the Waveshare `ESP32-S3-Touch-AMOLED-1.75-G` (SKU `31264`) online as a first-class **32Swarm Orb** with `AXP2101` PMIC/battery, centered `CO5300` `466×466` PSRAM AMOLED, `CST9217` tap/swipe touch, `PCF85063` RTC, `ES8311` chimes + TTS, Wi-Fi/Tailscale + ESP-NOW Ch 1 fallback, 5 circular views, Always-On Watch Mode, Companion `/api/orb/*` API, Mission Control circular `#orb-panel`, `boardFlasher` target, and MCP tools.

**Architecture:** Approach A from `docs/superpowers/specs/2026-12-29-swarm-orb-design.md` — `Arduino_GFX` `CO5300` (`col_offset1 = 6`) + full-frame `466×466` 16-bit OPI PSRAM canvas (`Arduino_Canvas`), shared `lib/core` pure C++17 geometry/power/A2UI modules, lightweight direct `Wire` drivers for `CST9217`/`PCF85063`/`TCA9554`/`ES8311`, ESP-IDF 5.x `driver/i2s_std.h`, and Companion `OrbAgentHarness` sharing `a2uiCatalog`/`a2uiLibrary`/`cydTtsAudio`/`cydDiagnostics`.

**Tech Stack:** PlatformIO (`espressif32 @ 8.0.0`, `arduino-esp32 @ 3.3.12`), `GFX Library for Arduino@^1.5.5`, `XPowersLib@^0.2.7`, Unity native tests, Node.js/TypeScript + Vitest + Playwright CLI.

---

## Chunk 1: Firmware Core, Hardware Drivers & Circular AMOLED UI (`Track 1`)

### Task 1: Native-Testable Circular Geometry, Power State & Sync Extras
- **Files:** Create `lib/core/OrbGeometry.h`, `lib/core/OrbGeometry.cpp`, `test/test_orb_geometry/test_orb_geometry.cpp`.
- [ ] Write failing Unity tests covering `computeOrbitalNodes` (all `r ≤ 215`), `chordWidthAtY`, `hitTestOrbButtons`, `classifyOrbSwipe`, `OrbPowerState` transitions (`USB`, `Active -> DimWatch -> ScreenOff`, wake triggers, `≤ 10%` low-battery cap), and `parseOrbSyncExtras` (`serverEpoch`, `brightness`, `orbView`).
- [ ] Run `pio test -e native -f test_orb_geometry` → verify RED.
- [ ] Implement `lib/core/OrbGeometry.h/.cpp` (`< 350` lines) → run `pio test -e native` → verify GREEN.

### Task 2: PlatformIO Target & Verified Hardware Drivers
- **Files:** Modify `platformio.ini`; Create `src/orb/OrbBoard.h`, `src/orb/OrbDisplay.h/.cpp`, `src/orb/OrbTouch.h/.cpp`, `src/orb/OrbAudio.h/.cpp`.
- [ ] Update `[env:esp32c3_oled]` `build_src_filter` to add `-<orb/>`; add `[env:orb_amoled_175]` (`qio_opi`, `psram_type = opi`, `16MB`, `default_16MB.csv`, `-DARDUINO_LOOP_STACK_SIZE=16384`, `GFX Library for Arduino@^1.5.5`, `XPowersLib@^0.2.7`).
- [ ] Implement `OrbBoard.h`: safe `AXP2101` init (enables battery/VBUS ADCs without blindly forcing undocumented voltages, reads `battPct`/`battMv`/`charging`/`usbPower`/PWR-button IRQ), `PCF85063` BCD RTC read/write, and `TCA9554` helpers.
- [ ] Implement `OrbDisplay.h/.cpp`: `Arduino_ESP32QSPI` (`CS=12, SCK=38, D0..D3=4..7`) + `Arduino_CO5300(bus, 39, 0, 466, 466, 6, 0)` + PSRAM `Arduino_Canvas(466, 466)`, brightness/sleep/wake, thick arc/ring helpers.
- [ ] Implement `OrbTouch.h/.cpp`: direct `Wire` `CST9217` (`0x5A`, `0xD000`, `0xAB` ACK, `INT=11`, `RST=40`) + tap/swipe detector.
- [ ] Implement `OrbAudio.h/.cpp`: start `driver/i2s_std.h` TX (`16 kHz`, `MCLK=42, BCLK=9, WS=45, DOUT=8`) FIRST, drop clock GPIO drive strength to `GPIO_DRIVE_CAP_0`, configure `ES8311` (`0x18`), gate `PA_CTRL=46` around chimes & 8-bit 8 kHz → 16-bit 16 kHz TTS playback.

### Task 3: Circular AMOLED Renderer, Wi-Fi/ESP-NOW Sync & Main Entrypoint
- **Files:** Create `src/orb/OrbFaceArt.h`, `src/orb/OrbA2uiRenderer.h/.cpp`, `src/orb/OrbWifiSync.h/.cpp`, `src/orb/OrbEspNowFallback.h/.cpp`, `src/orb/main_orb.cpp`.
- [ ] Implement `OrbFaceArt.h` & `OrbA2uiRenderer.h/.cpp` for all 5 circular views (`orb`, `swarm`, `card`, `watch`, `deck`), Identify overlay, and 4 NVS themes (`Console`, `Amber`, `Phosphor`, `Daylight`).
- [ ] Implement `OrbWifiSync.h/.cpp` with `WiFiClient`/`WiFiClientSecure` strictly BEFORE `HTTPClient` + `http.setReuse(false)` + `# Wi-Fi config saved to NVS` USB ACK + `/api/orb/sync`, `/api/orb/action`, `/api/orb/audio/:id`.
- [ ] Implement `OrbEspNowFallback.h/.cpp` and `main_orb.cpp` (single `Wire.begin(15, 14, 400000)`, 30 s `# ORB health ...` heartbeat).
- [ ] Verify `pio test -e native` and ALL 4 builds (`orb_amoled_175`, `cyd_28_commander`, `heltec_v4_super`, `esp32c3_oled`) pass with 0 warnings.

---

## Chunk 2: Companion Backend, USB Coexistence, MCP & Circular HUD (`Track 2`)

### Task 4: Companion Harness, Routes, Diagnostics & USB Safety
- **Files:** Create `companion/test/orbAgentHarness.test.ts`, `companion/src/orbAgentHarness.ts`, `companion/src/orbRoutes.ts`, `companion/src/serverDevices.ts`, `companion/src/mcp/swarmMcpOrb.ts`; Modify `companion/src/cydDiagnostics.ts`, `companion/src/server.ts`, `companion/src/portDiscovery.ts`, `companion/src/rosterRoutes.ts`, `companion/src/networkRoutes.ts`, `companion/src/boardFlasher.ts`, `companion/src/mcp/swarmMcpServer.ts`, `companion/src/mcp/swarmMcpResources.ts`.
- [ ] Write failing Vitest suite `companion/test/orbAgentHarness.test.ts` (sync telemetry + battery + PSRAM + `serverEpoch`, reboot alert, 5 admin routes + `target: "all"`, `portDiscovery` Orb-MAC exclusion, `rosterRoutes` post-flash skip, `networkRoutes` Orb labeling, `boardFlasher` target, MCP tools/resource) → verify RED.
- [ ] Implement `OrbAgentHarness`, `orbRoutes`, `serverDevices` extraction (`server.ts < 450` lines), USB safety guards, `boardFlasher` target, and `swarmMcpOrb.ts` → run `typecheck` & `vitest` → verify GREEN.

### Task 5: Mission Control Circular `#orb-panel` & Interactive Canvas Mirror
- **Files:** Create `companion/public/js/orb-canvas-renderer.js`, `companion/public/js/orb-panel.js`; Modify `companion/public/index.html`, `companion/public/css/console-panels.css`, `companion/public/js/app.js`, `companion/test/hud.browser.sh`.
- [ ] Render `#orb-panel` next to `#cyd-panel` with crisp round HiDPI `<canvas id="orb-canvas">` mirror (accessible buttons alongside canvas, zero `canvas-html`), battery/charging/link/power badges, view buttons (`Orb`, `Swarm`, `Watch`, `Deck`), `Brief Me`, `Chime`, `Speak Aloud`, brightness slider, preset buttons (`Orb` / `Both`), and health strip.
- [ ] Add `#orb-panel` assertions to `companion/test/hud.browser.sh` and verify `impeccable detect --json --changed` returns `[]`.

---

## Chunk 3: Mandatory QA Review, Live USB-C Flash & Git Push

- [ ] Dispatch `QA Reviewer` across all Track 1 & Track 2 changes; resolve any findings.
- [ ] Flash `[env:orb_amoled_175]` live onto `/dev/cu.usbmodem31301`, verify USB CDC boot & peripheral health (`AXP2101`, `CO5300`, `CST9217`, `PCF85063`, `ES8311`), reload LaunchAgent with `--lan`, run `bash companion/test/hud.browser.sh`, and verify live Orb status.
- [ ] Commit and push cleanly to `origin/main`.
