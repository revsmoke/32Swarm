#include "OrbA2uiRenderer.h"

#include <cstdio>
#include <cstring>

#include "A2uiTelemetry.h"
#include "A2uiWidgets.h"
#include "OrbFaceArt.h"

namespace {

constexpr core::TouchRect kOrbBriefRect{118, 344, 114, 40};
constexpr core::TouchRect kOrbMuteRect{238, 344, 110, 40};
constexpr core::TouchRect kStackPrevRect{104, 54, 72, 28};
constexpr core::TouchRect kStackNextRect{290, 54, 72, 28};
constexpr core::TouchRect kDeckBrightRect{86, 108, 294, 42};
constexpr core::TouchRect kDeckVolRect{86, 160, 294, 42};
constexpr core::TouchRect kDeckThemeRect{86, 212, 294, 42};
constexpr int16_t kDeckSliderX = 196;
constexpr int16_t kDeckSliderW = 136;
constexpr int16_t kCardWidgetX = 86;
constexpr int16_t kCardWidgetW = 294;

bool rectHitPadXY(const core::TouchRect& r, int16_t tx, int16_t ty, int16_t padX, int16_t padY) {
    return tx >= (r.x - padX) && tx < (r.x + r.w + padX) &&
           ty >= (r.y - padY) && ty < (r.y + r.h + padY);
}

} // namespace

void OrbA2uiRenderer::drawWrapped(Arduino_Canvas& g, const char* text, int16_t x, int16_t y,
                                  int16_t maxChars, int maxLines, int16_t lineH) {
    if (!text || text[0] == '\0' || maxChars <= 0 || maxLines <= 0) return;
    const char* p = text;
    for (int line = 0; line < maxLines && *p != '\0'; ++line) {
        while (*p == ' ') ++p;
        if (*p == '\0') break;
        const size_t rem = std::strlen(p);
        size_t take = (rem <= static_cast<size_t>(maxChars)) ? rem : static_cast<size_t>(maxChars);
        if (rem > static_cast<size_t>(maxChars) && line + 1 < maxLines) {
            for (size_t k = take; k > 4; --k) { if (p[k] == ' ') { take = k; break; } }
        }
        char buf[64];
        const size_t n = (take < sizeof(buf) - 1) ? take : (sizeof(buf) - 1);
        std::memcpy(buf, p, n);
        buf[n] = '\0';
        if (line + 1 == maxLines && rem > take && n >= 3) { buf[n - 2] = '.'; buf[n - 1] = '.'; }
        g.setCursor(x, y + line * lineH);
        g.print(buf);
        p += take;
    }
}

