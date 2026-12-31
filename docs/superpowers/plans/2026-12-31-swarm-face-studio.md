# 32Swarm Face Studio Implementation Plan

> **For agentic workers:** Execute Track 1 (Firmware Studio Runtime) and Track 2 (Companion Backend, Codegen, MCP & `/studio` WYSIWYG UI) in parallel with strict TDD (Red → Green), then run Mandatory QA Review, Live Hardware Flash + Preview Verification, and Git push.

**Goal:** Deliver a browser-based, device-adaptive WYSIWYG Swarm Face editor at `/studio` (Orb active first with all 5 views + `+ New Screen`, plus CYD/Heltec/C3 display profiles), live ergonomic constraint linting, JSON/YAML export & MCP access, 1-second interactive Wi-Fi Live Preview on the real Swarm Orb, and deterministic Bake & Flash to `src/orb/OrbStudioLayout.h`.

**Architecture:** Approved Approach A in `docs/superpowers/specs/2026-12-31-swarm-face-studio-design.md`. One declarative `StudioProjectDoc` drives the browser canvas, linter (`studioLinter.ts` + `studio-linter.js` parity), JSON/YAML exporter, compact `< 2 KB` Orb Live Preview wire format (`GET /api/orb/studio`), and C++17 `constexpr` firmware header codegen (`src/orb/OrbStudioLayout.h`).

**Tech Stack:** C++17 + PlatformIO (`espressif32 @ 8.0.0`, `Arduino_GFX`, Unity native tests), Node.js/TypeScript + Vitest, vanilla ES modules + HTML5 Canvas + Playwright CLI.

---

## Chunk 1: Track 1 — Orb Firmware Studio Runtime & Baked Layout

- **Files:** `lib/core/OrbGeometry.h/.cpp`, `lib/core/OrbStudioTypes.h/.cpp`, `test/test_orb_studio/test_orb_studio.cpp`, `src/orb/OrbStudioLayout.h`, `src/orb/OrbStudioRenderer.h/.cpp`, `src/orb/OrbInputActions.h`, `src/orb/OrbWifiSync.h/.cpp`, `src/orb/main_orb.cpp`.
- [ ] Write failing Unity tests in `test/test_orb_studio/test_orb_studio.cpp` (parser, `moodMask`, bounds/clamping, `<= 16` cap, `hitTestStudioScreen`, `parseOrbSyncExtras` `studioRev`) → verify RED.
- [ ] Implement `OrbStudioTypes.h/.cpp` & `studioRev` in `OrbGeometry.h/.cpp` → verify GREEN (`pio test -e native`).
- [ ] Extract `src/orb/OrbInputActions.h` from `main_orb.cpp` so `main_orb.cpp < 450` lines.
- [ ] Implement `OrbStudioLayout.h` (`ORB_STUDIO_BAKED_ENABLED 0` stub), `OrbStudioRenderer.h/.cpp`, `OrbWifiSync::fetchStudioScreen` (`WiFiClient`-first + `setReuse(false)` + `<= 4096 B`), and 5-tier render precedence + swipe-exits-preview (`studio:clear`) in `main_orb.cpp`.
- [ ] Verify `pio test -e native`, all 4 firmware builds (`0` warnings), and `firmwareHttpLifetime.test.ts` (GREEN).

## Chunk 2: Track 2 — Companion Backend, Codegen, MCP & `/studio` Frontend

- **Files:** `companion/src/httpUtils.ts`, `studioTypes.ts`, `studioProfiles.ts`, `studioLinter.ts`, `studioYaml.ts`, `studioCodegen.ts`, `studioService.ts`, `studioRoutes.ts`, `orbAgentHarness.ts`, `orbRoutes.ts`, `serverDevices.ts`, `server.ts`, `mcp/swarmMcpStudio.ts`, `mcp/swarmMcpServer.ts`, `mcp/swarmMcpResources.ts`, `mcp/stdioServer.ts`, `companion/public/index.html`, `studio.html`, `studio.css`, `studio/studio-{state,linter,canvas,inspector,app}.js`, `companion/test/studio{Linter,Codegen,Routes}.test.ts`, `companion/test/studio.browser.sh`.
- [ ] Write failing Vitest suites (`studioLinter.test.ts`, `studioCodegen.test.ts`, `studioRoutes.test.ts`) → verify RED.
- [ ] Implement static `/studio` route + `PUT` CORS, device profiles + 5 Orb starter templates, linter, YAML exporter, C++17 codegen (`repoRoot`-relative + `{ reset: true }`), `StudioService` (`~/.config/swarm-faces/studio/`), loopback `403` + `415` routes, `GET /api/orb/studio`, `studio:clear`/`view:next`, and MCP resources/tools (`swarmMcpServer` + `stdioServer`) → verify GREEN.
- [ ] Build 3-pane `/studio` workspace (`studio.html`, `studio.css`, 5 modular JS files, zero `innerHTML`, `drag` pointer-capture + keyboard nudge + `Escape` cancel + `1:1 mm` zoom + live linter overlays + Export/Import + Live Preview + Bake & Flash via `/api/flash/start` & `/api/flash/status`).
- [ ] Write & run `companion/test/studio.browser.sh`, re-run `hud.browser.sh`, `typecheck`, full `vitest`, and `impeccable detect --json --changed` (`[]`).

## Chunk 3: Mandatory QA Review, Live USB-C Flash, Live Preview Test & Git Push

- [ ] Dispatch `QA Reviewer` across Track 1 & Track 2; resolve any findings.
- [ ] Flash `orb_amoled_175` over USB-C, restart LaunchAgent (`--lan`), verify live `/api/studio/preview/orb` round-trip on the physical Orb + `studio.browser.sh` PASS.
- [ ] Commit & push Phase 34 cleanly to `origin/main`.
