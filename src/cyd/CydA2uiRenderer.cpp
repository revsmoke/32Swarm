#include "CydA2uiRenderer.h"

#include <cstdio>
#include <cstring>

#include "A2uiTelemetry.h"
#include "A2uiWidgets.h"
#include "CydFaceArt.h"
#include "CydTelemetryRenderer.h"
#include "CydWidgetRenderer.h"

namespace {

bool rectContains(const core::TouchRect& r, int16_t tx, int16_t ty) {
    return tx >= r.x && tx < (r.x + r.w) && ty >= r.y && ty < (r.y + r.h);
}

void drawProgressBar(cyd::CydLgfx& tft, const cydtheme::CydPalette& pal,
                     int py, int16_t progress, uint32_t accent, uint32_t textBg) {
    const uint32_t trackBg = (textBg == pal.bg) ? pal.panel : pal.bg;
    tft.fillRoundRect(16, py, 248, 10, 4, trackBg);
    tft.drawRoundRect(16, py, 248, 10, 4, pal.border);
    const int fillW = (248 * progress) / 100;
    if (fillW > 2) tft.fillRoundRect(16, py, fillW, 10, 4, accent);
    char pct[8];
    std::snprintf(pct, sizeof(pct), "%d%%", static_cast<int>(progress));
    tft.setTextColor(accent, textBg);
    tft.drawString(pct, 272, py + 1);
}

} // namespace

void CydA2uiRenderer::begin(cyd::CydLgfx& tft) {
    tft.init();
    tft.setRotation(1);
    tft.setBrightness(90);
    tft.fillScreen(cydface::COL_BG);

    faceSprite_.setColorDepth(16);
    faceSpriteReady_ = (faceSprite_.createSprite(132, 92) != nullptr);
    miniFaceSprite_.setColorDepth(16);
    miniFaceSpriteReady_ = (miniFaceSprite_.createSprite(66, 52) != nullptr);

    lastRev_ = 0xFFFFFFFFu;
    inIdentify_ = false;
}

void CydA2uiRenderer::drawFaceBuffered(cyd::CydLgfx& tft, core::SwarmMood mood,
                                       int x, int y, int w, int h, uint32_t nowMs) {
    if (w == 132 && h == 92 && faceSpriteReady_) {
        faceSprite_.fillScreen(cydface::COL_BG);
        cydface::drawSuperFace(faceSprite_, mood, 0, 0, w, h, nowMs);
        faceSprite_.pushSprite(&tft, x, y);
        return;
    }
    if (w == 66 && h == 52 && miniFaceSpriteReady_) {
        miniFaceSprite_.fillScreen(cydface::COL_BG);
        cydface::drawSuperFace(miniFaceSprite_, mood, 0, 0, w, h, nowMs);
        miniFaceSprite_.pushSprite(&tft, x, y);
        return;
    }
    cydface::drawSuperFace(tft, mood, x, y, w, h, nowMs);
}

int CydA2uiRenderer::hitTest(int16_t tx, int16_t ty) const {
    return core::hitTestA2uiButtons(tx, ty, buttonRects_, buttonCount_);
}

CydHitTarget CydA2uiRenderer::hitTestTarget(int16_t tx, int16_t ty) const {
    if (inIdentify_) return {};
    if (hasTabs_) {
        core::TouchRect tabs[core::A2UI_TAB_COUNT];
        core::computeA2uiTabRects(tabs);
        for (size_t i = 0; i < core::A2UI_TAB_COUNT; ++i) {
            if (rectContains(tabs[i], tx, ty)) return {CydHitKind::Tab, static_cast<int8_t>(i), 0};
        }
    } else if (hasStackNav_) {
        core::TouchRect prevR, nextR;
        core::computeA2uiStackNavRects(prevR, nextR);
        if (rectContains(prevR, tx, ty)) return {CydHitKind::StackPrev, 0, 0};
        if (rectContains(nextR, tx, ty)) return {CydHitKind::StackNext, 1, 0};
    }
    for (size_t i = 0; i < tileCount_; ++i) {
        if (rectContains(tileRects_[i], tx, ty)) return {CydHitKind::Tile, static_cast<int8_t>(i), 0};
    }
    for (size_t i = 0; i < widgetCount_; ++i) {
        if (rectContains(widgetRects_[i], tx, ty)) {
            uint8_t val = 0;
            if (widgetKinds_[i] == core::A2uiWidgetKind::Slider) {
                val = core::computeSliderValueFromX(tx, cydwidget::SLIDER_TRACK_X, cydwidget::SLIDER_TRACK_W);
            } else if (widgetKinds_[i] == core::A2uiWidgetKind::Segmented) {
                val = core::computeSegmentedOptionIndex(
                    tx, cydwidget::SEG_TRACK_X, cydwidget::SEG_TRACK_W, widgetOptCounts_[i]);
            }
            return {CydHitKind::Widget, static_cast<int8_t>(i), val};
        }
    }
    const int btn = core::hitTestA2uiButtons(tx, ty, buttonRects_, buttonCount_);
    return (btn >= 0) ? CydHitTarget{CydHitKind::Button, static_cast<int8_t>(btn), 0} : CydHitTarget{};
}