void OrbA2uiRenderer::drawOrbView(OrbDisplay& disp, const core::A2uiSurfaceState& s,
                                  const OrbRenderContext& ctx, uint32_t nowMs) {
    auto* g = disp.canvas();
    const auto pal = orbface::paletteForTheme(s.theme);
    const uint16_t acc = orbface::resolveAccent565(pal, s.theme, s.accent);
    const uint16_t battCol = (ctx.battPct <= 15u)
        ? orbface::resolveAccent565(pal, s.theme, core::A2uiAccent::Rose)
        : ((ctx.battPct <= 35u)
               ? orbface::resolveAccent565(pal, s.theme, core::A2uiAccent::Amber)
               : orbface::resolveAccent565(pal, s.theme, core::A2uiAccent::Emerald));

    disp.drawThickArc(core::ORB_CENTER, core::ORB_CENTER, 230, 224, 195.0f, 345.0f, pal.border);
    const float battEnd = 195.0f + (150.0f * static_cast<float>(ctx.battPct > 100u ? 100u : ctx.battPct)) / 100.0f;
    if (battEnd > 196.0f) disp.drawThickArc(core::ORB_CENTER, core::ORB_CENTER, 230, 224, 195.0f, battEnd, battCol);

    disp.drawThickArc(core::ORB_CENTER, core::ORB_CENTER, 230, 224, 15.0f, 165.0f, pal.border);
    const float botFrac = (s.progress >= 0) ? (static_cast<float>(s.progress) / 100.0f)
                                            : (0.45f + 0.35f * static_cast<float>((nowMs / 100u) % 10u) / 10.0f);
    disp.drawThickArc(core::ORB_CENTER, core::ORB_CENTER, 230, 224, 15.0f, 15.0f + 150.0f * botFrac, acc);

    char topStr[28];
    std::snprintf(topStr, sizeof(topStr), "%s %u%% %s",
                  ctx.usbPresent ? (ctx.charging ? "CHG" : "USB") : "BAT",
                  static_cast<unsigned>(ctx.battPct), ctx.linkBadge);
    disp.drawCenteredText(topStr, core::ORB_CENTER, 32, 1, pal.muted, pal.bg);

    g->drawCircle(core::ORB_CENTER, core::ORB_CENTER, 194, pal.border);
    nodeCount_ = core::computeOrbitalNodes(s.tileCount, 194, -90.0f, nodePts_);
    nodeRadius_ = 22;
    for (size_t i = 0; i < nodeCount_; ++i) {
        const auto& t = s.tiles[i];
        const uint16_t mc = orbface::resolveAccent565(pal, s.theme, orbface::moodAccent(t.mood));
        g->fillCircle(nodePts_[i].x, nodePts_[i].y, 16, pal.panel);
        g->drawCircle(nodePts_[i].x, nodePts_[i].y, 16, mc);
        g->drawCircle(nodePts_[i].x, nodePts_[i].y, 15, mc);
        char tag[6];
        std::snprintf(tag, sizeof(tag), "#%u", static_cast<unsigned>(t.slot));
        disp.drawCenteredText(tag, nodePts_[i].x, nodePts_[i].y - 4, 1, pal.text, pal.panel);
    }

    orbface::drawOrbSwarmFace(*g, pal, s.theme, s.mood, core::ORB_CENTER, 174, 86, nowMs);

    char hd[28], sb[32];
    orbface::clipText(s.headline[0] ? s.headline : "Swarm Ready", hd, sizeof(hd), 22);
    orbface::clipText(s.subtext[0] ? s.subtext : s.body, sb, sizeof(sb), 28);
    disp.drawCenteredText(hd, core::ORB_CENTER, 274, 2, pal.text, pal.bg);
    disp.drawCenteredText(sb, core::ORB_CENTER, 304, 1, acc, pal.bg);

    hasOrbPills_ = true;
    orbface::drawPillButton(disp, kOrbBriefRect, "Brief Me", pal.primaryFill, acc, pal.text, 1);
    orbface::drawPillButton(disp, kOrbMuteRect, s.muted ? "Unmute" : "Mute",
                            s.muted ? pal.dangerFill : pal.secondaryFill,
                            s.muted ? orbface::resolveAccent565(pal, s.theme, core::A2uiAccent::Rose) : pal.border,
                            pal.text, 1);
    orbface::drawViewDots(disp, ctx.activeView, acc, pal.border);
}

