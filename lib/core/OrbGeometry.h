#pragma once

#include <cstddef>
#include <cstdint>

#include "A2uiMicro.h"

namespace core {

constexpr int16_t ORB_SCREEN_SIZE = 466;
constexpr int16_t ORB_CENTER = 233;
constexpr int16_t ORB_RADIUS = 233;
constexpr int16_t ORB_SAFE_RADIUS = 215;
constexpr size_t ORB_VIEW_COUNT = 5;

struct OrbPoint {
    int16_t x = 0;
    int16_t y = 0;
};

enum class OrbSwipeDir : uint8_t {
    Tap = 0,
    Left = 1,
    Right = 2,
    Up = 3,
    Down = 4
};

enum class OrbPowerMode : uint8_t {
    Active = 0,
    DimWatch = 1,
    ScreenOff = 2
};

struct OrbPowerSnapshot {
    OrbPowerMode mode = OrbPowerMode::Active;
    uint8_t targetBrightness = 85;
    uint32_t pollIntervalMs = 1500;
    bool wifiModemSleep = false;
    bool displayOn = true;
    bool lowBatteryGuard = false;
    bool skipNonCriticalChime = false;
};

struct OrbSyncExtras {
    uint32_t serverEpoch = 0;
    int16_t brightness = -1;
    char orbView[16] = "";
    uint32_t studioRev = 0;
};

int16_t mirrorOrbCoord(int32_t raw);

int16_t chordWidthAtY(int16_t y, int16_t radius = ORB_SAFE_RADIUS);

size_t computeOrbitalNodes(size_t count, int16_t orbitRadius, float startDeg,
                           OrbPoint out[MAX_A2UI_TILES]);

bool hitTestCircle(int16_t tx, int16_t ty, int16_t cx, int16_t cy, int16_t r);

int hitTestOrbButtons(int16_t tx, int16_t ty, const TouchRect* rects, size_t count);

OrbSwipeDir classifyOrbSwipe(int16_t startX, int16_t startY, int16_t endX, int16_t endY,
                             int16_t thresholdPx = 64);

size_t computeOrbCardButtonRects(uint8_t buttonCount, int16_t areaY, int16_t areaH,
                                 TouchRect outRects[MAX_A2UI_BUTTONS]);

void parseOrbSyncExtras(const char* json, OrbSyncExtras& out);

const char* orbPowerModeName(OrbPowerMode mode);
const char* orbViewName(size_t index);
int orbViewIndex(const char* name);

class OrbPowerState {
public:
    static constexpr uint32_t DIM_IDLE_MS = 25000u;
    static constexpr uint32_t SLEEP_IDLE_MS = 180000u;
    static constexpr uint8_t DIM_BRIGHTNESS_PCT = 18u;
    static constexpr uint8_t LOW_BATT_THRESHOLD_PCT = 10u;
    static constexpr uint8_t LOW_BATT_MAX_BRIGHTNESS_PCT = 40u;

    void init(uint32_t nowMs);
    void noteActivity(uint32_t nowMs);
    void setUserBrightness(uint8_t pct);
    uint8_t userBrightness() const { return userBrightnessPct_; }

    OrbPowerSnapshot evaluate(uint32_t nowMs, bool usbPresent, uint8_t battPct,
                              bool alertActive);

private:
    uint32_t lastActivityMs_ = 0;
    uint8_t userBrightnessPct_ = 85;
};

} // namespace core
