#pragma once

#include <U8g2lib.h>
#include <cstdio>
#include <cstring>

#include "HeltecBoard.h"
#include "QuestionState.h"

namespace s3q {

inline void drawSuperQuestion(U8G2& u8g2, const core::QuestionState& q, uint32_t nowMs) {
    // Top inverted header (y = 0..11): "? <prompt>" left + "<sec>s" right
    u8g2.setDrawColor(1);
    u8g2.drawBox(0, 0, heltec::OLED_WIDTH, 12);
    u8g2.setDrawColor(0);
    u8g2.setFont(u8g2_font_5x7_tf);

    const uint32_t rem = q.remainingSeconds(nowMs);
    char cd[12];
    std::snprintf(cd, sizeof(cd), "%lus", static_cast<unsigned long>(rem > 999u ? 999u : rem));
    const int cdW = u8g2.getStrWidth(cd);
    u8g2.drawStr(heltec::OLED_WIDTH - cdW - 2, 9, cd);

    char hdr[20];
    std::snprintf(hdr, sizeof(hdr), "? %s", q.prompt());
    u8g2.drawStr(2, 9, hdr);
    u8g2.setDrawColor(1);

    // Middle (y = 13..52): up to 4 selectable option rows (10px each)
    const uint8_t count = q.optionCount();
    for (uint8_t i = 0; i < count && i < core::MAX_QUESTION_OPTIONS; ++i) {
        const int rowY = 13 + static_cast<int>(i) * 10;
        const bool sel = (i == q.selectedIndex());
        if (sel) {
            u8g2.drawBox(0, rowY, heltec::OLED_WIDTH, 10);
            u8g2.setDrawColor(0);
        }
        char rowTxt[26];
        std::snprintf(rowTxt, sizeof(rowTxt), "%s%u. %s",
                      sel ? "> " : "  ",
                      static_cast<unsigned>((i + 1u) & 0xFu),
                      q.optionAt(i));
        u8g2.setFont(std::strlen(rowTxt) > 20u ? u8g2_font_5x7_tf : u8g2_font_6x10_tf);
        u8g2.drawStr(2, rowY + 8, rowTxt);
        u8g2.setDrawColor(1);
    }

    // Bottom hint bar (y = 53..63)
    u8g2.drawHLine(0, 53, heltec::OLED_WIDTH);
    u8g2.setFont(u8g2_font_5x7_tf);
    const char* hint = "1x:Pick Hold:OK 2x:X";
    u8g2.drawStr((heltec::OLED_WIDTH - u8g2.getStrWidth(hint)) / 2, 62, hint);
}

inline void drawSuperQuestionToast(U8G2& u8g2, const core::QuestionState& q) {
    u8g2.setDrawColor(1);
    u8g2.drawRBox(10, 12, heltec::OLED_WIDTH - 20, 40, 4);
    u8g2.setDrawColor(0);
    if (q.wasLastToastCancelled()) {
        u8g2.setFont(u8g2_font_6x10_tf);
        const char* msg = "DISMISSED";
        u8g2.drawStr((heltec::OLED_WIDTH - u8g2.getStrWidth(msg)) / 2, 35, msg);
    } else {
        u8g2.setFont(u8g2_font_5x7_tf);
        const char* hdr = "ANSWER SENT";
        u8g2.drawStr((heltec::OLED_WIDTH - u8g2.getStrWidth(hdr)) / 2, 24, hdr);
        u8g2.drawHLine(20, 27, heltec::OLED_WIDTH - 40);
        const char* txt = q.toastText();
        if (std::strncmp(txt, "SENT: ", 6) == 0) txt += 6;
        u8g2.setFont(std::strlen(txt) > 15u ? u8g2_font_5x7_tf : u8g2_font_6x10_tf);
        const int w = u8g2.getStrWidth(txt);
        u8g2.drawStr((heltec::OLED_WIDTH - w) / 2, 43, txt);
    }
    u8g2.setDrawColor(1);
}

} // namespace s3q
