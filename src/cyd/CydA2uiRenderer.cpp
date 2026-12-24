#include "CydA2uiRenderer.h"

#include <cstdio>
#include <cstring>

#include "CydFaceArt.h"

namespace {

const char* shortMood(core::SwarmMood m) {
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

void clip(const char* src, char* dst, size_t dstSize, size_t maxChars) {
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

} // namespace

void CydA2uiRenderer::begin(cyd::CydLgfx& tft) {
    tft.init();
    tft.setRotation(1); // 320x240 landscape
    tft.setBrightness(235);
    tft.fillScreen(cydface::COL_BG);

    faceSprite_.setColorDepth(16);
    faceSpriteReady_ = (faceSprite_.createSprite(132, 102) != nullptr);
    miniFaceSprite_.setColorDepth(16);
    miniFaceSpriteReady_ = (miniFaceSprite_.createSprite(66, 52) != nullptr);

    lastRev_ = 0xFFFFFFFFu;
    inIdentify_ = false;
}

void CydA2uiRenderer::drawFaceBuffered(cyd::CydLgfx& tft, core::SwarmMood mood,
                                       int x, int y, int w, int h, uint32_t nowMs) {
    if (w == 132 && h == 102 && faceSpriteReady_) {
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

void CydA2uiRenderer::drawTopBar(cyd::CydLgfx& tft, const core::A2uiSurfaceState& s,
                                 const char* linkBadge, uint32_t accent) {
    tft.fillRect(0, 0, core::CYD_SCREEN_W, 24, cydface::COL_PANEL);
    tft.drawFastHLine(0, 24, core::CYD_SCREEN_W, accent);

    tft.setTextSize(1);
    tft.setTextColor(cydface::COL_WHITE, cydface::COL_PANEL);
    char titleBuf[26];
    clip(s.title[0] ? s.title : "32SWARM COMMANDER", titleBuf, sizeof(titleBuf), 24);
    tft.drawString(titleBuf, 8, 8);

    const char* badge = (s.badge[0] != '\0') ? s.badge : (linkBadge ? linkBadge : "READY");
    char bBuf[16];
    clip(badge, bBuf, sizeof(bBuf), 14);
    const int bw = static_cast<int>(std::strlen(bBuf)) * 6 + 10;
    const int bx = core::CYD_SCREEN_W - bw - 6;
    tft.fillRoundRect(bx, 4, bw, 16, 4, accent);
    tft.setTextColor(cydface::COL_BG, accent);
    tft.drawCenterString(bBuf, bx + bw / 2, 8);
}

void CydA2uiRenderer::drawFaceLayout(cyd::CydLgfx& tft, const core::A2uiSurfaceState& s,
                                     uint32_t accent, uint32_t nowMs) {
    drawFaceBuffered(tft, s.mood, 8, 30, 132, 102, nowMs);

    tft.fillRoundRect(148, 30, 164, 102, 8, cydface::COL_PANEL);
    tft.drawRoundRect(148, 30, 164, 102, 8, cydface::COL_BORDER);

    tft.setTextSize(1);
    tft.setTextColor(cydface::COL_WHITE, cydface::COL_PANEL);
    drawWrappedText(tft, s.headline[0] ? s.headline : "Swarm Ready", 156, 38, 24, 2, 12);

    tft.setTextColor(accent, cydface::COL_PANEL);
    char sub[28];
    clip(s.subtext, sub, sizeof(sub), 24);
    tft.drawString(sub, 156, 66);

    tft.setTextColor(cydface::COL_MUTED, cydface::COL_PANEL);
    drawWrappedText(tft, s.body, 156, 82, 24, 4, 11);

    // SwarmStrip (y = 138..178)
    tft.fillRoundRect(8, 138, 304, 40, 6, cydface::COL_PANEL);
    tft.drawRoundRect(8, 138, 304, 40, 6, cydface::COL_BORDER);
    if (s.tileCount == 0u) {
        tft.setTextColor(cydface::COL_MUTED, cydface::COL_PANEL);
        tft.drawCenterString("Listening for active swarm faces...", 160, 154);
    } else {
        const size_t shown = (s.tileCount > 4u) ? 4u : s.tileCount;
        const int cellW = 72;
        for (size_t i = 0; i < shown; ++i) {
            const auto& t = s.tiles[i];
            const int tx = 12 + static_cast<int>(i) * 74;
            const uint32_t mc = cydface::moodHex(t.mood);
            tft.fillRoundRect(tx, 142, cellW, 32, 4, cydface::COL_BG);
            tft.drawRoundRect(tx, 142, cellW, 32, 4, mc);
            tft.fillCircle(tx + 8, 151, 3, mc);
            tft.setTextColor(cydface::COL_WHITE, cydface::COL_BG);
            char lbl[12];
            clip(t.label, lbl, sizeof(lbl), 9);
            tft.drawString(lbl, tx + 15, 147);
            tft.setTextColor(mc, cydface::COL_BG);
            char tag[12];
            std::snprintf(tag, sizeof(tag), "#%u %s", static_cast<unsigned>(t.slot), shortMood(t.mood));
            tft.drawString(tag, tx + 6, 161);
        }
    }
}

void CydA2uiRenderer::drawCardLayout(cyd::CydLgfx& tft, const core::A2uiSurfaceState& s,
                                     uint32_t accent, uint32_t nowMs) {
    drawFaceBuffered(tft, s.mood, 8, 30, 66, 52, nowMs);

    tft.fillRoundRect(82, 30, 230, 52, 8, cydface::COL_PANEL);
    tft.drawRoundRect(82, 30, 230, 52, 8, accent);
    tft.setTextSize(1);
    tft.setTextColor(cydface::COL_WHITE, cydface::COL_PANEL);
    drawWrappedText(tft, s.headline[0] ? s.headline : s.title, 90, 38, 34, 2, 12);
    tft.setTextColor(accent, cydface::COL_PANEL);
    char sub[38];
    clip(s.subtext, sub, sizeof(sub), 34);
    tft.drawString(sub, 90, 66);

    const int bodyH = (s.buttonCount == 4u) ? 56 : 90;
    tft.fillRoundRect(8, 88, 304, bodyH, 8, cydface::COL_PANEL);
    tft.drawRoundRect(8, 88, 304, bodyH, 8, cydface::COL_BORDER);
    tft.setTextColor(cydface::COL_WHITE, cydface::COL_PANEL);
    drawWrappedText(tft, s.body, 16, 96, 46, (s.buttonCount == 4u) ? 3 : 5, 12);

    if (s.progress >= 0) {
        const int py = 88 + bodyH - 18;
        tft.fillRoundRect(16, py, 248, 10, 4, cydface::COL_BG);
        const int fillW = (248 * s.progress) / 100;
        if (fillW > 2) tft.fillRoundRect(16, py, fillW, 10, 4, accent);
        char pct[8];
        std::snprintf(pct, sizeof(pct), "%d%%", static_cast<int>(s.progress));
        tft.setTextColor(accent, cydface::COL_PANEL);
        tft.drawString(pct, 272, py + 1);
    }
}

void CydA2uiRenderer::drawOverviewLayout(cyd::CydLgfx& tft, const core::A2uiSurfaceState& s, uint32_t accent) {
    tft.setTextSize(1);
    for (size_t i = 0; i < core::MAX_A2UI_TILES; ++i) {
        const int col = static_cast<int>(i % 4u);
        const int row = static_cast<int>(i / 4u);
        const int x = 8 + col * 77;
        const int y = 30 + row * 58;
        if (i < s.tileCount) {
            const auto& t = s.tiles[i];
            const uint32_t mc = cydface::moodHex(t.mood);
            tft.fillRoundRect(x, y, 73, 52, 6, cydface::COL_PANEL);
            tft.drawRoundRect(x, y, 73, 52, 6, mc);
            tft.fillRect(x + 2, y + 2, 69, 4, mc);
            tft.setTextColor(cydface::COL_WHITE, cydface::COL_PANEL);
            char lbl[12];
            clip(t.label, lbl, sizeof(lbl), 10);
            tft.drawString(lbl, x + 5, y + 12);
            tft.setTextColor(mc, cydface::COL_PANEL);
            tft.drawString(shortMood(t.mood), x + 5, y + 26);
            char slotStr[8];
            std::snprintf(slotStr, sizeof(slotStr), "#%u", static_cast<unsigned>(t.slot));
            tft.setTextColor(cydface::COL_MUTED, cydface::COL_PANEL);
            tft.drawString(slotStr, x + 5, y + 39);
        } else {
            tft.fillRoundRect(x, y, 73, 52, 6, cydface::COL_BG);
            tft.drawRoundRect(x, y, 73, 52, 6, cydface::COL_BORDER);
            tft.setTextColor(cydface::COL_BORDER, cydface::COL_BG);
            tft.drawCenterString("--", x + 36, y + 22);
        }
    }

    tft.fillRoundRect(8, 150, 304, 30, 6, cydface::COL_PANEL);
    tft.drawRoundRect(8, 150, 304, 30, 6, accent);
    tft.setTextColor(cydface::COL_WHITE, cydface::COL_PANEL);
    char foot[52];
    clip(s.headline[0] ? s.headline : s.body, foot, sizeof(foot), 46);
    tft.drawString(foot, 16, 161);
}

void CydA2uiRenderer::drawButtons(cyd::CydLgfx& tft, const core::A2uiSurfaceState& s,
                                  uint32_t accent, int8_t flashIdx) {
    const int16_t areaY = (s.buttonCount == 4u) ? 148 : 186;
    const int16_t areaH = (s.buttonCount == 4u) ? 88 : 50;
    buttonCount_ = core::computeA2uiButtonRects(s.buttonCount, areaY, areaH, buttonRects_);

    tft.setTextSize(1);
    for (size_t i = 0; i < buttonCount_; ++i) {
        const auto& r = buttonRects_[i];
        const auto& b = s.buttons[i];
        const bool flash = (!b.disabled) && (static_cast<int8_t>(i) == flashIdx);

        uint32_t fill = 0x162032u;
        uint32_t border = 0x475569u;
        uint32_t fg = cydface::COL_WHITE;

        if (b.disabled) {
            fill = 0x0A0E16u;
            border = 0x1E293Bu;
            fg = 0x475569u;
        } else if (flash) {
            fill = cydface::COL_CYAN;
            border = cydface::COL_WHITE;
            fg = cydface::COL_BG;
        } else {
            switch (b.style) {
                case core::A2uiButtonStyle::Primary:
                    fill = 0x0E2A3Fu; border = cydface::COL_CYAN; fg = cydface::COL_WHITE; break;
                case core::A2uiButtonStyle::Success:
                    fill = 0x0F3D2Eu; border = cydface::COL_EMERALD; fg = cydface::COL_WHITE; break;
                case core::A2uiButtonStyle::Danger:
                    fill = 0x3F1420u; border = cydface::COL_ROSE; fg = cydface::COL_WHITE; break;
                case core::A2uiButtonStyle::Ghost:
                    fill = 0x0D131Fu; border = 0x334155u; fg = 0xCBD5E1u; break;
                case core::A2uiButtonStyle::Secondary:
                default:
                    fill = 0x162032u; border = 0x475569u; fg = cydface::COL_WHITE; break;
            }
        }
        (void)accent;

        tft.fillRoundRect(r.x, r.y, r.w, r.h, 7, fill);
        tft.drawRoundRect(r.x, r.y, r.w, r.h, 7, border);
        tft.setTextColor(fg, fill);
        char lbl[18];
        clip(b.label, lbl, sizeof(lbl), (r.w > 120) ? 16 : 12);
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

void CydA2uiRenderer::renderIdentifyOverlay(cyd::CydLgfx& tft,
                                            const uint8_t selfMac[6],
                                            uint8_t slot,
                                            uint32_t nowMs) {
    if (!inIdentify_) {
        inIdentify_ = true;
        buttonCount_ = 0;
        identifyPulsePhase_ = true;
        lastIdentifyPulseMs_ = nowMs;

        tft.fillScreen(cydface::COL_BG);
        tft.setTextSize(2);
        tft.setTextColor(cydface::COL_CYAN, cydface::COL_BG);
        tft.drawCenterString("CYD 2.8\" COMMANDER", core::CYD_SCREEN_W / 2, 24);

        char macStr[18] = "00:00:00:00:00:00";
        if (selfMac) core::macToString(selfMac, macStr, sizeof(macStr));
        // Highlight last 2 octets as "F4:EC" in huge font
        tft.setTextSize(4);
        tft.setTextColor(cydface::COL_WHITE, cydface::COL_BG);
        tft.drawCenterString(macStr + 12, core::CYD_SCREEN_W / 2, 72);

        char sub[32];
        if (slot > 0u) {
            std::snprintf(sub, sizeof(sub), "#%u  %s", static_cast<unsigned>(slot), macStr);
        } else {
            core::copyCString(macStr, sub, sizeof(sub));
        }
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

void CydA2uiRenderer::render(cyd::CydLgfx& tft,
                             const core::A2uiSurfaceState& surface,
                             const char* linkBadge,
                             int8_t flashButtonIdx,
                             uint32_t nowMs,
                             bool forceFull) {
    const char* badge = linkBadge ? linkBadge : "";
    if (inIdentify_) {
        inIdentify_ = false;
        forceFull = true;
    }

    const bool animDue = (nowMs - lastAnimMs_) >= 125u;
    const auto kind = core::computeCydRedrawKind(
        forceFull, surface.rev, lastRev_, surface.layout, lastLayout_,
        badge, lastLinkBadge_, flashButtonIdx, lastFlashIdx_, animDue,
        surface.buttonCount, lastButtonCount_);

    const uint32_t accent = (surface.accent == core::A2uiAccent::White)
        ? cydface::COL_CYAN
        : cydface::accentHex(surface.accent);

    if (kind == core::CydRedrawKind::Full || kind == core::CydRedrawKind::InPlace) {
        if (kind == core::CydRedrawKind::Full) {
            tft.fillScreen(cydface::COL_BG);
        }
        drawTopBar(tft, surface, badge, accent);
        if (surface.layout == core::A2uiLayout::Overview) {
            drawOverviewLayout(tft, surface, accent);
        } else if (surface.layout == core::A2uiLayout::Card) {
            drawCardLayout(tft, surface, accent, nowMs);
        } else {
            drawFaceLayout(tft, surface, accent, nowMs);
        }
        if (kind == core::CydRedrawKind::InPlace && surface.buttonCount != lastButtonCount_) {
            tft.fillRect(0, 184, core::CYD_SCREEN_W, 56, cydface::COL_BG);
        }
        drawButtons(tft, surface, accent, flashButtonIdx);

        lastRev_ = surface.rev;
        lastLayout_ = surface.layout;
        lastButtonCount_ = surface.buttonCount;
        lastFlashIdx_ = flashButtonIdx;
        lastAnimMs_ = nowMs;
        core::copyCString(badge, lastLinkBadge_, sizeof(lastLinkBadge_));
        return;
    }

    if (kind == core::CydRedrawKind::ButtonsOnly) {
        drawButtons(tft, surface, accent, flashButtonIdx);
        lastFlashIdx_ = flashButtonIdx;
        return;
    }

    if (kind == core::CydRedrawKind::FaceOnly) {
        lastAnimMs_ = nowMs;
        if (surface.layout == core::A2uiLayout::Face) {
            drawFaceBuffered(tft, surface.mood, 8, 30, 132, 102, nowMs);
        } else if (surface.layout == core::A2uiLayout::Card) {
            drawFaceBuffered(tft, surface.mood, 8, 30, 66, 52, nowMs);
        }
    }
}

void CydA2uiRenderer::buildOnboardingSurface(const uint8_t selfMac[6],
                                             bool wifiConfigured,
                                             bool espNowReady,
                                             core::SwarmMood previewMood,
                                             bool muted,
                                             uint32_t rev,
                                             const char* wifiDiag,
                                             core::A2uiSurfaceState& out) {
    out = core::A2uiSurfaceState{};
    out.ok = true;
    out.rev = rev;
    core::copyCString("cyd_onboarding", out.surfaceId, sizeof(out.surfaceId));
    out.layout = core::A2uiLayout::Face;
    core::copyCString("32SWARM COMMANDER", out.title, sizeof(out.title));
    core::copyCString(wifiConfigured ? "CONNECTING" : (espNowReady ? "ESP-NOW CH1" : "BOOT"),
                      out.badge, sizeof(out.badge));
    out.mood = previewMood;
    out.accent = core::A2uiAccent::Cyan;

    char macStr[18];
    core::macToString(selfMac, macStr, sizeof(macStr));
    std::snprintf(out.headline, sizeof(out.headline), "CYD %s", macStr + 9);
    core::copyCString(macStr, out.subtext, sizeof(out.subtext));
    if (wifiDiag && wifiDiag[0] != '\0') {
        core::copyCString(wifiDiag, out.body, sizeof(out.body));
    } else {
        core::copyCString(wifiConfigured
                              ? "Connecting Wi-Fi... ESP-NOW Ch 1 active."
                              : "Provision Wi-Fi + URL in HUD for A2UI + TTS.",
                          out.body, sizeof(out.body));
    }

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
