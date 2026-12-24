#include "SuperOledRenderer.h"

#include <cstdio>
#include <cstring>

#include "HeltecBoard.h"
#include "SuperFaceArt.h"
#include "SuperQuestionArt.h"

namespace {

const char* shortMoodTag(core::SwarmMood mood) {
    switch (mood) {
        case core::SwarmMood::Idle:       return "IDLE";
        case core::SwarmMood::Thinking:   return "THNK";
        case core::SwarmMood::Coding:     return "CODE";
        case core::SwarmMood::NeedsInput: return "!INP";
        case core::SwarmMood::Done:       return "DONE";
        case core::SwarmMood::Error:      return "XERR";
        case core::SwarmMood::Sleep:      return "SLEP";
        default:                          return "IDLE";
    }
}

void clipStr(const char* src, char* dst, size_t dstSize, size_t maxChars) {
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

SuperOledRenderer::SuperOledRenderer()
    : u8g2_(U8G2_R0, heltec::OLED_RST, heltec::OLED_SCL, heltec::OLED_SDA) {}

bool SuperOledRenderer::begin() {
    u8g2_.setI2CAddress(static_cast<uint8_t>(heltec::OLED_ADDR << 1));
    ready_ = u8g2_.begin();
    if (ready_) {
        u8g2_.setContrast(255);
        u8g2_.setFontMode(1);
        u8g2_.setDrawColor(1);
    }
    return ready_;
}

void SuperOledRenderer::render(const core::SuperSessionTable& sessions,
                               const SuperRenderStatus& st,
                               uint32_t nowMs) {
    if (!ready_) return;
    u8g2_.clearBuffer();
    u8g2_.setDrawColor(1);

    if (st.identifyActive) {
        drawIdentifyOverlay(st, nowMs);
    } else if (st.question && st.question->isActive(nowMs)) {
        s3q::drawSuperQuestion(u8g2_, *st.question, nowMs);
    } else if (st.question && st.question->isToastActive(nowMs)) {
        s3q::drawSuperQuestionToast(u8g2_, *st.question);
    } else if (st.microMsgActive) {
        drawMicroMessageOverlay(st);
    } else if (st.isConductor) {
        drawConductorDashboard(sessions, st, nowMs);
    } else {
        drawSatelliteDeck(sessions, st, nowMs);
    }

    u8g2_.sendBuffer();
}

void SuperOledRenderer::drawMicroMessageOverlay(const SuperRenderStatus& st) {
    s3art::drawMicroMsgPopup(u8g2_, st.microMsgTitle, st.microMsgText);
}

void SuperOledRenderer::drawIdentifyOverlay(const SuperRenderStatus& st, uint32_t nowMs) {
    // High-contrast deep black background (~20% lit pixels) for maximum SSD1306 brightness
    u8g2_.setDrawColor(1);
    const int thickness = (((nowMs / 250u) % 2u) == 0u) ? 4 : 2;
    for (int i = 0; i < thickness; ++i) {
        u8g2_.drawFrame(i, i, heltec::OLED_WIDTH - i * 2, heltec::OLED_HEIGHT - i * 2);
    }

    const char* roleTitle = st.isConductor ? "SUPER-CND" : "SUPER-SAT";
    u8g2_.setFont(u8g2_font_6x10_tf);
    u8g2_.drawStr((heltec::OLED_WIDTH - u8g2_.getStrWidth(roleTitle)) / 2, 15, roleTitle);

    char macShort[5] = "----";
    if (st.selfMac) {
        core::macToShortHex(st.selfMac, macShort, sizeof(macShort));
    }
    u8g2_.setFont(u8g2_font_logisoso24_tr);
    u8g2_.drawStr((heltec::OLED_WIDTH - u8g2_.getStrWidth(macShort)) / 2, 44, macShort);

    u8g2_.setFont(u8g2_font_6x10_tf);
    const char* footer = "<< IDENTIFY >>";
    u8g2_.drawStr((heltec::OLED_WIDTH - u8g2_.getStrWidth(footer)) / 2, 57, footer);
}

void SuperOledRenderer::drawConductorDashboard(const core::SuperSessionTable& sessions,
                                               const SuperRenderStatus& st,
                                               uint32_t nowMs) {
    char buf[32];
    u8g2_.setFont(u8g2_font_5x7_tf);
    u8g2_.drawStr(0, 8, st.usbActive ? "CND USB" : (st.wifiActive ? "CND WFI" : "CND"));
    std::snprintf(buf, sizeof(buf), "C3:%u L:%lu/%lu",
                  static_cast<unsigned>(st.c3PeerCount),
                  static_cast<unsigned long>(st.loraTx % 100u),
                  static_cast<unsigned long>(st.loraRx % 100u));
    u8g2_.drawStr(heltec::OLED_WIDTH - u8g2_.getStrWidth(buf), 8, buf);
    u8g2_.drawHLine(0, 10, heltec::OLED_WIDTH);

    const auto page = core::computeSessionPage(sessions.count(), 4, nowMs, 3500u);
    if (sessions.count() > 0) {
        drawSessionRows(sessions, 20, 4, nowMs);
    } else {
        drawFace(core::SwarmMood::Idle, 4, 14, nowMs);
        u8g2_.setFont(u8g2_font_6x10_tf);
        u8g2_.drawStr(66, 28, "SWARM HUB");
        u8g2_.setFont(u8g2_font_5x7_tf);
        u8g2_.drawStr(66, 40, st.loraReady ? "915+NOW ON" : "ESP-NOW ON");
    }

    u8g2_.drawHLine(0, 53, heltec::OLED_WIDTH);
    u8g2_.setFont(u8g2_font_5x7_tf);
    const size_t maxTickerChars = (page.pageCount > 1u) ? 21u : 25u;
    if (st.ticker && st.ticker[0] != '\0') {
        clipStr(st.ticker, buf, sizeof(buf), maxTickerChars);
        u8g2_.drawStr(0, 62, buf);
    } else if (st.hasLoraLink) {
        char linkBuf[32];
        std::snprintf(linkBuf, sizeof(linkBuf), "SAT %ddBm SNR %.1f", st.lastLoraRssi, static_cast<double>(st.lastLoraSnr));
        clipStr(linkBuf, buf, sizeof(buf), maxTickerChars);
        u8g2_.drawStr(0, 62, buf);
    } else if (st.hasEspNowLink) {
        char linkBuf[32];
        std::snprintf(linkBuf, sizeof(linkBuf), "SAT NOW %ddBm", st.lastEspNowRssi);
        clipStr(linkBuf, buf, sizeof(buf), maxTickerChars);
        u8g2_.drawStr(0, 62, buf);
    } else {
        clipStr(st.loraReady ? "915+NOW Listening..." : "ESP-NOW Listening...", buf, sizeof(buf), maxTickerChars);
        u8g2_.drawStr(0, 62, buf);
    }
    if (page.pageCount > 1u) {
        char pg[12];
        std::snprintf(pg, sizeof(pg), "%u/%u",
                      static_cast<unsigned>((page.pageIndex + 1u) & 0xFu),
                      static_cast<unsigned>(page.pageCount & 0xFu));
        u8g2_.drawStr(heltec::OLED_WIDTH - u8g2_.getStrWidth(pg), 62, pg);
    }
}

void SuperOledRenderer::drawSatTopBar(const core::SuperSessionTable& sessions,
                                      const SuperRenderStatus& st,
                                      uint32_t nowMs) {
    u8g2_.setFont(u8g2_font_5x7_tf);
    const size_t n = sessions.count();
    if (n == 0) {
        u8g2_.drawStr(0, 8, "SUPER-SAT");
    } else {
        const size_t pillStart = (sessions.uiMode() == core::SuperUiMode::Overview)
            ? core::computeSessionPage(n, 4, nowMs, 3500u).startIndex
            : ((sessions.selectedIndex() / 4u) * 4u);
        const size_t remaining = (pillStart < n) ? (n - pillStart) : 0u;
        const size_t shown = (remaining > 4u) ? 4u : remaining;
        for (size_t k = 0; k < shown; ++k) {
            const size_t idx = pillStart + k;
            const auto* e = sessions.entryAt(idx);
            const int x = static_cast<int>(k) * 13;
            const bool sel = (sessions.uiMode() != core::SuperUiMode::Overview) && (idx == sessions.selectedIndex());
            const bool alert = e && core::SuperSessionTable::isAlertMood(e->mood);
            if (sel) {
                u8g2_.drawBox(x, 0, 11, 9);
                u8g2_.setDrawColor(0);
            } else {
                u8g2_.drawFrame(x, 0, 11, 9);
            }
            char ch[4];
            if (alert && ((nowMs / 350u) % 2u == 0u)) {
                std::snprintf(ch, sizeof(ch), "!");
            } else {
                std::snprintf(ch, sizeof(ch), "%u", static_cast<unsigned>(idx + 1u));
            }
            u8g2_.drawStr(x + 3, 8, ch);
            u8g2_.setDrawColor(1);
        }
        if (pillStart == 0u && n > 4u) {
            char plus[12];
            std::snprintf(plus, sizeof(plus), "+%u", static_cast<unsigned>((n - 4u) & 0xFFu));
            u8g2_.drawStr(53, 8, plus);
        } else if (pillStart > 0u) {
            char pg[12];
            std::snprintf(pg, sizeof(pg), "p%u", static_cast<unsigned>(((pillStart / 4u) + 1u) & 0xFu));
            u8g2_.drawStr(static_cast<int>(shown) * 13 + 1, 8, pg);
        }
    }

    char right[20];
    if (st.battPct <= 100) {
        if (st.hasLoraLink && st.hasEspNowLink) {
            std::snprintf(right, sizeof(right), "LE %d %u%%", st.lastEspNowRssi, static_cast<unsigned>(st.battPct));
        } else if (st.hasEspNowLink) {
            std::snprintf(right, sizeof(right), "EN %d %u%%", st.lastEspNowRssi, static_cast<unsigned>(st.battPct));
        } else if (st.hasLoraLink) {
            std::snprintf(right, sizeof(right), "%ddB %u%%", st.lastLoraRssi, static_cast<unsigned>(st.battPct));
        } else {
            std::snprintf(right, sizeof(right), "-- %u%%", static_cast<unsigned>(st.battPct));
        }
    } else {
        if (st.hasLoraLink && st.hasEspNowLink) {
            std::snprintf(right, sizeof(right), "L+E %ddB", st.lastEspNowRssi);
        } else if (st.hasEspNowLink) {
            std::snprintf(right, sizeof(right), "NOW %ddB", st.lastEspNowRssi);
        } else if (st.hasLoraLink) {
            std::snprintf(right, sizeof(right), "%ddB USB", st.lastLoraRssi);
        } else {
            std::snprintf(right, sizeof(right), "915+NOW");
        }
    }
    u8g2_.drawStr(heltec::OLED_WIDTH - u8g2_.getStrWidth(right), 8, right);
    u8g2_.drawHLine(0, 10, heltec::OLED_WIDTH);
}

void SuperOledRenderer::drawSatelliteDeck(const core::SuperSessionTable& sessions,
                                          const SuperRenderStatus& st,
                                          uint32_t nowMs) {
    drawSatTopBar(sessions, st, nowMs);

    if (sessions.uiMode() == core::SuperUiMode::Overview) {
        drawSessionRows(sessions, 20, 4, nowMs);
    } else {
        const auto* sel = sessions.selectedSession();
        if (!sel) {
            drawFace(core::SwarmMood::Idle, 2, 14, nowMs);
            u8g2_.setFont(u8g2_font_6x10_tf);
            u8g2_.drawStr(64, 26, "POCKET");
            u8g2_.setFont(u8g2_font_5x7_tf);
            u8g2_.drawStr(64, 38, st.loraReady ? "915+NOW RX" : "ESP-NOW RX");
            u8g2_.drawStr(64, 49, "Waiting...");
        } else {
            drawFace(sel->mood, 2, 14, nowMs);
            char lbl[14];
            clipStr(sel->label, lbl, sizeof(lbl), 10);
            u8g2_.setFont(u8g2_font_6x10_tf);
            u8g2_.drawStr(64, 24, lbl);

            char sub[16];
            clipStr(sel->subtext, sub, sizeof(sub), 12);
            u8g2_.setFont(u8g2_font_5x7_tf);
            u8g2_.drawStr(64, 36, sub);

            char meta[16];
            if (sel->slot > 0) std::snprintf(meta, sizeof(meta), "%s #%u", shortMoodTag(sel->mood), static_cast<unsigned>(sel->slot));
            else std::snprintf(meta, sizeof(meta), "%s VRT", shortMoodTag(sel->mood));
            u8g2_.drawStr(64, 48, meta);
        }
    }

    u8g2_.drawHLine(0, 53, heltec::OLED_WIDTH);
    u8g2_.setFont(u8g2_font_5x7_tf);
    if (st.toast && st.toast[0] != '\0') {
        u8g2_.drawBox(0, 54, heltec::OLED_WIDTH, 10);
        u8g2_.setDrawColor(0);
        u8g2_.drawStr((heltec::OLED_WIDTH - u8g2_.getStrWidth(st.toast)) / 2, 62, st.toast);
        u8g2_.setDrawColor(1);
    } else if (sessions.count() == 0) {
        u8g2_.drawStr(6, 62, "Hold PRG: Ping Mac");
    } else if (sessions.uiMode() == core::SuperUiMode::Overview && sessions.count() > 4u) {
        const auto page = core::computeSessionPage(sessions.count(), 4, nowMs, 3500u);
        u8g2_.drawStr(2, 62, "1x:Focus 2x:ACK");
        char pg[12];
        std::snprintf(pg, sizeof(pg), "%u/%u",
                      static_cast<unsigned>((page.pageIndex + 1u) & 0xFu),
                      static_cast<unsigned>(page.pageCount & 0xFu));
        u8g2_.drawStr(heltec::OLED_WIDTH - u8g2_.getStrWidth(pg), 62, pg);
    } else {
        u8g2_.drawStr(2, 62, "1x:Next 2x:ACK Hold:Act");
    }

    if (sessions.uiMode() == core::SuperUiMode::ActionMenu) {
        drawActionMenu(sessions);
    }
}

void SuperOledRenderer::drawSessionRows(const core::SuperSessionTable& sessions, int startY,
                                        size_t maxRows, uint32_t nowMs) {
    u8g2_.setFont(u8g2_font_5x7_tf);
    const auto page = core::computeSessionPage(sessions.count(), maxRows, nowMs, 3500u);
    for (size_t row = 0; row < page.visibleCount; ++row) {
        const size_t idx = page.startIndex + row;
        const auto* e = sessions.entryAt(idx);
        if (!e) continue;
        const int y = startY + static_cast<int>(row) * 10;
        char prefix[6];
        if (e->slot > 0) std::snprintf(prefix, sizeof(prefix), "#%u", static_cast<unsigned>(e->slot));
        else std::snprintf(prefix, sizeof(prefix), "V%u", static_cast<unsigned>(idx + 1u));
        u8g2_.drawStr(0, y, prefix);

        char name[15];
        clipStr(e->label, name, sizeof(name), 13);
        u8g2_.drawStr(16, y, name);

        const char* tag = shortMoodTag(e->mood);
        u8g2_.drawStr(heltec::OLED_WIDTH - u8g2_.getStrWidth(tag), y, tag);
    }
}

void SuperOledRenderer::drawActionMenu(const core::SuperSessionTable& sessions) {
    static const char* kItems[core::ACTION_MENU_ITEM_COUNT] = {
        "ACK / APPROVE", "PING MAC", "PROMOTE #1", "SLEEP / DND", "Cancel"
    };
    u8g2_.setDrawColor(0);
    u8g2_.drawBox(8, 3, 112, 58);
    u8g2_.setDrawColor(1);
    u8g2_.drawFrame(8, 3, 112, 58);

    u8g2_.setFont(u8g2_font_5x7_tf);
    char hdr[20];
    const auto* sel = sessions.selectedSession();
    char lbl[12];
    clipStr(sel ? sel->label : "Agent", lbl, sizeof(lbl), 11);
    std::snprintf(hdr, sizeof(hdr), "ACT: %s", lbl);
    u8g2_.drawStr(12, 12, hdr);
    u8g2_.drawHLine(9, 14, 110);

    for (uint8_t i = 0; i < core::ACTION_MENU_ITEM_COUNT; ++i) {
        const int y = 23 + static_cast<int>(i) * 9;
        const bool hi = (i == sessions.menuIndex());
        if (hi) {
            u8g2_.drawBox(10, y - 7, 108, 9);
            u8g2_.setDrawColor(0);
        }
        u8g2_.drawStr(13, y, hi ? ">" : " ");
        u8g2_.drawStr(20, y, kItems[i]);
        u8g2_.setDrawColor(1);
    }
}

void SuperOledRenderer::drawFace(core::SwarmMood mood, int ox, int oy, uint32_t nowMs) {
    s3art::drawMoodFace(u8g2_, mood, ox, oy, nowMs);
}
