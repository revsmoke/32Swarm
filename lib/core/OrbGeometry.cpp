#include "OrbGeometry.h"

#include <cctype>
#include <cmath>
#include <cstdlib>
#include <cstring>

namespace core {
namespace {

constexpr double kPi = 3.14159265358979323846;

void skipWs(const char*& p) {
    while (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n') ++p;
}

bool parseStr(const char*& p, char* out, size_t outSize) {
    skipWs(p);
    if (*p != '"') return false;
    ++p;
    size_t i = 0;
    while (*p != '\0' && *p != '"') {
        char ch = *p++;
        if (ch == '\\') {
            if (*p == '\0') return false;
            ch = *p++;
        }
        if (out && outSize > 0 && i + 1 < outSize) out[i++] = ch;
    }
    if (*p != '"') return false;
    ++p;
    if (out && outSize > 0) out[i] = '\0';
    return true;
}

bool parseUint32(const char*& p, uint32_t& outVal) {
    skipWs(p);
    if (*p == '-' || !std::isdigit(static_cast<unsigned char>(*p))) return false;
    char* endPtr = nullptr;
    const unsigned long v = std::strtoul(p, &endPtr, 10);
    if (endPtr == p) return false;
    p = endPtr;
    outVal = static_cast<uint32_t>(v);
    return true;
}

bool skipVal(const char*& p) {
    skipWs(p);
    if (*p == '"') return parseStr(p, nullptr, 0);
    if (*p == '{' || *p == '[') {
        const char openCh = *p++;
        const char closeCh = (openCh == '{') ? '}' : ']';
        int depth = 1;
        while (*p != '\0' && depth > 0) {
            if (*p == '"') { if (!parseStr(p, nullptr, 0)) return false; continue; }
            if (*p == openCh) ++depth;
            else if (*p == closeCh) --depth;
            ++p;
        }
        return depth == 0;
    }
    const char* start = p;
    while (*p != '\0' && *p != ',' && *p != '}' && *p != ']' &&
           *p != ' ' && *p != '\t' && *p != '\r' && *p != '\n') ++p;
    return p > start;
}

} // namespace

int16_t mirrorOrbCoord(int32_t raw) {
    if (raw < 0) raw = 0;
    if (raw >= ORB_SCREEN_SIZE) raw = ORB_SCREEN_SIZE - 1;
    return static_cast<int16_t>((ORB_SCREEN_SIZE - 1) - raw);
}

int16_t chordWidthAtY(int16_t y, int16_t radius) {
    if (radius <= 0) return 0;
    const int32_t dy = static_cast<int32_t>(y) - static_cast<int32_t>(ORB_CENTER);
    const int32_t r2 = static_cast<int32_t>(radius) * static_cast<int32_t>(radius);
    const int32_t dy2 = dy * dy;
    if (dy2 >= r2) return 0;
    const double half = std::sqrt(static_cast<double>(r2 - dy2));
    return static_cast<int16_t>(std::floor(half * 2.0));
}

size_t computeOrbitalNodes(size_t count, int16_t orbitRadius, float startDeg,
                           OrbPoint out[MAX_A2UI_TILES]) {
    if (!out || count == 0u) return 0u;
    const size_t n = (count > MAX_A2UI_TILES) ? MAX_A2UI_TILES : count;
    const int16_t clampedR = (orbitRadius > ORB_SAFE_RADIUS) ? ORB_SAFE_RADIUS :
                             ((orbitRadius < 0) ? 0 : orbitRadius);
    const double stepDeg = 360.0 / static_cast<double>(n);
    for (size_t i = 0; i < n; ++i) {
        const double rad = (static_cast<double>(startDeg) + static_cast<double>(i) * stepDeg) * (kPi / 180.0);
        out[i].x = static_cast<int16_t>(std::lround(static_cast<double>(ORB_CENTER) + std::cos(rad) * clampedR));
        out[i].y = static_cast<int16_t>(std::lround(static_cast<double>(ORB_CENTER) + std::sin(rad) * clampedR));
    }
    return n;
}

bool hitTestCircle(int16_t tx, int16_t ty, int16_t cx, int16_t cy, int16_t r) {
    if (r <= 0) return false;
    const int32_t dx = static_cast<int32_t>(tx) - static_cast<int32_t>(cx);
    const int32_t dy = static_cast<int32_t>(ty) - static_cast<int32_t>(cy);
    return (dx * dx + dy * dy) <= (static_cast<int32_t>(r) * static_cast<int32_t>(r));
}

int hitTestOrbButtons(int16_t tx, int16_t ty, const TouchRect* rects, size_t count) {
    if (!rects) return -1;
    for (size_t i = 0; i < count; ++i) {
        const auto& r = rects[i];
        if (tx >= r.x && tx < (r.x + r.w) && ty >= r.y && ty < (r.y + r.h)) {
            return static_cast<int>(i);
        }
    }
    return -1;
}

OrbSwipeDir classifyOrbSwipe(int16_t startX, int16_t startY, int16_t endX, int16_t endY,
                             int16_t thresholdPx) {
    const int32_t dx = static_cast<int32_t>(endX) - static_cast<int32_t>(startX);
    const int32_t dy = static_cast<int32_t>(endY) - static_cast<int32_t>(startY);
    const int32_t absX = (dx < 0) ? -dx : dx;
    const int32_t absY = (dy < 0) ? -dy : dy;
    if (absX >= thresholdPx && absX * 10 >= absY * 13) {
        return (dx < 0) ? OrbSwipeDir::Left : OrbSwipeDir::Right;
    }
    if (absY >= thresholdPx && absY * 10 >= absX * 13) {
        return (dy < 0) ? OrbSwipeDir::Up : OrbSwipeDir::Down;
    }
    return OrbSwipeDir::Tap;
}

size_t computeOrbCardButtonRects(uint8_t buttonCount, int16_t areaY, int16_t areaH,
                                 TouchRect outRects[MAX_A2UI_BUTTONS]) {
    if (!outRects || buttonCount == 0u || areaH <= 0) return 0u;
    const size_t n = (buttonCount > MAX_A2UI_BUTTONS) ? MAX_A2UI_BUTTONS : buttonCount;
    constexpr int16_t kGap = 8;

    if (n <= 3u) {
        const int16_t btnH = (areaH > 58) ? 58 : static_cast<int16_t>(areaH - 2);
        const int16_t y = static_cast<int16_t>(areaY + (areaH - btnH) / 2);
        const int16_t chordTop = chordWidthAtY(y, ORB_SAFE_RADIUS);
        const int16_t chordBot = chordWidthAtY(static_cast<int16_t>(y + btnH), ORB_SAFE_RADIUS);
        int16_t usableW = (chordTop < chordBot) ? chordTop : chordBot;
        if (usableW > 320) usableW = 320;
        if (usableW < 96) usableW = 96;
        const int16_t startX = static_cast<int16_t>(ORB_CENTER - usableW / 2);
        const int16_t btnW = static_cast<int16_t>((usableW - static_cast<int16_t>(n - 1u) * kGap) / static_cast<int16_t>(n));
        for (size_t i = 0; i < n; ++i) {
            outRects[i] = {static_cast<int16_t>(startX + static_cast<int16_t>(i) * (btnW + kGap)), y, btnW, btnH};
        }
        return n;
    }

    // 4 buttons -> 2x2 circular-chord grid (each row sized cleanly to its own chord)
    const int16_t rowH = static_cast<int16_t>((areaH - kGap) / 2);
    for (size_t row = 0; row < 2u; ++row) {
        const int16_t y = static_cast<int16_t>(areaY + static_cast<int16_t>(row) * (rowH + kGap));
        const int16_t chordTop = chordWidthAtY(y, ORB_SAFE_RADIUS);
        const int16_t chordBot = chordWidthAtY(static_cast<int16_t>(y + rowH), ORB_SAFE_RADIUS);
        int16_t usableW = (chordTop < chordBot) ? chordTop : chordBot;
        if (usableW > 320) usableW = 320;
        if (usableW < 140) usableW = 140;
        const int16_t startX = static_cast<int16_t>(ORB_CENTER - usableW / 2);
        const int16_t btnW = static_cast<int16_t>((usableW - kGap) / 2);
        outRects[row * 2u]     = {startX, y, btnW, rowH};
        outRects[row * 2u + 1] = {static_cast<int16_t>(startX + btnW + kGap), y, btnW, rowH};
    }
    return 4u;
}

void parseOrbSyncExtras(const char* json, OrbSyncExtras& out) {
    out = OrbSyncExtras{};
    if (!json) return;
    const char* p = json;
    skipWs(p);
    if (*p != '{') return;
    ++p;
    skipWs(p);
    if (*p == '}') return;

    while (*p != '\0') {
        char k[24] = "";
        if (!parseStr(p, k, sizeof(k))) return;
        skipWs(p);
        if (*p != ':') return;
        ++p;
        skipWs(p);

        bool ok = true;
        if (std::strcmp(k, "serverEpoch") == 0) {
            uint32_t v = 0;
            if (parseUint32(p, v)) out.serverEpoch = v;
            else ok = skipVal(p);
        } else if (std::strcmp(k, "brightness") == 0) {
            uint32_t v = 0;
            if (parseUint32(p, v)) out.brightness = static_cast<int16_t>(v > 100u ? 100u : v);
            else ok = skipVal(p);
        } else if (std::strcmp(k, "orbView") == 0) {
            ok = (*p == '"') ? parseStr(p, out.orbView, sizeof(out.orbView)) : skipVal(p);
        } else if (std::strcmp(k, "studioRev") == 0) {
            uint32_t v = 0;
            if (parseUint32(p, v)) out.studioRev = v;
            else ok = skipVal(p);
        } else {
            ok = skipVal(p);
        }

        if (!ok) return;
        skipWs(p);
        if (*p == ',') { ++p; continue; }
        if (*p == '}') return;
        return;
    }
}

const char* orbPowerModeName(OrbPowerMode mode) {
    switch (mode) {
        case OrbPowerMode::DimWatch:  return "WATCH";
        case OrbPowerMode::ScreenOff: return "SLEEP";
        case OrbPowerMode::Active:
        default:                      return "ACTIVE";
    }
}

const char* orbViewName(size_t index) {
    static constexpr const char* kNames[ORB_VIEW_COUNT] = {"orb", "swarm", "card", "watch", "deck"};
    return (index < ORB_VIEW_COUNT) ? kNames[index] : "orb";
}

int orbViewIndex(const char* name) {
    if (!name || name[0] == '\0') return -1;
    for (size_t i = 0; i < ORB_VIEW_COUNT; ++i) {
        if (std::strcmp(name, orbViewName(i)) == 0) return static_cast<int>(i);
    }
    return -1;
}

void OrbPowerState::init(uint32_t nowMs) {
    lastActivityMs_ = nowMs;
}

void OrbPowerState::noteActivity(uint32_t nowMs) {
    lastActivityMs_ = nowMs;
}

void OrbPowerState::setUserBrightness(uint8_t pct) {
    if (pct < 25u) pct = 25u;
    if (pct > 100u) pct = 100u;
    userBrightnessPct_ = pct;
}

OrbPowerSnapshot OrbPowerState::evaluate(uint32_t nowMs, bool usbPresent, uint8_t battPct,
                                         bool alertActive) {
    OrbPowerSnapshot snap{};
    if (alertActive) {
        lastActivityMs_ = nowMs;
    }

    if (usbPresent) {
        snap.mode = OrbPowerMode::Active;
        snap.targetBrightness = userBrightnessPct_;
        snap.pollIntervalMs = 1500u;
        snap.wifiModemSleep = false;
        snap.displayOn = true;
        return snap;
    }

    const bool lowBatt = (battPct <= LOW_BATT_THRESHOLD_PCT);
    snap.lowBatteryGuard = lowBatt;
    snap.skipNonCriticalChime = lowBatt;

    const uint32_t idleMs = nowMs - lastActivityMs_;
    if (idleMs > SLEEP_IDLE_MS) {
        snap.mode = OrbPowerMode::ScreenOff;
        snap.targetBrightness = 0u;
        snap.pollIntervalMs = 8000u;
        snap.wifiModemSleep = true;
        snap.displayOn = false;
    } else if (idleMs >= DIM_IDLE_MS) {
        snap.mode = OrbPowerMode::DimWatch;
        snap.targetBrightness = DIM_BRIGHTNESS_PCT;
        snap.pollIntervalMs = 4000u;
        snap.wifiModemSleep = false;
        snap.displayOn = true;
    } else {
        snap.mode = OrbPowerMode::Active;
        uint8_t br = userBrightnessPct_;
        if (lowBatt && br > LOW_BATT_MAX_BRIGHTNESS_PCT) br = LOW_BATT_MAX_BRIGHTNESS_PCT;
        snap.targetBrightness = br;
        snap.pollIntervalMs = 2000u;
        snap.wifiModemSleep = false;
        snap.displayOn = true;
    }
    return snap;
}

} // namespace core