void OrbA2uiRenderer::drawSwarmView(OrbDisplay& disp, const core::A2uiSurfaceState& s,
                                    const OrbRenderContext& ctx) {
    auto* g = disp.canvas();
    const auto pal = orbface::paletteForTheme(s.theme);
    const uint16_t acc = orbface::resolveAccent565(pal, s.theme, s.accent);

    g->drawCircle(core::ORB_CENTER, core::ORB_CENTER, 72, pal.border);
    g->drawCircle(core::ORB_CENTER, core::ORB_CENTER, 138, pal.border);
    g->drawCircle(core::ORB_CENTER, core::ORB_CENTER, 202, pal.border);
    g->drawFastHLine(core::ORB_CENTER - 202, core::ORB_CENTER, 404, pal.border);
    g->drawFastVLine(core::ORB_CENTER, core::ORB_CENTER - 202, 404, pal.border);

    disp.drawCenteredText("SWARM RADAR", core::ORB_CENTER, 34, 2, acc, pal.bg);

    char cntStr[16];
    std::snprintf(cntStr, sizeof(cntStr), "%u FACES", static_cast<unsigned>(s.tileCount));
    g->fillCircle(core::ORB_CENTER, core::ORB_CENTER, 42, pal.panel);
    g->drawCircle(core::ORB_CENTER, core::ORB_CENTER, 42, acc);
    disp.drawCenteredText(cntStr, core::ORB_CENTER, core::ORB_CENTER - 4, 1, pal.text, pal.panel);

    nodeCount_ = core::computeOrbitalNodes(s.tileCount, 146, -90.0f, nodePts_);
    nodeRadius_ = 30;
    for (size_t i = 0; i < nodeCount_; ++i) {
        const auto& t = s.tiles[i];
        const uint16_t mc = orbface::resolveAccent565(pal, s.theme, orbface::moodAccent(t.mood));
        g->fillCircle(nodePts_[i].x, nodePts_[i].y, 28, pal.panel);
        g->drawCircle(nodePts_[i].x, nodePts_[i].y, 28, mc);
        g->drawCircle(nodePts_[i].x, nodePts_[i].y, 27, mc);
        char lbl[8];
        orbface::clipText(t.label, lbl, sizeof(lbl), 6);
        disp.drawCenteredText(lbl, nodePts_[i].x, nodePts_[i].y - 12, 1, pal.text, pal.panel);
        disp.drawCenteredText(orbface::shortMoodTag(t.mood), nodePts_[i].x, nodePts_[i].y + 2, 1, mc, pal.panel);
    }
    if (nodeCount_ == 0u) disp.drawCenteredText("No active swarm faces", core::ORB_CENTER, 336, 1, pal.muted, pal.bg);
    orbface::drawViewDots(disp, ctx.activeView, acc, pal.border);
}

