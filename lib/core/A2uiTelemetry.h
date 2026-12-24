#pragma once

#include <cstdint>

#include "A2uiMicro.h"

namespace core {

bool parseA2uiThemeString(const char* str, A2uiTheme& outTheme);

void parseA2uiTelemetryExtras(const char* json, A2uiSurfaceState& out);

void computeA2uiStackNavRects(TouchRect& outPrev, TouchRect& outNext);

uint8_t computeSegmentedOptionIndex(int16_t tx, int16_t trackX, int16_t trackW, uint8_t optionCount);

uint8_t splitPipeOptions(const char* pipeStr, char out[4][10]);

} // namespace core
