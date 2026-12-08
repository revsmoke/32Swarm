#pragma once

#include <U8g2lib.h>
#include <cstdint>
#include <cstring>

#include "HeltecBoard.h"
#include "SwarmProtocol.h"

namespace s3art {

inline void drawMicroMsgPopup(U8G2& u8g2, const char* title, const char* text) {
    u8g2.setDrawColor(1);
    u8g2.drawFrame(0, 0, heltec::OLED_WIDTH, heltec::OLED_HEIGHT);
    u8g2.drawFrame(1, 1, heltec::OLED_WIDTH - 2, heltec::OLED_HEIGHT - 2);
    u8g2.drawBox(2, 2, heltec::OLED_WIDTH - 4, 13);

    u8g2.setDrawColor(0);
    u8g2.setFont(u8g2_font_6x10_tf);
    char hdr[18];
    const char* rawTitle = (title && title[0]) ? title : "MSG";
    const size_t tlen = std::strlen(rawTitle);
    const size_t tcopy = (tlen < 16) ? tlen : 16;
    std::memcpy(hdr, rawTitle, tcopy);
    hdr[tcopy] = '\0';
    u8g2.drawStr((heltec::OLED_WIDTH - u8g2.getStrWidth(hdr)) / 2, 12, hdr);
    u8g2.setDrawColor(1);

    const char* txt = text ? text : "";
    const size_t len = std::strlen(txt);
    char line1[22] = "", line2[22] = "";
    constexpr size_t kLineMax = 19;
    if (len <= kLineMax) {
        std::memcpy(line1, txt, len);
        line1[len] = '\0';
    } else {
        size_t split = kLineMax;
        for (size_t i = kLineMax; i >= 8; --i) {
            if (txt[i] == ' ') { split = i; break; }
        }
        std::memcpy(line1, txt, split);
        line1[split] = '\0';
        const char* rest = txt + split;
        while (*rest == ' ') ++rest;
        const size_t rlen = std::strlen(rest);
        const size_t rcopy = (rlen < kLineMax) ? rlen : kLineMax;
        std::memcpy(line2, rest, rcopy);
        line2[rcopy] = '\0';
    }
    u8g2.drawStr(6, line2[0] ? 31 : 38, line1);
    if (line2[0] != '\0') u8g2.drawStr(6, 45, line2);

    u8g2.setFont(u8g2_font_5x7_tf);
    const char* hint = "PRG: dismiss";
    u8g2.drawStr((heltec::OLED_WIDTH - u8g2.getStrWidth(hint)) / 2, 59, hint);
}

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