void OrbA2uiRenderer::drawCardView(OrbDisplay& disp, const core::A2uiSurfaceState& s,
                                   const OrbRenderContext& ctx, uint32_t nowMs) {
    auto* g = disp.canvas();
    const auto pal = orbface::paletteForTheme(s.theme);
    const uint16_t acc = orbface::resolveAccent565(pal, s.theme, s.accent);
    const uint16_t onAcc = orbface::onAccentText565(pal);

    g->drawCircle(core::ORB_CENTER, core::ORB_CENTER, 228, acc);

    if (s.stackCount > 1u) {
        hasStackNav_ = true;
        orbface::drawPillButton(disp, kStackPrevRect, "< Prev", pal.secondaryFill, pal.border, pal.text);
        orbface::drawPillButton(disp, kStackNextRect, "Next >", pal.secondaryFill, pal.border, pal.text);
        char pg[16];
        std::snprintf(pg, sizeof(pg), "%u / %u", static_cast<unsigned>(s.stackIndex + 1u),
                      static_cast<unsigned>(s.stackCount));
        disp.drawCenteredText(pg, core::ORB_CENTER, 64, 1, acc, pal.bg);
    } else {
        char ttl[24];
        orbface::clipText(s.title[0] ? s.title : "A2UI CARD", ttl, sizeof(ttl), 20);
        disp.drawCenteredText(ttl, core::ORB_CENTER, 42, 1, acc, pal.bg);
    }

    orbface::drawOrbSwarmFace(*g, pal, s.theme, s.mood, 118, 126, 30, nowMs);
    char hd[26], sb[30];
    orbface::clipText(s.headline[0] ? s.headline : s.title, hd, sizeof(hd), 22);
    orbface::clipText(s.subtext, sb, sizeof(sb), 26);
    g->setTextSize(2); g->setTextColor(pal.text, pal.bg);
    drawWrapped(*g, hd, 158, 104, 16, 2, 18);
    g->setTextSize(1); g->setTextColor(acc, pal.bg);
    g->setCursor(158, 144); g->print(sb);

    int16_t curY = 166;
    const int16_t btnAreaY = (s.buttonCount == 4u) ? 298 : 340;
    const int16_t btnAreaH = (s.buttonCount == 4u) ? 94 : 48;

    if (s.metricCount > 0u) {
        const size_t mn = (s.metricCount > core::MAX_A2UI_METRICS) ? core::MAX_A2UI_METRICS : s.metricCount;
        const int16_t cw = static_cast<int16_t>((320 - static_cast<int16_t>(mn - 1u) * 8) / static_cast<int16_t>(mn));
        for (size_t i = 0; i < mn; ++i) {
            const int16_t mx = static_cast<int16_t>(73 + static_cast<int16_t>(i) * (cw + 8));
            const uint16_t mac = orbface::resolveAccent565(pal, s.theme, s.metrics[i].accent);
            g->fillRoundRect(mx, curY, cw, 34, 6, pal.panel);
            g->drawRoundRect(mx, curY, cw, 34, 6, pal.border);
            disp.drawCenteredText(s.metrics[i].label, mx + cw / 2, curY + 5, 1, pal.muted, pal.panel);
            disp.drawCenteredText(s.metrics[i].value, mx + cw / 2, curY + 19, 1, mac, pal.panel);
        }
        curY += 40;
    }

    const uint8_t maxW = (s.widgetCount > 2u) ? 2u : s.widgetCount;
    const int16_t wBlockH = static_cast<int16_t>(maxW * 34);
    const int16_t bodyH = static_cast<int16_t>(btnAreaY - curY - wBlockH - 6);
    if (bodyH >= 28) {
        g->fillRoundRect(68, curY, 330, bodyH, 8, pal.panel);
        g->drawRoundRect(68, curY, 330, bodyH, 8, pal.border);
        g->setTextSize(1); g->setTextColor(pal.text, pal.panel);
        const int lines = (bodyH - (s.progress >= 0 ? 24 : 12)) / 14;
        drawWrapped(*g, s.body, 80, curY + 8, 50, lines > 0 ? lines : 1, 14);
        if (s.progress >= 0 && bodyH >= 38) {
            const int16_t py = static_cast<int16_t>(curY + bodyH - 16);
            g->fillRoundRect(82, py, 260, 10, 4, pal.bg);
            const int16_t fw = static_cast<int16_t>((260 * s.progress) / 100);
            if (fw > 2) g->fillRoundRect(82, py, fw, 10, 4, acc);
            char pct[8];
            std::snprintf(pct, sizeof(pct), "%d%%", static_cast<int>(s.progress));
            g->setTextColor(acc, pal.panel); g->setCursor(350, py + 1); g->print(pct);
        }
        curY += bodyH + 4;
    }

    widgetCount_ = 0;
    for (uint8_t i = 0; i < maxW; ++i) {
        const auto& w = s.widgets[i];
        const core::TouchRect r{kCardWidgetX, static_cast<int16_t>(curY + i * 34), kCardWidgetW, 30};
        widgetRects_[widgetCount_] = r;
        widgetKinds_[widgetCount_] = w.kind;
        if (w.kind == core::A2uiWidgetKind::Segmented) {
            char tmp[4][10];
            const uint8_t oc = core::splitPipeOptions(w.options, tmp);
            widgetOptCounts_[widgetCount_] = (oc >= 2u) ? oc : 2u;
        }
        ++widgetCount_;
        const uint16_t wac = orbface::resolveAccent565(pal, s.theme, w.accent);
        g->fillRoundRect(r.x, r.y, r.w, r.h, 6, pal.panel);
        g->drawRoundRect(r.x, r.y, r.w, r.h, 6, pal.border);
        g->setTextSize(1); g->setTextColor(w.disabled ? pal.disabledText : pal.text, pal.panel);
        g->setCursor(r.x + 10, r.y + 11); g->print(w.label[0] ? w.label : w.id);
        if (w.kind == core::A2uiWidgetKind::Toggle || w.kind == core::A2uiWidgetKind::Check) {
            const bool on = (w.value != 0u);
            g->fillRoundRect(r.x + r.w - 54, r.y + 6, 44, 18, 9, on ? wac : pal.bg);
            disp.drawCenteredText(on ? "ON" : "OFF", r.x + r.w - 32, r.y + 11, 1, on ? onAcc : pal.muted, on ? wac : pal.bg);
        } else {
            char valStr[10];
            std::snprintf(valStr, sizeof(valStr), "%u", static_cast<unsigned>(w.value));
            disp.drawCenteredText(valStr, r.x + r.w - 28, r.y + 11, 1, wac, pal.panel);
        }
    }

    btnCount_ = core::computeOrbCardButtonRects(s.buttonCount, btnAreaY, btnAreaH, btnRects_);
    for (size_t i = 0; i < btnCount_; ++i) {
        const auto& b = s.buttons[i];
        uint16_t fill = pal.secondaryFill, border = pal.border, fg = pal.text;
        if (b.disabled) { fill = pal.disabledFill; fg = pal.disabledText; }
        else if (b.style == core::A2uiButtonStyle::Primary) { fill = pal.primaryFill; border = acc; }
        else if (b.style == core::A2uiButtonStyle::Success) { fill = pal.successFill; border = orbface::resolveAccent565(pal, s.theme, core::A2uiAccent::Emerald); }
        else if (b.style == core::A2uiButtonStyle::Danger)  { fill = pal.dangerFill; border = orbface::resolveAccent565(pal, s.theme, core::A2uiAccent::Rose); }
        orbface::drawPillButton(disp, btnRects_[i], b.label, fill, border, fg, 1);
    }
    orbface::drawViewDots(disp, ctx.activeView, acc, pal.border);
}

