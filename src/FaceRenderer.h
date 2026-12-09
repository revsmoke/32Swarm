#pragma once

#include <U8g2lib.h>
#include <cstdint>

#include "QuestionState.h"
#include "SwarmNodeState.h"

class FaceRenderer {
public:
    FaceRenderer();

    bool begin();
    bool isReady() const { return ready_; }

    void render(const core::SwarmNodeState& state,
                const core::QuestionState& question,
                uint32_t nowMs, uint32_t syncAnimMs);

private:
    void drawIdentifyOverlay(const core::SwarmNodeState& state);
    void drawMicroMessageOverlay(const core::SwarmNodeState& state);
    void drawLabelView(const core::SwarmNodeState& state);
    void drawFaceView(const core::SwarmNodeState& state, uint32_t nowMs, uint32_t syncAnimMs);

    void drawIdleFace(uint32_t syncAnimMs);
    void drawThinkingFace(uint32_t nowMs);
    void drawCodingFace(uint32_t nowMs);
    void drawNeedsInputFace(uint32_t nowMs);
    void drawDoneFace(uint32_t nowMs);
    void drawErrorFace(uint32_t nowMs);
    void drawSleepFace(uint32_t nowMs);
    void drawSparkle(int cx, int cy, int r);

    U8G2_SSD1306_72X40_ER_F_HW_I2C u8g2_;
    bool ready_ = false;
};
