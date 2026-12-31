import { describe, expect, it } from "vitest";
import { DEVICE_PROFILES } from "../src/studioProfiles.js";
import { lintStudioScreen } from "../src/studioLinter.js";
import type { StudioScreen } from "../src/studioTypes.js";
// @ts-expect-error Vanilla browser ESM mirror without .d.ts
import { lintStudioScreen as lintStudioScreenBrowser } from "../public/studio/studio-linter.js";

describe("Phase 34: Studio Constraint Linter (TS + Browser ESM parity)", () => {
  const orb = DEVICE_PROFILES.orb_amoled_175;
  const c3 = DEVICE_PROFILES.esp32c3_oled;

  it("flags all 7 lint codes accurately on Swarm Orb", () => {
    const screen: StudioScreen = {
      id: "lint_test",
      name: "Lint Test",
      swipeNav: true,
      elements: [
        // 1. OUTSIDE_BEZEL (error): top-left corner at (10,10) is r=315 > 233
        { id: "out_bezel", kind: "pill_button", x: 10, y: 10, w: 60, h: 58, label: "Out" },
        // 2. OUTSIDE_SAFE_ZONE (warn): inside R=233 but outside R_safe=215
        { id: "near_rim", kind: "text", x: 205, y: 10, w: 56, h: 20, label: "Rim", textSize: 1 },
        // 3. TOUCH_TOO_SMALL (warn): 40x36 < 52px (5.0mm at 266 PPI)
        { id: "tiny_btn", kind: "pill_button", x: 190, y: 160, w: 40, h: 36, label: "Ok" },
        // 4. HITBOX_OVERLAP (error): overlaps tiny_btn (within 4px gap)
        { id: "overlap_btn", kind: "toggle", x: 220, y: 165, w: 60, h: 54, label: "Tog" },
        // 5. SWIPE_CONFLICT (warn): horizontal slider on swipeNav=true screen
        { id: "bad_slider", kind: "slider", x: 120, y: 240, w: 220, h: 56, label: "Vol" },
        // 6. TEXT_CLIP (warn): label 20 chars * 6 * 2 = 240px > w(80)-12
        { id: "clipped", kind: "text", x: 180, y: 320, w: 80, h: 24, label: "SUPER LONG HEADLINE!", textSize: 2 },
      ],
    };

    const issues = lintStudioScreen(screen, orb);
    const codes = new Set(issues.map((i) => i.code));
    expect(codes.has("OUTSIDE_BEZEL")).toBe(true);
    expect(codes.has("OUTSIDE_SAFE_ZONE")).toBe(true);
    expect(codes.has("TOUCH_TOO_SMALL")).toBe(true);
    expect(codes.has("HITBOX_OVERLAP")).toBe(true);
    expect(codes.has("SWIPE_CONFLICT")).toBe(true);
    expect(codes.has("TEXT_CLIP")).toBe(true);

    expect(issues.find((i) => i.code === "OUTSIDE_BEZEL")?.severity).toBe("error");
    expect(issues.find((i) => i.code === "HITBOX_OVERLAP")?.severity).toBe("error");
    expect(issues.find((i) => i.code === "TOUCH_TOO_SMALL")?.message).toMatch(/mm/);

    // Exact parity between TS server linter and browser ESM linter!
    const browserIssues = lintStudioScreenBrowser(screen, orb);
    expect(browserIssues).toEqual(issues);
  });

  it("flags ELEMENT_LIMIT (> 16 elements) and suppresses touch lint on non-touch OLEDs", () => {
    const tooMany: StudioScreen = {
      id: "many",
      name: "Too Many",
      elements: Array.from({ length: 17 }, (_, idx) => ({
        id: `el_${idx}`,
        kind: "text",
        x: 190,
        y: 120 + idx * 10,
        w: 60,
        h: 10,
        label: `E${idx}`,
        textSize: 1,
      })),
    };
    const limitIssues = lintStudioScreen(tooMany, orb);
    expect(limitIssues.some((i) => i.code === "ELEMENT_LIMIT" && i.severity === "error")).toBe(true);
    expect(lintStudioScreenBrowser(tooMany, orb)).toEqual(limitIssues);

    // Non-touch C3 OLED suppresses TOUCH_TOO_SMALL & SWIPE_CONFLICT
    const c3Screen: StudioScreen = {
      id: "c3_main",
      name: "C3 Face",
      swipeNav: true,
      elements: [
        { id: "btn_small", kind: "pill_button", x: 10, y: 10, w: 20, h: 12, label: "Go" },
        { id: "sli", kind: "slider", x: 10, y: 24, w: 50, h: 10, label: "V" },
      ],
    };
    const c3Issues = lintStudioScreen(c3Screen, c3);
    expect(c3Issues.some((i) => i.code === "TOUCH_TOO_SMALL")).toBe(false);
    expect(c3Issues.some((i) => i.code === "SWIPE_CONFLICT")).toBe(false);
    expect(lintStudioScreenBrowser(c3Screen, c3)).toEqual(c3Issues);
  });

  it("reports zero error-severity issues on all 5 starter Orb screens", () => {
    for (const screen of orb.starterScreens) {
      const issues = lintStudioScreen(screen, orb);
      const errors = issues.filter((i) => i.severity === "error");
      expect(errors, `Screen ${screen.id}: ${errors.map((e) => e.message).join("; ")}`).toEqual([]);
      expect(lintStudioScreenBrowser(screen, orb)).toEqual(issues);
    }
  });
});
