#pragma once

#include <cstddef>
#include <cstdint>

#include "SwarmProtocol.h"

namespace core {

constexpr size_t MAX_A2UI_TILES = 8;
constexpr size_t MAX_A2UI_BUTTONS = 4;
constexpr size_t MAX_A2UI_METRICS = 3;
constexpr size_t MAX_A2UI_WIDGETS = 4;
constexpr size_t MAX_A2UI_FEED = 5;
constexpr size_t MAX_A2UI_SPARK_POINTS = 20;
constexpr size_t A2UI_TAB_COUNT = 4;
constexpr size_t A2UI_MAX_AUDIO_LEN = 45056;
constexpr int16_t CYD_SCREEN_W = 320;
constexpr int16_t CYD_SCREEN_H = 240;

enum class A2uiLayout : uint8_t {
    Face = 0,
    Card = 1,
    Overview = 2,
    Feed = 3,
    Widgets = 4,
    Telemetry = 5
};

enum class A2uiTheme : uint8_t {
    Console = 0,
    Amber = 1,
    Phosphor = 2,
    Daylight = 3
};

enum class A2uiAccent : uint8_t {
    Cyan = 0,
    Emerald = 1,
    Amber = 2,
    Lime = 3,
    Rose = 4,
    Indigo = 5,
    White = 6
};

enum class A2uiButtonStyle : uint8_t {
    Primary = 0,
    Secondary = 1,
    Danger = 2,
    Success = 3,
    Ghost = 4
};

struct A2uiTile {
    uint8_t slot = 0;
    char label[14] = "";
    SwarmMood mood = SwarmMood::Idle;
};

struct A2uiButton {
    char id[26] = "";
    char label[18] = "";
    A2uiButtonStyle style = A2uiButtonStyle::Secondary;
    bool disabled = false;
};

enum class A2uiWidgetKind : uint8_t {
    Toggle = 0,
    Check = 1,
    Slider = 2,
    Segmented = 3
};

struct A2uiMetric {
    char label[12] = "";
    char value[14] = "";
    A2uiAccent accent = A2uiAccent::Cyan;
};

struct A2uiWidget {
    char id[24] = "";
    A2uiWidgetKind kind = A2uiWidgetKind::Toggle;
    char label[22] = "";
    char options[28] = "";
    uint8_t value = 0;
    bool disabled = false;
    A2uiAccent accent = A2uiAccent::Cyan;
};

struct A2uiFeedItem {
    char tag[10] = "";
    char text[38] = "";
    A2uiAccent accent = A2uiAccent::Cyan;
};

struct A2uiGauge {
    char label[14] = "";
    char valueText[12] = "";
    uint8_t pct = 0;
    bool present = false;
    A2uiAccent accent = A2uiAccent::Cyan;
};

struct A2uiSparkline {
    char label[16] = "";
    char unit[8] = "";
    uint8_t points[MAX_A2UI_SPARK_POINTS] = {0};
    uint8_t count = 0;
    A2uiAccent accent = A2uiAccent::Cyan;
};

struct A2uiSurfaceState {
    bool ok = false;
    uint32_t rev = 0;
    char surfaceId[28] = "swarm_face";
    A2uiLayout layout = A2uiLayout::Face;
    A2uiTheme theme = A2uiTheme::Console;
    char activeTab[12] = "";
    uint8_t stackIndex = 0;
    uint8_t stackCount = 0;
    A2uiGauge gauge;
    A2uiSparkline sparkline;
    char title[28] = "32SWARM COMMANDER";
    char badge[18] = "";
    SwarmMood mood = SwarmMood::Idle;
    A2uiAccent accent = A2uiAccent::Cyan;
    char headline[40] = "";
    char subtext[48] = "";
    char body[144] = "";
    int16_t progress = -1;
    A2uiTile tiles[MAX_A2UI_TILES];
    uint8_t tileCount = 0;
    A2uiButton buttons[MAX_A2UI_BUTTONS];
    uint8_t buttonCount = 0;
    A2uiMetric metrics[MAX_A2UI_METRICS];
    uint8_t metricCount = 0;
    A2uiWidget widgets[MAX_A2UI_WIDGETS];
    uint8_t widgetCount = 0;
    A2uiFeedItem feedItems[MAX_A2UI_FEED];
    uint8_t feedCount = 0;
    uint32_t chimeId = 0;
    char chime[16] = "";
    uint32_t audioId = 0;
    uint32_t audioLen = 0;
    uint32_t calibrateSeq = 0;
    uint8_t speakerGain = 55;
    bool muted = false;
};

struct TouchRect {
    int16_t x = 0;
    int16_t y = 0;
    int16_t w = 0;
    int16_t h = 0;
};

bool parseA2uiSyncJson(const char* body, A2uiSurfaceState& out);

size_t computeA2uiButtonRects(uint8_t buttonCount, int16_t areaY, int16_t areaH,
                              TouchRect outRects[MAX_A2UI_BUTTONS],
                              bool allowTwoRow = true);

int hitTestA2uiButtons(int16_t tx, int16_t ty,
                       const TouchRect rects[MAX_A2UI_BUTTONS], size_t count);

size_t formatCydActionJson(char* out, size_t outSize,
                           const uint8_t mac[6],
                           const char* surfaceId,
                           const char* actionId,
                           const char* payload);

struct CydEspNowSnapshot {
    SwarmMood mood = SwarmMood::Idle;
    char label[SWARM_LABEL_SIZE] = "";
    char subtext[SWARM_SUBTEXT_SIZE] = "";
    bool msgActive = false;
    char msgTitle[SWARM_LABEL_SIZE] = "";
    char msgText[SWARM_SUBTEXT_SIZE] = "";
    bool identifyActive = false;
    bool questionActive = false;
    uint32_t questionRemSec = 0;
    bool muted = false;
    bool hasTraffic = false;
    char wifiDiag[64] = "";
};

enum class CydRedrawKind : uint8_t {
    None = 0,
    FaceOnly = 1,
    ButtonsOnly = 2,
    InPlace = 3,
    Full = 4
};

bool hasCydVisibleChange(const CydEspNowSnapshot& prev, const CydEspNowSnapshot& next);

CydRedrawKind computeCydRedrawKind(bool forceFull,
                                   uint32_t rev, uint32_t lastRev,
                                   A2uiLayout layout, A2uiLayout lastLayout,
                                   const char* badge, const char* lastBadge,
                                   int8_t flashIdx, int8_t lastFlashIdx,
                                   bool animDue,
                                   uint8_t btnCount = 0, uint8_t lastBtnCount = 0,
                                   bool hasTabs = false, bool lastHasTabs = false);

bool isIdentifySurface(const A2uiSurfaceState& surface);

size_t formatCydWifiDiag(bool hasSsid, bool hasUrl, bool wifiConnected,
                         int lastHttpCode, uint8_t wifiFailReason,
                         char* out, size_t outSize);

inline uint8_t scalePcmSample(uint8_t sample, uint8_t gainPct) {
    const int32_t centered = static_cast<int32_t>(sample) - 128;
    const int32_t gain = (gainPct > 100u) ? 100 : static_cast<int32_t>(gainPct);
    int32_t scaled = 128 + (centered * gain) / 100;
    if (scaled < 0) scaled = 0;
    if (scaled > 255) scaled = 255;
    return static_cast<uint8_t>(scaled);
}

} // namespace core
