#pragma once

#include <U8g2lib.h>
#include <cstdint>

#include "QuestionState.h"
#include "SuperSessionTable.h"

struct SuperRenderStatus {
    bool isConductor = false;
    bool usbActive = false;
    bool wifiActive = false;
    bool loraReady = false;
    uint8_t c3PeerCount = 0;
    uint32_t loraTx = 0;
    uint32_t loraRx = 0;
    bool hasLoraLink = false;
    int lastLoraRssi = 0;
    float lastLoraSnr = 0.0f;
    bool hasEspNowLink = false;
    int lastEspNowRssi = 0;
    uint8_t battPct = 255;
    bool identifyActive = false;
    bool microMsgActive = false;
    const uint8_t* selfMac = nullptr;
    const char* microMsgTitle = nullptr;
    const char* microMsgText = nullptr;
    const char* ticker = nullptr;
    const char* toast = nullptr;
    const core::QuestionState* question = nullptr;
};

class SuperOledRenderer {
public:
    SuperOledRenderer();

    bool begin();
    bool isReady() const { return ready_; }

    void render(const core::SuperSessionTable& sessions,
                const SuperRenderStatus& st,
                uint32_t nowMs);

private:
    void drawIdentifyOverlay(const SuperRenderStatus& st, uint32_t nowMs);
    void drawMicroMessageOverlay(const SuperRenderStatus& st);
    void drawConductorDashboard(const core::SuperSessionTable& sessions,
                                const SuperRenderStatus& st,
                                uint32_t nowMs);
    void drawSatelliteDeck(const core::SuperSessionTable& sessions,
                           const SuperRenderStatus& st,
                           uint32_t nowMs);
    void drawSatTopBar(const core::SuperSessionTable& sessions,
                       const SuperRenderStatus& st,
                       uint32_t nowMs);
    void drawSessionRows(const core::SuperSessionTable& sessions, int startY,
                         size_t maxRows, uint32_t nowMs);
    void drawActionMenu(const core::SuperSessionTable& sessions);
    void drawFace(core::SwarmMood mood, int ox, int oy, uint32_t nowMs);

    U8G2_SSD1306_128X64_NONAME_F_HW_I2C u8g2_;
    bool ready_ = false;
};
