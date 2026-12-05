#include "ButtonDetector.h"

namespace core {

ButtonDetector::ButtonDetector(ButtonConfig config) : config_(config) {}

ButtonEvent ButtonDetector::update(bool rawPinHigh, uint32_t nowMs) {
    const bool rawPressed = !rawPinHigh; // Active-LOW BOOT button

    if (!initialized_) {
        initialized_ = true;
        lastRawPressed_ = rawPressed;
        lastRawChangeMs_ = nowMs;
        pressed_ = rawPressed;
        if (rawPressed) {
            // Ignore hold/release of a button already depressed at boot/reset
            pressStartMs_ = nowMs;
            longPressFired_ = true;
        }
        return ButtonEvent::None;
    }

    if (rawPressed != lastRawPressed_) {
        lastRawPressed_ = rawPressed;
        lastRawChangeMs_ = nowMs;
    } else if (rawPressed != pressed_ && (nowMs - lastRawChangeMs_) >= config_.debounceMs) {
        pressed_ = rawPressed;
        if (pressed_) {
            pressStartMs_ = nowMs;
            longPressFired_ = false;
        } else if (!longPressFired_) {
            if (waitingSecondClick_) {
                waitingSecondClick_ = false;
                return ButtonEvent::DoubleClick;
            }
            waitingSecondClick_ = true;
            lastReleaseMs_ = nowMs;
        }
    }

    if (pressed_) {
        if (!longPressFired_ && (nowMs - pressStartMs_) >= config_.longPressMs) {
            longPressFired_ = true;
            waitingSecondClick_ = false;
            return ButtonEvent::LongPress;
        }
    } else if (waitingSecondClick_ && (nowMs - lastReleaseMs_) >= config_.doubleClickWindowMs) {
        waitingSecondClick_ = false;
        return ButtonEvent::SingleClick;
    }

    return ButtonEvent::None;
}

bool ButtonDetector::isPressed() const {
    return pressed_;
}

void ButtonDetector::reset() {
    initialized_ = false;
    lastRawPressed_ = false;
    pressed_ = false;
    waitingSecondClick_ = false;
    longPressFired_ = false;
    lastRawChangeMs_ = 0;
    pressStartMs_ = 0;
    lastReleaseMs_ = 0;
}

} // namespace core