void CydA2uiRenderer::drawWrappedText(cyd::CydLgfx& tft, const char* text,
                                      int x, int y, int maxChars, int maxLines, int lineH) {
    if (!text || text[0] == '\0' || maxChars <= 0 || maxLines <= 0) return;
    const char* p = text;
    for (int line = 0; line < maxLines && *p != '\0'; ++line) {
        while (*p == ' ') ++p;
        if (*p == '\0') break;
        const size_t rem = std::strlen(p);
        size_t take = (rem <= static_cast<size_t>(maxChars)) ? rem : static_cast<size_t>(maxChars);
        if (rem > static_cast<size_t>(maxChars) && line + 1 < maxLines) {
            for (size_t k = take; k > 4; --k) {
                if (p[k] == ' ') { take = k; break; }
            }
        }
        char buf[64];
        const size_t n = (take < sizeof(buf) - 1) ? take : (sizeof(buf) - 1);
        std::memcpy(buf, p, n);
        buf[n] = '\0';
        if (line + 1 == maxLines && rem > take && n >= 3) {
            buf[n - 2] = '.';
            buf[n - 1] = '.';
        }
        tft.drawString(buf, x, y + line * lineH);
        p += take;
    }
}

void CydA2uiRenderer::drawTopBar(cyd::CydLgfx& tft, const cydtheme::CydPalette& pal,
                                 const core::A2uiSurfaceState& s, const char* linkBadge, uint32_t accent) {
    tft.fillRect(0, 0, core::CYD_SCREEN_W, 24, pal.panel);
    tft.drawFastHLine(0, 24, core::CYD_SCREEN_W, accent);

    tft.setTextSize(1);
    tft.setTextColor(pal.text, pal.panel);
    char titleBuf[26];
    cydwidget::clipText(s.title[0] ? s.title : "32SWARM COMMANDER", titleBuf, sizeof(titleBuf), 24);
    tft.drawString(titleBuf, 8, 8);

    const char* badge = (s.badge[0] != '\0') ? s.badge : (linkBadge ? linkBadge : "READY");
    char bBuf[16];
    cydwidget::clipText(badge, bBuf, sizeof(bBuf), 14);
    const int bw = static_cast<int>(std::strlen(bBuf)) * 6 + 10;
    const int bx = core::CYD_SCREEN_W - bw - 6;
    tft.fillRoundRect(bx, 4, bw, 16, 4, accent);
    tft.setTextColor(cydtheme::onAccentText(pal), accent);
    tft.drawCenterString(bBuf, bx + bw / 2, 8);
}

void CydA2uiRenderer::drawFaceLayout(cyd::CydLgfx& tft, const cydtheme::CydPalette& pal,
                                     const core::A2uiSurfaceState& s, bool hasTopStrip,
                                     uint32_t accent, uint32_t nowMs) {
    const int faceY = hasTopStrip ? 50 : 34;
    const int cardY = hasTopStrip ? 50 : 30;
    const int cardH = hasTopStrip ? 92 : 102;
    drawFaceBuffered(tft, s.mood, 8, faceY, 132, 92, nowMs);

    tft.fillRoundRect(148, cardY, 164, cardH, 8, pal.panel);
    tft.drawRoundRect(148, cardY, 164, cardH, 8, pal.border);
    tft.setTextSize(1);
    tft.setTextColor(pal.text, pal.panel);
    drawWrappedText(tft, s.headline[0] ? s.headline : "Swarm Ready", 156, cardY + 7, 24, 2, 12);
    tft.setTextColor(accent, pal.panel);
    char sub[28];
    cydwidget::clipText(s.subtext, sub, sizeof(sub), 24);
    tft.drawString(sub, 156, cardY + 34);
    tft.setTextColor(pal.muted, pal.panel);
    drawWrappedText(tft, s.body, 156, cardY + 48, 24, hasTopStrip ? 3 : 4, 11);

    const int16_t stripY = hasTopStrip ? 146 : 138;
    const int16_t stripH = hasTopStrip ? 36 : 40;
    if (s.metricCount > 0u) cydwidget::drawMetricRow(tft, pal, s, stripY, stripH);
    else cydwidget::drawSwarmStrip(tft, pal, s, stripY, stripH);
}

