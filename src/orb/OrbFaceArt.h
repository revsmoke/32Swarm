#pragma once

#include <Arduino_GFX_Library.h>
#include <Preferences.h>
#include <cstdint>
#include <cstdio>
#include <cstring>

#include "A2uiMicro.h"
#include "OrbBoard.h"
#include "OrbDisplay.h"
#include "OrbGeometry.h"
#include "SwarmProtocol.h"

namespace orbface {

struct OrbPalette {
    uint16_t bg;
    uint16_t panel;
    uint16_t border;
    uint16_t text;
    uint16_t muted;
    uint16_t accentDefault;
    uint16_t primaryFill;
    uint16_t secondaryFill;
    uint16_t successFill;
    uint16_t dangerFill;
    uint16_t disabledFill;
    uint16_t disabledText;
    bool isLight;
};

inline uint16_t c565(uint32_t hex) { return OrbDisplay::rgb565(hex); }

inline OrbPalette paletteForTheme(core::A2uiTheme theme) {
    switch (theme) {
        case core::A2uiTheme::Amber:
            return {c565(0x000000u), c565(0x181006u), c565(0x452A0Du), c565(0xFEF3C7u),
                    c565(0xB48A5Au), c565(0xFFB000u), c565(0x3B2308u), c565(0x26180Au),
                    c565(0x13331Cu), c565(0x3D1418u), c565(0x100B05u), c565(0x6B4E2Au), false};
        case core::A2uiTheme::Phosphor:
            return {c565(0x000000u), c565(0x091A10u), c565(0x1A422Bu), c565(0xDCFCE7u),
                    c565(0x6AA882u), c565(0x22C55Eu), c565(0x0C351Du), c565(0x11261Au),
                    c565(0x0F3D24u), c565(0x3B151Cu), c565(0x061009u), c565(0x3F6E52u), false};
        case core::A2uiTheme::Daylight:
            return {c565(0xF1F5F9u), c565(0xFFFFFFu), c565(0xCBD5E1u), c565(0x0F172Au),
                    c565(0x475569u), c565(0x0284C7u), c565(0xE0F2FEu), c565(0xE2E8F0u),
                    c565(0xDCFCE7u), c565(0xFFE4E6u), c565(0xE2E8F0u), c565(0x94A3B8u), true};
        case core::A2uiTheme::Console:
        default:
            return {c565(0x000000u), c565(0x101824u), c565(0x253348u), c565(0xF1F5F9u),
                    c565(0x7A8EA8u), c565(0x38BDF8u), c565(0x0E2A3Fu), c565(0x162032u),
                    c565(0x0F3D2Eu), c565(0x3F1420u), c565(0x0A0E16u), c565(0x475569u), false};
    }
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

inline uint16_t resolveAccent565(const OrbPalette& pal, core::A2uiTheme theme, core::A2uiAccent a) {
    if (theme == core::A2uiTheme::Daylight) {
        switch (a) {
            case core::A2uiAccent::Emerald: return c565(0x059669u);
            case core::A2uiAccent::Amber:   return c565(0xD97706u);
            case core::A2uiAccent::Lime:    return c565(0x4D7C0Fu);
            case core::A2uiAccent::Rose:    return c565(0xE11D48u);
            case core::A2uiAccent::Indigo:  return c565(0x4F46E5u);
            default:                        return pal.accentDefault;
        }
    }
    if (theme == core::A2uiTheme::Amber) {
        switch (a) {
            case core::A2uiAccent::Emerald: return c565(0x4ADE80u);
            case core::A2uiAccent::Lime:    return c565(0xA3E635u);
            case core::A2uiAccent::Rose:    return c565(0xFB7185u);
            default:                        return pal.accentDefault;
        }
    }
    if (theme == core::A2uiTheme::Phosphor) {
        switch (a) {
            case core::A2uiAccent::Amber:   return c565(0xFACC15u);
            case core::A2uiAccent::Rose:    return c565(0xF87171u);
            default:                        return pal.accentDefault;
        }
    }
    switch (a) {
        case core::A2uiAccent::Emerald: return c565(0x34D399u);
        case core::A2uiAccent::Amber:   return c565(0xFBBF24u);
        case core::A2uiAccent::Lime:    return c565(0xA3E635u);
        case core::A2uiAccent::Rose:    return c565(0xFB7185u);
        case core::A2uiAccent::Indigo:  return c565(0x818CF8u);
        default:                        return pal.accentDefault;
    }
}

inline uint16_t onAccentText565(const OrbPalette& pal) {
    return pal.isLight ? c565(0xFFFFFFu) : c565(0x000000u);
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

inline void drawSparkle(Arduino_Canvas& g, int16_t cx, int16_t cy, int16_t r, uint16_t col) {
    g.drawFastHLine(cx - r, cy, r * 2 + 1, col);
    g.drawFastVLine(cx, cy - r, r * 2 + 1, col);
}

inline void drawOrbSwarmFace(Arduino_Canvas& g, const OrbPalette& pal, core::A2uiTheme theme,
                             core::SwarmMood mood, int16_t cx, int16_t cy, int16_t radius,
                             uint32_t nowMs) {
    const uint16_t col = resolveAccent565(pal, theme, moodAccent(mood));
    const uint16_t bgCore = 0x0000u; // Always crisp true-black AMOLED face core
    const uint16_t white = c565(0xF8FAFCu);

    g.fillCircle(cx, cy, radius, bgCore);
    g.drawCircle(cx, cy, radius, col);
    if (radius > 48) g.drawCircle(cx, cy, radius - 1, col);

    const int16_t eyeSpan = static_cast<int16_t>((radius * 38) / 100);
    const int16_t lx = static_cast<int16_t>(cx - eyeSpan);
    const int16_t rx = static_cast<int16_t>(cx + eyeSpan);
    const int16_t ey = static_cast<int16_t>(cy - (radius * 14) / 100);
    const int16_t ew = static_cast<int16_t>((radius * 34) / 100);
    const int16_t eh = static_cast<int16_t>((radius * 38) / 100);

    switch (mood) {
        case core::SwarmMood::Idle: {
            const uint32_t phase = nowMs % 3600u;
            const bool blink = (phase > 3440u);
            const int16_t drift = ((nowMs / 1800u) % 2u == 0u) ? -3 : 3;
            if (blink) {
                g.fillRoundRect(lx - ew / 2, ey, ew, 5, 2, col);
                g.fillRoundRect(rx - ew / 2, ey, ew, 5, 2, col);
            } else {
                g.fillRoundRect(lx - ew / 2 + drift, ey - eh / 2, ew, eh, 8, col);
                g.fillRoundRect(rx - ew / 2 + drift, ey - eh / 2, ew, eh, 8, col);
                g.fillCircle(lx - ew / 6 + drift, ey - eh / 4, radius > 55 ? 5 : 3, white);
                g.fillCircle(rx - ew / 6 + drift, ey - eh / 4, radius > 55 ? 5 : 3, white);
            }
            g.fillArc(cx, cy + radius / 6, radius / 4, radius / 4 - 4, 20, 160, col);
            break;
        }
        case core::SwarmMood::Thinking: {
            const int16_t look = static_cast<int16_t>(((nowMs / 450u) % 3u) - 1);
            g.fillRoundRect(lx - ew / 2, ey - eh / 3, ew, (eh * 2) / 3, 6, col);
            g.fillRoundRect(rx - ew / 2, ey - eh / 3, ew, (eh * 2) / 3, 6, col);
            g.fillCircle(lx + look * 5, ey, radius > 55 ? 6 : 3, bgCore);
            g.fillCircle(rx + look * 5, ey, radius > 55 ? 6 : 3, bgCore);
            const int activeDot = static_cast<int>((nowMs / 260u) % 3u);
            for (int i = 0; i < 3; ++i) {
                const int16_t dx = static_cast<int16_t>(cx + (i - 1) * (radius / 4));
                const int16_t dy = static_cast<int16_t>(cy + radius / 3 + ((i == activeDot) ? -5 : 0));
                g.fillCircle(dx, dy, (i == activeDot) ? 6 : 3, col);
            }
            break;
        }
        case core::SwarmMood::Coding: {
            g.fillRoundRect(lx - ew / 2 - 2, ey - eh / 2 + 2, ew + 4, eh - 4, 6, col);
            g.fillRoundRect(rx - ew / 2 - 2, ey - eh / 2 + 2, ew + 4, eh - 4, 6, col);
            const int barShift = static_cast<int>((nowMs / 150u) % 4u);
            for (int r = 0; r < 3; ++r) {
                const int16_t by = static_cast<int16_t>(ey - eh / 2 + 8 + r * (eh / 4));
                const int16_t bw = static_cast<int16_t>((ew / 3) + ((r + barShift) % 3) * (ew / 6));
                g.fillRect(lx - ew / 2 + 4, by, bw, 3, bgCore);
                g.fillRect(rx - ew / 2 + 4, by, bw, 3, bgCore);
            }
            g.setTextSize(radius > 55 ? 2 : 1);
            g.setTextColor(col, bgCore);
            g.setCursor(cx - (radius > 55 ? 12 : 6), cy + radius / 4);
            g.print(">_");
            break;
        }
        case core::SwarmMood::NeedsInput: {
            const bool pulse = ((nowMs / 280u) % 2u == 0u);
            const int16_t er = static_cast<int16_t>(ew / 2 + (pulse ? 3 : 0));
            g.fillCircle(lx, ey, er, col);
            g.fillCircle(rx, ey, er, col);
            g.fillCircle(lx, ey, er / 3, bgCore);
            g.fillCircle(rx, ey, er / 3, bgCore);
            const int16_t bounce = pulse ? -4 : 0;
            g.fillRoundRect(cx - 4, cy + radius / 6 + bounce, 8, radius / 4, 3, white);
            g.fillCircle(cx, cy + radius / 6 + radius / 4 + 8 + bounce, 4, white);
            break;
        }
        case core::SwarmMood::Done: {
            g.fillArc(lx, ey + 6, ew / 2, ew / 2 - 5, 200, 340, col);
            g.fillArc(rx, ey + 6, ew / 2, ew / 2 - 5, 200, 340, col);
            g.fillArc(cx, cy + radius / 6, radius / 4, radius / 4 - 5, 20, 160, col);
            const bool big = ((nowMs / 350u) % 2u == 0u);
            drawSparkle(g, cx - radius / 2, cy - radius / 2, big ? 7 : 4, white);
            drawSparkle(g, cx + radius / 2, cy - radius / 2, big ? 4 : 7, col);
            break;
        }
        case core::SwarmMood::Error: {
            const int16_t d = static_cast<int16_t>(ew / 2);
            for (int16_t off = -2; off <= 2; ++off) {
                g.drawLine(lx - d, ey - d + off, lx + d, ey + d + off, col);
                g.drawLine(lx + d, ey - d + off, lx - d, ey + d + off, col);
                g.drawLine(rx - d, ey - d + off, rx + d, ey + d + off, col);
                g.drawLine(rx + d, ey - d + off, rx - d, ey + d + off, col);
            }
            g.fillArc(cx, cy + radius / 2, radius / 4, radius / 4 - 5, 200, 340, col);
            break;
        }
        case core::SwarmMood::Sleep:
        default: {
            g.fillArc(lx, ey, ew / 2, ew / 2 - 4, 20, 160, col);
            g.fillArc(rx, ey, ew / 2, ew / 2 - 4, 20, 160, col);
            const int16_t drift = static_cast<int16_t>((nowMs / 350u) % 10u);
            g.setTextSize(radius > 55 ? 2 : 1);
            g.setTextColor(col, bgCore);
            g.setCursor(cx + radius / 3, cy - radius / 2 - drift);
            g.print("Z");
            break;
        }
    }
}

inline void clipText(const char* src, char* dst, size_t dstSize, size_t maxCh) {
    if (!dst || dstSize == 0) return;
    if (!src) { dst[0] = '\0'; return; }
    const size_t lim = (maxCh < dstSize - 1) ? maxCh : (dstSize - 1);
    const size_t len = std::strlen(src);
    if (len <= lim) { std::memcpy(dst, src, len); dst[len] = '\0'; return; }
    if (lim <= 2)   { std::memcpy(dst, src, lim); dst[lim] = '\0'; return; }
    std::memcpy(dst, src, lim - 2);
    dst[lim - 2] = '.';
    dst[lim - 1] = '.';
    dst[lim] = '\0';
}

inline const char* shortMoodTag(core::SwarmMood m) {
    switch (m) {
        case core::SwarmMood::Thinking:   return "THNK";
        case core::SwarmMood::Coding:     return "CODE";
        case core::SwarmMood::NeedsInput: return "!INP";
        case core::SwarmMood::Done:       return "DONE";
        case core::SwarmMood::Error:      return "XERR";
        case core::SwarmMood::Sleep:      return "SLEP";
        default:                          return "IDLE";
    }
}

inline void drawPillButton(OrbDisplay& disp, const core::TouchRect& r, const char* label,
                           uint16_t fill, uint16_t border, uint16_t fg, uint8_t textSize = 1) {
    auto* g = disp.canvas();
    g->fillRoundRect(r.x, r.y, r.w, r.h, r.h / 2, fill);
    g->drawRoundRect(r.x, r.y, r.w, r.h, r.h / 2, border);
    char buf[18];
    const size_t maxCh = static_cast<size_t>((r.w - 14) / (6 * textSize));
    clipText(label, buf, sizeof(buf), maxCh > 2 ? maxCh : 2);
    disp.drawCenteredText(buf, r.x + r.w / 2, r.y + (r.h - 8 * textSize) / 2, textSize, fg, fill);
}

inline void drawViewDots(OrbDisplay& disp, const char* activeView, uint16_t accent, uint16_t muted) {
    auto* g = disp.canvas();
    const int active = core::orbViewIndex(activeView);
    for (size_t i = 0; i < core::ORB_VIEW_COUNT; ++i) {
        const int16_t dx = static_cast<int16_t>(core::ORB_CENTER - 32 + static_cast<int16_t>(i) * 16);
        const bool sel = (static_cast<int>(i) == active);
        g->fillCircle(dx, 412, sel ? 4 : 2, sel ? accent : muted);
    }
}

inline void drawWatchFace(OrbDisplay& disp, const core::A2uiSurfaceState& s,
                          const orb::OrbDateTime& rtc, uint8_t battPct, bool usbPresent,
                          const char* linkBadge, const char* activeView, uint32_t nowMs) {
    auto* g = disp.canvas();
    const auto pal = paletteForTheme(s.theme);
    const uint16_t bg = 0x0000u;
    g->fillScreen(bg);
    const uint16_t moodCol = resolveAccent565(pal, s.theme, moodAccent(s.mood));
    const uint16_t white = c565(0xF8FAFCu);
    const uint16_t muted = c565(0x64748Bu);

    const uint8_t sec = rtc.valid ? rtc.second : static_cast<uint8_t>((nowMs / 1000u) % 60u);
    const float endDeg = -90.0f + (360.0f * static_cast<float>(sec)) / 60.0f;
    g->drawCircle(core::ORB_CENTER, core::ORB_CENTER, 226, c565(0x1E293Bu));
    if (sec > 0u) disp.drawThickArc(core::ORB_CENTER, core::ORB_CENTER, 229, 224, -90.0f, endDeg, moodCol);

    char timeStr[10], dateStr[16];
    if (rtc.valid) {
        std::snprintf(timeStr, sizeof(timeStr), "%02u:%02u",
                      static_cast<unsigned>(rtc.hour), static_cast<unsigned>(rtc.minute));
        std::snprintf(dateStr, sizeof(dateStr), "%04u-%02u-%02u",
                      static_cast<unsigned>(rtc.year), static_cast<unsigned>(rtc.month),
                      static_cast<unsigned>(rtc.day));
    } else {
        std::snprintf(timeStr, sizeof(timeStr), "%02lu:%02lu",
                      static_cast<unsigned long>((nowMs / 3600000u) % 24u),
                      static_cast<unsigned long>((nowMs / 60000u) % 60u));
        std::strcpy(dateStr, "RTC SYNCING");
    }

    disp.drawCenteredText(shortMoodTag(s.mood), core::ORB_CENTER, 128, 2, moodCol, bg);
    disp.drawCenteredText(timeStr, core::ORB_CENTER, 184, 6, white, bg);
    disp.drawCenteredText(dateStr, core::ORB_CENTER, 256, 2, muted, bg);

    char foot[32];
    std::snprintf(foot, sizeof(foot), "%u%% %s | %s",
                  static_cast<unsigned>(battPct), usbPresent ? "USB" : "BAT", linkBadge);
    disp.drawCenteredText(foot, core::ORB_CENTER, 324, 1, muted, bg);
    drawViewDots(disp, activeView, moodCol, c565(0x1E293Bu));
}

inline void drawIdentifyArt(OrbDisplay& disp, const uint8_t selfMac[6], uint8_t slot, uint32_t nowMs) {
    auto* g = disp.canvas();
    const bool bright = ((nowMs / 180u) % 2u == 0u);
    const uint16_t cyan = c565(0x38BDF8u);
    const uint16_t white = c565(0xFFFFFFu);
    const uint16_t ring = bright ? white : cyan;

    g->fillScreen(0x0000u);
    disp.drawThickArc(core::ORB_CENTER, core::ORB_CENTER, 232, 218, 0.0f, 360.0f, ring);
    disp.drawCenteredText("32SWARM ORB", core::ORB_CENTER, 108, 2, cyan, 0x0000u);

    char macStr[18] = "00:00:00:00:00:00";
    if (selfMac) core::macToString(selfMac, macStr, sizeof(macStr));
    disp.drawCenteredText(macStr + 12, core::ORB_CENTER, 178, 5, white, 0x0000u);

    char sub[32];
    if (slot > 0u) std::snprintf(sub, sizeof(sub), "#%u  %s", static_cast<unsigned>(slot), macStr);
    else core::copyCString(macStr, sub, sizeof(sub));
    disp.drawCenteredText(sub, core::ORB_CENTER, 250, 1, c565(0x94A3B8u), 0x0000u);

    const core::TouchRect pill{118, 304, 230, 44};
    drawPillButton(disp, pill, "<< IDENTIFY >>", bright ? cyan : c565(0x101824u),
                   ring, bright ? 0x0000u : white, 2);
}

} // namespace orbface
