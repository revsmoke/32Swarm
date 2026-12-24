#pragma once

#include <cstddef>
#include <cstdint>

#include "A2uiMicro.h"

namespace core {

const char* a2uiTabId(size_t index);
const char* a2uiTabLabel(size_t index);

void computeA2uiTabRects(TouchRect out[A2UI_TAB_COUNT]);
size_t computeA2uiTileRects(size_t tileCount, bool hasTabs, TouchRect out[MAX_A2UI_TILES]);
size_t computeA2uiWidgetRects(uint8_t widgetCount, int16_t startY, int16_t rowH, int16_t gap,
                              TouchRect out[MAX_A2UI_WIDGETS]);
uint8_t computeSliderValueFromX(int16_t tx, int16_t trackX, int16_t trackW);

// Internal JSON array parsers invoked by parseA2uiSyncJson
bool parseA2uiMetricsArray(const char*& p, A2uiSurfaceState& out);
bool parseA2uiWidgetsArray(const char*& p, A2uiSurfaceState& out);
bool parseA2uiFeedArray(const char*& p, A2uiSurfaceState& out);

} // namespace core
