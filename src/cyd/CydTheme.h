#pragma once

#include <Preferences.h>
#include <cstdint>

#include "A2uiMicro.h"
#include "CydFaceArt.h"

namespace cydtheme {

struct CydPalette {
    uint32_t bg;
    uint32_t panel;
    uint32_t border;
    uint32_t text;
    uint32_t muted;
    uint32_t accentDefault;
    uint32_t primaryFill;
    uint32_t secondaryFill;
    uint32_t ghostFill;
    uint32_t disabledFill;
    uint32_t disabledBorder;
    uint32_t disabledText;
    uint32_t successFill;
    uint32_t dangerFill;
    uint32_t tabActiveFill;
    uint32_t tabIdleFill;
    bool isLight;
};

inline CydPalette paletteForTheme(core::A2uiTheme theme) {
    switch (theme) {
        case core::A2uiTheme::Amber:
            return {
                0x0C0804u, 0x1A1107u, 0x452A0Du, 0xFEF3C7u, 0xB48A5Au, 0xFFB000u,
                0x3B2308u, 0x26180Au, 0x160E06u, 0x100B05u, 0x2B1B09u, 0x6B4E2Au,
                0x13331Cu, 0x3D1418u, 0x3B2308u, 0x1A1107u, false
            };
        case core::A2uiTheme::Phosphor:
            return {
                0x040C07u, 0x0B1C12u, 0x1A422Bu, 0xDCFCE7u, 0x6AA882u, 0x22C55Eu,
                0x0C351Du, 0x11261Au, 0x08150Du, 0x061009u, 0x132E1Eu, 0x3F6E52u,
                0x0F3D24u, 0x3B151Cu, 0x0C351Du, 0x0B1C12u, false
            };
        case core::A2uiTheme::Daylight:
            return {
                0xF1F5F9u, 0xFFFFFFu, 0xCBD5E1u, 0x0F172Au, 0x475569u, 0x0284C7u,
                0xE0F2FEu, 0xE2E8F0u, 0xF8FAFCu, 0xF1F5F9u, 0xCBD5E1u, 0x94A3B8u,
                0xDCFCE7u, 0xFFE4E6u, 0xE0F2FEu, 0xFFFFFFu, true
            };
        case core::A2uiTheme::Console:
        default:
            return {
                0x080B10u, 0x111824u, 0x253348u, 0xF1F5F9u, 0x7A8EA8u, 0x38BDF8u,
                0x0E2A3Fu, 0x162032u, 0x0D131Fu, 0x0A0E16u, 0x1E293Bu, 0x475569u,
                0x0F3D2Eu, 0x3F1420u, 0x0E2A3Fu, 0x111824u, false
            };
    }
}

inline uint32_t resolveAccent(const CydPalette& pal, core::A2uiTheme theme, core::A2uiAccent a) {
    if (theme == core::A2uiTheme::Daylight) {
        switch (a) {
            case core::A2uiAccent::Emerald: return 0x059669u;
            case core::A2uiAccent::Amber:   return 0xD97706u;
            case core::A2uiAccent::Lime:    return 0x4D7C0Fu;
            case core::A2uiAccent::Rose:    return 0xE11D48u;
            case core::A2uiAccent::Indigo:  return 0x4F46E5u;
            case core::A2uiAccent::White:
            case core::A2uiAccent::Cyan:
            default:                        return pal.accentDefault;
        }
    }
    if (theme == core::A2uiTheme::Amber) {
        switch (a) {
            case core::A2uiAccent::Emerald: return 0x4ADE80u;
            case core::A2uiAccent::Lime:    return 0xA3E635u;
            case core::A2uiAccent::Rose:    return 0xFB7185u;
            case core::A2uiAccent::Indigo:  return 0xFBBF24u;
            case core::A2uiAccent::Amber:
            case core::A2uiAccent::White:
            case core::A2uiAccent::Cyan:
            default:                        return pal.accentDefault;
        }
    }
    if (theme == core::A2uiTheme::Phosphor) {
        switch (a) {
            case core::A2uiAccent::Amber:   return 0xFACC15u;
            case core::A2uiAccent::Lime:    return 0x86EFACu;
            case core::A2uiAccent::Rose:    return 0xF87171u;
            case core::A2uiAccent::Indigo:  return 0x34D399u;
            case core::A2uiAccent::Emerald:
            case core::A2uiAccent::White:
            case core::A2uiAccent::Cyan:
            default:                        return pal.accentDefault;
        }
    }
    return (a == core::A2uiAccent::White) ? pal.accentDefault : cydface::accentHex(a);
}

inline core::A2uiAccent moodAccent(core::SwarmMood m) {
    switch (m) {
        case core::SwarmMood::Coding:     return core::A2uiAccent::Emerald;
        case core::SwarmMood::NeedsInput: return core::A2uiAccent::Amber;
        case core::SwarmMood::Done:       return core::A2uiAccent::Lime;
        case core::SwarmMood::Error:      return core::A2uiAccent::Rose;
        case core::SwarmMood::Sleep:      return core::A2uiAccent::Indigo;
        case core::SwarmMood::Thinking:
        case core::SwarmMood::Idle:
        default:                          return core::A2uiAccent::Cyan;
    }
}

inline uint32_t onAccentText(const CydPalette& pal) {
    return pal.isLight ? 0xFFFFFFu : pal.bg;
}

inline core::A2uiTheme loadSavedTheme() {
    Preferences prefs;
    uint8_t raw = 0;
    if (prefs.begin("swarm_ui", true)) {
        raw = prefs.getUChar("theme", 0);
        prefs.end();
    }
    if (raw > static_cast<uint8_t>(core::A2uiTheme::Daylight)) raw = 0;
    return static_cast<core::A2uiTheme>(raw);
}

inline void saveThemeToNvs(core::A2uiTheme t) {
    Preferences prefs;
    if (prefs.begin("swarm_ui", false)) {
        prefs.putUChar("theme", static_cast<uint8_t>(t));
        prefs.end();
    }
}

} // namespace cydtheme
