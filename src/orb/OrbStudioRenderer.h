#pragma once

#include <cstdint>

#include "A2uiMicro.h"
#include "OrbA2uiRenderer.h"
#include "OrbDisplay.h"
#include "OrbStudioTypes.h"

class OrbStudioRenderer {
public:
    void render(OrbDisplay& disp,
                const core::OrbStudioScreen& screen,
                const core::A2uiSurfaceState& surface,
                const OrbRenderContext& ctx,
                uint32_t nowMs);
};
