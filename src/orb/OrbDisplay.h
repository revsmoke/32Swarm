#pragma once

#include <Arduino_GFX_Library.h>
#include <cstdint>

class OrbDisplay {
public:
    bool begin();
    bool isReady() const { return displayReady_; }

    Arduino_Canvas* canvas() { return canvas_; }
    void flush();

    void setBrightness(uint8_t pct);
    uint8_t brightness() const { return brightnessPct_; }
    void setDisplayOn(bool on);
    bool isDisplayOn() const { return displayOn_; }

    static uint16_t rgb565(uint32_t rgb888) {
        const uint8_t r = static_cast<uint8_t>((rgb888 >> 16) & 0xFFu);
        const uint8_t g = static_cast<uint8_t>((rgb888 >> 8) & 0xFFu);
        const uint8_t b = static_cast<uint8_t>(rgb888 & 0xFFu);
        return static_cast<uint16_t>(((r & 0xF8u) << 8) | ((g & 0xFCu) << 3) | (b >> 3));
    }

    void drawThickArc(int16_t cx, int16_t cy, int16_t outerR, int16_t innerR,
                      float startDeg, float endDeg, uint16_t color);

    void drawCenteredText(const char* text, int16_t cx, int16_t y,
                          uint8_t textSize, uint16_t fg, uint16_t bg);

private:
    Arduino_DataBus* bus_ = nullptr;
    Arduino_CO5300* gfx_ = nullptr;
    Arduino_Canvas* canvas_ = nullptr;
    bool displayReady_ = false;
    bool displayOn_ = true;
    uint8_t brightnessPct_ = 85;
};