void CydA2uiRenderer::drawCardLayout(cyd::CydLgfx& tft, const cydtheme::CydPalette& pal,
                                     const core::A2uiSurfaceState& s, bool hasTopStrip,
                                     uint32_t accent, uint32_t nowMs) {
    const int topY = hasTopStrip ? 50 : 30;
    drawFaceBuffered(tft, s.mood, 8, topY, 66, 52, nowMs);

    tft.fillRoundRect(82, topY, 230, 52, 8, pal.panel);
    tft.drawRoundRect(82, topY, 230, 52, 8, accent);
    tft.setTextSize(1);
    tft.setTextColor(pal.text, pal.panel);
    drawWrappedText(tft, s.headline[0] ? s.headline : s.title, 90, topY + 8, 34, 2, 12);
    tft.setTextColor(accent, pal.panel);
    char sub[38];
    cydwidget::clipText(s.subtext, sub, sizeof(sub), 34);
    tft.drawString(sub, 90, topY + 36);

    const bool twoRowBtns = (!hasTopStrip && s.buttonCount == 4u);
    int16_t curY = static_cast<int16_t>(topY + 56);
    const int16_t bottomY = twoRowBtns ? 144 : 182;
    if (bottomY > topY + 54) tft.fillRect(8, topY + 54, 304, bottomY - (topY + 54), pal.bg);

    if (s.metricCount > 0u && (bottomY - curY) >= 52) {
        cydwidget::drawMetricRow(tft, pal, s, curY, 24);
        curY = static_cast<int16_t>(curY + 28);
    }

    uint8_t embedWidgets = (s.widgetCount > 2u) ? 2u : s.widgetCount;
    int16_t widgetBlockH = (embedWidgets > 0u) ? static_cast<int16_t>(embedWidgets * 26) : 0;
    if (embedWidgets > 0u && (bottomY - curY) < widgetBlockH) {
        embedWidgets = ((bottomY - curY) >= 26) ? 1u : 0u;
        widgetBlockH = static_cast<int16_t>(embedWidgets * 26);
    }

    const int16_t bodyH = static_cast<int16_t>(bottomY - curY - widgetBlockH);
    if (bodyH >= 24) {
        tft.fillRoundRect(8, curY, 304, bodyH, 8, pal.panel);
        tft.drawRoundRect(8, curY, 304, bodyH, 8, pal.border);
        tft.setTextColor(pal.text, pal.panel);
        const int availLines = (bodyH - (s.progress >= 0 ? 28 : 12)) / 12;
        drawWrappedText(tft, s.body, 16, curY + 7, 46, (availLines > 0) ? availLines : 1, 12);
        if (s.progress >= 0 && bodyH >= 36) {
            drawProgressBar(tft, pal, curY + bodyH - 16, s.progress, accent, pal.panel);
        }
    } else if (s.progress >= 0 && bodyH >= 12) {
        drawProgressBar(tft, pal, curY + 2, s.progress, accent, pal.bg);
    }

    if (embedWidgets > 0u) {
        const int16_t wY = static_cast<int16_t>(bottomY - widgetBlockH + 2);
        widgetCount_ = cydwidget::drawWidgetsList(
            tft, pal, s, embedWidgets, wY, 24, 2, widgetRects_, widgetKinds_, widgetOptCounts_);
    }
}

