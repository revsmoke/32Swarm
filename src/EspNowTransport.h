#pragma once

#include <cstdint>

#include "SwarmProtocol.h"

struct EspNowRxFrame {
    core::SwarmPacket packet;
    int8_t rssi = 0;
};

class EspNowTransport {
public:
    bool begin(uint8_t wifiChannel, uint8_t outSelfMac[6]);
    bool restoreChannel(uint8_t wifiChannel);
    bool broadcastPacket(const core::SwarmPacket& pkt);
    bool popPacket(EspNowRxFrame& outFrame);

    bool isReady() const { return ready_; }

private:
    bool ready_ = false;
};
