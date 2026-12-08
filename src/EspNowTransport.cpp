#include "EspNowTransport.h"

#include <Arduino.h>
#include <WiFi.h>
#include <cstring>
#include <esp_idf_version.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <freertos/FreeRTOS.h>
#include <freertos/portmacro.h>

namespace {

constexpr size_t RX_RING_CAPACITY = 16;

portMUX_TYPE gRxMux = portMUX_INITIALIZER_UNLOCKED;
EspNowRxFrame gRxRing[RX_RING_CAPACITY];
size_t gRxHead = 0;
size_t gRxTail = 0;

void pushRxFrame(const uint8_t* data, int len, int8_t rssi) {
    if (!data || len != static_cast<int>(sizeof(core::SwarmPacket))) {
        return;
    }
    portENTER_CRITICAL(&gRxMux);
    const size_t nextHead = (gRxHead + 1u) % RX_RING_CAPACITY;
    if (nextHead != gRxTail) {
        std::memcpy(&gRxRing[gRxHead].packet, data, sizeof(core::SwarmPacket));
        gRxRing[gRxHead].rssi = rssi;
        gRxHead = nextHead;
    }
    portEXIT_CRITICAL(&gRxMux);
}

#if defined(ESP_IDF_VERSION_MAJOR) && ESP_IDF_VERSION_MAJOR >= 5
void onEspNowRecv(const esp_now_recv_info_t* info, const uint8_t* data, int len) {
    const int8_t rssi = (info && info->rx_ctrl) ? static_cast<int8_t>(info->rx_ctrl->rssi) : 0;
    pushRxFrame(data, len, rssi);
}
#else
void onEspNowRecv(const uint8_t* mac, const uint8_t* data, int len) {
    (void)mac;
    pushRxFrame(data, len, 0);
}
#endif

} // namespace

bool EspNowTransport::begin(uint8_t wifiChannel, uint8_t outSelfMac[6]) {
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

    esp_now_register_recv_cb(onEspNowRecv);

    esp_now_peer_info_t peer{};
    std::memcpy(peer.peer_addr, core::BROADCAST_MAC, 6);
    peer.channel = wifiChannel;
    peer.encrypt = false;

    const esp_err_t addErr = esp_now_add_peer(&peer);
    if (addErr != ESP_OK && addErr != ESP_ERR_ESPNOW_EXIST) {
        ready_ = false;
        return false;
    }

    ready_ = true;
    return true;
}

bool EspNowTransport::restoreChannel(uint8_t wifiChannel) {
    WiFi.setSleep(false);
    WiFi.setTxPower(WIFI_POWER_15dBm);
    esp_wifi_set_promiscuous(true);
    esp_wifi_set_channel(wifiChannel, WIFI_SECOND_CHAN_NONE);
    esp_wifi_set_promiscuous(false);

    esp_now_peer_info_t peer{};
    std::memcpy(peer.peer_addr, core::BROADCAST_MAC, 6);
    peer.channel = wifiChannel;
    peer.encrypt = false;

    if (ready_ && esp_now_is_peer_exist(core::BROADCAST_MAC)) {
        if (esp_now_mod_peer(&peer) == ESP_OK) {
            return true;
        }
    }

    esp_err_t addErr = esp_now_add_peer(&peer);
    if (addErr == ESP_ERR_ESPNOW_NOT_INIT) {
        if (esp_now_init() != ESP_OK) {
            ready_ = false;
            return false;
        }
        esp_now_register_recv_cb(onEspNowRecv);
        addErr = esp_now_add_peer(&peer);
    }
    if (addErr != ESP_OK && addErr != ESP_ERR_ESPNOW_EXIST) {
        ready_ = false;
        return false;
    }
    ready_ = true;
    return true;
}

bool EspNowTransport::broadcastPacket(const core::SwarmPacket& pkt) {
    if (!ready_) {
        return false;
    }
    const esp_err_t err = esp_now_send(
        core::BROADCAST_MAC,
        reinterpret_cast<const uint8_t*>(&pkt),
        sizeof(core::SwarmPacket));
    return err == ESP_OK;
}

bool EspNowTransport::popPacket(EspNowRxFrame& outFrame) {
    bool popped = false;
    portENTER_CRITICAL(&gRxMux);
    if (gRxTail != gRxHead) {
        outFrame = gRxRing[gRxTail];
        gRxTail = (gRxTail + 1u) % RX_RING_CAPACITY;
        popped = true;
    }
    portEXIT_CRITICAL(&gRxMux);
    return popped;
}