void CydA2uiRenderer::drawWidgetsLayout(cyd::CydLgfx& tft, const cydtheme::CydPalette& pal,
                                        const core::A2uiSurfaceState& s, bool hasTopStrip) {
    const int16_t y0 = hasTopStrip ? 50 : 30;
    const int16_t areaH = hasTopStrip ? 132 : 150;
    tft.fillRect(8, y0, 304, areaH, pal.bg);
    if (s.widgetCount == 0u) {
        tft.fillRoundRect(8, y0 + 24, 304, 48, 8, pal.panel);
        tft.drawRoundRect(8, y0 + 24, 304, 48, 8, pal.border);
        tft.setTextSize(1);
        tft.setTextColor(pal.muted, pal.panel);
        tft.drawCenterString("No active controls configured.", 160, y0 + 44);
        return;
    }
    widgetCount_ = cydwidget::drawWidgetsList(
        tft, pal, s, core::MAX_A2UI_WIDGETS, y0, 29, 4, widgetRects_, widgetKinds_, widgetOptCounts_);
}

void CydA2uiRenderer::drawButtons(cyd::CydLgfx& tft, const cydtheme::CydPalette& pal,
                                  const core::A2uiSurfaceState& s, bool hasTopStrip, int8_t flashIdx) {
    const bool allowTwoRow = (!hasTopStrip && s.layout == core::A2uiLayout::Card);
    const bool twoRow = allowTwoRow && (s.buttonCount == 4u);
    buttonCount_ = core::computeA2uiButtonRects(
        s.buttonCount, twoRow ? 148 : 186, twoRow ? 88 : 48, buttonRects_, allowTwoRow);

    tft.setTextSize(1);
    for (size_t i = 0; i < buttonCount_; ++i) {
        const auto& r = buttonRects_[i];
        const auto& b = s.buttons[i];
        const bool flash = (!b.disabled) && (static_cast<int8_t>(i) == flashIdx);
        uint32_t fill = pal.secondaryFill, border = pal.border, fg = pal.text;

        if (b.disabled) {
            fill = pal.disabledFill; border = pal.disabledBorder; fg = pal.disabledText;
        } else if (flash) {
            fill = pal.accentDefault; border = pal.text; fg = cydtheme::onAccentText(pal);
        } else {
            switch (b.style) {
                case core::A2uiButtonStyle::Primary:
                    fill = pal.primaryFill; border = pal.accentDefault; break;
                case core::A2uiButtonStyle::Success:
                    fill = pal.successFill; border = cydtheme::resolveAccent(pal, s.theme, core::A2uiAccent::Emerald); break;
                case core::A2uiButtonStyle::Danger:
                    fill = pal.dangerFill; border = cydtheme::resolveAccent(pal, s.theme, core::A2uiAccent::Rose); break;
                case core::A2uiButtonStyle::Ghost:
                    fill = pal.ghostFill; fg = pal.muted; break;
                case core::A2uiButtonStyle::Secondary:
                default:
                    break;
            }
        }

        tft.fillRoundRect(r.x, r.y, r.w, r.h, 7, fill);
        tft.drawRoundRect(r.x, r.y, r.w, r.h, 7, border);
        tft.setTextColor(fg, fill);
        char lbl[18];
        const size_t maxCh = (r.w > 120) ? 16 : ((r.w > 82) ? 12 : 10);
        cydwidget::clipText(b.label, lbl, sizeof(lbl), maxCh);
        tft.drawCenterString(lbl, r.x + r.w / 2, r.y + (r.h - 8) / 2);
    }
}

void CydA2uiRenderer::drawIdentifyPulse(cyd::CydLgfx& tft, bool brightPhase) {
    const uint32_t borderCol = brightPhase ? cydface::COL_WHITE : cydface::COL_CYAN;
    for (int i = 0; i < 6; ++i) {
        tft.drawRect(i, i, core::CYD_SCREEN_W - i * 2, core::CYD_SCREEN_H - i * 2, borderCol);
    }
    const uint32_t pillBg = brightPhase ? cydface::COL_CYAN : cydface::COL_PANEL;
    const uint32_t pillFg = brightPhase ? cydface::COL_BG : cydface::COL_WHITE;
    tft.fillRoundRect(46, 178, 228, 36, 8, pillBg);
    tft.drawRoundRect(46, 178, 228, 36, 8, borderCol);
    tft.setTextSize(2);
    tft.setTextColor(pillFg, pillBg);
    tft.drawCenterString("<< IDENTIFY >>", core::CYD_SCREEN_W / 2, 189);
}

