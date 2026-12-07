#pragma once

#include <Arduino.h>
#include <WiFi.h>
#include <cstring>
#include <esp_wifi.h>

#include "LoraProtocol.h"

namespace s3wifi {

inline const char* authModeToString(wifi_auth_mode_t mode) {
    switch (mode) {
        case WIFI_AUTH_OPEN:            return "OPEN";
        case WIFI_AUTH_WEP:             return "WEP";
        case WIFI_AUTH_WPA_PSK:         return "WPA_PSK";
        case WIFI_AUTH_WPA2_PSK:        return "WPA2_PSK";
        case WIFI_AUTH_WPA_WPA2_PSK:    return "WPA_WPA2_PSK";
        case WIFI_AUTH_WPA2_ENTERPRISE: return "WPA2_ENTERPRISE";
        case WIFI_AUTH_WPA3_PSK:        return "WPA3_PSK";
        case WIFI_AUTH_WPA2_WPA3_PSK:   return "WPA2_WPA3_PSK";
        default:                        return "UNKNOWN";
    }
}

inline void runWifiScanAndEmit(uint8_t espNowChannel) {
    struct ApRow { char ssid[33]; int rssi; int ch; const char* auth; };
    ApRow rows[16];
    size_t count = 0;

    const int n = WiFi.scanNetworks(/*async=*/false, /*show_hidden=*/false, /*passive=*/false, /*max_ms_per_chan=*/120);
    for (int i = 0; i < n; ++i) {
        String s = WiFi.SSID(i);
        if (s.length() == 0) continue;
        const int rssi = WiFi.RSSI(i);
        const int ch = WiFi.channel(i);
        const char* auth = authModeToString(WiFi.encryptionType(i));

        size_t match = 16;
        for (size_t j = 0; j < count; ++j) {
            if (std::strcmp(rows[j].ssid, s.c_str()) == 0) { match = j; break; }
        }
        if (match < 16) {
            if (rssi > rows[match].rssi) { rows[match].rssi = rssi; rows[match].ch = ch; rows[match].auth = auth; }
        } else if (count < 16) {
            core::copyCString(s.c_str(), rows[count].ssid, sizeof(rows[count].ssid));
            rows[count].rssi = rssi; rows[count].ch = ch; rows[count].auth = auth;
            ++count;
        } else {
            size_t weak = 0;
            for (size_t j = 1; j < count; ++j) if (rows[j].rssi < rows[weak].rssi) weak = j;
            if (rssi > rows[weak].rssi) {
                core::copyCString(s.c_str(), rows[weak].ssid, sizeof(rows[weak].ssid));
                rows[weak].rssi = rssi; rows[weak].ch = ch; rows[weak].auth = auth;
            }
        }
    }

    for (size_t i = 0; i < count; ++i) {
        for (size_t j = i + 1; j < count; ++j) {
            if (rows[j].rssi > rows[i].rssi) { ApRow tmp = rows[i]; rows[i] = rows[j]; rows[j] = tmp; }
        }
    }

    char json[192];
    for (size_t i = 0; i < count; ++i) {
        core::formatWifiApJson(json, sizeof(json), rows[i].ssid, rows[i].rssi, rows[i].ch, rows[i].auth);
        Serial.println(json);
    }
    core::formatWifiScanDoneJson(json, sizeof(json), static_cast<uint16_t>(count));
    Serial.println(json);

    WiFi.scanDelete();
    esp_wifi_set_promiscuous(true);
    esp_wifi_set_channel(espNowChannel, WIFI_SECOND_CHAN_NONE);
    esp_wifi_set_promiscuous(false);
}

} // namespace s3wifi
