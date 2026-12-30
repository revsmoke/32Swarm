#pragma once

#include <cstdint>

#include "A2uiMicro.h"
#include "OrbBoard.h"
#include "OrbDisplay.h"
#include "OrbGeometry.h"

enum class OrbHitKind : uint8_t {
    None = 0,
    OrbNode = 1,
    CardButton = 2,
    CardWidget = 3,
    StackPrev = 4,
    StackNext = 5,
    OrbBrief = 6,
    OrbMute = 7,
    DeckBrightDown = 8,
    DeckBrightUp = 9,
    DeckVolDown = 10,
    DeckVolUp = 11,
    DeckThemeNext = 12,
    DeckMute = 13,
    DeckChime = 14
};

struct OrbHitTarget {
    OrbHitKind kind = OrbHitKind::None;
    int8_t index = -1;
    uint8_t value = 0;
};

struct OrbRenderContext {
    const char* activeView = "orb";
    const char* linkBadge = "BOOT";
    const char* powerMode = "ACTIVE";
    bool usbPresent = true;
    bool charging = false;
    uint8_t battPct = 100;
    uint16_t battMv = 0;
    uint8_t brightnessPct = 85;
    uint8_t volumePct = 75;
    int rssi = 0;
    uint32_t uptimeSec = 0;
    uint32_t bootCount = 1;
    uint32_t freeHeap = 0;
    uint32_t freePsram = 0;
    orb::OrbDateTime rtc{};
};

class OrbA2uiRenderer {
public:
    void render(OrbDisplay& disp,
                const core::A2uiSurfaceState& surface,
                const OrbRenderContext& ctx,
                uint32_t nowMs);

    void renderIdentifyOverlay(OrbDisplay& disp,
                               const uint8_t selfMac[6],
                               uint8_t slot,
                               uint32_t nowMs);

    OrbHitTarget hitTest(int16_t tx, int16_t ty) const;

    static void buildOnboardingSurface(const uint8_t selfMac[6],
                                       bool wifiConfigured,
                                       bool espNowReady,
                                       core::SwarmMood previewMood,
                                       bool muted,
                                       core::A2uiTheme theme,
                                       uint32_t rev,
                                       const char* wifiDiag,
                                       core::A2uiSurfaceState& out);

private:
    void drawOrbView(OrbDisplay& disp, const core::A2uiSurfaceState& s, const OrbRenderContext& ctx, uint32_t nowMs);
    void drawSwarmView(OrbDisplay& disp, const core::A2uiSurfaceState& s, const OrbRenderContext& ctx);
    void drawCardView(OrbDisplay& disp, const core::A2uiSurfaceState& s, const OrbRenderContext& ctx, uint32_t nowMs);
    void drawDeckView(OrbDisplay& disp, const core::A2uiSurfaceState& s, const OrbRenderContext& ctx);
    void drawWrapped(Arduino_Canvas& g, const char* text, int16_t x, int16_t y, int16_t maxChars, int maxLines, int16_t lineH);

    // Hit target caches populated on every frame
    core::OrbPoint nodePts_[core::MAX_A2UI_TILES];
    int16_t nodeRadius_ = 24;
    size_t nodeCount_ = 0;

    core::TouchRect btnRects_[core::MAX_A2UI_BUTTONS];
    size_t btnCount_ = 0;

    core::TouchRect widgetRects_[core::MAX_A2UI_WIDGETS];
    core::A2uiWidgetKind widgetKinds_[core::MAX_A2UI_WIDGETS];
    uint8_t widgetOptCounts_[core::MAX_A2UI_WIDGETS] = {0};
    size_t widgetCount_ = 0;

    bool hasStackNav_ = false;
    bool hasOrbPills_ = false;
    bool hasDeckControls_ = false;
    bool inIdentify_ = false;
};
