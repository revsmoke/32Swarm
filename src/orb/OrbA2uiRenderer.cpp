#include "OrbA2uiRenderer.h"

#include <cstdio>
#include <cstring>

#include "A2uiTelemetry.h"
#include "A2uiWidgets.h"
#include "OrbFaceArt.h"

namespace {

constexpr core::TouchRect kOrbBriefRect{92, 322, 136, 58};
constexpr core::TouchRect kOrbMuteRect{238, 322, 136, 58};
constexpr core::TouchRect kStackPrevRect{84, 44, 100, 44};
constexpr core::TouchRect kStackNextRect{282, 44, 100, 44};

// Deck 58px tactile steppers & action pills (zero horizontal sliders!)
constexpr core::TouchRect kDeckBriDown{84, 72, 78, 58};
constexpr core::TouchRect kDeckBriVal{168, 72, 130, 58};
constexpr core::TouchRect kDeckBriUp{304, 72, 78, 58};
constexpr core::TouchRect kDeckVolDown{84, 138, 78, 58};
constexpr core::TouchRect kDeckVolVal{168, 138, 130, 58};
constexpr core::TouchRect kDeckVolUp{304, 138, 78, 58};
constexpr core::TouchRect kDeckThemeRect{84, 204, 298, 58};
constexpr core::TouchRect kDeckMuteRect{84, 270, 145, 58};
constexpr core::TouchRect kDeckChimeRect{237, 270, 145, 58};

constexpr int16_t kCardWidgetX = 82;
constexpr int16_t kCardWidgetW = 302;

bool rectHitPadXY(const core::TouchRect& r, int16_t tx, int16_t ty, int16_t padX, int16_t padY) {
    return tx >= (r.x - padX) && tx < (r.x + r.w + padX) &&
           ty >= (r.y - padY) && ty < (r.y + r.h + padY);
}

const char* themeDisplayName(core::A2uiTheme t) {
    switch (t) {
        case core::A2uiTheme::Amber:    return "AMBER";
        case core::A2uiTheme::Phosphor: return "PHOSPHOR";
        case core::A2uiTheme::Daylight: return "DAYLIGHT";
        default:                        return "CONSOLE";
    }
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
    disp.drawCenteredText(topStr, core::ORB_CENTER, 30, 1, pal.muted, pal.bg);

    g->drawCircle(core::ORB_CENTER, core::ORB_CENTER, 194, pal.border);
    nodeCount_ = core::computeOrbitalNodes(s.tileCount, 194, -90.0f, nodePts_);
    nodeRadius_ = 32;
    for (size_t i = 0; i < nodeCount_; ++i) {
        const auto& t = s.tiles[i];
        const uint16_t mc = orbface::resolveAccent565(pal, s.theme, orbface::moodAccent(t.mood));
        g->fillCircle(nodePts_[i].x, nodePts_[i].y, 22, pal.panel);
        g->drawCircle(nodePts_[i].x, nodePts_[i].y, 22, mc);
        g->drawCircle(nodePts_[i].x, nodePts_[i].y, 21, mc);
        char tag[6];
        std::snprintf(tag, sizeof(tag), "#%u", static_cast<unsigned>(t.slot));
        const uint8_t ts = (t.slot < 10u) ? 2 : 1;
        disp.drawCenteredText(tag, nodePts_[i].x, nodePts_[i].y - (ts * 4), ts, pal.text, pal.panel);
    }

    orbface::drawOrbSwarmFace(*g, pal, s.theme, s.mood, core::ORB_CENTER, 152, 72, nowMs);

    char hd[24], sb[28];
    orbface::clipText(s.headline[0] ? s.headline : "Swarm Ready", hd, sizeof(hd), 18);
    orbface::clipText(s.subtext[0] ? s.subtext : s.body, sb, sizeof(sb), 24);
    disp.drawCenteredText(hd, core::ORB_CENTER, 246, 2, pal.text, pal.bg);
    const uint8_t subSz = (std::strlen(sb) <= 15u) ? 2 : 1;
    disp.drawCenteredText(sb, core::ORB_CENTER, 278, subSz, acc, pal.bg);

    hasOrbPills_ = true;
    orbface::drawPillButton(disp, kOrbBriefRect, "Brief", pal.primaryFill, acc, pal.text, 2);
    orbface::drawPillButton(disp, kOrbMuteRect, s.muted ? "Unmute" : "Mute",
                            s.muted ? pal.dangerFill : pal.secondaryFill,
                            s.muted ? orbface::resolveAccent565(pal, s.theme, core::A2uiAccent::Rose) : pal.border,
                            pal.text, 2);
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

    char cntStr[14];
    std::snprintf(cntStr, sizeof(cntStr), "%u FACES", static_cast<unsigned>(s.tileCount));
    g->fillCircle(core::ORB_CENTER, core::ORB_CENTER, 44, pal.panel);
    g->drawCircle(core::ORB_CENTER, core::ORB_CENTER, 44, acc);
    disp.drawCenteredText(cntStr, core::ORB_CENTER, core::ORB_CENTER - 4, 1, pal.text, pal.panel);

    nodeCount_ = core::computeOrbitalNodes(s.tileCount, 148, -90.0f, nodePts_);
    nodeRadius_ = 42;
    for (size_t i = 0; i < nodeCount_; ++i) {
        const auto& t = s.tiles[i];
        const uint16_t mc = orbface::resolveAccent565(pal, s.theme, orbface::moodAccent(t.mood));
        g->fillCircle(nodePts_[i].x, nodePts_[i].y, 34, pal.panel);
        g->drawCircle(nodePts_[i].x, nodePts_[i].y, 34, mc);
        g->drawCircle(nodePts_[i].x, nodePts_[i].y, 33, mc);
        char slotTag[6];
        std::snprintf(slotTag, sizeof(slotTag), "#%u", static_cast<unsigned>(t.slot));
        disp.drawCenteredText(slotTag, nodePts_[i].x, nodePts_[i].y - 16, 2, pal.text, pal.panel);
        disp.drawCenteredText(orbface::shortMoodTag(t.mood), nodePts_[i].x, nodePts_[i].y + 8, 1, mc, pal.panel);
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
        orbface::drawPillButton(disp, kStackPrevRect, "< Prev", pal.secondaryFill, pal.border, pal.text, 2);
        orbface::drawPillButton(disp, kStackNextRect, "Next >", pal.secondaryFill, pal.border, pal.text, 2);
        char pg[16];
        std::snprintf(pg, sizeof(pg), "%u/%u", static_cast<unsigned>(s.stackIndex + 1u),
                      static_cast<unsigned>(s.stackCount));
        disp.drawCenteredText(pg, core::ORB_CENTER, 58, 2, acc, pal.bg);
    } else {
        char ttl[24];
        orbface::clipText(s.title[0] ? s.title : "A2UI CARD", ttl, sizeof(ttl), 18);
        disp.drawCenteredText(ttl, core::ORB_CENTER, 46, 2, acc, pal.bg);
    }

    orbface::drawOrbSwarmFace(*g, pal, s.theme, s.mood, 114, 128, 28, nowMs);
    char hd[26], sb[30];
    orbface::clipText(s.headline[0] ? s.headline : s.title, hd, sizeof(hd), 20);
    orbface::clipText(s.subtext, sb, sizeof(sb), 26);
    g->setTextSize(2); g->setTextColor(pal.text, pal.bg);
    drawWrapped(*g, hd, 152, 102, 16, 2, 18);
    g->setTextSize(1); g->setTextColor(acc, pal.bg);
    g->setCursor(152, 142); g->print(sb);

    int16_t curY = 162;
    const int16_t btnAreaY = (s.buttonCount == 4u) ? 286 : 326;
    const int16_t btnAreaH = (s.buttonCount == 4u) ? 108 : 60;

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
        curY += 38;
    }

