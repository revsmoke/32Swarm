#pragma once

#include <cstdint>

#include "SwarmProtocol.h"

namespace core {

struct RemoteBoardSyncData {
    bool ok = false;
    uint32_t tick = 0;
    bool hasTick = false;
    uint8_t slot = 0;
    bool hasSlot = false;
    SwarmMood mood = SwarmMood::Idle;
    bool hasMood = false;
    char label[20] = "";
    bool hasLabel = false;
    char subtext[24] = "";
    bool hasSubtext = false;
    uint32_t identifySeq = 0;
    bool identifyActive = false;
    uint32_t microMsgSeq = 0;
    char microMsgTitle[20] = "";
    char microMsgText[24] = "";
    SwarmMood microMsgMood = SwarmMood::Done;
    uint32_t microMsgMs = 8000;
    uint32_t qid = 0;
    char qPrompt[SWARM_LABEL_SIZE] = "";
    char qOptions[SWARM_SUBTEXT_SIZE] = "";
    uint32_t qMs = 0;
};

bool parseRemoteBoardSyncJson(const char* body, RemoteBoardSyncData& out);

bool shouldTriggerIdentify(bool identifyActive, uint32_t identifySeq, uint32_t& lastIdentifySeq);
bool shouldTriggerMicroMsg(uint32_t microMsgSeq, uint32_t& lastMicroMsgSeq);

class C3WifiFallbackPolicy {
public:
    enum class Mode : uint8_t {
        EspNow = 0,
        WifiFallback = 1,
        EspNowProbe = 2
    };

    static constexpr uint32_t ESPNOW_SILENCE_MS = 10000;
    static constexpr uint32_t ESPNOW_PROBE_MS = 6000;
    static constexpr uint8_t MAX_CONSECUTIVE_FAILURES = 3;

    C3WifiFallbackPolicy() = default;

    void init(uint32_t nowMs = 0);

    Mode mode() const { return mode_; }
    uint8_t consecutiveFailures() const { return consecutiveFailures_; }
    uint32_t lastEspNowRxMs() const { return lastEspNowRxMs_; }

    void onEspNowActivity(uint32_t nowMs);
    bool onUsbConductorActive();
    bool shouldUseWifi(uint32_t nowMs, bool isConductor, bool wifiConfigured);
    bool onWifiPollResult(bool httpOk, uint32_t nowMs);

private:
    Mode mode_ = Mode::EspNow;
    uint32_t lastEspNowRxMs_ = 0;
    uint32_t probeStartMs_ = 0;
    uint8_t consecutiveFailures_ = 0;
};

} // namespace core
