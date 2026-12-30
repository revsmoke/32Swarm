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

    // Poll touch controller; emits immediately on explicit lift or lift-timeout fallback
    OrbTouchEvent poll(uint32_t nowMs);

    // Non-consuming wake check for ScreenOff (latched ISR flag OR live INT LOW)
    bool hasPendingIrq() const;
    bool isInterruptLow() const;

private:
    enum class ReadKind : uint8_t {
        Ignore = 0,
        Press = 1,
        Release = 2
    };

    ReadKind readFrame(int16_t& outX, int16_t& outY);
    void ackTouch();
    OrbTouchEvent emitTracked(uint32_t nowMs);

    bool ready_ = false;
    bool tracking_ = false;
    int16_t startX_ = 0;
    int16_t startY_ = 0;
    int16_t lastX_ = 0;
    int16_t lastY_ = 0;
    uint32_t lastSeenMs_ = 0;
    uint32_t lastPollMs_ = 0;
    uint32_t lastEmitMs_ = 0;
};
