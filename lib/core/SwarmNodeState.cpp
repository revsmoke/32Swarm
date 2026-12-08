#include "SwarmNodeState.h"

#include <cstring>

namespace core {

void SwarmNodeState::init(const uint8_t selfMac[6]) {
    if (selfMac) {
        std::memcpy(selfMac_, selfMac, 6);
    } else {
        std::memset(selfMac_, 0, 6);
    }
    role_ = SwarmRole::Satellite;
    lastUsbHeartbeatMs_ = 0;
    slot_ = 0;
    mood_ = SwarmMood::Idle;
    preSleepMood_ = SwarmMood::Idle;
    copyCString("Agent", label_, sizeof(label_));
    copyCString("Ready", subtext_, sizeof(subtext_));
    showingLabel_ = false;
    sleeping_ = false;
    identifyActive_ = false;
    identifyStartMs_ = 0;
    microMsgActive_ = false;
    microMsgStartMs_ = 0;
    microMsgDurationMs_ = MICRO_MSG_DEFAULT_MS;
    copyCString("MSG", microMsgTitle_, sizeof(microMsgTitle_));
    microMsgText_[0] = '\0';
    swarmTick_ = 0;
    lastConductorRssi_ = 0;
}

bool SwarmNodeState::isIdentifyActive(uint32_t nowMs) const {
    if (!identifyActive_) {
        return false;
    }
    return (nowMs - identifyStartMs_) < IDENTIFY_DURATION_MS;
}

bool SwarmNodeState::isMicroMessageActive(uint32_t nowMs) const {
    if (!microMsgActive_) {
        return false;
    }
    return (nowMs - microMsgStartMs_) < microMsgDurationMs_;
}

void SwarmNodeState::triggerMicroMessage(const char* title, const char* text, uint32_t durationMs, uint32_t nowMs) {
    microMsgActive_ = true;
    microMsgStartMs_ = nowMs;
    const uint8_t sec = clampMicroMsgSeconds(durationMs);
    microMsgDurationMs_ = static_cast<uint32_t>(sec) * 1000u;
    copyCString((title && title[0] != '\0') ? title : "MSG", microMsgTitle_, sizeof(microMsgTitle_));
    copyCString(text ? text : "", microMsgText_, sizeof(microMsgText_));
}

void SwarmNodeState::dismissMicroMessage() {
    microMsgActive_ = false;
}

SwarmPacket SwarmNodeState::buildMicroMessagePacket(const uint8_t targetMac[6],
                                                    const char* title, const char* text,
                                                    SwarmMood mood, uint8_t durationSec,
                                                    uint32_t uptimeMs) const {
    SwarmPacket pkt{};
    pkt.type = static_cast<uint8_t>(SwarmMsgType::StateUpdate);
    std::memcpy(pkt.srcMac, selfMac_, 6);
    std::memcpy(pkt.targetMac, targetMac ? targetMac : BROADCAST_MAC, 6);
    pkt.swarmTick = swarmTick_;
    pkt.uptimeMs = uptimeMs;
    const uint8_t clamped = (durationSec == 0) ? 8u : ((durationSec < 2u) ? 2u : ((durationSec > 30u) ? 30u : durationSec));
    pkt.slot = clamped;
    pkt.mood = static_cast<uint8_t>(mood);
    pkt.gesture = static_cast<uint8_t>(SwarmGesture::None);
    pkt.flags = FLAG_MICRO_MSG;
    copyCString((title && title[0] != '\0') ? title : "MSG", pkt.label, sizeof(pkt.label));
    copyCString(text ? text : "", pkt.subtext, sizeof(pkt.subtext));
    finalizePacket(pkt);
    return pkt;
}

uint8_t SwarmNodeState::statusFlags(bool acked) const {
    uint8_t flags = 0;
    if (showingLabel_) flags |= FLAG_SHOW_LABEL;
    if (sleeping_)     flags |= FLAG_SLEEPING;
    if (acked)         flags |= FLAG_ACKED;
    return flags;
}

void SwarmNodeState::onUsbDaemonHeartbeat(uint32_t nowMs, bool hasTick, uint32_t tick) {
    role_ = SwarmRole::Conductor;
    lastUsbHeartbeatMs_ = nowMs;
    if (hasTick) {
        swarmTick_ = tick;
    }
}

bool SwarmNodeState::checkConductorTimeout(uint32_t nowMs) {
    if (identifyActive_ && (nowMs - identifyStartMs_) >= IDENTIFY_DURATION_MS) {
        identifyActive_ = false;
    }
    if (microMsgActive_ && (nowMs - microMsgStartMs_) >= microMsgDurationMs_) {
        microMsgActive_ = false;
    }
    if (role_ == SwarmRole::Conductor && (nowMs - lastUsbHeartbeatMs_) >= CONDUCTOR_TIMEOUT_MS) {
        role_ = SwarmRole::Satellite;
        return true;
    }
    return false;
}

bool SwarmNodeState::demoteToSatellite() {
    if (role_ == SwarmRole::Conductor) {
        role_ = SwarmRole::Satellite;
        return true;
    }
    return false;
}

void SwarmNodeState::applyStateUpdate(uint8_t slot, bool hasSlot,
                                      SwarmMood mood, bool hasMood,
                                      const char* label, bool hasLabel,
                                      const char* subtext, bool hasSubtext,
                                      bool identify, uint32_t nowMs) {
    if (hasSlot && slot != 0) {
        slot_ = slot;
    }
    if (hasLabel && label) {
        copyCString(label, label_, sizeof(label_));
    }
    if (hasSubtext && subtext) {
        copyCString(subtext, subtext_, sizeof(subtext_));
    }
    if (identify) {
        identifyActive_ = true;
        identifyStartMs_ = nowMs;
        sleeping_ = false;
        if (mood_ == SwarmMood::Sleep && !hasMood) {
            mood_ = (preSleepMood_ == SwarmMood::Sleep) ? SwarmMood::Idle : preSleepMood_;
        }
    }
    if (hasMood) {
        if (mood == SwarmMood::Sleep) {
            if (!sleeping_) {
                preSleepMood_ = mood_;
            }
            sleeping_ = true;
            mood_ = SwarmMood::Sleep;
        } else {
            sleeping_ = false;
            mood_ = mood;
            preSleepMood_ = mood;
        }
    }
}

bool SwarmNodeState::handleIncomingPacket(const SwarmPacket& pkt, int8_t rssi, uint32_t nowMs) {
    if (!validatePacket(pkt)) {
        return false;
    }
    if (macEquals(pkt.srcMac, selfMac_)) {
        return false;
    }

    const SwarmMsgType type = static_cast<SwarmMsgType>(pkt.type);
    if (type == SwarmMsgType::ConductorBeacon) {
        swarmTick_ = pkt.swarmTick;
        lastConductorRssi_ = rssi;
        return true;
    }

    if (type == SwarmMsgType::StateUpdate) {
        const bool isBcast = isBroadcastMac(pkt.targetMac);
        if (!isBcast && !macEquals(pkt.targetMac, selfMac_)) {
            return false;
        }
        if (pkt.swarmTick != 0) {
            swarmTick_ = pkt.swarmTick;
        }
        lastConductorRssi_ = rssi;

        if ((pkt.flags & FLAG_MICRO_MSG) != 0) {
            const uint8_t sec = (pkt.slot == 0) ? 8u : ((pkt.slot < 2u) ? 2u : ((pkt.slot > 30u) ? 30u : pkt.slot));
            triggerMicroMessage(pkt.label, pkt.subtext, static_cast<uint32_t>(sec) * 1000u, nowMs);
            return true;
        }

        const bool hasSlot = (pkt.slot != 0);
        const bool hasLabel = (pkt.label[0] != '\0');
        const bool hasSubtext = (!isBcast) || (pkt.subtext[0] != '\0');
        const bool identify = (pkt.flags & FLAG_IDENTIFY) != 0;

        applyStateUpdate(pkt.slot, hasSlot,
                         static_cast<SwarmMood>(pkt.mood), true,
                         pkt.label, hasLabel,
                         pkt.subtext, hasSubtext,
                         identify, nowMs);
        return true;
    }

    return false;
}

LocalButtonOutcome SwarmNodeState::handleLocalButton(ButtonEvent ev, uint32_t nowMs) {
    LocalButtonOutcome out{};

    switch (ev) {
        case ButtonEvent::SingleClick:
            if (isMicroMessageActive(nowMs)) {
                dismissMicroMessage();
                return out;
            }
            showingLabel_ = !showingLabel_;
            out.gesture = SwarmGesture::Click;
            break;

        case ButtonEvent::DoubleClick:
            out.gesture = SwarmGesture::Double;
            if (mood_ == SwarmMood::NeedsInput || mood_ == SwarmMood::Error) {
                mood_ = SwarmMood::Idle;
                preSleepMood_ = SwarmMood::Idle;
                sleeping_ = false;
                out.acked = true;
            }
            break;

        case ButtonEvent::LongPress:
            out.gesture = SwarmGesture::Hold;
            if (!sleeping_) {
                preSleepMood_ = mood_;
                sleeping_ = true;
                mood_ = SwarmMood::Sleep;
            } else {
                sleeping_ = false;
                mood_ = (preSleepMood_ == SwarmMood::Sleep) ? SwarmMood::Idle : preSleepMood_;
            }
            break;

        case ButtonEvent::None:
        default:
            break;
    }
    return out;
}

SwarmPacket SwarmNodeState::buildHelloPacket(uint32_t uptimeMs) const {
    SwarmPacket pkt{};
    pkt.type = static_cast<uint8_t>(SwarmMsgType::Hello);
    std::memcpy(pkt.srcMac, selfMac_, 6);
    std::memcpy(pkt.targetMac, BROADCAST_MAC, 6);
    pkt.swarmTick = swarmTick_;
    pkt.uptimeMs = uptimeMs;
    pkt.slot = slot_;
    pkt.mood = static_cast<uint8_t>(mood_);
    pkt.gesture = static_cast<uint8_t>(SwarmGesture::None);
    pkt.flags = statusFlags(false);
    copyCString(label_, pkt.label, sizeof(pkt.label));
    copyCString(subtext_, pkt.subtext, sizeof(pkt.subtext));
    finalizePacket(pkt);
    return pkt;
}

SwarmPacket SwarmNodeState::buildBeaconPacket(uint32_t uptimeMs) const {
    SwarmPacket pkt{};
    pkt.type = static_cast<uint8_t>(SwarmMsgType::ConductorBeacon);
    std::memcpy(pkt.srcMac, selfMac_, 6);
    std::memcpy(pkt.targetMac, BROADCAST_MAC, 6);
    pkt.swarmTick = swarmTick_;
    pkt.uptimeMs = uptimeMs;
    pkt.slot = slot_;
    pkt.mood = static_cast<uint8_t>(mood_);
    pkt.gesture = static_cast<uint8_t>(SwarmGesture::None);
    pkt.flags = statusFlags(false);
    finalizePacket(pkt);
    return pkt;
}

SwarmPacket SwarmNodeState::buildButtonPacket(SwarmGesture gesture, bool acked, uint32_t uptimeMs) const {
    SwarmPacket pkt{};
    pkt.type = static_cast<uint8_t>(SwarmMsgType::ButtonEvent);
    std::memcpy(pkt.srcMac, selfMac_, 6);
    std::memcpy(pkt.targetMac, BROADCAST_MAC, 6);
    pkt.swarmTick = swarmTick_;
    pkt.uptimeMs = uptimeMs;
    pkt.slot = slot_;
    pkt.mood = static_cast<uint8_t>(mood_);
    pkt.gesture = static_cast<uint8_t>(gesture);
    pkt.flags = statusFlags(acked);
    finalizePacket(pkt);
    return pkt;
}

SwarmPacket SwarmNodeState::buildStateUpdatePacket(const uint8_t targetMac[6],
                                                   uint8_t slot, SwarmMood mood,
                                                   const char* label, const char* subtext,
                                                   bool identify, uint32_t uptimeMs) const {
    SwarmPacket pkt{};
    pkt.type = static_cast<uint8_t>(SwarmMsgType::StateUpdate);
    std::memcpy(pkt.srcMac, selfMac_, 6);
    std::memcpy(pkt.targetMac, targetMac ? targetMac : BROADCAST_MAC, 6);
    pkt.swarmTick = swarmTick_;
    pkt.uptimeMs = uptimeMs;
    pkt.slot = slot;
    pkt.mood = static_cast<uint8_t>(mood);
    pkt.gesture = static_cast<uint8_t>(SwarmGesture::None);
    pkt.flags = identify ? FLAG_IDENTIFY : 0;
    if (label) {
        copyCString(label, pkt.label, sizeof(pkt.label));
    }
    if (subtext) {
        copyCString(subtext, pkt.subtext, sizeof(pkt.subtext));
    }
    finalizePacket(pkt);
    return pkt;
}

} // namespace core
