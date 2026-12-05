#pragma once

#include <Arduino.h>
#include <cstdint>

#include "SwarmProtocol.h"

namespace board {

constexpr uint8_t OLED_SDA = 5;
constexpr uint8_t OLED_SCL = 6;
constexpr uint8_t OLED_ADDR = 0x3C;
constexpr uint8_t OLED_WIDTH = 72;
constexpr uint8_t OLED_HEIGHT = 40;

constexpr uint8_t PIN_BOOT_BTN = 9; // Active-LOW BOOT button
constexpr uint8_t PIN_LED = 8;      // Active-LOW onboard blue LED

constexpr uint8_t SWARM_WIFI_CHANNEL = 1;
constexpr uint32_t SERIAL_BAUD = 115200;

inline void initGpio() {
    pinMode(PIN_BOOT_BTN, INPUT_PULLUP);
    pinMode(PIN_LED, OUTPUT);
    digitalWrite(PIN_LED, HIGH); // Active-LOW: HIGH = OFF
}

inline void setLed(bool on) {
    digitalWrite(PIN_LED, on ? LOW : HIGH);
}

inline bool isBootButtonHigh() {
    return digitalRead(PIN_BOOT_BTN) == HIGH;
}

inline void updateMoodLed(core::SwarmMood mood, uint32_t nowMs, uint32_t moodChangedMs) {
    bool ledOn = false;
    switch (mood) {
        case core::SwarmMood::Thinking:
            ledOn = (nowMs % 1400u) < 180u;
            break;
        case core::SwarmMood::NeedsInput:
            ledOn = (nowMs % 600u) < 220u;
            break;
        case core::SwarmMood::Done: {
            const uint32_t elapsed = nowMs - moodChangedMs;
            ledOn = (elapsed < 1200u) && ((elapsed % 300u) < 120u);
            break;
        }
        case core::SwarmMood::Error:
            ledOn = (nowMs % 240u) < 120u;
            break;
        case core::SwarmMood::Idle:
        case core::SwarmMood::Coding:
        case core::SwarmMood::Sleep:
        default:
            ledOn = false;
            break;
    }
    setLed(ledOn);
}

} // namespace board
