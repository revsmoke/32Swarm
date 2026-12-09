#include "FaceRenderer.h"

#include <cstdio>
#include <cstring>

#include "BoardConfig.h"
#include "QuestionOledC3.h"

namespace {

void truncateStr(const char* src, char* dst, size_t dstSize, size_t maxChars) {
    if (!dst || dstSize == 0) return;
    if (!src) { dst[0] = '\0'; return; }
    const size_t limit = (maxChars < dstSize - 1) ? maxChars : (dstSize - 1);
    const size_t len = std::strlen(src);
    if (len <= limit) { std::memcpy(dst, src, len); dst[len] = '\0'; return; }
    if (limit <= 2)   { std::memcpy(dst, src, limit); dst[limit] = '\0'; return; }
    std::memcpy(dst, src, limit - 2);
    dst[limit - 2] = '.';
    dst[limit - 1] = '.';
    dst[limit] = '\0';
}

} // namespace

FaceRenderer::FaceRenderer()
    : u8g2_(U8G2_R0, U8X8_PIN_NONE, board::OLED_SCL, board::OLED_SDA) {}

bool FaceRenderer::begin() {
    u8g2_.setI2CAddress(static_cast<uint8_t>(board::OLED_ADDR << 1));
    ready_ = u8g2_.begin();
    if (ready_) {
        u8g2_.setContrast(255);
        u8g2_.setFontMode(1);
        u8g2_.setDrawColor(1);
    }
    return ready_;
}

void FaceRenderer::render(const core::SwarmNodeState& state,
                          const core::QuestionState& question,
                          uint32_t nowMs, uint32_t syncAnimMs) {
    if (!ready_) return;
    u8g2_.clearBuffer();
    u8g2_.setDrawColor(1);
    if (state.isIdentifyActive(nowMs)) {
        drawIdentifyOverlay(state);
    } else if (question.isActive(nowMs)) {
        c3q::drawQuestionPrompt(u8g2_, question, nowMs);
    } else if (question.isToastActive(nowMs)) {
        c3q::drawQuestionToast(u8g2_, question);
    } else if (state.isMicroMessageActive(nowMs)) {
        drawMicroMessageOverlay(state);
    } else if (state.isShowingLabel()) {
        drawLabelView(state);
    } else {
        drawFaceView(state, nowMs, syncAnimMs);
    }
    u8g2_.sendBuffer();
}

void FaceRenderer::drawMicroMessageOverlay(const core::SwarmNodeState& state) {
    u8g2_.drawFrame(0, 0, board::OLED_WIDTH, board::OLED_HEIGHT);
    u8g2_.drawBox(1, 1, board::OLED_WIDTH - 2, 9);
    u8g2_.setDrawColor(0);
    u8g2_.setFont(u8g2_font_5x7_tf);
    char hdr[16];
    truncateStr(state.microMsgTitle(), hdr, sizeof(hdr), 13);
    u8g2_.drawStr((board::OLED_WIDTH - u8g2_.getStrWidth(hdr)) / 2, 8, hdr[0] ? hdr : "MSG");
    u8g2_.setDrawColor(1);

    // Clean 2-line wrap (max 12 chars/line inside 72px width)
    const char* txt = state.microMsgText();
    const size_t len = std::strlen(txt);
    char line1[16] = "", line2[16] = "";
    constexpr size_t kLineMax = 12;
    if (len <= kLineMax) {
        std::memcpy(line1, txt, len);
        line1[len] = '\0';
    } else {
        size_t split = kLineMax;
        for (size_t i = kLineMax; i >= 5; --i) {
            if (txt[i] == ' ') { split = i; break; }
        }
        std::memcpy(line1, txt, split);
        line1[split] = '\0';
        const char* rest = txt + split;
        while (*rest == ' ') ++rest;
        truncateStr(rest, line2, sizeof(line2), kLineMax);
    }
    u8g2_.drawStr(4, line2[0] ? 21 : 26, line1);
    if (line2[0] != '\0') {
        u8g2_.drawStr(4, 33, line2);
    }
}

