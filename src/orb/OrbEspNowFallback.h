#pragma once

#include <cstdint>

#include "A2uiMicro.h"
#include "QuestionState.h"
#include "SwarmNodeState.h"
#include "SwarmProtocol.h"

class OrbEspNowFallback {
public:
    bool begin(uint8_t wifiChannel, uint8_t outSelfMac[6]);
    bool restoreChannel(uint8_t wifiChannel);
    void deinit();
    bool isReady() const { return ready_; }

    bool pollPackets(uint32_t nowMs, bool muted, const char* wifiDiag,
                     core::A2uiSurfaceState& outSurface,
                     const char*& outChime);

    void sendHelloIfDue(uint32_t nowMs);
    bool answerActiveQuestion(uint8_t optionIndex, uint32_t nowMs);
    bool cancelActiveQuestion(uint32_t nowMs);
    bool dismissActiveMicroMessage(uint32_t nowMs, bool muted, const char* wifiDiag,
                                   core::A2uiSurfaceState& outSurface);

    bool isQuestionActive(uint32_t nowMs) const { return question_.isActive(nowMs); }
    bool isIdentifyActive(uint32_t nowMs) const { return node_.isIdentifyActive(nowMs); }
    bool isMicroMessageActive(uint32_t nowMs) const { return node_.isMicroMessageActive(nowMs); }
    uint8_t slot() const { return node_.slot(); }
    bool hasReceivedTraffic() const { return hasTraffic_; }

private:
    core::CydEspNowSnapshot makeSnapshot(uint32_t nowMs, bool muted, const char* wifiDiag) const;
    bool broadcastPacket(const core::SwarmPacket& pkt);
    void broadcastQuestionReliably(const core::SwarmPacket& pkt);
    void rebuildSurface(uint32_t nowMs, bool muted, const char* wifiDiag, core::A2uiSurfaceState& out);

    bool ready_ = false;
    bool hasTraffic_ = false;
    bool hasLastSnap_ = false;
    uint32_t rev_ = 100;
    uint32_t lastHelloMs_ = 0;

    core::SwarmNodeState node_;
    core::QuestionState question_;
    core::CydEspNowSnapshot lastSnap_{};
};
