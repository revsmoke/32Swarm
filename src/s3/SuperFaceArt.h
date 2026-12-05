#pragma once

#include <U8g2lib.h>
#include <cstdint>

#include "SwarmProtocol.h"

namespace s3art {

inline void drawMoodFace(U8G2& u8g2, core::SwarmMood mood, int ox, int oy, uint32_t nowMs) {
    // 58x36 animated face region anchored at (ox, oy)
    if (mood == core::SwarmMood::Idle) {
        const bool blink = (nowMs % 3500u) > 3350u;
        const int dx = (((nowMs / 1700u) % 4u) == 1u) ? -2 : ((((nowMs / 1700u) % 4u) == 3u) ? 2 : 0);
        if (blink) {
            u8g2.drawBox(ox + 8 + dx, oy + 16, 15, 2);
            u8g2.drawBox(ox + 34 + dx, oy + 16, 15, 2);
        } else {
            u8g2.drawRBox(ox + 8 + dx, oy + 6, 15, 19, 4);
            u8g2.drawRBox(ox + 34 + dx, oy + 6, 15, 19, 4);
            u8g2.setDrawColor(0);
            u8g2.drawBox(ox + 11 + dx, oy + 10, 3, 3);
            u8g2.drawBox(ox + 37 + dx, oy + 10, 3, 3);
            u8g2.setDrawColor(1);
        }
    } else if (mood == core::SwarmMood::Thinking) {
        const int dx = (((nowMs / 400u) % 4u) == 0u) ? -3 : ((((nowMs / 400u) % 4u) == 2u) ? 3 : 0);
        u8g2.drawRBox(ox + 8 + dx, oy + 5, 14, 15, 4);
        u8g2.drawRBox(ox + 34 + dx, oy + 8, 14, 11, 3);
        const uint32_t dot = (nowMs / 250u) % 3u;
        for (uint32_t i = 0; i < 3u; ++i) {
            u8g2.drawBox(ox + 16 + static_cast<int>(i) * 10, oy + ((i == dot) ? 27 : 30), 4, 4);
        }
    } else if (mood == core::SwarmMood::Coding) {
        u8g2.drawRBox(ox + 6, oy + 8, 18, 9, 2);
        u8g2.drawRBox(ox + 33, oy + 8, 18, 9, 2);
        const int shift = static_cast<int>((nowMs / 80u) % 24u);
        for (int i = 0; i < 4; ++i) {
            const int x = ox + 4 + ((i * 14 + shift) % 48);
            u8g2.drawBox(x, oy + 25 + (i % 2) * 5, 8, 2);
        }
    } else if (mood == core::SwarmMood::NeedsInput) {
        u8g2.drawRFrame(ox + 4, oy + 5, 18, 20, 4);
        u8g2.drawBox(ox + 10, oy + 12, 6, 6);
        u8g2.drawRFrame(ox + 35, oy + 5, 18, 20, 4);
        u8g2.drawBox(ox + 41, oy + 12, 6, 6);
        const int b = ((nowMs / 220u) % 2u == 0u) ? -2 : 1;
        u8g2.drawBox(ox + 27, oy + 7 + b, 3, 12);
        u8g2.drawBox(ox + 27, oy + 22 + b, 3, 3);
    } else if (mood == core::SwarmMood::Done) {
        for (int ex : {ox + 6, ox + 34}) {
            for (int t = 0; t < 3; ++t) {
                u8g2.drawLine(ex, oy + 20 + t, ex + 8, oy + 10 + t);
                u8g2.drawLine(ex + 8, oy + 10 + t, ex + 16, oy + 20 + t);
            }
        }
        const int r = ((nowMs / 300u) % 2u == 0u) ? 3 : 1;
        u8g2.drawHLine(ox + 29 - r, oy + 30, r * 2 + 1);
        u8g2.drawVLine(ox + 29, oy + 30 - r, r * 2 + 1);
    } else if (mood == core::SwarmMood::Error) {
        const int sh = ((nowMs / 70u) % 2u == 0u) ? -2 : 2;
        for (int ex : {ox + 8 + sh, ox + 35 + sh}) {
            for (int t = 0; t < 2; ++t) {
                u8g2.drawLine(ex + t, oy + 7, ex + 13 + t, oy + 23);
                u8g2.drawLine(ex + 13 + t, oy + 7, ex + t, oy + 23);
            }
        }
        u8g2.drawHLine(ox + 20 + sh, oy + 30, 16);
    } else {
        u8g2.drawBox(ox + 6, oy + 17, 15, 2);
        u8g2.drawBox(ox + 27, oy + 17, 15, 2);
        const int lift = static_cast<int>((nowMs / 350u) % 5u);
        u8g2.setFont(u8g2_font_6x10_tf);
        u8g2.drawStr(ox + 46, oy + 15 - lift, "Z");
    }
}

} // namespace s3art
