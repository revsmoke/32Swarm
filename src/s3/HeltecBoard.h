#pragma once

#include <Arduino.h>
#include <cstdint>

#include "LoraProtocol.h"

namespace heltec {

// OLED (0.96" 128x64 SSD1306)
constexpr uint8_t VEXT_CTRL = 36; // Active LOW -> LOW powers OLED rail ON
constexpr uint8_t OLED_SDA  = 17;
constexpr uint8_t OLED_SCL  = 18;
constexpr uint8_t OLED_RST  = 21;
constexpr uint8_t OLED_ADDR = 0x3C;
constexpr uint8_t OLED_WIDTH = 128;
constexpr uint8_t OLED_HEIGHT = 64;

// SX1262 LoRa on FSPI
constexpr uint8_t LORA_NSS  = 8;
constexpr uint8_t LORA_SCK  = 9;
constexpr uint8_t LORA_MOSI = 10;
constexpr uint8_t LORA_MISO = 11;
constexpr uint8_t LORA_RST  = 12;
constexpr uint8_t LORA_BUSY = 13;
constexpr uint8_t LORA_DIO1 = 14;

// Heltec V4 / V4.3 FEM (KCT8103L)
constexpr uint8_t VFEM_CTRL  = 7;  // HIGH enables FEM power
constexpr uint8_t PA_CSD     = 2;  // HIGH enables PA chip
constexpr uint8_t PA_CTX     = 5;  // V4.3 TX/RX RF switch control
constexpr uint8_t PA_CPS_V42 = 46; // V4.2 compatibility control (drive HIGH)

// User I/O & Power Management
constexpr uint8_t PIN_PRG_BTN    = 0;  // Active LOW PRG button
constexpr uint8_t PIN_WHITE_LED  = 35; // Active HIGH onboard white LED
constexpr uint8_t PIN_VBAT_ADC   = 1;  // Battery voltage divider ADC
constexpr uint8_t PIN_ADC_CTRL   = 37; // HIGH during brief ADC sample
constexpr uint8_t PIN_VGNSS_CTRL = 34; // HIGH keeps L76K GNSS powered OFF

constexpr uint8_t SWARM_WIFI_CHANNEL = 1;
constexpr uint32_t SERIAL_BAUD = 115200;

inline void initGpio() {
    pinMode(VEXT_CTRL, OUTPUT);
    digitalWrite(VEXT_CTRL, LOW); // Power OLED ON

    pinMode(PIN_VGNSS_CTRL, OUTPUT);
    digitalWrite(PIN_VGNSS_CTRL, HIGH); // Keep GNSS OFF to save battery

    pinMode(PIN_PRG_BTN, INPUT_PULLUP);

    pinMode(PIN_WHITE_LED, OUTPUT);
    digitalWrite(PIN_WHITE_LED, LOW); // Active HIGH -> OFF

    pinMode(PIN_ADC_CTRL, OUTPUT);
    digitalWrite(PIN_ADC_CTRL, LOW);

    delay(30); // Allow Vext rail to stabilize before OLED I2C init
}

inline void setWhiteLed(bool on) {
    digitalWrite(PIN_WHITE_LED, on ? HIGH : LOW);
}

inline bool isPrgButtonHigh() {
    return digitalRead(PIN_PRG_BTN) == HIGH;
}

inline void readBattery(uint8_t& pctOut, uint16_t& mvOut) {
    digitalWrite(PIN_ADC_CTRL, HIGH);
    delay(4);
    uint32_t sumMv = 0;
    for (int i = 0; i < 4; ++i) {
        sumMv += analogReadMilliVolts(PIN_VBAT_ADC);
    }
    digitalWrite(PIN_ADC_CTRL, LOW);

    const float avgPinMv = static_cast<float>(sumMv) / 4.0f;
    const uint32_t battMv = static_cast<uint32_t>(avgPinMv * 4.9f);

    if (battMv < 2500u || battMv > 4500u) {
        pctOut = core::LORA_BATT_UNKNOWN;
        mvOut = (battMv < 1000u) ? 0u : static_cast<uint16_t>(battMv);
        return;
    }

    mvOut = static_cast<uint16_t>(battMv);
    if (battMv <= 3200u) {
        pctOut = 0;
    } else if (battMv >= 4200u) {
        pctOut = 100;
    } else {
        pctOut = static_cast<uint8_t>(((battMv - 3200u) * 100u) / 1000u);
    }
}

} // namespace heltec