void CydA2uiRenderer::renderIdentifyOverlay(cyd::CydLgfx& tft, const uint8_t selfMac[6],
                                            uint8_t slot, uint32_t nowMs) {
    if (!inIdentify_) {
        inIdentify_ = true;
        hasTabs_ = false; hasStackNav_ = false;
        tileCount_ = 0; widgetCount_ = 0; buttonCount_ = 0;
        identifyPulsePhase_ = true; lastIdentifyPulseMs_ = nowMs;

        tft.fillScreen(cydface::COL_BG);
        tft.setTextSize(2);
        tft.setTextColor(cydface::COL_CYAN, cydface::COL_BG);
        tft.drawCenterString("CYD 2.8\" COMMANDER", core::CYD_SCREEN_W / 2, 24);
        char macStr[18] = "00:00:00:00:00:00";
        if (selfMac) core::macToString(selfMac, macStr, sizeof(macStr));
        tft.setTextSize(4);
        tft.setTextColor(cydface::COL_WHITE, cydface::COL_BG);
        tft.drawCenterString(macStr + 12, core::CYD_SCREEN_W / 2, 72);
        char sub[32];
        if (slot > 0u) std::snprintf(sub, sizeof(sub), "#%u  %s", static_cast<unsigned>(slot), macStr);
        else core::copyCString(macStr, sub, sizeof(sub));
        tft.setTextSize(1);
        tft.setTextColor(cydface::COL_MUTED, cydface::COL_BG);
        tft.drawCenterString(sub, core::CYD_SCREEN_W / 2, 134);
        drawIdentifyPulse(tft, true);
        return;
    }
    if ((nowMs - lastIdentifyPulseMs_) >= 180u) {
        lastIdentifyPulseMs_ = nowMs;
        identifyPulsePhase_ = !identifyPulsePhase_;
        drawIdentifyPulse(tft, identifyPulsePhase_);
    }
}

void CydA2uiRenderer::render(cyd::CydLgfx& tft, const core::A2uiSurfaceState& surface,
                             const char* linkBadge, int8_t flashButtonIdx,
                             uint32_t nowMs, bool forceFull) {
    const char* badge = linkBadge ? linkBadge : "";
    if (inIdentify_) { inIdentify_ = false; forceFull = true; }

    const bool hasTabs = (surface.activeTab[0] != '\0');
    const bool hasStackNav = (!hasTabs && surface.stackCount > 1u);
    const bool hasTopStrip = hasTabs || hasStackNav;
    if (surface.theme != lastTheme_ || hasStackNav != lastHasStackNav_) forceFull = true;

    const bool animDue = (nowMs - lastAnimMs_) >= 125u;
    const auto kind = core::computeCydRedrawKind(
        forceFull, surface.rev, lastRev_, surface.layout, lastLayout_,
        badge, lastLinkBadge_, flashButtonIdx, lastFlashIdx_, animDue,
        surface.buttonCount, lastButtonCount_, hasTopStrip, lastHasTabs_ || lastHasStackNav_);

    const cydtheme::CydPalette pal = cydtheme::paletteForTheme(surface.theme);
    const uint32_t accent = cydtheme::resolveAccent(pal, surface.theme, surface.accent);

    if (kind == core::CydRedrawKind::Full || kind == core::CydRedrawKind::InPlace) {
        if (kind == core::CydRedrawKind::Full) tft.fillScreen(pal.bg);
        hasTabs_ = hasTabs; hasStackNav_ = hasStackNav;
        tileCount_ = 0; widgetCount_ = 0;

        drawTopBar(tft, pal, surface, badge, accent);
        if (hasTabs) cydwidget::drawTabBar(tft, pal, surface.activeTab);
        else if (hasStackNav) cydtelemetry::drawStackNavBar(tft, pal, accent, surface.stackIndex, surface.stackCount);

        if (surface.layout == core::A2uiLayout::Overview) {
            tileCount_ = cydwidget::drawOverviewGrid(tft, pal, surface, hasTopStrip, accent, tileRects_);
        } else if (surface.layout == core::A2uiLayout::Feed) {
            cydwidget::drawFeedLayout(tft, pal, surface, hasTopStrip);
        } else if (surface.layout == core::A2uiLayout::Widgets) {
            drawWidgetsLayout(tft, pal, surface, hasTopStrip);
        } else if (surface.layout == core::A2uiLayout::Telemetry) {
            cydtelemetry::drawTelemetryLayout(tft, pal, surface, hasTopStrip ? 50 : 30, accent);
        } else if (surface.layout == core::A2uiLayout::Card) {
            drawCardLayout(tft, pal, surface, hasTopStrip, accent, nowMs);
        } else {
            drawFaceLayout(tft, pal, surface, hasTopStrip, accent, nowMs);
        }

        if (kind == core::CydRedrawKind::InPlace && surface.buttonCount != lastButtonCount_) {
            tft.fillRect(0, 184, core::CYD_SCREEN_W, 56, pal.bg);
        }
        drawButtons(tft, pal, surface, hasTopStrip, flashButtonIdx);

        lastRev_ = surface.rev; lastLayout_ = surface.layout; lastTheme_ = surface.theme;
        lastButtonCount_ = surface.buttonCount; lastHasTabs_ = hasTabs;
        lastHasStackNav_ = hasStackNav; lastFlashIdx_ = flashButtonIdx; lastAnimMs_ = nowMs;
        core::copyCString(badge, lastLinkBadge_, sizeof(lastLinkBadge_));
        return;
    }

    if (kind == core::CydRedrawKind::ButtonsOnly) {
        drawButtons(tft, pal, surface, hasTopStrip, flashButtonIdx);
        lastFlashIdx_ = flashButtonIdx;
        return;
    }

    if (kind == core::CydRedrawKind::FaceOnly) {
        lastAnimMs_ = nowMs;
        if (surface.layout == core::A2uiLayout::Face) {
            drawFaceBuffered(tft, surface.mood, 8, hasTopStrip ? 50 : 34, 132, 92, nowMs);
        } else if (surface.layout == core::A2uiLayout::Card) {
            drawFaceBuffered(tft, surface.mood, 8, hasTopStrip ? 50 : 30, 66, 52, nowMs);
        }
    }
}