void FaceRenderer::drawIdentifyOverlay(const core::SwarmNodeState& state) {
    u8g2_.drawBox(0, 0, board::OLED_WIDTH, board::OLED_HEIGHT);
    u8g2_.setDrawColor(0);

    char slotBuf[8];
    if (state.slot() > 0) {
        std::snprintf(slotBuf, sizeof(slotBuf), "#%u", static_cast<unsigned>(state.slot()));
    } else {
        std::snprintf(slotBuf, sizeof(slotBuf), "ID");
    }
    u8g2_.setFont(u8g2_font_10x20_tf);
    u8g2_.drawStr((board::OLED_WIDTH - u8g2_.getStrWidth(slotBuf)) / 2, 20, slotBuf);

    char macShort[5];
    core::macToShortHex(state.selfMac(), macShort, sizeof(macShort));
    u8g2_.setFont(u8g2_font_6x10_tf);
    u8g2_.drawStr((board::OLED_WIDTH - u8g2_.getStrWidth(macShort)) / 2, 35, macShort);
    u8g2_.setDrawColor(1);
}

void FaceRenderer::drawLabelView(const core::SwarmNodeState& state) {
    u8g2_.setFont(u8g2_font_5x7_tf);
    char left[12];
    if (state.slot() > 0) {
        std::snprintf(left, sizeof(left), "%s #%u",
                      state.isConductor() ? "CND" : "SAT", static_cast<unsigned>(state.slot()));
    } else {
        std::snprintf(left, sizeof(left), "%s", state.isConductor() ? "CND" : "SAT");
    }
    u8g2_.drawStr(1, 7, left);

    char right[8];
    if (state.isConductor()) {
        std::snprintf(right, sizeof(right), "USB");
    } else if (state.lastConductorRssi() != 0) {
        std::snprintf(right, sizeof(right), "%ddB", static_cast<int>(state.lastConductorRssi()));
    } else {
        core::macToShortHex(state.selfMac(), right, sizeof(right));
    }
    u8g2_.drawStr(board::OLED_WIDTH - u8g2_.getStrWidth(right) - 1, 7, right);
    u8g2_.drawHLine(0, 9, board::OLED_WIDTH);

    char labelBuf[16];
    truncateStr(state.label(), labelBuf, sizeof(labelBuf), 11);
    u8g2_.setFont(u8g2_font_6x10_tf);
    u8g2_.drawStr(1, 21, labelBuf[0] ? labelBuf : "Agent");

    char subBuf[20];
    truncateStr(state.subtext(), subBuf, sizeof(subBuf), 14);
    u8g2_.setFont(u8g2_font_5x7_tf);
    u8g2_.drawStr(1, 31, subBuf);

    u8g2_.setFont(u8g2_font_4x6_tf);
    u8g2_.drawStr(1, 39, core::moodToString(state.mood()));
    if (state.isSleeping()) u8g2_.drawStr(52, 39, "DND");
}

void FaceRenderer::drawFaceView(const core::SwarmNodeState& state, uint32_t nowMs, uint32_t syncAnimMs) {
    if (state.slot() > 0) {
        char slotCh[4];
        std::snprintf(slotCh, sizeof(slotCh), "%u", static_cast<unsigned>(state.slot()));
        u8g2_.setFont(u8g2_font_4x6_tf);
        u8g2_.drawStr(1, 6, slotCh);
    } else {
        u8g2_.drawPixel(1, 1);
    }

    switch (state.mood()) {
        case core::SwarmMood::Idle:       drawIdleFace(syncAnimMs); break;
        case core::SwarmMood::Thinking:   drawThinkingFace(nowMs); break;
        case core::SwarmMood::Coding:     drawCodingFace(nowMs); break;
        case core::SwarmMood::NeedsInput: drawNeedsInputFace(nowMs); break;
        case core::SwarmMood::Done:       drawDoneFace(nowMs); break;
        case core::SwarmMood::Error:      drawErrorFace(nowMs); break;
        case core::SwarmMood::Sleep:      drawSleepFace(nowMs); break;
        default:                          drawIdleFace(syncAnimMs); break;
    }
}

void FaceRenderer::drawIdleFace(uint32_t syncAnimMs) {
    const bool blink = (syncAnimMs % 3500u) > 3350u;
    const uint32_t glanceSlot = (syncAnimMs / 1750u) % 6u;
    const int dx = (glanceSlot == 1u) ? -3 : ((glanceSlot == 4u) ? 3 : 0);
    const int lx = 15 + dx;
    const int rx = 42 + dx;

    if (blink) {
        u8g2_.drawBox(lx, 18, 15, 2);
        u8g2_.drawBox(rx, 18, 15, 2);
        return;
    }
    u8g2_.drawRBox(lx, 10, 15, 18, 4);
    u8g2_.drawRBox(rx, 10, 15, 18, 4);
    u8g2_.setDrawColor(0);
    u8g2_.drawBox(lx + 3, 13, 2, 2);
    u8g2_.drawBox(rx + 3, 13, 2, 2);
    u8g2_.setDrawColor(1);
}

