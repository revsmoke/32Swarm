#pragma once

#include <cstdint>

#include "ButtonDetector.h"
#include "SwarmProtocol.h"

namespace core {

constexpr uint32_t CONDUCTOR_TIMEOUT_MS = 10000;
constexpr uint32_t IDENTIFY_DURATION_MS = 2500;
constexpr uint32_t MICRO_MSG_DEFAULT_MS = 8000;

enum class SwarmRole : uint8_t {
    Satellite = 0,
    Conductor = 1
};

struct LocalButtonOutcome {
    SwarmGesture gesture = SwarmGesture::None;
    bool acked = false;
};

class SwarmNodeState {
public:
    SwarmNodeState() = default;

    void init(const uint8_t selfMac[6]);

    const uint8_t* selfMac() const { return selfMac_; }
    SwarmRole role() const { return role_; }
    bool isConductor() const { return role_ == SwarmRole::Conductor; }
    uint8_t slot() const { return slot_; }
    SwarmMood mood() const { return mood_; }
    const char* label() const { return label_; }
    const char* subtext() const { return subtext_; }
    bool isShowingLabel() const { return showingLabel_; }
    bool isSleeping() const { return sleeping_; }
    bool isIdentifyActive(uint32_t nowMs) const;
    bool isMicroMessageActive(uint32_t nowMs) const;
    const char* microMsgTitle() const { return microMsgTitle_; }
    const char* microMsgText() const { return microMsgText_; }
    uint32_t microMsgStartMs() const { return microMsgStartMs_; }
    void triggerMicroMessage(const char* title, const char* text, uint32_t durationMs, uint32_t nowMs);
    void dismissMicroMessage();
    uint32_t swarmTick() const { return swarmTick_; }
    void setSwarmTick(uint32_t tick) { swarmTick_ = tick; }
    int8_t lastConductorRssi() const { return lastConductorRssi_; }

    uint8_t statusFlags(bool acked = false) const;

    void onUsbDaemonHeartbeat(uint32_t nowMs, bool hasTick = false, uint32_t tick = 0);
    bool checkConductorTimeout(uint32_t nowMs);
    bool demoteToSatellite();

    void applyStateUpdate(uint8_t slot, bool hasSlot,
                          SwarmMood mood, bool hasMood,
                          const char* label, bool hasLabel,
                          const char* subtext, bool hasSubtext,
                          bool identify, uint32_t nowMs);

    bool handleIncomingPacket(const SwarmPacket& pkt, int8_t rssi, uint32_t nowMs);
    LocalButtonOutcome handleLocalButton(ButtonEvent ev, uint32_t nowMs);

    SwarmPacket buildHelloPacket(uint32_t uptimeMs) const;
    SwarmPacket buildBeaconPacket(uint32_t uptimeMs) const;
    SwarmPacket buildButtonPacket(SwarmGesture gesture, bool acked, uint32_t uptimeMs) const;
    SwarmPacket buildStateUpdatePacket(const uint8_t targetMac[6],
                                       uint8_t slot, SwarmMood mood,
                                       const char* label, const char* subtext,
                                       bool identify, uint32_t uptimeMs) const;
    SwarmPacket buildMicroMessagePacket(const uint8_t targetMac[6],
                                        const char* title, const char* text,
                                        SwarmMood mood, uint8_t durationSec,
                                        uint32_t uptimeMs) const;

private:
    uint8_t selfMac_[6] = {0};
    SwarmRole role_ = SwarmRole::Satellite;
    uint32_t lastUsbHeartbeatMs_ = 0;

    uint8_t slot_ = 0;
    SwarmMood mood_ = SwarmMood::Idle;
    SwarmMood preSleepMood_ = SwarmMood::Idle;
    char label_[SWARM_LABEL_SIZE] = "Agent";
    char subtext_[SWARM_SUBTEXT_SIZE] = "Ready";

    bool showingLabel_ = false;
    bool sleeping_ = false;
    bool identifyActive_ = false;
    uint32_t identifyStartMs_ = 0;

    bool microMsgActive_ = false;
    uint32_t microMsgStartMs_ = 0;
    uint32_t microMsgDurationMs_ = MICRO_MSG_DEFAULT_MS;
    char microMsgTitle_[SWARM_LABEL_SIZE] = "MSG";
    char microMsgText_[SWARM_SUBTEXT_SIZE] = "";

    uint32_t swarmTick_ = 0;
    int8_t lastConductorRssi_ = 0;
};

} // namespace core
