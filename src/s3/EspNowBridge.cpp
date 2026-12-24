#include "EspNowBridge.h"

#include <Arduino.h>
#include <WiFi.h>
#include <cstring>
#include <esp_idf_version.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <freertos/FreeRTOS.h>
#include <freertos/portmacro.h>

namespace {

constexpr size_t RX_RING_CAP = 16;

portMUX_TYPE gEspNowMux = portMUX_INITIALIZER_UNLOCKED;
S3EspNowRxFrame gEspNowRing[RX_RING_CAP];
size_t gEspNowHead = 0;
size_t gEspNowTail = 0;

S3SuperEspNowRxFrame gSuperEspNowRing[RX_RING_CAP];
size_t gSuperHead = 0;
size_t gSuperTail = 0;

void enqueueRx(const uint8_t* data, int len, int8_t rssi) {
    if (!data) return;
    if (len == static_cast<int>(sizeof(core::SwarmPacket))) {
        portENTER_CRITICAL(&gEspNowMux);
        const size_t next = (gEspNowHead + 1u) % RX_RING_CAP;
        if (next != gEspNowTail) {
            std::memcpy(&gEspNowRing[gEspNowHead].packet, data, sizeof(core::SwarmPacket));
            gEspNowRing[gEspNowHead].rssi = rssi;
            gEspNowHead = next;
        }
        portEXIT_CRITICAL(&gEspNowMux);
    } else if (len == static_cast<int>(sizeof(core::LoraSwarmPacket))) {
        portENTER_CRITICAL(&gEspNowMux);
        const size_t next = (gSuperHead + 1u) % RX_RING_CAP;
        if (next != gSuperTail) {
            std::memcpy(&gSuperEspNowRing[gSuperHead].packet, data, sizeof(core::LoraSwarmPacket));
            gSuperEspNowRing[gSuperHead].rssi = rssi;
            gSuperHead = next;
        }
        portEXIT_CRITICAL(&gEspNowMux);
    }
}

#if defined(ESP_IDF_VERSION_MAJOR) && ESP_IDF_VERSION_MAJOR >= 5
void onS3EspNowRecv(const esp_now_recv_info_t* info, const uint8_t* data, int len) {
    const int8_t rssi = (info && info->rx_ctrl) ? static_cast<int8_t>(info->rx_ctrl->rssi) : 0;
    enqueueRx(data, len, rssi);
}
#else
void onS3EspNowRecv(const uint8_t* mac, const uint8_t* data, int len) {
    (void)mac;
    enqueueRx(data, len, 0);
}
#endif

} // namespace

bool EspNowBridge::begin(uint8_t wifiChannel, uint8_t outSelfMac[6]) {
    WiFi.mode(WIFI_STA);
    WiFi.disconnect(false, false);
    WiFi.setSleep(false);
    WiFi.setTxPower(WIFI_POWER_15dBm);
    delay(40);

    esp_wifi_set_promiscuous(true);
    esp_wifi_set_channel(wifiChannel, WIFI_SECOND_CHAN_NONE);
    esp_wifi_set_promiscuous(false);

    if (outSelfMac) {
        WiFi.macAddress(outSelfMac);
    }

    if (esp_now_init() != ESP_OK) {
        ready_ = false;
        return false;
    }

    esp_now_register_recv_cb(onS3EspNowRecv);

    esp_now_peer_info_t peer{};
    std::memcpy(peer.peer_addr, core::BROADCAST_MAC, 6);
    peer.channel = wifiChannel;
    peer.encrypt = false;
    const esp_err_t err = esp_now_add_peer(&peer);
    if (err != ESP_OK && err != ESP_ERR_ESPNOW_EXIST) {
        ready_ = false;
        return false;
    }

    ready_ = true;
    return true;
}

bool EspNowBridge::broadcastPacket(const core::SwarmPacket& pkt) {
    if (!ready_) return false;
    return esp_now_send(core::BROADCAST_MAC,
                        reinterpret_cast<const uint8_t*>(&pkt),
                        sizeof(core::SwarmPacket)) == ESP_OK;
}

bool EspNowBridge::broadcastReliably(const core::SwarmPacket& pkt) {
    if (!ready_) return false;
    const bool first = broadcastPacket(pkt);
    delay(10);
    const bool second = broadcastPacket(pkt);
    return first || second;
}

bool EspNowBridge::broadcastQuestionReliably(const core::SwarmPacket& pkt) {
    if (!ready_) return false;
    const bool first = broadcastPacket(pkt);
    delay(35);
    const bool second = broadcastPacket(pkt);
    delay(60);
    const bool third = broadcastPacket(pkt);
    return first || second || third;
}

bool EspNowBridge::popPacket(S3EspNowRxFrame& outFrame) {
    bool popped = false;
    portENTER_CRITICAL(&gEspNowMux);
    if (gEspNowTail != gEspNowHead) {
        outFrame = gEspNowRing[gEspNowTail];
        gEspNowTail = (gEspNowTail + 1u) % RX_RING_CAP;
        popped = true;
    }
    portEXIT_CRITICAL(&gEspNowMux);
    return popped;
}

bool EspNowBridge::broadcastSuperPacket(const core::LoraSwarmPacket& pkt) {
    if (!ready_) return false;
    return esp_now_send(core::BROADCAST_MAC,
                        reinterpret_cast<const uint8_t*>(&pkt),
                        sizeof(core::LoraSwarmPacket)) == ESP_OK;
}

bool EspNowBridge::broadcastSuperReliably(const core::LoraSwarmPacket& pkt) {
    if (!ready_) return false;
    const bool first = broadcastSuperPacket(pkt);
    delay(12);
    const bool second = broadcastSuperPacket(pkt);
    return first || second;
}

bool EspNowBridge::popSuperPacket(S3SuperEspNowRxFrame& outFrame) {
    bool popped = false;
    portENTER_CRITICAL(&gEspNowMux);
    if (gSuperTail != gSuperHead) {
        outFrame = gSuperEspNowRing[gSuperTail];
        gSuperTail = (gSuperTail + 1u) % RX_RING_CAP;
        popped = true;
    }
    portEXIT_CRITICAL(&gEspNowMux);
    return popped;
}
