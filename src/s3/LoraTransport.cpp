#include "LoraTransport.h"

#include <Arduino.h>
#include <cstring>

#include "HeltecBoard.h"

namespace {

volatile bool gLoraRxDone = false;

void IRAM_ATTR onLoraDio1() {
    gLoraRxDone = true;
}

} // namespace

LoraTransport::LoraTransport()
    : spi_(FSPI),
      module_(heltec::LORA_NSS, heltec::LORA_DIO1, heltec::LORA_RST, heltec::LORA_BUSY, spi_),
      radio_(&module_) {}

bool LoraTransport::begin() {
    // Power up Heltec V4 / V4.3 FEM (KCT8103L) before SX1262 init
    pinMode(heltec::VFEM_CTRL, OUTPUT);
    digitalWrite(heltec::VFEM_CTRL, HIGH);
    pinMode(heltec::PA_CSD, OUTPUT);
    digitalWrite(heltec::PA_CSD, HIGH);
    pinMode(heltec::PA_CPS_V42, OUTPUT);
    digitalWrite(heltec::PA_CPS_V42, HIGH);
    delay(15);

    spi_.begin(heltec::LORA_SCK, heltec::LORA_MISO, heltec::LORA_MOSI, heltec::LORA_NSS);

    // US ISM 915.0 MHz, BW 125 kHz, SF 8, CR 4/5, Private Sync 0x2A, 14 dBm drive, Preamble 8, 1.8V TCXO
    lastInitCode_ = radio_.begin(915.0f, 125.0f, 8, 5, 0x2A, 14, 8, 1.8f);
    if (lastInitCode_ != RADIOLIB_ERR_NONE) {
        ready_ = false;
        return false;
    }

    radio_.setDio2AsRfSwitch(true);
    radio_.setRfSwitchPins(RADIOLIB_NC, heltec::PA_CTX);
    radio_.setCRC(true);

    gLoraRxDone = false;
    radio_.setDio1Action(onLoraDio1);
    const int rxState = radio_.startReceive();
    ready_ = (rxState == RADIOLIB_ERR_NONE);
    if (!ready_) {
        lastInitCode_ = rxState;
    }
    return ready_;
}

bool LoraTransport::transmitPacket(const core::LoraSwarmPacket& pkt) {
    if (!ready_) return false;

    radio_.clearDio1Action();
    gLoraRxDone = false;

    const int txState = radio_.transmit(
        reinterpret_cast<const uint8_t*>(&pkt),
        sizeof(core::LoraSwarmPacket));

    gLoraRxDone = false;
    radio_.setDio1Action(onLoraDio1);
    radio_.startReceive();

    if (txState == RADIOLIB_ERR_NONE) {
        ++txCount_;
        return true;
    }
    return false;
}

bool LoraTransport::pollReceive(LoraRxFrame& outFrame) {
    if (!ready_ || !gLoraRxDone) return false;
    gLoraRxDone = false;

    uint8_t raw[sizeof(core::LoraSwarmPacket)];
    const size_t pktLen = radio_.getPacketLength();
    const int state = radio_.readData(raw, sizeof(raw));
    const int rssi = static_cast<int>(radio_.getRSSI());
    const float snr = radio_.getSNR();

    radio_.startReceive();

    if (state != RADIOLIB_ERR_NONE || pktLen != sizeof(core::LoraSwarmPacket)) {
        return false;
    }

    std::memcpy(&outFrame.packet, raw, sizeof(core::LoraSwarmPacket));
    if (!core::validateLoraPacket(outFrame.packet)) {
        return false;
    }

    outFrame.rssi = rssi;
    outFrame.snr = snr;
    ++rxCount_;
    return true;
}
