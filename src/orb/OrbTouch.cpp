#include "OrbTouch.h"

#include <Arduino.h>
#include <Wire.h>

#include "OrbBoard.h"

namespace {

constexpr uint32_t LIFT_TIMEOUT_MS = 65;
constexpr uint32_t EMIT_DEBOUNCE_MS = 220;

int16_t clampCoord(int32_t v) {
    if (v < 0) return 0;
    if (v >= core::ORB_SCREEN_SIZE) return static_cast<int16_t>(core::ORB_SCREEN_SIZE - 1);
    return static_cast<int16_t>(v);
}

} // namespace

bool OrbTouch::begin() {
    pinMode(orb::PIN_TOUCH_RST, OUTPUT);
    digitalWrite(orb::PIN_TOUCH_RST, LOW);
    delay(10);
    digitalWrite(orb::PIN_TOUCH_RST, HIGH);
    delay(50);

    pinMode(orb::PIN_TOUCH_INT, INPUT_PULLUP);

    Wire.beginTransmission(orb::ADDR_CST9217);
    ready_ = (Wire.endTransmission() == 0);
    if (!ready_) {
        Serial.println("# ORB WARN: CST9217 (0x5A) not detected on I2C");
    }
    return ready_;
}

bool OrbTouch::isInterruptLow() const {
    return digitalRead(orb::PIN_TOUCH_INT) == LOW;
}

void OrbTouch::ackTouch() {
    Wire.beginTransmission(orb::ADDR_CST9217);
    Wire.write(0xD0);
    Wire.write(0x00);
    Wire.write(0xAB);
    Wire.endTransmission();
}

bool OrbTouch::readRawPoint(bool& outPressed, int16_t& outX, int16_t& outY) {
    outPressed = false;
    if (!ready_) return false;

    Wire.beginTransmission(orb::ADDR_CST9217);
    Wire.write(0xD0);
    Wire.write(0x00);
    if (Wire.endTransmission(false) != 0) return false;

    uint8_t buf[8] = {0};
    if (Wire.requestFrom(orb::ADDR_CST9217, static_cast<uint8_t>(8)) != 8) return false;
    for (int i = 0; i < 8; ++i) buf[i] = Wire.read();

    ackTouch();

    const uint8_t touchCount = static_cast<uint8_t>(buf[5] & 0x7Fu);
    const bool validFrame = (buf[6] == 0xABu) || (touchCount > 0u);
    if (!validFrame || touchCount == 0u) return true;

    // Status nibble in buf[0] low bits: 0x06 = pressed/moving on CST9217
    const uint8_t status = static_cast<uint8_t>(buf[0] & 0x0Fu);
    if (status == 0x00u) return true;

    const int32_t rawX = (static_cast<int32_t>(buf[1]) << 4) | ((buf[3] >> 4) & 0x0Fu);
    const int32_t rawY = (static_cast<int32_t>(buf[2]) << 4) | (buf[3] & 0x0Fu);
    outX = clampCoord(rawX);
    outY = clampCoord(rawY);
    outPressed = true;
    return true;
}

OrbTouchEvent OrbTouch::poll(uint32_t nowMs) {
    OrbTouchEvent ev{};
    if (!ready_) return ev;

    bool pressed = false;
    int16_t x = 0, y = 0;
    const bool shouldRead = isInterruptLow() || tracking_;
    if (shouldRead && readRawPoint(pressed, x, y) && pressed) {
        if (!tracking_) {
            tracking_ = true;
            startX_ = x;
            startY_ = y;
        }
        lastX_ = x;
        lastY_ = y;
        lastSeenMs_ = nowMs;
        return ev;
    }

    if (tracking_ && (nowMs - lastSeenMs_) >= LIFT_TIMEOUT_MS) {
        tracking_ = false;
        if ((nowMs - lastEmitMs_) >= EMIT_DEBOUNCE_MS) {
            lastEmitMs_ = nowMs;
            ev.valid = true;
            ev.gesture = core::classifyOrbSwipe(startX_, startY_, lastX_, lastY_);
            ev.x = (ev.gesture == core::OrbSwipeDir::Tap) ? lastX_ : startX_;
            ev.y = (ev.gesture == core::OrbSwipeDir::Tap) ? lastY_ : startY_;
        }
    }
    return ev;
}