void OrbA2uiRenderer::drawDeckView(OrbDisplay& disp, const core::A2uiSurfaceState& s,
                                   const OrbRenderContext& ctx) {
    auto* g = disp.canvas();
    const auto pal = orbface::paletteForTheme(s.theme);
    const uint16_t acc = orbface::resolveAccent565(pal, s.theme, s.accent);
    const uint16_t onAcc = orbface::onAccentText565(pal);
    hasDeckControls_ = true;

    disp.drawCenteredText("ORB DECK", core::ORB_CENTER, 56, 2, acc, pal.bg);

    auto drawSliderRow = [&](const core::TouchRect& r, const char* lbl, uint8_t val) {
        g->fillRoundRect(r.x, r.y, r.w, r.h, 8, pal.panel);
        g->drawRoundRect(r.x, r.y, r.w, r.h, 8, pal.border);
        g->setTextSize(1); g->setTextColor(pal.text, pal.panel);
        g->setCursor(r.x + 12, r.y + 17); g->print(lbl);
        g->fillRoundRect(kDeckSliderX, r.y + 17, kDeckSliderW, 8, 4, pal.bg);
        const int16_t fw = static_cast<int16_t>((static_cast<int32_t>(kDeckSliderW) * val) / 100);
        if (fw > 2) g->fillRoundRect(kDeckSliderX, r.y + 17, fw, 8, 4, acc);
        g->fillCircle(kDeckSliderX + fw, r.y + 21, 6, acc);
        char pct[8];
        std::snprintf(pct, sizeof(pct), "%u%%", static_cast<unsigned>(val));
        g->setTextColor(acc, pal.panel); g->setCursor(kDeckSliderX + kDeckSliderW + 10, r.y + 17); g->print(pct);
    };

    drawSliderRow(kDeckBrightRect, "BRIGHTNESS", ctx.brightnessPct);
    drawSliderRow(kDeckVolRect, "VOLUME", ctx.volumePct);

    g->fillRoundRect(kDeckThemeRect.x, kDeckThemeRect.y, kDeckThemeRect.w, kDeckThemeRect.h, 8, pal.panel);
    g->drawRoundRect(kDeckThemeRect.x, kDeckThemeRect.y, kDeckThemeRect.w, kDeckThemeRect.h, 8, pal.border);
    static constexpr const char* kThemeLabels[4] = {"Con", "Amb", "Grn", "Day"};
    const int16_t segW = 68;
    for (int i = 0; i < 4; ++i) {
        const int16_t sx = static_cast<int16_t>(kDeckThemeRect.x + 6 + i * (segW + 3));
        const bool active = (static_cast<int>(s.theme) == i);
        g->fillRoundRect(sx, kDeckThemeRect.y + 7, segW, 28, 6, active ? acc : pal.bg);
        disp.drawCenteredText(kThemeLabels[i], sx + segW / 2, kDeckThemeRect.y + 17, 1,
                              active ? onAcc : pal.muted, active ? acc : pal.bg);
    }

    g->fillRoundRect(92, 266, 282, 114, 10, pal.panel);
    g->drawRoundRect(92, 266, 282, 114, 10, pal.border);
    char l1[44], l2[44], l3[44], l4[44];
    std::snprintf(l1, sizeof(l1), "BATT %u%% (%umV) %s", static_cast<unsigned>(ctx.battPct),
                  static_cast<unsigned>(ctx.battMv), ctx.usbPresent ? (ctx.charging ? "CHG" : "USB") : "BAT");
    std::snprintf(l2, sizeof(l2), "LINK %s (%ddBm) PWR %s", ctx.linkBadge, ctx.rssi, ctx.powerMode);
    std::snprintf(l3, sizeof(l3), "UP %lus  BOOT #%lu", static_cast<unsigned long>(ctx.uptimeSec),
                  static_cast<unsigned long>(ctx.bootCount));
    std::snprintf(l4, sizeof(l4), "HEAP %luK  PSRAM %luK", static_cast<unsigned long>(ctx.freeHeap / 1024u),
                  static_cast<unsigned long>(ctx.freePsram / 1024u));
    disp.drawCenteredText(l1, core::ORB_CENTER, 280, 1, pal.text, pal.panel);
    disp.drawCenteredText(l2, core::ORB_CENTER, 304, 1, acc, pal.panel);
    disp.drawCenteredText(l3, core::ORB_CENTER, 328, 1, pal.muted, pal.panel);
    disp.drawCenteredText(l4, core::ORB_CENTER, 352, 1, pal.muted, pal.panel);
    orbface::drawViewDots(disp, ctx.activeView, acc, pal.border);
}