void FaceRenderer::drawThinkingFace(uint32_t nowMs) {
    const uint32_t phase = (nowMs / 450u) % 4u;
    const int dx = (phase == 0u) ? -3 : ((phase == 2u) ? 3 : 0);
    const int dy = (phase == 1u) ? -2 : 0;
    u8g2_.drawRBox(15 + dx, 8 + dy, 14, 15, 4);
    u8g2_.drawRBox(43 + dx, 10 + dy, 14, 11, 3);

    const uint32_t activeDot = (nowMs / 250u) % 3u;
    for (uint32_t i = 0; i < 3u; ++i) {
        u8g2_.drawBox(25 + static_cast<int>(i) * 10, (i == activeDot) ? 31 : 34, 4, 4);
    }
}

void FaceRenderer::drawCodingFace(uint32_t nowMs) {
    u8g2_.drawRBox(13, 11, 17, 9, 2);
    u8g2_.drawRBox(42, 11, 17, 9, 2);
    u8g2_.setDrawColor(0);
    u8g2_.drawHLine(13, 11, 17);
    u8g2_.drawHLine(42, 11, 17);
    u8g2_.setDrawColor(1);

    const int shift = static_cast<int>((nowMs / 75u) % 72u);
    static const uint8_t segLen[6] = {9, 5, 12, 4, 8, 6};
    for (int row = 0; row < 2; ++row) {
        const int y = 29 + row * 5;
        int cursor = -shift + row * 19;
        for (int i = 0; i < 10; ++i) {
            const int len = segLen[(i + row * 2) % 6];
            if (cursor + len > 2 && cursor < 70) {
                const int x0 = (cursor < 2) ? 2 : cursor;
                const int x1 = (cursor + len > 70) ? 70 : (cursor + len);
                u8g2_.drawBox(x0, y, x1 - x0, 2);
            }
            cursor += len + 5;
        }
    }
}

void FaceRenderer::drawNeedsInputFace(uint32_t nowMs) {
    u8g2_.drawRFrame(10, 9, 18, 20, 4);
    u8g2_.drawBox(16, 16, 6, 6);
    u8g2_.drawRFrame(44, 9, 18, 20, 4);
    u8g2_.drawBox(50, 16, 6, 6);

    const int bounce = ((nowMs / 220u) % 2u == 0u) ? -2 : 1;
    u8g2_.drawBox(35, 11 + bounce, 3, 11);
    u8g2_.drawBox(35, 25 + bounce, 3, 3);
}

void FaceRenderer::drawDoneFace(uint32_t nowMs) {
    for (int ex : {13, 43}) {
        for (int t = 0; t < 3; ++t) {
            u8g2_.drawLine(ex, 22 + t, ex + 8, 12 + t);
            u8g2_.drawLine(ex + 8, 12 + t, ex + 16, 22 + t);
        }
    }
    const bool phase = ((nowMs / 300u) % 2u) == 0u;
    drawSparkle(7, 10, phase ? 3 : 1);
    drawSparkle(65, 11, phase ? 1 : 3);
    drawSparkle(36, 33, phase ? 3 : 2);
}

void FaceRenderer::drawErrorFace(uint32_t nowMs) {
    const int shake = ((nowMs / 70u) % 2u == 0u) ? -2 : 2;
    for (int ex : {14 + shake, 44 + shake}) {
        for (int t = 0; t < 2; ++t) {
            u8g2_.drawLine(ex + t, 10, ex + 13 + t, 26);
            u8g2_.drawLine(ex + 13 + t, 10, ex + t, 26);
        }
    }
    u8g2_.drawHLine(28 + shake, 33, 16);
}

void FaceRenderer::drawSleepFace(uint32_t nowMs) {
    u8g2_.drawBox(11, 20, 15, 2);
    u8g2_.drawBox(35, 20, 15, 2);
    const int lift = static_cast<int>((nowMs / 350u) % 6u);
    u8g2_.setFont(u8g2_font_5x7_tf);
    u8g2_.drawStr(54, 19 - lift, "z");
    u8g2_.setFont(u8g2_font_6x10_tf);
    u8g2_.drawStr(61, 13 - (lift / 2), "Z");
}

void FaceRenderer::drawSparkle(int cx, int cy, int r) {
    u8g2_.drawHLine(cx - r, cy, r * 2 + 1);
    u8g2_.drawVLine(cx, cy - r, r * 2 + 1);
}
