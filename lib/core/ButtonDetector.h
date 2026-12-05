#pragma once

#include <cstdint>

namespace core {

enum class ButtonEvent : uint8_t {
    None = 0,
    SingleClick,
    DoubleClick,
    LongPress
};

struct ButtonConfig {
    uint32_t debounceMs = 30;
    uint32_t doubleClickWindowMs = 300;
    uint32_t longPressMs = 700;
};

class ButtonDetector {
public:
    explicit ButtonDetector(ButtonConfig config = {});

    ButtonEvent update(bool rawPinHigh, uint32_t nowMs);
    bool isPressed() const;
    void reset();

private:
    ButtonConfig config_;
    bool initialized_ = false;
    bool lastRawPressed_ = false;
    bool pressed_ = false;
    bool waitingSecondClick_ = false;
    bool longPressFired_ = false;
    uint32_t lastRawChangeMs_ = 0;
    uint32_t pressStartMs_ = 0;
    uint32_t lastReleaseMs_ = 0;
};

} // namespace core