void OrbA2uiRenderer::render(OrbDisplay& disp, const core::A2uiSurfaceState& surface,
                             const OrbRenderContext& ctx, uint32_t nowMs) {
    if (!disp.isReady() || !disp.isDisplayOn() || !disp.canvas()) return;
    inIdentify_ = false; nodeCount_ = 0; btnCount_ = 0; widgetCount_ = 0;
    hasStackNav_ = false; hasOrbPills_ = false; hasDeckControls_ = false;

    const auto pal = orbface::paletteForTheme(surface.theme);
    disp.canvas()->fillScreen(pal.bg);

    const char* v = ctx.activeView ? ctx.activeView : "orb";
    if (std::strcmp(v, "swarm") == 0)      drawSwarmView(disp, surface, ctx);
    else if (std::strcmp(v, "card") == 0)  drawCardView(disp, surface, ctx, nowMs);
    else if (std::strcmp(v, "watch") == 0) orbface::drawWatchFace(disp, surface, ctx.rtc, ctx.battPct, ctx.usbPresent, ctx.linkBadge, ctx.activeView, nowMs);
    else if (std::strcmp(v, "deck") == 0)  drawDeckView(disp, surface, ctx);
    else                                   drawOrbView(disp, surface, ctx, nowMs);
    disp.flush();
}

void OrbA2uiRenderer::renderIdentifyOverlay(OrbDisplay& disp, const uint8_t selfMac[6],
                                            uint8_t slot, uint32_t nowMs) {
    if (!disp.isReady() || !disp.isDisplayOn() || !disp.canvas()) return;
    inIdentify_ = true; nodeCount_ = 0; btnCount_ = 0; widgetCount_ = 0;
    hasStackNav_ = false; hasOrbPills_ = false; hasDeckControls_ = false;
    orbface::drawIdentifyArt(disp, selfMac, slot, nowMs);
    disp.flush();
}

