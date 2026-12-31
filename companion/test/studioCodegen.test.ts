import { describe, expect, it } from "vitest";
import { generateOrbStudioHeader } from "../src/studioCodegen.js";
import { createStarterProject } from "../src/studioProfiles.js";
import { sanitizeStudioProject, serializeStudioYaml } from "../src/studioYaml.js";

describe("Phase 34: Studio C++17 Codegen & YAML Serialization", () => {
  it("emits valid C++17 OrbStudioLayout.h with exact enums, moodMask bitmask, and strict C-string escaping", () => {
    const project = createStarterProject("orb_amoled_175");
    project.screens = [
      {
        id: "custom_1",
        name: 'Test "Inject"\\Screen',
        bg: "black",
        swipeNav: true,
        elements: [
          {
            id: "btn_go",
            kind: "pill_button",
            x: 92,
            y: 322,
            w: 136,
            h: 58,
            label: 'Ship "v1"\n}; evil();',
            sublabel: "Ready\\OK",
            actionId: "speak",
            style: "success",
            accent: "emerald",
            textSize: 2,
            radius: 26,
            binding: "headline",
            interactive: true,
            visibleInMoods: ["idle", "done", "error"],
          },
          {
            id: "bri_step",
            kind: "stepper",
            x: 74,
            y: 92,
            w: 318,
            h: 58,
            label: "BRI",
            actionId: "brightness",
            accent: "amber",
            step: 15,
            binding: "brightness",
          },
        ],
      },
    ];

    const header = generateOrbStudioHeader(project);
    expect(header).toContain("#pragma once");
    expect(header).toContain('#include "OrbStudioTypes.h"');
    expect(header).toContain("#define ORB_STUDIO_BAKED_ENABLED 1");
    expect(header).toContain("namespace orb_studio {");
    expect(header).toContain("inline constexpr size_t BAKED_COUNT = 1;");
    expect(header).toContain("inline constexpr core::OrbStudioScreen kBakedScreens[1] = {");
    expect(header).toContain("core::OrbStudioKind::PillButton");
    expect(header).toContain("core::OrbStudioKind::Stepper");
    expect(header).toContain("core::OrbStudioBinding::Headline");
    expect(header).toContain("core::OrbStudioBinding::Brightness");
    expect(header).toContain("core::A2uiButtonStyle::Success");
    expect(header).toContain("core::A2uiAccent::Emerald");
    // idle (1<<0) | done (1<<4) | error (1<<5) = 0x01 | 0x10 | 0x20 = 0x31
    expect(header).toContain("0x31u");
    // omitted visibleInMoods -> 0x7Fu
    expect(header).toContain("0x7Fu");
    // Injection payload must be escaped & never break out of string literal
    expect(header).not.toContain('"}; evil();');
    expect(header).toContain('\\"v1\\"');
  });

  it("emits disabled reset stub when reset=true", () => {
    const stub = generateOrbStudioHeader(createStarterProject("orb_amoled_175"), { reset: true });
    expect(stub).toContain("#define ORB_STUDIO_BAKED_ENABLED 0");
    expect(stub).toContain("inline constexpr size_t BAKED_COUNT = 0;");
    expect(stub).toContain("inline constexpr core::OrbStudioScreen kBakedScreens[1] = {};");
  });

  it("serializes deterministic YAML and sanitizes untrusted project payloads", () => {
    const project = createStarterProject("orb_amoled_175");
    const yaml = serializeStudioYaml(project);
    expect(yaml).toContain("schemaVersion: 1");
    expect(yaml).toContain("deviceId: orb_amoled_175");
    expect(yaml).toContain("screens:");
    expect(yaml).toContain("elements:");

    const sanitized = sanitizeStudioProject("orb_amoled_175", {
      name: "  My\nOrb\tStudio  ",
      previewMood: "coding",
      previewTheme: "phosphor",
      screens: [
        {
          id: "bad id!!",
          name: "Custom",
          elements: [
            { id: "e1", kind: "pill_button", x: 100.7, y: 200.2, w: 120, h: 58, label: "Go" },
            { id: "bad", kind: "nonexistent_kind", x: 0, y: 0, w: 10, h: 10 },
          ],
        },
      ],
    });
    expect(sanitized.ok).toBe(true);
    if (sanitized.ok) {
      expect(sanitized.project.name).toBe("My Orb Studio");
      expect(sanitized.project.screens[0]!.elements).toHaveLength(1);
      expect(sanitized.project.screens[0]!.elements[0]!.x).toBe(101);
    }
  });
});
