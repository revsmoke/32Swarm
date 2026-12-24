#pragma once

#include <cstdint>

#include "A2uiMicro.h"
#include "CydBoard.h"
#include "CydTheme.h"

enum class CydHitKind : uint8_t {
    None = 0,
    Tab = 1,
    Tile = 2,
    Widget = 3,
    Button = 4,
    StackPrev = 5,
    StackNext = 6
};

struct CydHitTarget {
    CydHitKind kind = CydHitKind::None;
    int8_t index = -1;
    uint8_t value = 0;
};

class CydA2uiRenderer {
public:
    void begin(cyd::CydLgfx& tft);

    void render(cyd::CydLgfx& tft,
                const core::A2uiSurfaceState& surface,
                const char* linkBadge,
                int8_t flashButtonIdx,
                uint32_t nowMs,
                bool forceFull = false);

    void renderIdentifyOverlay(cyd::CydLgfx& tft,
                               const uint8_t selfMac[6],
                               uint8_t slot,
                               uint32_t nowMs);

    int hitTest(int16_t tx, int16_t ty) const;
    CydHitTarget hitTestTarget(int16_t tx, int16_t ty) const;

    static void buildOnboardingSurface(const uint8_t selfMac[6],
                                       bool wifiConfigured,
                                       bool espNowReady,
                                       core::SwarmMood previewMood,
                                       bool muted,
                                       uint32_t rev,
                                       const char* wifiDiag,
                                       core::A2uiSurfaceState& out);

private:
    void drawFaceBuffered(cyd::CydLgfx& tft, core::SwarmMood mood,
                          int x, int y, int w, int h, uint32_t nowMs);
    void drawIdentifyPulse(cyd::CydLgfx& tft, bool brightPhase);
    void drawTopBar(cyd::CydLgfx& tft, const cydtheme::CydPalette& pal,
                    const core::A2uiSurfaceState& s, const char* linkBadge, uint32_t accent);
    void drawFaceLayout(cyd::CydLgfx& tft, const cydtheme::CydPalette& pal,
                        const core::A2uiSurfaceState& s, bool hasTopStrip, uint32_t accent, uint32_t nowMs);
    void drawCardLayout(cyd::CydLgfx& tft, const cydtheme::CydPalette& pal,
                        const core::A2uiSurfaceState& s, bool hasTopStrip, uint32_t accent, uint32_t nowMs);
    void drawWidgetsLayout(cyd::CydLgfx& tft, const cydtheme::CydPalette& pal,
                           const core::A2uiSurfaceState& s, bool hasTopStrip);
    void drawButtons(cyd::CydLgfx& tft, const cydtheme::CydPalette& pal,
                     const core::A2uiSurfaceState& s, bool hasTopStrip, int8_t flashIdx);
    void drawWrappedText(cyd::CydLgfx& tft, const char* text, int x, int y, int maxChars, int maxLines, int lineH);

    lgfx::LGFX_Sprite faceSprite_;
    lgfx::LGFX_Sprite miniFaceSprite_;
    bool faceSpriteReady_ = false;
    bool miniFaceSpriteReady_ = false;

    bool hasTabs_ = false;
    bool hasStackNav_ = false;
    core::TouchRect tileRects_[core::MAX_A2UI_TILES];
    size_t tileCount_ = 0;
    core::TouchRect widgetRects_[core::MAX_A2UI_WIDGETS];
    core::A2uiWidgetKind widgetKinds_[core::MAX_A2UI_WIDGETS];
    uint8_t widgetOptCounts_[core::MAX_A2UI_WIDGETS] = {0};
    size_t widgetCount_ = 0;
    core::TouchRect buttonRects_[core::MAX_A2UI_BUTTONS];
    size_t buttonCount_ = 0;

    uint32_t lastRev_ = 0xFFFFFFFFu;
    core::A2uiLayout lastLayout_ = core::A2uiLayout::Face;
    core::A2uiTheme lastTheme_ = core::A2uiTheme::Console;
    uint8_t lastButtonCount_ = 0;
    bool lastHasTabs_ = false;
    bool lastHasStackNav_ = false;
    int8_t lastFlashIdx_ = -1;
    uint32_t lastAnimMs_ = 0;
    char lastLinkBadge_[16] = "";

    bool inIdentify_ = false;
    bool identifyPulsePhase_ = false;
    uint32_t lastIdentifyPulseMs_ = 0;
};
