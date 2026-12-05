#pragma once

#include <RadioLib.h>
#include <SPI.h>
#include <cstdint>

#include "LoraProtocol.h"

struct LoraRxFrame {
    core::LoraSwarmPacket packet;
    int rssi = 0;
    float snr = 0.0f;
};

class LoraTransport {
public:
    LoraTransport();

    bool begin();
    bool isReady() const { return ready_; }
    int lastInitCode() const { return lastInitCode_; }

    bool transmitPacket(const core::LoraSwarmPacket& pkt);
    bool pollReceive(LoraRxFrame& outFrame);

    uint32_t txCount() const { return txCount_; }
    uint32_t rxCount() const { return rxCount_; }

private:
    SPIClass spi_;
    Module module_;
    SX1262 radio_;
    bool ready_ = false;
    int lastInitCode_ = 0;
    uint32_t txCount_ = 0;
    uint32_t rxCount_ = 0;
};
