#pragma once

#include <cstdio>
#include <cstring>

#include "A2uiMicro.h"
#include "A2uiTelemetry.h"
#include "CydBoard.h"
#include "CydTheme.h"
#include "CydWidgetRenderer.h"

namespace cydtelemetry {

inline void drawStackNavBar(cyd::CydLgfx& tft, const cydtheme::CydPalette& pal, uint32_t accent,
                            uint8_t stackIndex, uint8_t stackCount) {
    core::TouchRect prevR, nextR;
    core::computeA2uiStackNavRects(prevR, nextR);
    tft.fillRect(0, 25, core::CYD_SCREEN_W, 22, pal.bg);
    tft.setTextSize(1);

    tft.fillRoundRect(prevR.x, prevR.y, prevR.w, prevR.h, 5, pal.tabIdleFill);
    tft.drawRoundRect(prevR.x, prevR.y, prevR.w, prevR.h, 5, pal.border);
    tft.setTextColor(pal.text, pal.tabIdleFill);
    tft.drawCenterString("< Prev", prevR.x + prevR.w / 2, prevR.y + 6);

    tft.fillRoundRect(nextR.x, nextR.y, nextR.w, nextR.h, 5, pal.tabIdleFill);
    tft.drawRoundRect(nextR.x, nextR.y, nextR.w, nextR.h, 5, pal.border);
    tft.setTextColor(pal.text, pal.tabIdleFill);
    tft.drawCenterString("Next >", nextR.x + nextR.w / 2, nextR.y + 6);

    tft.fillRoundRect(80, 25, 160, 21, 5, pal.tabActiveFill);
    tft.drawRoundRect(80, 25, 160, 21, 5, accent);
    char badge[24];
    std::snprintf(badge, sizeof(badge), "INBOX %u / %u",
                  static_cast<unsigned>(stackIndex + 1u),
                  static_cast<unsigned>(stackCount));
    tft.setTextColor(pal.text, pal.tabActiveFill);
    tft.drawCenterString(badge, 160, 31);
}

inline void drawRadialGauge(cyd::CydLgfx& tft, const cydtheme::CydPalette& pal,
                            core::A2uiTheme theme, const core::A2uiGauge& g,
                            int16_t cx, int16_t cy, int16_t outerR, int16_t innerR) {
    const uint32_t ac = cydtheme::resolveAccent(pal, theme, g.accent);
    const uint8_t pct = (g.pct > 100u) ? 100u : g.pct;

    tft.fillArc(cx, cy, outerR, innerR, 135.0f, 405.0f, pal.border);
    if (pct > 0u) {
        const float endDeg = 135.0f + (270.0f * static_cast<float>(pct)) / 100.0f;
        tft.fillArc(cx, cy, outerR, innerR, 135.0f, endDeg, ac);
    }

    char valBuf[12];
    if (g.valueText[0] != '\0') {
        cydwidget::clipText(g.valueText, valBuf, sizeof(valBuf), 8);
    } else {
        std::snprintf(valBuf, sizeof(valBuf), "%u%%", static_cast<unsigned>(pct));
    }

    const bool bigVal = (std::strlen(valBuf) <= 4u);
    tft.setTextSize(bigVal ? 2 : 1);
    tft.setTextColor(pal.text, pal.panel);
    tft.drawCenterString(valBuf, cx, bigVal ? (cy - 8) : (cy - 4));

    tft.setTextSize(1);
    tft.setTextColor(pal.muted, pal.panel);
    char lblBuf[14];
    cydwidget::clipText(g.label[0] ? g.label : "GAUGE", lblBuf, sizeof(lblBuf), 12);
    tft.drawCenterString(lblBuf, cx, cy + outerR - 4);
}

inline void drawSparkline(cyd::CydLgfx& tft, const cydtheme::CydPalette& pal,
                          core::A2uiTheme theme, const core::A2uiSparkline& sp,
                          int16_t x, int16_t y, int16_t w, int16_t h) {
    const uint32_t ac = cydtheme::resolveAccent(pal, theme, sp.accent);
    tft.fillRoundRect(x, y, w, h, 8, pal.panel);
    tft.drawRoundRect(x, y, w, h, 8, pal.border);

    tft.setTextSize(1);
    char hdr[16];
    cydwidget::clipText(sp.label[0] ? sp.label : "TELEMETRY", hdr, sizeof(hdr), 14);
    tft.setTextColor(pal.muted, pal.panel);
    tft.drawString(hdr, x + 8, y + 6);

    if (sp.count > 0u) {
        char valStr[16];
        std::snprintf(valStr, sizeof(valStr), "%u%s",
                      static_cast<unsigned>(sp.points[sp.count - 1u]), sp.unit);
        const int vw = static_cast<int>(std::strlen(valStr)) * 6;
        tft.setTextColor(ac, pal.panel);
        tft.drawString(valStr, x + w - vw - 8, y + 6);
    }

    const int16_t gx = static_cast<int16_t>(x + 8);
    const int16_t gy = static_cast<int16_t>(y + 20);
    const int16_t gw = static_cast<int16_t>(w - 16);
    const int16_t gh = static_cast<int16_t>(h - 28);
    if (gh < 12 || gw < 16) return;

    const int16_t midY = static_cast<int16_t>(gy + gh / 2);
    for (int16_t dx = gx; dx < gx + gw; dx += 6) {
        tft.drawFastHLine(dx, midY, 3, pal.border);
    }

    if (sp.count == 0u) {
        tft.setTextColor(pal.muted, pal.panel);
        tft.drawCenterString("Waiting for samples...", x + w / 2, midY - 4);
        return;
    }

    uint8_t minV = sp.points[0];
    uint8_t maxV = sp.points[0];
    for (uint8_t i = 1; i < sp.count; ++i) {
        if (sp.points[i] < minV) minV = sp.points[i];
        if (sp.points[i] > maxV) maxV = sp.points[i];
    }
    int32_t span = static_cast<int32_t>(maxV) - static_cast<int32_t>(minV);
    if (span < 10) {
        const int32_t pad = (10 - span) / 2;
        minV = (minV > pad) ? static_cast<uint8_t>(minV - pad) : 0u;
        span = 10;
    }

    auto mapX = [&](uint8_t i) -> int16_t {
        if (sp.count <= 1u) return static_cast<int16_t>(gx + gw / 2);
        return static_cast<int16_t>(gx + (static_cast<int32_t>(i) * gw) / static_cast<int32_t>(sp.count - 1u));
    };
    auto mapY = [&](uint8_t v) -> int16_t {
        int32_t norm = static_cast<int32_t>(v) - static_cast<int32_t>(minV);
        if (norm < 0) norm = 0;
        if (norm > span) norm = span;
        return static_cast<int16_t>(gy + gh - (norm * gh) / span);
    };

    const int16_t baseY = static_cast<int16_t>(gy + gh);
    for (uint8_t i = 0; i < sp.count; ++i) {
        const int16_t px = mapX(i);
        const int16_t py = mapY(sp.points[i]);
        if (baseY > py + 2) {
            tft.drawFastVLine(px, py + 2, baseY - py - 2, pal.border);
        }
        if (i > 0u) {
            const int16_t prevX = mapX(static_cast<uint8_t>(i - 1u));
            const int16_t prevY = mapY(sp.points[i - 1u]);
            tft.drawLine(prevX, prevY, px, py, ac);
            tft.drawLine(prevX, prevY + 1, px, py + 1, ac);
        }
    }
    const int16_t lastX = mapX(static_cast<uint8_t>(sp.count - 1u));
    const int16_t lastY = mapY(sp.points[sp.count - 1u]);
    tft.fillCircle(lastX, lastY, 3, ac);
}

inline void drawTelemetryLayout(cyd::CydLgfx& tft, const cydtheme::CydPalette& pal,
                                const core::A2uiSurfaceState& s, int16_t topY, uint32_t accent) {
    const int16_t bandH = static_cast<int16_t>(184 - topY);
    if (bandH > 0) tft.fillRect(8, topY, 304, bandH, pal.bg);

    // Left card: Radial Gauge (8, topY, 106, 94)
    tft.fillRoundRect(8, topY, 106, 94, 8, pal.panel);
    tft.drawRoundRect(8, topY, 106, 94, 8, pal.border);
    if (s.gauge.present) {
        drawRadialGauge(tft, pal, s.theme, s.gauge, 61, static_cast<int16_t>(topY + 46), 34, 25);
    } else {
        tft.setTextSize(1);
        tft.setTextColor(accent, pal.panel);
        tft.drawCenterString(cydwidget::shortMoodTag(s.mood), 61, topY + 36);
        tft.setTextColor(pal.muted, pal.panel);
        tft.drawCenterString("SWARM", 61, topY + 52);
    }

    // Right card: Live Sparkline (120, topY, 192, 94)
    if (s.sparkline.count > 0u) {
        drawSparkline(tft, pal, s.theme, s.sparkline, 120, topY, 192, 94);
    } else {
        tft.fillRoundRect(120, topY, 192, 94, 8, pal.panel);
        tft.drawRoundRect(120, topY, 192, 94, 8, pal.border);
        tft.setTextSize(1);
        tft.setTextColor(pal.text, pal.panel);
        char hd[30];
        cydwidget::clipText(s.headline[0] ? s.headline : s.title, hd, sizeof(hd), 28);
        tft.drawString(hd, 128, topY + 12);
        tft.setTextColor(accent, pal.panel);
        char sb[30];
        cydwidget::clipText(s.subtext, sb, sizeof(sb), 28);
        tft.drawString(sb, 128, topY + 30);
    }

    // Bottom KPI strip (8, topY + 98, 304, 34)
    const int16_t kpiY = static_cast<int16_t>(topY + 98);
    if (s.metricCount > 0u) {
        cydwidget::drawMetricRow(tft, pal, s, kpiY, 34);
    } else {
        tft.fillRoundRect(8, kpiY, 304, 34, 6, pal.panel);
        tft.drawRoundRect(8, kpiY, 304, 34, 6, accent);
        tft.setTextSize(1);
        tft.setTextColor(pal.text, pal.panel);
        char foot[50];
        cydwidget::clipText(s.body[0] ? s.body : s.headline, foot, sizeof(foot), 46);
        tft.drawString(foot, 16, kpiY + 13);
    }
}

} // namespace cydtelemetry
