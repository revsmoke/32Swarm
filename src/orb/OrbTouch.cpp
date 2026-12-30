#include "OrbTouch.h"

#include <Arduino.h>
#include <Wire.h>

#include "OrbBoard.h"

namespace {

constexpr uint8_t CST9217_FRAME_LEN = 15; // MAX_FINGER_NUM(2) * 5 + 5
constexpr uint32_t TRACK_POLL_MS = 12;    // ~80 Hz smooth swipe tracking
constexpr uint32_t LIFT_TIMEOUT_MS = 110; // Safety fallback if release frame missed
constexpr uint32_t EMIT_DEBOUNCE_MS = 140;

volatile bool gTouchIrqFlag = false;

void IRAM_ATTR onOrbTouchIrq() {
    gTouchIrqFlag = true;
}

bool takeIrqFlag() {
    noInterrupts();
    const bool f = gTouchIrqFlag;
    gTouchIrqFlag = false;
    interrupts();
    return f;
}

} // namespace

bool OrbTouch::begin() {
    pinMode(orb::PIN_TOUCH_RST, OUTPUT);
    digitalWrite(orb::PIN_TOUCH_RST, LOW);
    delay(10);
    digitalWrite(orb::PIN_TOUCH_RST, HIGH);
    delay(50);

    pinMode(orb::PIN_TOUCH_INT, INPUT_PULLUP);
    noInterrupts();
    gTouchIrqFlag = false;
    interrupts();

    Wire.beginTransmission(orb::ADDR_CST9217);
    ready_ = (Wire.endTransmission() == 0);
    if (!ready_) {
        Serial.println("# ORB WARN: CST9217 (0x5A) not detected on I2C");
        return false;
    }

    attachInterrupt(digitalPinToInterrupt(orb::PIN_TOUCH_INT), onOrbTouchIrq, FALLING);
    ackTouch();
    return true;
}

bool OrbTouch::isInterruptLow() const {
    return digitalRead(orb::PIN_TOUCH_INT) == LOW;
}

bool OrbTouch::hasPendingIrq() const {
    return gTouchIrqFlag || isInterruptLow();
}

void OrbTouch::ackTouch() {
    Wire.beginTransmission(orb::ADDR_CST9217);
    Wire.write(0xD0);
    Wire.write(0x00);
    Wire.write(0xAB);
    Wire.endTransmission();
}

OrbTouch::ReadKind OrbTouch::readFrame(int16_t& outX, int16_t& outY) {
    if (!ready_) return ReadKind::Ignore;

    Wire.beginTransmission(orb::ADDR_CST9217);
    Wire.write(0xD0);
    Wire.write(0x00);
    if (Wire.endTransmission(false) != 0) return ReadKind::Ignore;

    uint8_t buf[CST9217_FRAME_LEN] = {0};
    if (Wire.requestFrom(orb::ADDR_CST9217, CST9217_FRAME_LEN) != CST9217_FRAME_LEN) {
        return ReadKind::Ignore;
    }
    for (uint8_t i = 0; i < CST9217_FRAME_LEN; ++i) buf[i] = Wire.read();

    // Always ACK immediately after reading the 15-byte frame
    ackTouch();

    if (buf[6] != 0xABu) return ReadKind::Ignore;
    if (buf[0] == 0xABu) return ReadKind::Ignore; // Already-ACKed idle buffer
    if ((buf[4] & 0x80u) != 0u) return ReadKind::Ignore; // Ignore palm cover

    const uint8_t touchCount = static_cast<uint8_t>(buf[5] & 0x7Fu);
    const uint8_t status = static_cast<uint8_t>(buf[0] & 0x0Fu);

    if (buf[0] != 0xABu && buf[0] != 0x00u && touchCount > 0u && status == 0x06u) {
        const int32_t rawX = (static_cast<int32_t>(buf[1]) << 4) | ((buf[3] >> 4) & 0x0Fu);
        const int32_t rawY = (static_cast<int32_t>(buf[2]) << 4) | (buf[3] & 0x0Fu);
        // Waveshare mounts CST9217 180-deg inverted relative to CO5300 rotation 0
        outX = core::mirrorOrbCoord(rawX);
        outY = core::mirrorOrbCoord(rawY);
        return ReadKind::Press;
    }

    if (touchCount == 0u || status == 0x00u) {
        return ReadKind::Release;
    }
    return ReadKind::Ignore;
}

OrbTouchEvent OrbTouch::emitTracked(uint32_t nowMs) {
    OrbTouchEvent ev{};
    tracking_ = false;
    if ((nowMs - lastEmitMs_) >= EMIT_DEBOUNCE_MS) {
        lastEmitMs_ = nowMs;
        ev.valid = true;
        ev.gesture = core::classifyOrbSwipe(startX_, startY_, lastX_, lastY_);
        ev.x = (ev.gesture == core::OrbSwipeDir::Tap) ? lastX_ : startX_;
        ev.y = (ev.gesture == core::OrbSwipeDir::Tap) ? lastY_ : startY_;
    }
    return ev;
}

OrbTouchEvent OrbTouch::poll(uint32_t nowMs) {
    OrbTouchEvent ev{};
    if (!ready_) return ev;

    const bool irqFired = takeIrqFlag();
    const bool dueTrack = tracking_ && ((nowMs - lastPollMs_) >= TRACK_POLL_MS);
    if (irqFired || isInterruptLow() || dueTrack) {
        lastPollMs_ = nowMs;
        int16_t x = 0, y = 0;
        const ReadKind kind = readFrame(x, y);
        if (kind == ReadKind::Press) {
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
        if (kind == ReadKind::Release && tracking_) {
            return emitTracked(nowMs);
        }
    }

    if (tracking_ && (nowMs - lastSeenMs_) >= LIFT_TIMEOUT_MS) {
        return emitTracked(nowMs);
    }
    return ev;
}
