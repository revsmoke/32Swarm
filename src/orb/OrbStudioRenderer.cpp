#include "OrbStudioRenderer.h"

#include <cstdio>
#include <cstring>

#include "OrbFaceArt.h"
#include "OrbGeometry.h"

namespace {

const char* studioThemeName(core::A2uiTheme t) {
    switch (t) {
        case core::A2uiTheme::Amber:    return "AMBER";
        case core::A2uiTheme::Phosphor: return "PHOSPHOR";
        case core::A2uiTheme::Daylight: return "DAYLIGHT";
        default:                        return "CONSOLE";
    }
}

void resolveBoundText(const core::OrbStudioElement& el,
                      const core::A2uiSurfaceState& s,
                      const OrbRenderContext& ctx,
                      uint32_t nowMs,
                      char* out, size_t outSize) {
    switch (el.binding) {
        case core::OrbStudioBinding::Mood:
            core::copyCString(orbface::shortMoodTag(s.mood), out, outSize);
            return;
        case core::OrbStudioBinding::Headline:
            core::copyCString(s.headline[0] ? s.headline : (el.label[0] ? el.label : "Swarm Ready"), out, outSize);
            return;
        case core::OrbStudioBinding::Subtext:
            core::copyCString(s.subtext[0] ? s.subtext : (s.body[0] ? s.body : el.label), out, outSize);
            return;
        case core::OrbStudioBinding::Battery:
            std::snprintf(out, outSize, "%s %u%%",
                          ctx.usbPresent ? (ctx.charging ? "CHG" : "USB") : "BAT",
                          static_cast<unsigned>(ctx.battPct));
            return;
        case core::OrbStudioBinding::Brightness:
            std::snprintf(out, outSize, "%s %u%%", el.label[0] ? el.label : "BRI",
                          static_cast<unsigned>(ctx.brightnessPct));
            return;
        case core::OrbStudioBinding::Volume:
            std::snprintf(out, outSize, "%s %u%%", el.label[0] ? el.label : "VOL",
                          static_cast<unsigned>(ctx.volumePct));
            return;
        case core::OrbStudioBinding::Theme:
            std::snprintf(out, outSize, "%s %s >", el.label[0] ? el.label : "THEME:",
                          studioThemeName(s.theme));
            return;
        case core::OrbStudioBinding::Time:
            if (ctx.rtc.valid) {
                std::snprintf(out, outSize, "%02u:%02u",
                              static_cast<unsigned>(ctx.rtc.hour), static_cast<unsigned>(ctx.rtc.minute));
            } else {
                std::snprintf(out, outSize, "%02lu:%02lu",
                              static_cast<unsigned long>((nowMs / 3600000u) % 24u),
                              static_cast<unsigned long>((nowMs / 60000u) % 60u));
            }
            return;
        case core::OrbStudioBinding::Date:
            if (ctx.rtc.valid) {
                std::snprintf(out, outSize, "%04u-%02u-%02u",
                              static_cast<unsigned>(ctx.rtc.year),
                              static_cast<unsigned>(ctx.rtc.month),
                              static_cast<unsigned>(ctx.rtc.day));
            } else {
                core::copyCString("RTC SYNCING", out, outSize);
            }
            return;
        case core::OrbStudioBinding::Link:
            std::snprintf(out, outSize, "%s %ddBm", ctx.linkBadge ? ctx.linkBadge : "READY", ctx.rssi);
            return;
        case core::OrbStudioBinding::Health:
            std::snprintf(out, outSize, "BATT %u%% HEAP %luK",
                          static_cast<unsigned>(ctx.battPct),
                          static_cast<unsigned long>(ctx.freeHeap / 1024u));
            return;
        case core::OrbStudioBinding::Tiles:
            std::snprintf(out, outSize, "%u FACES", static_cast<unsigned>(s.tileCount));
            return;
        case core::OrbStudioBinding::None:
        default:
            if (std::strcmp(el.actionId, "mute") == 0) {
                core::copyCString(s.muted ? "Unmute" : "Mute", out, outSize);
            } else {
                core::copyCString(el.label, out, outSize);
            }
            return;
    }
}

void resolveButtonColors(const orbface::OrbPalette& pal, core::A2uiTheme theme,
                         const core::OrbStudioElement& el, bool muted,
                         uint16_t& fill, uint16_t& border, uint16_t& fg) {
    const uint16_t acc = orbface::resolveAccent565(pal, theme, el.accent);
    fill = pal.secondaryFill;
    border = pal.border;
    fg = pal.text;
    if (std::strcmp(el.actionId, "mute") == 0 && muted) {
        fill = pal.dangerFill;
        border = orbface::resolveAccent565(pal, theme, core::A2uiAccent::Rose);
        return;
    }
    switch (el.style) {
        case core::A2uiButtonStyle::Primary:
            fill = pal.primaryFill; border = acc; break;
        case core::A2uiButtonStyle::Success:
            fill = pal.successFill;
            border = orbface::resolveAccent565(pal, theme, core::A2uiAccent::Emerald); break;
        case core::A2uiButtonStyle::Danger:
            fill = pal.dangerFill;
            border = orbface::resolveAccent565(pal, theme, core::A2uiAccent::Rose); break;
        case core::A2uiButtonStyle::Ghost:
            fill = pal.bg; border = pal.border; fg = pal.muted; break;
        case core::A2uiButtonStyle::Secondary:
        default:
            break;
    }
}

void drawStudioElement(OrbDisplay& disp,
                       const orbface::OrbPalette& pal,
                       const core::OrbStudioElement& el,
                       const core::A2uiSurfaceState& s,
                       const OrbRenderContext& ctx,
                       uint32_t nowMs) {
    auto* g = disp.canvas();
    const uint16_t acc = orbface::resolveAccent565(pal, s.theme, el.accent);
    const uint16_t onAcc = orbface::onAccentText565(pal);
    const int16_t cx = static_cast<int16_t>(el.x + el.w / 2);
    const int16_t cy = static_cast<int16_t>(el.y + el.h / 2);
    const uint8_t ts = (el.textSize >= 1u && el.textSize <= 6u) ? el.textSize : 1u;
    const core::TouchRect r{el.x, el.y, el.w, el.h};

    switch (el.kind) {
        case core::OrbStudioKind::Face: {
            const int16_t minDim = (el.w < el.h) ? el.w : el.h;
            const int16_t rad = (el.radius > 0) ? el.radius : static_cast<int16_t>(minDim / 2);
            orbface::drawOrbSwarmFace(*g, pal, s.theme, s.mood, cx, cy, rad > 10 ? rad : 48, nowMs);
            break;
        }
        case core::OrbStudioKind::Arc: {
            const int16_t outerR = (el.radius > 0) ? el.radius : static_cast<int16_t>((el.w < el.h ? el.w : el.h) / 2);
            const int16_t thick = (el.thickness > 0u) ? static_cast<int16_t>(el.thickness) : 6;
            const int16_t innerR = (outerR > thick) ? static_cast<int16_t>(outerR - thick) : 1;
            const float sDeg = static_cast<float>(el.startDeg);
            const float eDeg = static_cast<float>(el.endDeg > el.startDeg ? el.endDeg : (el.startDeg + 150));
            disp.drawThickArc(cx, cy, outerR, innerR, sDeg, eDeg, pal.border);

            float frac = 1.0f;
            if (el.binding == core::OrbStudioBinding::Battery) {
                frac = static_cast<float>(ctx.battPct > 100u ? 100u : ctx.battPct) / 100.0f;
            } else if (el.binding == core::OrbStudioBinding::Brightness) {
                frac = static_cast<float>(ctx.brightnessPct > 100u ? 100u : ctx.brightnessPct) / 100.0f;
            } else if (el.binding == core::OrbStudioBinding::Volume) {
                frac = static_cast<float>(ctx.volumePct > 100u ? 100u : ctx.volumePct) / 100.0f;
            } else if (el.binding == core::OrbStudioBinding::Time) {
                const uint8_t sec = ctx.rtc.valid ? ctx.rtc.second : static_cast<uint8_t>((nowMs / 1000u) % 60u);
                frac = static_cast<float>(sec) / 60.0f;
            }
            const float sweepEnd = sDeg + (eDeg - sDeg) * frac;
            if (sweepEnd > sDeg + 1.0f) disp.drawThickArc(cx, cy, outerR, innerR, sDeg, sweepEnd, acc);
            break;
        }
        case core::OrbStudioKind::OrbitalRing: {
            const int16_t orbitR = (el.radius > 0) ? el.radius : 194;
            g->drawCircle(core::ORB_CENTER, core::ORB_CENTER, orbitR, pal.border);
            core::OrbPoint pts[core::MAX_A2UI_TILES];
            const size_t cnt = core::computeOrbitalNodes(s.tileCount, orbitR, -90.0f, pts);
            for (size_t i = 0; i < cnt; ++i) {
                const auto& t = s.tiles[i];
                const uint16_t mc = orbface::resolveAccent565(pal, s.theme, orbface::moodAccent(t.mood));
                g->fillCircle(pts[i].x, pts[i].y, 22, pal.panel);
                g->drawCircle(pts[i].x, pts[i].y, 22, mc);
                g->drawCircle(pts[i].x, pts[i].y, 21, mc);
                char tag[6];
                std::snprintf(tag, sizeof(tag), "#%u", static_cast<unsigned>(t.slot));
                const uint8_t nts = (t.slot < 10u) ? 2u : 1u;
                disp.drawCenteredText(tag, pts[i].x, pts[i].y - (nts * 4), nts, pal.text, pal.panel);
            }
            break;
        }
        case core::OrbStudioKind::Radar: {
            const int16_t orbitR = (el.radius > 0) ? el.radius : 148;
            g->drawCircle(core::ORB_CENTER, core::ORB_CENTER, 72, pal.border);
            g->drawCircle(core::ORB_CENTER, core::ORB_CENTER, orbitR, pal.border);
            g->drawCircle(core::ORB_CENTER, core::ORB_CENTER, 202, pal.border);
            g->drawFastHLine(core::ORB_CENTER - 202, core::ORB_CENTER, 404, pal.border);
            g->drawFastVLine(core::ORB_CENTER, core::ORB_CENTER - 202, 404, pal.border);
            core::OrbPoint pts[core::MAX_A2UI_TILES];
            const size_t cnt = core::computeOrbitalNodes(s.tileCount, orbitR, -90.0f, pts);
            for (size_t i = 0; i < cnt; ++i) {
                const auto& t = s.tiles[i];
                const uint16_t mc = orbface::resolveAccent565(pal, s.theme, orbface::moodAccent(t.mood));
                g->fillCircle(pts[i].x, pts[i].y, 34, pal.panel);
                g->drawCircle(pts[i].x, pts[i].y, 34, mc);
                char tag[6];
                std::snprintf(tag, sizeof(tag), "#%u", static_cast<unsigned>(t.slot));
                disp.drawCenteredText(tag, pts[i].x, pts[i].y - 16, 2, pal.text, pal.panel);
                disp.drawCenteredText(orbface::shortMoodTag(t.mood), pts[i].x, pts[i].y + 8, 1, mc, pal.panel);
            }
            break;
        }
        case core::OrbStudioKind::PillButton: {
            uint16_t fill, border, fg;
            resolveButtonColors(pal, s.theme, el, s.muted, fill, border, fg);
            char txt[32];
            resolveBoundText(el, s, ctx, nowMs, txt, sizeof(txt));
            orbface::drawPillButton(disp, r, txt, fill, border, fg, ts);
            break;
        }
        case core::OrbStudioKind::Stepper: {
            const int16_t third = static_cast<int16_t>(el.w / 3);
            const core::TouchRect dn{el.x, el.y, static_cast<int16_t>(third - 3), el.h};
            const core::TouchRect mid{static_cast<int16_t>(el.x + third + 2), el.y, static_cast<int16_t>(el.w - third * 2 - 4), el.h};
            const core::TouchRect up{static_cast<int16_t>(el.x + el.w - third + 3), el.y, static_cast<int16_t>(third - 3), el.h};
            orbface::drawPillButton(disp, dn, "-", pal.secondaryFill, pal.border, pal.text, 3);
            g->fillRoundRect(mid.x, mid.y, mid.w, mid.h, 12, pal.panel);
            g->drawRoundRect(mid.x, mid.y, mid.w, mid.h, 12, pal.border);
            char txt[28];
            resolveBoundText(el, s, ctx, nowMs, txt, sizeof(txt));
            disp.drawCenteredText(txt, mid.x + mid.w / 2, mid.y + (mid.h - 8 * ts) / 2, ts, acc, pal.panel);
            orbface::drawPillButton(disp, up, "+", pal.primaryFill, acc, pal.text, 3);
            break;
        }
        case core::OrbStudioKind::Slider: {
            g->fillRoundRect(r.x, r.y, r.w, r.h, 10, pal.panel);
            g->drawRoundRect(r.x, r.y, r.w, r.h, 10, pal.border);
            uint8_t val = 50u;
            if (el.binding == core::OrbStudioBinding::Brightness) val = ctx.brightnessPct;
            else if (el.binding == core::OrbStudioBinding::Volume) val = ctx.volumePct;
            else if (el.binding == core::OrbStudioBinding::Battery) val = ctx.battPct;
            const int16_t fw = static_cast<int16_t>((static_cast<int32_t>(r.w - 16) * val) / 100);
            if (fw > 4) g->fillRoundRect(r.x + 8, r.y + r.h - 12, fw, 6, 3, acc);
            char txt[32];
            resolveBoundText(el, s, ctx, nowMs, txt, sizeof(txt));
            disp.drawCenteredText("-", r.x + 18, r.y + 10, 2, pal.muted, pal.panel);
            disp.drawCenteredText(txt, cx, r.y + 12, ts, pal.text, pal.panel);
            disp.drawCenteredText("+", r.x + r.w - 18, r.y + 10, 2, acc, pal.panel);
            break;
        }
        case core::OrbStudioKind::Toggle: {
            const bool on = (std::strcmp(el.actionId, "mute") == 0) ? !s.muted : true;
            g->fillRoundRect(r.x, r.y, r.w, r.h, 12, pal.panel);
            g->drawRoundRect(r.x, r.y, r.w, r.h, 12, on ? acc : pal.border);
            char txt[28];
            resolveBoundText(el, s, ctx, nowMs, txt, sizeof(txt));
            g->setTextSize(ts); g->setTextColor(pal.text, pal.panel);
            g->setCursor(r.x + 12, r.y + (r.h - 8 * ts) / 2); g->print(txt);
            g->fillRoundRect(r.x + r.w - 58, r.y + (r.h - 26) / 2, 48, 26, 12, on ? acc : pal.bg);
            disp.drawCenteredText(on ? "ON" : "OFF", r.x + r.w - 34, r.y + (r.h - 8) / 2, 1,
                                  on ? onAcc : pal.muted, on ? acc : pal.bg);
            break;
        }
        case core::OrbStudioKind::Metric: {
            g->fillRoundRect(r.x, r.y, r.w, r.h, 8, pal.panel);
            g->drawRoundRect(r.x, r.y, r.w, r.h, 8, pal.border);
            disp.drawCenteredText(el.label, cx, r.y + 6, 1, pal.muted, pal.panel);
            char val[28];
            if (el.binding != core::OrbStudioBinding::None) resolveBoundText(el, s, ctx, nowMs, val, sizeof(val));
            else core::copyCString(el.sublabel[0] ? el.sublabel : "--", val, sizeof(val));
            disp.drawCenteredText(val, cx, r.y + (r.h / 2) + 2, ts, acc, pal.panel);
            break;
        }
        case core::OrbStudioKind::Clock: {
            char clk[16];
            resolveBoundText(el, s, ctx, nowMs, clk, sizeof(clk));
            const uint8_t cts = (el.h >= 56 && ts >= 3u) ? 6u : (ts < 2u ? 4u : ts);
            disp.drawCenteredText(clk, cx, cy - static_cast<int16_t>(cts * 4), cts, pal.text, pal.bg);
            break;
        }
        case core::OrbStudioKind::Panel: {
            const int16_t rad = (el.radius > 0) ? el.radius : 10;
            g->fillRoundRect(r.x, r.y, r.w, r.h, rad, pal.panel);
            g->drawRoundRect(r.x, r.y, r.w, r.h, rad, pal.border);
            if (el.binding == core::OrbStudioBinding::Health) {
                char h1[38], h2[38], h3[38];
                std::snprintf(h1, sizeof(h1), "BATT %u%% %s %ddBm", static_cast<unsigned>(ctx.battPct),
                              ctx.usbPresent ? (ctx.charging ? "CHG" : "USB") : "BAT", ctx.rssi);
                std::snprintf(h2, sizeof(h2), "UP %lus  BOOT #%lu",
                              static_cast<unsigned long>(ctx.uptimeSec), static_cast<unsigned long>(ctx.bootCount));
                std::snprintf(h3, sizeof(h3), "HEAP %luK  PSRAM %luK",
                              static_cast<unsigned long>(ctx.freeHeap / 1024u),
                              static_cast<unsigned long>(ctx.freePsram / 1024u));
                disp.drawCenteredText(h1, cx, r.y + 8, 1, pal.text, pal.panel);
                disp.drawCenteredText(h2, cx, r.y + 24, 1, acc, pal.panel);
                disp.drawCenteredText(h3, cx, r.y + 40, 1, pal.muted, pal.panel);
            } else if (el.label[0] != '\0') {
                disp.drawCenteredText(el.label, cx, r.y + 8, ts, pal.text, pal.panel);
            }
            break;
        }
        case core::OrbStudioKind::Dots:
            orbface::drawViewDots(disp, ctx.activeView, acc, pal.border);
            break;
        case core::OrbStudioKind::Text:
        default: {
            char txt[36];
            resolveBoundText(el, s, ctx, nowMs, txt, sizeof(txt));
            const uint16_t fg = (el.accent == core::A2uiAccent::White) ? pal.text : acc;
            disp.drawCenteredText(txt, cx, cy - static_cast<int16_t>(ts * 4), ts, fg, pal.bg);
            break;
        }
    }
}

} // namespace

void OrbStudioRenderer::render(OrbDisplay& disp,
                               const core::OrbStudioScreen& screen,
                               const core::A2uiSurfaceState& surface,
                               const OrbRenderContext& ctx,
                               uint32_t nowMs) {
    if (!disp.isReady() || !disp.isDisplayOn() || !disp.canvas()) return;
    orbface::OrbPalette pal = orbface::paletteForTheme(surface.theme);
    if (screen.forceBlackBg) pal.bg = 0x0000u;

    disp.canvas()->fillScreen(pal.bg);
    const size_t n = (screen.elementCount > core::MAX_STUDIO_ELEMENTS)
        ? core::MAX_STUDIO_ELEMENTS : static_cast<size_t>(screen.elementCount);
    for (size_t i = 0; i < n; ++i) {
        const auto& el = screen.elements[i];
        if (!core::isElementVisibleInMood(el.moodMask, surface.mood)) continue;
        drawStudioElement(disp, pal, el, surface, ctx, nowMs);
    }
    disp.flush();
}
