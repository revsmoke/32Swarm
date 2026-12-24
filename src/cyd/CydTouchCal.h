#pragma once

#include <Arduino.h>
#include <Preferences.h>
#include <cstdint>

#include "A2uiMicro.h"
#include "CydAudio.h"
#include "CydBoard.h"
#include "CydFaceArt.h"

namespace cydcal {

constexpr const char* TOUCH_NVS_NS = "swarm_touch";
constexpr const char* TOUCH_NVS_KEY = "cal";

inline bool loadTouchCalibration(cyd::CydLgfx& tft) {
    Preferences prefs;
    if (!prefs.begin(TOUCH_NVS_NS, true)) return false;
    uint16_t cal[8] = {0};
    const size_t got = prefs.getBytes(TOUCH_NVS_KEY, cal, sizeof(cal));
    prefs.end();
    if (got != sizeof(cal)) return false;

    bool nonZero = false;
    for (uint16_t v : cal) {
        if (v != 0u) { nonZero = true; break; }
    }
    if (!nonZero) return false;

    tft.setTouchCalibrate(cal);
    Serial.println("# CYD touch calibration loaded from NVS");
    return true;
}

inline void runAndSaveTouchCalibration(cyd::CydLgfx& tft, CydAudio& audio) {
    tft.fillScreen(cydface::COL_BG);
    tft.setTextSize(2);
    tft.setTextColor(cydface::COL_CYAN, cydface::COL_BG);
    tft.drawCenterString("TOUCH CALIBRATION", core::CYD_SCREEN_W / 2, 76);
    tft.setTextSize(1);
    tft.setTextColor(cydface::COL_WHITE, cydface::COL_BG);
    tft.drawCenterString("Tap each glowing corner crosshair", core::CYD_SCREEN_W / 2, 114);
    tft.setTextColor(cydface::COL_MUTED, cydface::COL_BG);
    tft.drawCenterString("4 corners -> saved to NVS", core::CYD_SCREEN_W / 2, 134);

    uint16_t cal[8] = {0};
    tft.calibrateTouch(cal, cydface::COL_CYAN, cydface::COL_BG, 18);

    Preferences prefs;
    if (prefs.begin(TOUCH_NVS_NS, false)) {
        prefs.putBytes(TOUCH_NVS_KEY, cal, sizeof(cal));
        prefs.end();
    }
    Serial.println("# CYD touch calibrated & saved to NVS");
    audio.playChimeByName("done");
}

} // namespace cydcal
