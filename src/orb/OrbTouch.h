#pragma once

#include <cstdint>

#include "OrbGeometry.h"

struct OrbTouchEvent {
    bool valid = false;
    core::OrbSwipeDir gesture = core::OrbSwipeDir::Tap;
    int16_t x = 0;
    int16_t y = 0;
};

class OrbTouch {
public:
    bool begin();
    bool isReady() const { return ready_; }

    // Poll touch controller; emits event on finger lift (tap or directional swipe)
    OrbTouchEvent poll(uint32_t nowMs);

    // Quick non-consuming wake check via INT pin (for ScreenOff wake)
    bool isInterruptLow() const;

private:
    bool readRawPoint(bool& outPressed, int16_t& outX, int16_t& outY);
    void ackTouch();

    bool ready_ = false;
    bool tracking_ = false;
    int16_t startX_ = 0;
    int16_t startY_ = 0;
    int16_t lastX_ = 0;
    int16_t lastY_ = 0;
    uint32_t lastSeenMs_ = 0;
    uint32_t lastEmitMs_ = 0;
};
