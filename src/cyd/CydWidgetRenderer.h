#pragma once

#include <cstdio>
#include <cstring>

#include "A2uiMicro.h"
#include "A2uiTelemetry.h"
#include "A2uiWidgets.h"
#include "CydBoard.h"
#include "CydFaceArt.h"
#include "CydTheme.h"

namespace cydwidget {

constexpr int16_t SLIDER_TRACK_X = 136;
constexpr int16_t SLIDER_TRACK_W = 132;
constexpr int16_t SEG_TRACK_X = 122;
constexpr int16_t SEG_TRACK_W = 182;

inline const char* shortMoodTag(core::SwarmMood m) {
    switch (m) {
        case core::SwarmMood::Thinking:   return "THNK";
        case core::SwarmMood::Coding:     return "CODE";
        case core::SwarmMood::NeedsInput: return "!INP";
        case core::SwarmMood::Done:       return "DONE";
        case core::SwarmMood::Error:      return "XERR";
        case core::SwarmMood::Sleep:      return "SLEP";
        case core::SwarmMood::Idle:
        default:                          return "IDLE";
    }
}

inline void clipText(const char* src, char* dst, size_t dstSize, size_t maxChars) {
    if (!dst || dstSize == 0) return;
    if (!src) { dst[0] = '\0'; return; }
    const size_t lim = (maxChars < dstSize - 1) ? maxChars : (dstSize - 1);
    const size_t len = std::strlen(src);
    if (len <= lim) { std::memcpy(dst, src, len); dst[len] = '\0'; return; }
    if (lim <= 2)   { std::memcpy(dst, src, lim); dst[lim] = '\0'; return; }
    std::memcpy(dst, src, lim - 2);
    dst[lim - 2] = '.';
    dst[lim - 1] = '.';
    dst[lim] = '\0';
}

inline void drawTabBar(cyd::CydLgfx& tft, const cydtheme::CydPalette& pal, const char* activeTab) {
    core::TouchRect tabs[core::A2UI_TAB_COUNT];
    core::computeA2uiTabRects(tabs);
    tft.fillRect(0, 25, core::CYD_SCREEN_W, 22, pal.bg);
    tft.setTextSize(1);
    for (size_t i = 0; i < core::A2UI_TAB_COUNT; ++i) {
        const auto& r = tabs[i];
        const bool active = activeTab && (std::strcmp(activeTab, core::a2uiTabId(i)) == 0);
        const uint32_t bg = active ? pal.tabActiveFill : pal.tabIdleFill;
        const uint32_t fg = active ? pal.text : pal.muted;
        const uint32_t border = active ? pal.accentDefault : pal.border;
        tft.fillRoundRect(r.x, r.y, r.w, r.h, 5, bg);
        tft.drawRoundRect(r.x, r.y, r.w, r.h, 5, border);
        if (active) {
            tft.fillRect(r.x + 6, r.y + r.h - 2, r.w - 12, 2, pal.accentDefault);
        }
        tft.setTextColor(fg, bg);
        tft.drawCenterString(core::a2uiTabLabel(i), r.x + r.w / 2, r.y + 6);
    }
}

inline void drawMetricRow(cyd::CydLgfx& tft, const cydtheme::CydPalette& pal,
                          const core::A2uiSurfaceState& s, int16_t y, int16_t h) {
    if (s.metricCount == 0u) return;
    const size_t n = (s.metricCount > core::MAX_A2UI_METRICS) ? core::MAX_A2UI_METRICS : s.metricCount;
    constexpr int16_t kGap = 6;
    const int16_t cellW = static_cast<int16_t>((304 - static_cast<int16_t>(n - 1u) * kGap) / static_cast<int16_t>(n));
    tft.fillRect(8, y, 304, h, pal.bg);
    tft.setTextSize(1);
    for (size_t i = 0; i < n; ++i) {
        const auto& m = s.metrics[i];
        const int16_t x = static_cast<int16_t>(8 + static_cast<int16_t>(i) * (cellW + kGap));
        const uint32_t ac = cydtheme::resolveAccent(pal, s.theme, m.accent);
        tft.fillRoundRect(x, y, cellW, h, 5, pal.panel);
        tft.drawRoundRect(x, y, cellW, h, 5, pal.border);
        tft.fillRect(x + 2, y + 3, 3, h - 6, ac);
        char lbl[12], val[14];
        clipText(m.label, lbl, sizeof(lbl), 9);
        clipText(m.value, val, sizeof(val), 11);
        if (h >= 30) {
            tft.setTextColor(pal.muted, pal.panel);
            tft.drawString(lbl, x + 9, y + 5);
            tft.setTextColor(ac, pal.panel);
            tft.drawString(val, x + 9, y + 19);
        } else {
            tft.setTextColor(pal.muted, pal.panel);
            tft.drawString(lbl, x + 8, y + (h - 8) / 2);
            tft.setTextColor(ac, pal.panel);
            const int vx = x + cellW - static_cast<int>(std::strlen(val)) * 6 - 6;
            tft.drawString(val, (vx > x + 44) ? vx : (x + 44), y + (h - 8) / 2);
        }
    }
}

inline void drawSwarmStrip(cyd::CydLgfx& tft, const cydtheme::CydPalette& pal,
                           const core::A2uiSurfaceState& s, int16_t y, int16_t h) {
    tft.fillRoundRect(8, y, 304, h, 6, pal.panel);
    tft.drawRoundRect(8, y, 304, h, 6, pal.border);
    tft.setTextSize(1);
    if (s.tileCount == 0u) {
        tft.setTextColor(pal.muted, pal.panel);
        tft.drawCenterString("Listening for active swarm faces...", 160, y + (h - 8) / 2);
        return;
    }
    const size_t shown = (s.tileCount > 4u) ? 4u : s.tileCount;
    const int16_t cellH = static_cast<int16_t>(h - 6);
    for (size_t i = 0; i < shown; ++i) {
        const auto& t = s.tiles[i];
        const int16_t tx = static_cast<int16_t>(12 + static_cast<int16_t>(i) * 74);
        const uint32_t mc = cydtheme::resolveAccent(pal, s.theme, cydtheme::moodAccent(t.mood));
        tft.fillRoundRect(tx, y + 3, 72, cellH, 4, pal.bg);
        tft.drawRoundRect(tx, y + 3, 72, cellH, 4, mc);
        tft.fillCircle(tx + 8, y + 11, 3, mc);
        tft.setTextColor(pal.text, pal.bg);
        char lbl[12];
        clipText(t.label, lbl, sizeof(lbl), 9);
        tft.drawString(lbl, tx + 15, y + 7);
        tft.setTextColor(mc, pal.bg);
        char tag[12];
        std::snprintf(tag, sizeof(tag), "#%u %s", static_cast<unsigned>(t.slot), shortMoodTag(t.mood));
        tft.drawString(tag, tx + 6, y + cellH - 10);
    }
}

inline size_t drawOverviewGrid(cyd::CydLgfx& tft, const cydtheme::CydPalette& pal,
                               const core::A2uiSurfaceState& s, bool hasTabs, uint32_t accent,
                               core::TouchRect outTileRects[core::MAX_A2UI_TILES]) {
    core::TouchRect slots[core::MAX_A2UI_TILES];
    core::computeA2uiTileRects(core::MAX_A2UI_TILES, hasTabs, slots);
    tft.setTextSize(1);
    for (size_t i = 0; i < core::MAX_A2UI_TILES; ++i) {
        const auto& r = slots[i];
        if (i < s.tileCount) {
            outTileRects[i] = r;
            const auto& t = s.tiles[i];
            const uint32_t mc = cydtheme::resolveAccent(pal, s.theme, cydtheme::moodAccent(t.mood));
            tft.fillRoundRect(r.x, r.y, r.w, r.h, 6, pal.panel);
            tft.drawRoundRect(r.x, r.y, r.w, r.h, 6, mc);
            tft.fillRect(r.x + 2, r.y + 2, r.w - 4, 3, mc);
            tft.setTextColor(pal.text, pal.panel);
            char lbl[12];
            clipText(t.label, lbl, sizeof(lbl), 10);
            tft.drawString(lbl, r.x + 5, r.y + 10);
            tft.setTextColor(mc, pal.panel);
            tft.drawString(shortMoodTag(t.mood), r.x + 5, r.y + 24);
            char slotStr[8];
            std::snprintf(slotStr, sizeof(slotStr), "#%u", static_cast<unsigned>(t.slot));
            tft.setTextColor(pal.muted, pal.panel);
            tft.drawString(slotStr, r.x + 5, r.y + 37);
        } else {
            tft.fillRoundRect(r.x, r.y, r.w, r.h, 6, pal.bg);
            tft.drawRoundRect(r.x, r.y, r.w, r.h, 6, pal.border);
            tft.setTextColor(pal.border, pal.bg);
            tft.drawCenterString("--", r.x + r.w / 2, r.y + 21);
        }
    }

    const int16_t footY = hasTabs ? 158 : 144;
    const int16_t footH = hasTabs ? 24 : 34;
    tft.fillRoundRect(8, footY, 304, footH, 6, pal.panel);
    tft.drawRoundRect(8, footY, 304, footH, 6, accent);
    tft.setTextColor(pal.text, pal.panel);
    char foot[52];
    clipText(s.headline[0] ? s.headline : s.body, foot, sizeof(foot), 46);
    tft.drawString(foot, 16, footY + (footH - 8) / 2);
    return (s.tileCount > core::MAX_A2UI_TILES) ? core::MAX_A2UI_TILES : s.tileCount;
}

inline void drawFeedLayout(cyd::CydLgfx& tft, const cydtheme::CydPalette& pal,
                           const core::A2uiSurfaceState& s, bool hasTabs) {
    const int16_t y0 = hasTabs ? 50 : 30;
    const int16_t areaH = hasTabs ? 132 : 150;
    tft.fillRect(8, y0, 304, areaH, pal.bg);
    tft.setTextSize(1);

    if (s.feedCount == 0u) {
        tft.fillRoundRect(8, y0 + 24, 304, 48, 8, pal.panel);
        tft.drawRoundRect(8, y0 + 24, 304, 48, 8, pal.border);
        tft.setTextColor(pal.muted, pal.panel);
        tft.drawCenterString(s.body[0] ? s.body : "No recent swarm events yet.", 160, y0 + 44);
        return;
    }

    const size_t n = (s.feedCount > core::MAX_A2UI_FEED) ? core::MAX_A2UI_FEED : s.feedCount;
    const uint32_t onAcc = cydtheme::onAccentText(pal);
    for (size_t i = 0; i < n; ++i) {
        const auto& item = s.feedItems[i];
        const int16_t ry = static_cast<int16_t>(y0 + static_cast<int16_t>(i) * 26);
        const uint32_t ac = cydtheme::resolveAccent(pal, s.theme, item.accent);
        tft.fillRoundRect(8, ry, 304, 23, 5, pal.panel);
        tft.drawRoundRect(8, ry, 304, 23, 5, pal.border);
        tft.fillRoundRect(12, ry + 3, 44, 17, 4, ac);
        tft.setTextColor(onAcc, ac);
        char tagBuf[10];
        clipText(item.tag[0] ? item.tag : "EV", tagBuf, sizeof(tagBuf), 6);
        tft.drawCenterString(tagBuf, 34, ry + 8);
        tft.setTextColor(pal.text, pal.panel);
        char txtBuf[42];
        clipText(item.text, txtBuf, sizeof(txtBuf), 40);
        tft.drawString(txtBuf, 62, ry + 8);
    }
}

inline void drawWidgetRow(cyd::CydLgfx& tft, const cydtheme::CydPalette& pal, core::A2uiTheme theme,
                          const core::A2uiWidget& w, const core::TouchRect& r) {
    const uint32_t bg = w.disabled ? pal.disabledFill : pal.panel;
    const uint32_t border = w.disabled ? pal.disabledBorder : pal.border;
    const uint32_t fg = w.disabled ? pal.disabledText : pal.text;
    const uint32_t ac = w.disabled ? pal.disabledBorder : cydtheme::resolveAccent(pal, theme, w.accent);
    const uint32_t onAcc = cydtheme::onAccentText(pal);

    tft.fillRoundRect(r.x, r.y, r.w, r.h, 6, bg);
    tft.drawRoundRect(r.x, r.y, r.w, r.h, 6, border);
    tft.setTextSize(1);
    tft.setTextColor(fg, bg);
    char lbl[24];
    const size_t maxLbl = (w.kind == core::A2uiWidgetKind::Segmented) ? 16 :
                          ((w.kind == core::A2uiWidgetKind::Slider) ? 18 : 28);
    clipText(w.label[0] ? w.label : w.id, lbl, sizeof(lbl), maxLbl);
    tft.drawString(lbl, r.x + 10, r.y + (r.h - 8) / 2);

    if (w.kind == core::A2uiWidgetKind::Toggle) {
        const bool on = (w.value != 0u);
        const int16_t px = 256;
        const int16_t py = static_cast<int16_t>(r.y + (r.h - 18) / 2);
        const uint32_t pillBg = on ? ac : pal.bg;
        tft.fillRoundRect(px, py, 46, 18, 9, pillBg);
        tft.drawRoundRect(px, py, 46, 18, 9, on ? ac : pal.border);
        const int16_t kx = on ? (px + 37) : (px + 9);
        tft.fillCircle(kx, py + 9, 6, w.disabled ? pal.disabledText : (on ? onAcc : pal.muted));
    } else if (w.kind == core::A2uiWidgetKind::Check) {
        const bool on = (w.value != 0u);
        const int16_t bx = 280;
        const int16_t by = static_cast<int16_t>(r.y + (r.h - 18) / 2);
        tft.fillRoundRect(bx, by, 18, 18, 4, on ? ac : pal.bg);
        tft.drawRoundRect(bx, by, 18, 18, 4, on ? ac : pal.border);
        if (on) {
            const uint32_t chk = w.disabled ? pal.disabledFill : onAcc;
            tft.drawLine(bx + 4, by + 9, bx + 7, by + 13, chk);
            tft.drawLine(bx + 7, by + 13, bx + 14, by + 5, chk);
            tft.drawLine(bx + 4, by + 10, bx + 7, by + 14, chk);
            tft.drawLine(bx + 7, by + 14, bx + 14, by + 6, chk);
        }
    } else if (w.kind == core::A2uiWidgetKind::Segmented) {
        char opts[4][10];
        uint8_t n = core::splitPipeOptions(w.options, opts);
        if (n < 2u) {
            std::strcpy(opts[0], "A");
            std::strcpy(opts[1], "B");
            n = 2u;
        }
        constexpr int16_t kGap = 3;
        const int16_t segW = static_cast<int16_t>((SEG_TRACK_W - static_cast<int16_t>(n - 1u) * kGap) / n);
        const int16_t sy = static_cast<int16_t>(r.y + 4);
        const int16_t sh = static_cast<int16_t>(r.h - 8);
        for (uint8_t i = 0; i < n; ++i) {
            const int16_t sx = static_cast<int16_t>(SEG_TRACK_X + static_cast<int16_t>(i) * (segW + kGap));
            const bool active = (w.value == i);
            const uint32_t sBg = active ? ac : pal.bg;
            const uint32_t sFg = active ? onAcc : (w.disabled ? pal.disabledText : pal.muted);
            tft.fillRoundRect(sx, sy, segW, sh, 4, sBg);
            tft.drawRoundRect(sx, sy, segW, sh, 4, active ? ac : border);
            tft.setTextColor(sFg, sBg);
            char oLbl[8];
            clipText(opts[i], oLbl, sizeof(oLbl), (n <= 2u) ? 7 : ((n == 3u) ? 6 : 5));
            tft.drawCenterString(oLbl, sx + segW / 2, sy + (sh - 8) / 2);
        }
    } else {
        const uint8_t val = (w.value > 100u) ? 100u : w.value;
        const int16_t ty = static_cast<int16_t>(r.y + (r.h - 8) / 2);
        tft.fillRoundRect(SLIDER_TRACK_X, ty, SLIDER_TRACK_W, 8, 4, pal.bg);
        tft.drawRoundRect(SLIDER_TRACK_X, ty, SLIDER_TRACK_W, 8, 4, border);
        const int16_t fillW = static_cast<int16_t>((static_cast<int32_t>(SLIDER_TRACK_W) * val) / 100);
        if (fillW > 3) tft.fillRoundRect(SLIDER_TRACK_X, ty, fillW, 8, 4, ac);
        const int16_t tx = static_cast<int16_t>(SLIDER_TRACK_X + fillW);
        tft.fillCircle(tx, ty + 4, 6, w.disabled ? pal.disabledText : pal.panel);
        tft.drawCircle(tx, ty + 4, 6, ac);
        tft.fillCircle(tx, ty + 4, 3, ac);
        char pct[8];
        std::snprintf(pct, sizeof(pct), "%u%%", static_cast<unsigned>(val));
        tft.setTextColor(w.disabled ? pal.disabledText : ac, bg);
        tft.drawString(pct, 276, r.y + (r.h - 8) / 2);
    }
}

inline size_t drawWidgetsList(cyd::CydLgfx& tft, const cydtheme::CydPalette& pal,
                              const core::A2uiSurfaceState& s,
                              uint8_t maxCount, int16_t startY, int16_t rowH, int16_t gap,
                              core::TouchRect outRects[core::MAX_A2UI_WIDGETS],
                              core::A2uiWidgetKind outKinds[core::MAX_A2UI_WIDGETS],
                              uint8_t outOptCounts[core::MAX_A2UI_WIDGETS]) {
    const uint8_t n = (s.widgetCount > maxCount) ? maxCount : s.widgetCount;
    const size_t count = core::computeA2uiWidgetRects(n, startY, rowH, gap, outRects);
    for (size_t i = 0; i < count; ++i) {
        outKinds[i] = s.widgets[i].kind;
        if (s.widgets[i].kind == core::A2uiWidgetKind::Segmented) {
            char tmp[4][10];
            const uint8_t oc = core::splitPipeOptions(s.widgets[i].options, tmp);
            outOptCounts[i] = (oc >= 2u) ? oc : 2u;
        } else {
            outOptCounts[i] = 0u;
        }
        drawWidgetRow(tft, pal, s.theme, s.widgets[i], outRects[i]);
    }
    return count;
}

} // namespace cydwidget
