#pragma once

#include <cstdint>

#include "A2uiMicro.h"
#include "CydBoard.h"

class CydA2uiRenderer {
public:
    void begin(cyd::CydLgfx& tft);

    void render(cyd::CydLgfx& tft,
                const core::A2uiSurfaceState& surface,
                const char* linkBadge,
                int8_t flashButtonIdx,
                uint32_t nowMs,
                bool forceFull = false);

    int hitTest(int16_t tx, int16_t ty) const;

    static void buildOnboardingSurface(const uint8_t selfMac[6],
                                       bool wifiConfigured,
                                       bool espNowReady,
                                       core::SwarmMood previewMood,
                                       bool muted,
                                       uint32_t rev,
                                       core::A2uiSurfaceState& out);

private:
    void drawTopBar(cyd::CydLgfx& tft, const core::A2uiSurfaceState& s, const char* linkBadge, uint32_t accent);
    void drawFaceLayout(cyd::CydLgfx& tft, const core::A2uiSurfaceState& s, uint32_t accent, uint32_t nowMs);
    void drawCardLayout(cyd::CydLgfx& tft, const core::A2uiSurfaceState& s, uint32_t accent, uint32_t nowMs);
    void drawOverviewLayout(cyd::CydLgfx& tft, const core::A2uiSurfaceState& s, uint32_t accent);
    void drawButtons(cyd::CydLgfx& tft, const core::A2uiSurfaceState& s, uint32_t accent, int8_t flashIdx);
    void drawWrappedText(cyd::CydLgfx& tft, const char* text, int x, int y, int maxChars, int maxLines, int lineH);

    core::TouchRect buttonRects_[core::MAX_A2UI_BUTTONS];
    size_t buttonCount_ = 0;

    uint32_t lastRev_ = 0xFFFFFFFFu;
    core::A2uiLayout lastLayout_ = core::A2uiLayout::Face;
    int8_t lastFlashIdx_ = -1;
    uint32_t lastAnimMs_ = 0;
    char lastLinkBadge_[16] = "";
};
