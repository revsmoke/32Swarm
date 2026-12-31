#pragma once

#include <cstddef>
#include <cstdint>

#include "A2uiMicro.h"
#include "SwarmProtocol.h"

namespace core {

constexpr size_t MAX_STUDIO_SCREENS = 8;
constexpr size_t MAX_STUDIO_ELEMENTS = 16;

enum class OrbStudioKind : uint8_t {
    Face = 0,
    Arc = 1,
    OrbitalRing = 2,
    PillButton = 3,
    Stepper = 4,
    Text = 5,
    Metric = 6,
    Clock = 7,
    Radar = 8,
    Toggle = 9,
    Panel = 10,
    Dots = 11,
    Slider = 12
};

enum class OrbStudioBinding : uint8_t {
    None = 0,
    Mood = 1,
    Headline = 2,
    Subtext = 3,
    Battery = 4,
    Brightness = 5,
    Volume = 6,
    Theme = 7,
    Time = 8,
    Date = 9,
    Link = 10,
    Health = 11,
    Tiles = 12
};

struct OrbStudioElement {
    char id[20] = "";
    char label[24] = "";
    char sublabel[24] = "";
    char actionId[24] = "";
    OrbStudioKind kind = OrbStudioKind::Text;
    OrbStudioBinding binding = OrbStudioBinding::None;
    A2uiButtonStyle style = A2uiButtonStyle::Secondary;
    A2uiAccent accent = A2uiAccent::Cyan;
    int16_t x = 0;
    int16_t y = 0;
    int16_t w = 0;
    int16_t h = 0;
    int16_t radius = 0;
    int16_t startDeg = 0;
    int16_t endDeg = 0;
    uint8_t textSize = 1;
    uint8_t thickness = 6;
    uint8_t step = 15;
    uint8_t moodMask = 0x7Fu;
    bool interactive = false;
};

struct OrbStudioScreen {
    char id[16] = "";
    char name[24] = "";
    bool forceBlackBg = false;
    uint8_t elementCount = 0;
    OrbStudioElement elements[MAX_STUDIO_ELEMENTS];
};

struct OrbStudioHit {
    bool valid = false;
    int8_t index = -1;
    int8_t subPart = 0;
};

constexpr bool isElementVisibleInMood(uint8_t moodMask, SwarmMood mood) {
    return (moodMask & static_cast<uint8_t>(1u << static_cast<uint8_t>(mood))) != 0u;
}

bool parseOrbStudioScreenJson(const char* json, OrbStudioScreen& out, uint32_t* outRev = nullptr);

OrbStudioHit hitTestStudioScreen(const OrbStudioScreen& screen,
                                 SwarmMood currentMood,
                                 int16_t tx, int16_t ty,
                                 uint8_t tileCount = 0);

} // namespace core