OrbHitTarget OrbA2uiRenderer::hitTest(int16_t tx, int16_t ty) const {
    if (inIdentify_) return {};
    if (hasStackNav_) {
        if (rectHitPadXY(kStackPrevRect, tx, ty, 12, 12)) return {OrbHitKind::StackPrev, 0, 0};
        if (rectHitPadXY(kStackNextRect, tx, ty, 12, 12)) return {OrbHitKind::StackNext, 1, 0};
    }
    if (hasOrbPills_) {
        if (rectHitPadXY(kOrbBriefRect, tx, ty, 3, 12)) return {OrbHitKind::OrbBrief, 0, 0};
        if (rectHitPadXY(kOrbMuteRect, tx, ty, 3, 12))  return {OrbHitKind::OrbMute, 1, 0};
    }
    if (hasDeckControls_) {
        if (rectHitPadXY(kDeckBrightRect, tx, ty, 6, 5)) {
            uint8_t v = core::computeSliderValueFromX(tx, kDeckSliderX, kDeckSliderW);
            if (v < 25u) v = 25u;
            return {OrbHitKind::DeckBrightness, 0, v};
        }
        if (rectHitPadXY(kDeckVolRect, tx, ty, 6, 5)) {
            return {OrbHitKind::DeckVolume, 0, core::computeSliderValueFromX(tx, kDeckSliderX, kDeckSliderW)};
        }
        if (rectHitPadXY(kDeckThemeRect, tx, ty, 6, 5)) {
            return {OrbHitKind::DeckTheme, 0,
                    core::computeSegmentedOptionIndex(tx, kDeckThemeRect.x + 6, kDeckThemeRect.w - 12, 4)};
        }
    }
    for (size_t i = 0; i < nodeCount_; ++i) {
        if (core::hitTestCircle(tx, ty, nodePts_[i].x, nodePts_[i].y, nodeRadius_)) {
            return {OrbHitKind::OrbNode, static_cast<int8_t>(i), 0};
        }
    }
    for (size_t i = 0; i < widgetCount_; ++i) {
        if (rectHitPadXY(widgetRects_[i], tx, ty, 6, 2)) {
            uint8_t val = 0;
            if (widgetKinds_[i] == core::A2uiWidgetKind::Slider) {
                val = core::computeSliderValueFromX(tx, kCardWidgetX + 120, kCardWidgetW - 140);
            } else if (widgetKinds_[i] == core::A2uiWidgetKind::Segmented) {
                val = core::computeSegmentedOptionIndex(tx, kCardWidgetX + 100, kCardWidgetW - 110, widgetOptCounts_[i]);
            }
            return {OrbHitKind::CardWidget, static_cast<int8_t>(i), val};
        }
    }
    const int16_t btnPadY = (btnCount_ == 4u) ? 4 : 12;
    for (size_t i = 0; i < btnCount_; ++i) {
        if (rectHitPadXY(btnRects_[i], tx, ty, 4, btnPadY)) {
            return {OrbHitKind::CardButton, static_cast<int8_t>(i), 0};
        }
    }
    return {};
}

void OrbA2uiRenderer::buildOnboardingSurface(const uint8_t selfMac[6], bool wifiConfigured,
                                             bool espNowReady, core::SwarmMood previewMood,
                                             bool muted, core::A2uiTheme theme, uint32_t rev,
                                             const char* wifiDiag, core::A2uiSurfaceState& out) {
    out = core::A2uiSurfaceState{};
    out.ok = true; out.rev = rev; out.theme = theme; out.layout = core::A2uiLayout::Face;
    core::copyCString("orb_onboarding", out.surfaceId, sizeof(out.surfaceId));
    core::copyCString("32SWARM ORB", out.title, sizeof(out.title));
    core::copyCString(wifiConfigured ? "WIFI..." : (espNowReady ? "ESP-NOW" : "BOOT"), out.badge, sizeof(out.badge));
    out.mood = previewMood; out.accent = core::A2uiAccent::Cyan;
    char macStr[18];
    core::macToString(selfMac, macStr, sizeof(macStr));
    std::snprintf(out.headline, sizeof(out.headline), "ORB %s", macStr + 9);
    core::copyCString(macStr, out.subtext, sizeof(out.subtext));
    core::copyCString((wifiDiag && wifiDiag[0]) ? wifiDiag : "Provision Wi-Fi + URL in HUD", out.body, sizeof(out.body));
    out.muted = muted;
}
