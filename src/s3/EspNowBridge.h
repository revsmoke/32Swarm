#pragma once

#include <cstdint>

#include "SwarmProtocol.h"

struct S3EspNowRxFrame {
    core::SwarmPacket packet;
    int8_t rssi = 0;
};

class EspNowBridge {
public:
    bool begin(uint8_t wifiChannel, uint8_t outSelfMac[6]);
    bool broadcastPacket(const core::SwarmPacket& pkt);
    bool broadcastReliably(const core::SwarmPacket& pkt);
    bool broadcastQuestionReliably(const core::SwarmPacket& pkt);
    bool popPacket(S3EspNowRxFrame& outFrame);

    bool isReady() const { return ready_; }

private:
    bool ready_ = false;
};
