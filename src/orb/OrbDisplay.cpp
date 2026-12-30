#include "OrbDisplay.h"

#include <Arduino.h>
#include <cmath>
#include <cstring>

#include "OrbBoard.h"
#include "OrbGeometry.h"

bool OrbDisplay::begin() {
    bus_ = new Arduino_ESP32QSPI(
        orb::PIN_DISP_CS, orb::PIN_DISP_SCK,
        orb::PIN_DISP_D0, orb::PIN_DISP_D1, orb::PIN_DISP_D2, orb::PIN_DISP_D3);
    gfx_ = new Arduino_CO5300(
        bus_, orb::PIN_DISP_RST, 0 /*rotation*/,
        core::ORB_SCREEN_SIZE, core::ORB_SCREEN_SIZE,
        6 /*col_offset1*/, 0 /*row_offset1*/, 0, 0);
    canvas_ = new Arduino_Canvas(core::ORB_SCREEN_SIZE, core::ORB_SCREEN_SIZE, gfx_);

    if (!canvas_->begin()) {
        Serial.println("# ORB ERROR: Arduino_Canvas PSRAM alloc/begin failed!");
        displayReady_ = false;
        return false;
    }

    displayReady_ = true;
    displayOn_ = true;
    setBrightness(85);
    canvas_->fillScreen(0x0000);
    canvas_->flush();
    return true;
}

void OrbDisplay::flush() {
    if (!displayReady_ || !displayOn_ || !canvas_) return;
    canvas_->flush();
}

void OrbDisplay::setBrightness(uint8_t pct) {
    if (pct > 100u) pct = 100u;
    brightnessPct_ = pct;
    if (!displayReady_ || !gfx_) return;
    const uint8_t raw = static_cast<uint8_t>((static_cast<uint16_t>(pct) * 255u) / 100u);
    gfx_->setBrightness(raw);
}

void OrbDisplay::setDisplayOn(bool on) {
    if (!displayReady_ || !gfx_ || displayOn_ == on) return;
    displayOn_ = on;
    if (on) {
        gfx_->displayOn();
        setBrightness(brightnessPct_);
    } else {
        gfx_->setBrightness(0);
        gfx_->displayOff();
    }
}

void OrbDisplay::drawThickArc(int16_t cx, int16_t cy, int16_t outerR, int16_t innerR,
                              float startDeg, float endDeg, uint16_t color) {
    if (!displayReady_ || !canvas_) return;
    if (endDeg <= startDeg || outerR <= innerR) return;
    canvas_->fillArc(cx, cy, outerR, innerR, startDeg, endDeg, color);
}

void OrbDisplay::drawCenteredText(const char* text, int16_t cx, int16_t y,
                                  uint8_t textSize, uint16_t fg, uint16_t bg) {
    if (!displayReady_ || !canvas_ || !text || text[0] == '\0') return;
    const int16_t len = static_cast<int16_t>(std::strlen(text));
    const int16_t charW = static_cast<int16_t>(6 * textSize);
    const int16_t x = static_cast<int16_t>(cx - (len * charW) / 2);
    canvas_->setTextSize(textSize);
    canvas_->setTextColor(fg, bg);
    canvas_->setCursor(x, y);
    canvas_->print(text);
}
