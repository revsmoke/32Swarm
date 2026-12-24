#pragma once

#include <Arduino.h>
#include <LovyanGFX.hpp>
#include <cstdint>

#include "SwarmProtocol.h"

namespace cyd {

constexpr uint32_t SERIAL_BAUD = 115200;
constexpr uint8_t SWARM_WIFI_CHANNEL = 1;

constexpr int PIN_TFT_SCLK = 14;
constexpr int PIN_TFT_MOSI = 13;
constexpr int PIN_TFT_MISO = 12;
constexpr int PIN_TFT_CS   = 15;
constexpr int PIN_TFT_DC   = 2;
constexpr int PIN_TFT_RST  = -1;
constexpr int PIN_TFT_BL   = 21;

constexpr int PIN_TOUCH_SCLK = 25;
constexpr int PIN_TOUCH_MOSI = 32;
constexpr int PIN_TOUCH_MISO = 39;
constexpr int PIN_TOUCH_CS   = 33;
constexpr int PIN_TOUCH_IRQ  = 36;

constexpr int PIN_LED_R = 4;
constexpr int PIN_LED_G = 16;
constexpr int PIN_LED_B = 17;

constexpr int PIN_DAC_SPEAKER = 26;
constexpr int PIN_BTN_BOOT    = 0;

class CydLgfx : public lgfx::LGFX_Device {
public:
    CydLgfx() {
        {
            auto cfg = bus_.config();
            cfg.spi_host = SPI2_HOST;
            cfg.spi_mode = 0;
            cfg.freq_write = 40000000;
            cfg.freq_read = 16000000;
            cfg.spi_3wire = false;
            cfg.use_lock = true;
            cfg.dma_channel = SPI_DMA_CH_AUTO;
            cfg.pin_sclk = PIN_TFT_SCLK;
            cfg.pin_mosi = PIN_TFT_MOSI;
            cfg.pin_miso = PIN_TFT_MISO;
            cfg.pin_dc = PIN_TFT_DC;
            bus_.config(cfg);
            panel_.setBus(&bus_);
        }
        {
            auto cfg = panel_.config();
            cfg.pin_cs = PIN_TFT_CS;
            cfg.pin_rst = PIN_TFT_RST;
            cfg.pin_busy = -1;
            cfg.panel_width = 240;
            cfg.panel_height = 320;
            cfg.offset_x = 0;
            cfg.offset_y = 0;
            cfg.offset_rotation = 0;
            cfg.dummy_read_pixel = 8;
            cfg.dummy_read_bits = 1;
            cfg.readable = true;
            cfg.invert = false;
            cfg.rgb_order = false;
            cfg.dlen_16bit = false;
            cfg.bus_shared = false;
            panel_.config(cfg);
        }
        {
            auto cfg = light_.config();
            cfg.pin_bl = PIN_TFT_BL;
            cfg.invert = false;
            cfg.freq = 12000;
            cfg.pwm_channel = 7;
            light_.config(cfg);
            panel_.setLight(&light_);
        }
        {
            auto cfg = touch_.config();
            cfg.x_min = 240;
            cfg.x_max = 3800;
            cfg.y_min = 3700;
            cfg.y_max = 200;
            cfg.pin_int = PIN_TOUCH_IRQ;
            cfg.bus_shared = false;
            cfg.offset_rotation = 0;
            cfg.spi_host = SPI3_HOST;
            cfg.freq = 1000000;
            cfg.pin_sclk = PIN_TOUCH_SCLK;
            cfg.pin_mosi = PIN_TOUCH_MOSI;
            cfg.pin_miso = PIN_TOUCH_MISO;
            cfg.pin_cs = PIN_TOUCH_CS;
            touch_.config(cfg);
            panel_.setTouch(&touch_);
        }
        setPanel(&panel_);
    }

private:
    lgfx::Bus_SPI bus_;
    lgfx::Panel_ST7789 panel_;
    lgfx::Light_PWM light_;
    lgfx::Touch_XPT2046 touch_;
};

inline void setRgbLed(bool r, bool g, bool b) {
    // Active-LOW onboard RGB LED
    digitalWrite(PIN_LED_R, r ? LOW : HIGH);
    digitalWrite(PIN_LED_G, g ? LOW : HIGH);
    digitalWrite(PIN_LED_B, b ? LOW : HIGH);
}

inline void initGpio() {
    pinMode(PIN_BTN_BOOT, INPUT_PULLUP);
    pinMode(PIN_LED_R, OUTPUT);
    pinMode(PIN_LED_G, OUTPUT);
    pinMode(PIN_LED_B, OUTPUT);
    setRgbLed(false, false, false);
}

inline bool isBootButtonHigh() {
    return digitalRead(PIN_BTN_BOOT) == HIGH;
}

inline void updateMoodRgb(core::SwarmMood mood, bool questionActive,
                          uint32_t nowMs, bool identifyActive = false) {
    if (identifyActive) {
        const bool on = (((nowMs / 120u) % 2u) == 0u);
        setRgbLed(on, on, on); // bright white strobe
        return;
    }
    if (questionActive) {
        const bool pulse = ((nowMs % 900u) < 200u);
        setRgbLed(pulse, pulse, false); // amber pulse
        return;
    }
    switch (mood) {
        case core::SwarmMood::Thinking:
            setRgbLed(false, (nowMs % 1400u) < 300u, (nowMs % 1400u) < 300u);
            break;
        case core::SwarmMood::Coding:
            setRgbLed(false, (nowMs % 1600u) < 180u, false);
            break;
        case core::SwarmMood::NeedsInput: {
            const bool blink = ((nowMs % 700u) < 250u);
            setRgbLed(blink, blink, false);
            break;
        }
        case core::SwarmMood::Done:
            setRgbLed(false, true, false);
            break;
        case core::SwarmMood::Error:
            setRgbLed((nowMs % 500u) < 250u, false, false);
            break;
        case core::SwarmMood::Sleep:
            setRgbLed(false, false, (nowMs % 3000u) < 120u);
            break;
        case core::SwarmMood::Idle:
        default:
            setRgbLed(false, false, false);
            break;
    }
}

} // namespace cyd