void CydA2uiRenderer::buildOnboardingSurface(const uint8_t selfMac[6], bool wifiConfigured,
                                             bool espNowReady, core::SwarmMood previewMood,
                                             bool muted, uint32_t rev, const char* wifiDiag,
                                             core::A2uiSurfaceState& out) {
    out = core::A2uiSurfaceState{};
    out.ok = true; out.rev = rev; out.layout = core::A2uiLayout::Face;
    core::copyCString("cyd_onboarding", out.surfaceId, sizeof(out.surfaceId));
    core::copyCString("32SWARM COMMANDER", out.title, sizeof(out.title));
    core::copyCString(wifiConfigured ? "CONNECTING" : (espNowReady ? "ESP-NOW CH1" : "BOOT"),
                      out.badge, sizeof(out.badge));
    out.mood = previewMood; out.accent = core::A2uiAccent::Cyan;

    char macStr[18];
    core::macToString(selfMac, macStr, sizeof(macStr));
    std::snprintf(out.headline, sizeof(out.headline), "CYD %s", macStr + 9);
    core::copyCString(macStr, out.subtext, sizeof(out.subtext));
    core::copyCString((wifiDiag && wifiDiag[0] != '\0') ? wifiDiag
                          : (wifiConfigured ? "Connecting Wi-Fi... ESP-NOW Ch 1 active."
                                            : "Provision Wi-Fi + URL in HUD for A2UI + TTS."),
                      out.body, sizeof(out.body));

    out.buttonCount = 3;
    core::copyCString("local:mood", out.buttons[0].id, sizeof(out.buttons[0].id));
    core::copyCString("Mood", out.buttons[0].label, sizeof(out.buttons[0].label));
    out.buttons[0].style = core::A2uiButtonStyle::Secondary;
    core::copyCString("local:chime", out.buttons[1].id, sizeof(out.buttons[1].id));
    core::copyCString("Chime", out.buttons[1].label, sizeof(out.buttons[1].label));
    out.buttons[1].style = core::A2uiButtonStyle::Primary;
    core::copyCString("mute", out.buttons[2].id, sizeof(out.buttons[2].id));
    core::copyCString(muted ? "Unmute" : "Mute", out.buttons[2].label, sizeof(out.buttons[2].label));
    out.buttons[2].style = core::A2uiButtonStyle::Ghost;
    out.muted = muted;
}
