#pragma once

#include <U8g2lib.h>
#include <cstdio>
#include <cstring>

#include "BoardConfig.h"
#include "QuestionState.h"

namespace c3q {

inline void drawQuestionPrompt(U8G2& u8g2, const core::QuestionState& q, uint32_t nowMs) {
    // Top inverted header (y = 0..10): "? <prompt>" with gentle marquee if > 70px
    u8g2.setDrawColor(1);
    u8g2.drawBox(0, 0, board::OLED_WIDTH, 11);
    u8g2.setDrawColor(0);
    u8g2.setFont(u8g2_font_5x7_tf);
    char hdr[20];
    std::snprintf(hdr, sizeof(hdr), "? %s", q.prompt());
    const int hdrW = u8g2.getStrWidth(hdr);
    if (hdrW <= board::OLED_WIDTH - 2) {
        u8g2.drawStr((board::OLED_WIDTH - hdrW) / 2, 8, hdr);
    } else {
        const int overflow = hdrW - (board::OLED_WIDTH - 4);
        const uint32_t span = static_cast<uint32_t>(overflow + 16);
        const uint32_t step = (nowMs / 140u) % span;
        int offset = 0;
        if (step >= 8u) {
            offset = (step < static_cast<uint32_t>(overflow + 8)) ? static_cast<int>(step - 8u) : overflow;
        }
        u8g2.drawStr(2 - offset, 8, hdr);
    }

    // Middle (y = 13..31): centered inverted pill "> <selectedOption> <"
    u8g2.setDrawColor(1);
    const char* opt = q.selectedOption();
    char pill[22];
    std::snprintf(pill, sizeof(pill), "> %s <", opt);
    const bool compact = (std::strlen(opt) > 7u);
    u8g2.setFont(compact ? u8g2_font_5x7_tf : u8g2_font_6x10_tf);
    const int textW = u8g2.getStrWidth(pill);
    int pw = textW + 6;
    if (pw > board::OLED_WIDTH - 2) pw = board::OLED_WIDTH - 2;
    const int px = (board::OLED_WIDTH - pw) / 2;
    const int py = compact ? 16 : 14;
    const int ph = compact ? 12 : 15;
    u8g2.drawRBox(px, py, pw, ph, 2);
    u8g2.setDrawColor(0);
    const int tx = (board::OLED_WIDTH - textW) / 2;
    u8g2.drawStr(tx < 2 ? 2 : tx, compact ? 25 : 26, pill);
    u8g2.setDrawColor(1);

    // Bottom (y = 33..39): option dots + right-aligned countdown seconds
    const uint32_t rem = q.remainingSeconds(nowMs);
    char cd[12];
    std::snprintf(cd, sizeof(cd), "%lus", static_cast<unsigned long>(rem > 999u ? 999u : rem));
    u8g2.setFont(u8g2_font_4x6_tf);
    const int cdW = u8g2.getStrWidth(cd);
    u8g2.drawStr(board::OLED_WIDTH - cdW - 1, 39, cd);

    const uint8_t count = q.optionCount();
    const int availW = board::OLED_WIDTH - cdW - 4;
    const int spacing = 8;
    const int totalDotsW = (count > 0u) ? (static_cast<int>(count - 1u) * spacing) : 0;
    const int startX = (availW - totalDotsW) / 2;
    for (uint8_t i = 0; i < count; ++i) {
        const int cx = startX + static_cast<int>(i) * spacing;
        if (i == q.selectedIndex()) {
            u8g2.drawDisc(cx, 36, 2);
        } else {
            u8g2.drawCircle(cx, 36, 2);
        }
    }
}

inline void drawQuestionToast(U8G2& u8g2, const core::QuestionState& q) {
    u8g2.setDrawColor(1);
    u8g2.drawRBox(1, 2, board::OLED_WIDTH - 2, board::OLED_HEIGHT - 4, 3);
    u8g2.setDrawColor(0);
    if (q.wasLastToastCancelled()) {
        u8g2.setFont(u8g2_font_6x10_tf);
        const char* msg = "DISMISSED";
        u8g2.drawStr((board::OLED_WIDTH - u8g2.getStrWidth(msg)) / 2, 24, msg);
    } else {
        u8g2.setFont(u8g2_font_5x7_tf);
        const char* hdr = "OK SENT";
        u8g2.drawStr((board::OLED_WIDTH - u8g2.getStrWidth(hdr)) / 2, 14, hdr);
        u8g2.drawHLine(8, 17, board::OLED_WIDTH - 16);
        const char* txt = q.toastText();
        if (std::strncmp(txt, "SENT: ", 6) == 0) txt += 6;
        const bool compact = (std::strlen(txt) > 10u);
        u8g2.setFont(compact ? u8g2_font_5x7_tf : u8g2_font_6x10_tf);
        const int w = u8g2.getStrWidth(txt);
        u8g2.drawStr(w < board::OLED_WIDTH ? (board::OLED_WIDTH - w) / 2 : 3, 32, txt);
    }
    u8g2.setDrawColor(1);
}

} // namespace c3q
