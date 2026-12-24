#pragma once

#include <LovyanGFX.hpp>
#include <cstdint>

#include "A2uiMicro.h"
#include "SwarmProtocol.h"

namespace cydface {

constexpr uint32_t COL_BG      = 0x080B10u;
constexpr uint32_t COL_PANEL   = 0x111824u;
constexpr uint32_t COL_BORDER  = 0x243248u;
constexpr uint32_t COL_CYAN    = 0x38BDF8u;
constexpr uint32_t COL_EMERALD = 0x34D399u;
constexpr uint32_t COL_AMBER   = 0xFBBF24u;
constexpr uint32_t COL_LIME    = 0xA3E635u;
constexpr uint32_t COL_ROSE    = 0xFB7185u;
constexpr uint32_t COL_INDIGO  = 0x818CF8u;
constexpr uint32_t COL_WHITE   = 0xF1F5F9u;
constexpr uint32_t COL_MUTED   = 0x94A3B8u;

inline uint32_t accentHex(core::A2uiAccent a) {
    switch (a) {
        case core::A2uiAccent::Emerald: return COL_EMERALD;
        case core::A2uiAccent::Amber:   return COL_AMBER;
        case core::A2uiAccent::Lime:    return COL_LIME;
        case core::A2uiAccent::Rose:    return COL_ROSE;
        case core::A2uiAccent::Indigo:  return COL_INDIGO;
        case core::A2uiAccent::White:   return COL_WHITE;
        case core::A2uiAccent::Cyan:
        default:                        return COL_CYAN;
    }
}

inline uint32_t moodHex(core::SwarmMood m) {
    switch (m) {
        case core::SwarmMood::Thinking:   return COL_CYAN;
        case core::SwarmMood::Coding:     return COL_EMERALD;
        case core::SwarmMood::NeedsInput: return COL_AMBER;
        case core::SwarmMood::Done:       return COL_LIME;
        case core::SwarmMood::Error:      return COL_ROSE;
        case core::SwarmMood::Sleep:      return COL_INDIGO;
        case core::SwarmMood::Idle:
        default:                          return COL_CYAN;
    }
}

inline void drawSparkle(lgfx::LovyanGFX& g, int cx, int cy, int r, uint32_t col) {
    g.drawFastHLine(cx - r, cy, r * 2 + 1, col);
    g.drawFastVLine(cx, cy - r, r * 2 + 1, col);
    if (r >= 4) {
        g.drawPixel(cx - 2, cy - 2, col);
        g.drawPixel(cx + 2, cy - 2, col);
        g.drawPixel(cx - 2, cy + 2, col);
        g.drawPixel(cx + 2, cy + 2, col);
    }
}

// Draws a vibrant, animated full-color Super Swarm Face inside (x, y, w, h)
inline void drawSuperFace(lgfx::LovyanGFX& g, core::SwarmMood mood,
                          int x, int y, int w, int h, uint32_t nowMs) {
    const uint32_t col = moodHex(mood);
    g.fillRoundRect(x, y, w, h, 10, COL_BG);
    g.drawRoundRect(x, y, w, h, 10, col);

    const int cx = x + w / 2;
    const int cy = y + h / 2;
    const int eyeSpan = w / 4;
    const int lx = cx - eyeSpan;
    const int rx = cx + eyeSpan;
    const int ey = cy - h / 10;
    const int ew = (w >= 110) ? 24 : 14;
    const int eh = (h >= 85)  ? 26 : 16;

    switch (mood) {
        case core::SwarmMood::Idle: {
            const uint32_t phase = nowMs % 3600u;
            const bool blink = (phase > 3440u);
            const int drift = ((nowMs / 1800u) % 2u == 0u) ? -2 : 2;
            if (blink) {
                g.fillRoundRect(lx - ew / 2, ey, ew, 4, 2, col);
                g.fillRoundRect(rx - ew / 2, ey, ew, 4, 2, col);
            } else {
                g.fillRoundRect(lx - ew / 2 + drift, ey - eh / 2, ew, eh, 6, col);
                g.fillRoundRect(rx - ew / 2 + drift, ey - eh / 2, ew, eh, 6, col);
                g.fillCircle(lx - 3 + drift, ey - eh / 4, 3, COL_WHITE);
                g.fillCircle(rx - 3 + drift, ey - eh / 4, 3, COL_WHITE);
            }
            // Relaxed smile
            g.drawFastHLine(cx - 12, cy + h / 4, 24, col);
            g.drawPixel(cx - 14, cy + h / 4 - 2, col);
            g.drawPixel(cx + 14, cy + h / 4 - 2, col);
            break;
        }
        case core::SwarmMood::Thinking: {
            const int look = static_cast<int>((nowMs / 450u) % 3u) - 1;
            g.fillRoundRect(lx - ew / 2, ey - eh / 3, ew, eh * 2 / 3, 5, col);
            g.fillRoundRect(rx - ew / 2, ey - eh / 3, ew, eh * 2 / 3, 5, col);
            g.fillCircle(lx + look * 4, ey, 4, COL_BG);
            g.fillCircle(rx + look * 4, ey, 4, COL_BG);
            const int activeDot = static_cast<int>((nowMs / 260u) % 3u);
            for (int i = 0; i < 3; ++i) {
                const int dx = cx + (i - 1) * 14;
                const int dy = cy + h / 4 + ((i == activeDot) ? -3 : 0);
                g.fillCircle(dx, dy, (i == activeDot) ? 4 : 2, col);
            }
            break;
        }
        case core::SwarmMood::Coding: {
            // Emerald visor eyes + scrolling phosphor code bars
            g.fillRoundRect(lx - ew / 2 - 2, ey - eh / 2 + 2, ew + 4, eh - 4, 4, col);
            g.fillRoundRect(rx - ew / 2 - 2, ey - eh / 2 + 2, ew + 4, eh - 4, 4, col);
            const int barShift = static_cast<int>((nowMs / 150u) % 4u);
            for (int r = 0; r < 3; ++r) {
                const int by = ey - eh / 2 + 6 + r * 5;
                const int bw = 8 + ((r + barShift) % 3) * 4;
                g.fillRect(lx - ew / 2 + 2, by, bw, 2, COL_BG);
                g.fillRect(rx - ew / 2 + 2, by, bw, 2, COL_BG);
            }
            // Terminal prompt chevron mouth
            g.setTextColor(col, COL_BG);
            g.setTextSize(1);
            g.drawCenterString(">_ ", cx, cy + h / 5);
            break;
        }
        case core::SwarmMood::NeedsInput: {
            const bool pulse = ((nowMs / 280u) % 2u == 0u);
            const int r = (w >= 110) ? (pulse ? 13 : 11) : 8;
            g.fillCircle(lx, ey, r, col);
            g.fillCircle(rx, ey, r, col);
            g.fillCircle(lx, ey, r / 3, COL_BG);
            g.fillCircle(rx, ey, r / 3, COL_BG);
            // Bouncing exclamation beacon
            const int bounce = pulse ? -3 : 0;
            g.fillRoundRect(cx - 3, cy + h / 8 + bounce, 6, 12, 2, COL_WHITE);
            g.fillCircle(cx, cy + h / 8 + 16 + bounce, 3, COL_WHITE);
            break;
        }
        case core::SwarmMood::Done: {
            // Happy upward arcs + sparkles
            for (int t = 0; t < 3; ++t) {
                g.drawArc(lx, ey + 4, ew / 2, ew / 2 - 2, 200, 340, col);
                g.drawArc(rx, ey + 4, ew / 2, ew / 2 - 2, 200, 340, col);
                (void)t;
            }
            g.drawArc(cx, cy + h / 7, 14, 11, 20, 160, col);
            const bool big = ((nowMs / 350u) % 2u == 0u);
            drawSparkle(g, x + 16, y + 16, big ? 5 : 3, COL_WHITE);
            drawSparkle(g, x + w - 16, y + 18, big ? 3 : 5, col);
            break;
        }
        case core::SwarmMood::Error: {
            const int d = (w >= 110) ? 10 : 6;
            for (int off = -1; off <= 1; ++off) {
                g.drawLine(lx - d, ey - d + off, lx + d, ey + d + off, col);
                g.drawLine(lx + d, ey - d + off, lx - d, ey + d + off, col);
                g.drawLine(rx - d, ey - d + off, rx + d, ey + d + off, col);
                g.drawLine(rx + d, ey - d + off, rx - d, ey + d + off, col);
            }
            g.drawArc(cx, cy + h / 3, 14, 11, 200, 340, col);
            break;
        }
        case core::SwarmMood::Sleep: {
            g.drawArc(lx, ey - 2, ew / 2, ew / 2 - 2, 20, 160, col);
            g.drawArc(rx, ey - 2, ew / 2, ew / 2 - 2, 20, 160, col);
            const int drift = static_cast<int>((nowMs / 400u) % 6u);
            g.setTextColor(col, COL_BG);
            g.setTextSize(1);
            g.drawString("z", x + w - 26, y + 16 - drift);
            g.drawString("Z", x + w - 16, y + 10 - drift);
            break;
        }
        default:
            break;
    }
}

} // namespace cydface