    const uint8_t maxW = (s.widgetCount > 2u) ? 2u : s.widgetCount;
    const int16_t wBlockH = static_cast<int16_t>(maxW * 50);
    const int16_t bodyH = static_cast<int16_t>(btnAreaY - curY - wBlockH - 4);
    if (bodyH >= 28) {
        g->fillRoundRect(68, curY, 330, bodyH, 8, pal.panel);
        g->drawRoundRect(68, curY, 330, bodyH, 8, pal.border);
        g->setTextSize(1); g->setTextColor(pal.text, pal.panel);
        const int lines = (bodyH - (s.progress >= 0 ? 22 : 10)) / 14;
        drawWrapped(*g, s.body, 80, curY + 7, 50, lines > 0 ? lines : 1, 14);
        if (s.progress >= 0 && bodyH >= 36) {
            const int16_t py = static_cast<int16_t>(curY + bodyH - 15);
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
        const core::TouchRect r{kCardWidgetX, static_cast<int16_t>(curY + i * 50), kCardWidgetW, 44};
        widgetRects_[widgetCount_] = r;
        widgetKinds_[widgetCount_] = w.kind;
        if (w.kind == core::A2uiWidgetKind::Segmented) {
            char tmp[4][10];
            const uint8_t oc = core::splitPipeOptions(w.options, tmp);
            widgetOptCounts_[widgetCount_] = (oc >= 2u) ? oc : 2u;
        }
        ++widgetCount_;
        const uint16_t wac = orbface::resolveAccent565(pal, s.theme, w.accent);
        g->fillRoundRect(r.x, r.y, r.w, r.h, 8, pal.panel);
        g->drawRoundRect(r.x, r.y, r.w, r.h, 8, pal.border);
        g->setTextSize(1); g->setTextColor(w.disabled ? pal.disabledText : pal.text, pal.panel);
        g->setCursor(r.x + 12, r.y + 18); g->print(w.label[0] ? w.label : w.id);
        if (w.kind == core::A2uiWidgetKind::Toggle || w.kind == core::A2uiWidgetKind::Check) {
            const bool on = (w.value != 0u);
            g->fillRoundRect(r.x + r.w - 72, r.y + 8, 60, 28, 12, on ? wac : pal.bg);
            disp.drawCenteredText(on ? "ON" : "OFF", r.x + r.w - 42, r.y + 14, 2, on ? onAcc : pal.muted, on ? wac : pal.bg);
        } else if (w.kind == core::A2uiWidgetKind::Slider) {
            char valStr[14];
            std::snprintf(valStr, sizeof(valStr), "- %u%% +", static_cast<unsigned>(w.value));
            disp.drawCenteredText(valStr, r.x + r.w - 64, r.y + 14, 2, wac, pal.panel);
        } else {
            char valStr[10];
            std::snprintf(valStr, sizeof(valStr), "#%u", static_cast<unsigned>(w.value + 1u));
            disp.drawCenteredText(valStr, r.x + r.w - 38, r.y + 14, 2, wac, pal.panel);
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
        orbface::drawPillButton(disp, btnRects_[i], b.label, fill, border, fg, 2);
    }
    orbface::drawViewDots(disp, ctx.activeView, acc, pal.border);
}

void OrbA2uiRenderer::drawDeckView(OrbDisplay& disp, const core::A2uiSurfaceState& s,
                                   const OrbRenderContext& ctx) {
    auto* g = disp.canvas();
    const auto pal = orbface::paletteForTheme(s.theme);
    const uint16_t acc = orbface::resolveAccent565(pal, s.theme, s.accent);
    const uint16_t rose = orbface::resolveAccent565(pal, s.theme, core::A2uiAccent::Rose);
    hasDeckControls_ = true;

    disp.drawCenteredText("ORB DECK", core::ORB_CENTER, 34, 2, acc, pal.bg);

    auto drawStepper = [&](const core::TouchRect& dn, const core::TouchRect& mid,
                           const core::TouchRect& up, const char* tag, uint8_t val) {
        orbface::drawPillButton(disp, dn, "-", pal.secondaryFill, pal.border, pal.text, 3);
        g->fillRoundRect(mid.x, mid.y, mid.w, mid.h, 12, pal.panel);
        g->drawRoundRect(mid.x, mid.y, mid.w, mid.h, 12, pal.border);
        char txt[16];
        std::snprintf(txt, sizeof(txt), "%s %u%%", tag, static_cast<unsigned>(val));
        disp.drawCenteredText(txt, mid.x + mid.w / 2, mid.y + 21, 2, acc, pal.panel);
        orbface::drawPillButton(disp, up, "+", pal.primaryFill, acc, pal.text, 3);
    };

    drawStepper(kDeckBriDown, kDeckBriVal, kDeckBriUp, "BRI", ctx.brightnessPct);
    drawStepper(kDeckVolDown, kDeckVolVal, kDeckVolUp, "VOL", ctx.volumePct);

    char thLbl[24];
    std::snprintf(thLbl, sizeof(thLbl), "THEME: %s >", themeDisplayName(s.theme));
    orbface::drawPillButton(disp, kDeckThemeRect, thLbl, pal.panel, acc, pal.text, 2);

    orbface::drawPillButton(disp, kDeckMuteRect, s.muted ? "Unmute" : "Mute",
                            s.muted ? pal.dangerFill : pal.secondaryFill,
                            s.muted ? rose : pal.border, pal.text, 2);
    orbface::drawPillButton(disp, kDeckChimeRect, "Chime", pal.primaryFill, acc, pal.text, 2);

    // Compact Health Box (y=338..400)
    g->fillRoundRect(104, 338, 258, 60, 10, pal.panel);
    g->drawRoundRect(104, 338, 258, 60, 10, pal.border);
    char h1[38], h2[38], h3[38];
    std::snprintf(h1, sizeof(h1), "BATT %u%% %s %ddBm", static_cast<unsigned>(ctx.battPct),
                  ctx.usbPresent ? (ctx.charging ? "CHG" : "USB") : "BAT", ctx.rssi);
    if (ctx.uptimeSec >= 60u) {
        std::snprintf(h2, sizeof(h2), "UP %lum  BOOT #%lu",
                      static_cast<unsigned long>(ctx.uptimeSec / 60u), static_cast<unsigned long>(ctx.bootCount));
    } else {
        std::snprintf(h2, sizeof(h2), "UP %lus  BOOT #%lu",
                      static_cast<unsigned long>(ctx.uptimeSec), static_cast<unsigned long>(ctx.bootCount));
    }
    const unsigned psramTenths = static_cast<unsigned>((ctx.freePsram * 10ULL) / (1024ULL * 1024ULL));
    std::snprintf(h3, sizeof(h3), "HEAP %luK  %u.%uM PSRAM",
                  static_cast<unsigned long>(ctx.freeHeap / 1024u), psramTenths / 10u, psramTenths % 10u);
    disp.drawCenteredText(h1, core::ORB_CENTER, 345, 1, pal.text, pal.panel);
    disp.drawCenteredText(h2, core::ORB_CENTER, 362, 1, acc, pal.panel);
    disp.drawCenteredText(h3, core::ORB_CENTER, 379, 1, pal.muted, pal.panel);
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
        if (rectHitPadXY(kStackPrevRect, tx, ty, 8, 8)) return {OrbHitKind::StackPrev, 0, 0};
        if (rectHitPadXY(kStackNextRect, tx, ty, 8, 8)) return {OrbHitKind::StackNext, 1, 0};
    }
    if (hasOrbPills_) {
        if (rectHitPadXY(kOrbBriefRect, tx, ty, 4, 8)) return {OrbHitKind::OrbBrief, 0, 0};
        if (rectHitPadXY(kOrbMuteRect, tx, ty, 4, 8))  return {OrbHitKind::OrbMute, 1, 0};
    }
    if (hasDeckControls_) {
        if (rectHitPadXY(kDeckBriDown, tx, ty, 3, 3))   return {OrbHitKind::DeckBrightDown, 0, 0};
        if (rectHitPadXY(kDeckBriUp, tx, ty, 3, 3))     return {OrbHitKind::DeckBrightUp, 0, 0};
        if (rectHitPadXY(kDeckVolDown, tx, ty, 3, 3))   return {OrbHitKind::DeckVolDown, 0, 0};
        if (rectHitPadXY(kDeckVolUp, tx, ty, 3, 3))     return {OrbHitKind::DeckVolUp, 0, 0};
        if (rectHitPadXY(kDeckThemeRect, tx, ty, 3, 3)) return {OrbHitKind::DeckThemeNext, 0, 0};
        if (rectHitPadXY(kDeckMuteRect, tx, ty, 3, 3))  return {OrbHitKind::DeckMute, 0, 0};
        if (rectHitPadXY(kDeckChimeRect, tx, ty, 3, 3)) return {OrbHitKind::DeckChime, 0, 0};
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
                // Tap-to-step: left half = 0 (-15%), right half = 1 (+15%)
                val = (tx < (widgetRects_[i].x + widgetRects_[i].w / 2)) ? 0u : 1u;
            } else if (widgetKinds_[i] == core::A2uiWidgetKind::Segmented) {
                val = core::computeSegmentedOptionIndex(tx, kCardWidgetX + 100, kCardWidgetW - 110, widgetOptCounts_[i]);
            }
            return {OrbHitKind::CardWidget, static_cast<int8_t>(i), val};
        }
    }
    const int16_t btnPadY = (btnCount_ == 4u) ? 4 : 8;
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
