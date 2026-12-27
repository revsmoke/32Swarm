#include "C3WifiBridge.h"

#include <Arduino.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <cstdio>
#include <cstring>

#include "LoraProtocol.h"

namespace {

constexpr const char* NVS_NS = "swarm_wifi";
constexpr uint32_t POLL_INTERVAL_MS = 2000;
constexpr uint32_t CONNECT_CHECK_MS = 4000;
constexpr uint32_t RECONNECT_RETRY_MS = 8000;
constexpr uint16_t HTTP_TIMEOUT_MS = 2500;

const char* authModeToString(wifi_auth_mode_t mode) {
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

void attachAuthHeader(HTTPClient& http, const char* token) {
    if (token && token[0] != '\0') {
        char auth[80];
        std::snprintf(auth, sizeof(auth), "Bearer %s", token);
        http.addHeader("Authorization", auth);
    }
}

template <typename Fn>
__attribute__((noinline))
int runTlsHttp(const char* url, uint16_t timeoutMs, const char* token, Fn&& fn) {
    WiFiClientSecure tls;
    tls.setInsecure();
    HTTPClient http;
    if (!http.begin(tls, url)) return -1;
    http.setReuse(false);
    http.setTimeout(timeoutMs);
    attachAuthHeader(http, token);
    const int code = fn(http);
    http.end();
    tls.stop();
    return code;
}

template <typename Fn>
int runPlainHttp(const char* url, uint16_t timeoutMs, const char* token, Fn&& fn) {
    WiFiClient plain;
    HTTPClient http;
    if (!http.begin(plain, url)) return -1;
    http.setReuse(false);
    http.setTimeout(timeoutMs);
    attachAuthHeader(http, token);
    const int code = fn(http);
    http.end();
    plain.stop();
    return code;
}

template <typename Fn>
int runHttp(const char* url, uint16_t timeoutMs, const char* token, Fn&& fn) {
    if (std::strncmp(url, "https://", 8) == 0) {
        return runTlsHttp(url, timeoutMs, token, fn);
    }
    return runPlainHttp(url, timeoutMs, token, fn);
}

} // namespace

void C3WifiBridge::begin() {
    Preferences prefs;
    if (prefs.begin(NVS_NS, true)) {
        String s = prefs.getString("ssid", "");
        String p = prefs.getString("pass", "");
        String u = prefs.getString("url", "");
        String t = prefs.getString("token", "");
        prefs.end();
        core::copyCString(s.c_str(), ssid_, sizeof(ssid_));
        core::copyCString(p.c_str(), pass_, sizeof(pass_));
        core::copyCString(u.c_str(), url_, sizeof(url_));
        core::copyCString(t.c_str(), token_, sizeof(token_));
    }
    configured_ = (ssid_[0] != '\0' && url_[0] != '\0');
}

void C3WifiBridge::saveConfig(const char* ssid, const char* pass, const char* url, const char* token) {
    if (ssid)  core::copyCString(ssid, ssid_, sizeof(ssid_));
    if (pass)  core::copyCString(pass, pass_, sizeof(pass_));
    if (url)   core::copyCString(url, url_, sizeof(url_));
    if (token) core::copyCString(token, token_, sizeof(token_));

    Preferences prefs;
    if (prefs.begin(NVS_NS, false)) {
        prefs.putString("ssid", ssid_);
        prefs.putString("pass", pass_);
        prefs.putString("url", url_);
        prefs.putString("token", token_);
        prefs.end();
    }
    configured_ = (ssid_[0] != '\0' && url_[0] != '\0');
    if (staStarted_ || connected_ || WiFi.status() == WL_CONNECTED) {
        WiFi.disconnect(false);
    }
    staStarted_ = false;
    connected_ = false;
}

void C3WifiBridge::disconnectAndRestoreChannel(uint8_t espNowChannel, EspNowTransport& transport) {
    if (staStarted_ || connected_ || WiFi.status() == WL_CONNECTED) {
        WiFi.disconnect(false);
        delay(20);
    }
    staStarted_ = false;
    connected_ = false;
    transport.restoreChannel(espNowChannel);
}

int C3WifiBridge::rssi() const {
    return connected_ ? static_cast<int>(WiFi.RSSI()) : 0;
}

C3WifiBridge::PollStatus C3WifiBridge::pollBoardSync(const core::SwarmNodeState& state,
                                                     uint32_t nowMs,
                                                     core::RemoteBoardSyncData& out) {
    out = core::RemoteBoardSyncData{};
    if (!configured_) {
        connected_ = false;
        return PollStatus::Idle;
    }

    if (WiFi.status() != WL_CONNECTED) {
        connected_ = false;
        if (!staStarted_) {
            staStarted_ = true;
            lastConnectTryMs_ = nowMs;
            lastConnectCheckMs_ = nowMs;
            WiFi.mode(WIFI_STA);
            WiFi.setSleep(false);
            WiFi.begin(ssid_, pass_);
            return PollStatus::Idle;
        }
        if ((nowMs - lastConnectCheckMs_) >= CONNECT_CHECK_MS) {
            lastConnectCheckMs_ = nowMs;
            if ((nowMs - lastConnectTryMs_) >= RECONNECT_RETRY_MS) {
                lastConnectTryMs_ = nowMs;
                WiFi.begin(ssid_, pass_);
            }
            return PollStatus::Failed;
        }
        return PollStatus::Idle;
    }

    const bool justConnected = !connected_;
    connected_ = true;
    if (!justConnected && (nowMs - lastPollMs_) < POLL_INTERVAL_MS) {
        return PollStatus::Idle;
    }
    lastPollMs_ = nowMs;

    char macStr[18];
    core::macToString(state.selfMac(), macStr, sizeof(macStr));
    char fullUrl[256];
    std::snprintf(fullUrl, sizeof(fullUrl),
                  "%s/api/remote/board?mac=%s&slot=%u&mood=%s&showLabel=%u&sleeping=%u&rssi=%d&uptime=%lu",
                  url_, macStr,
                  static_cast<unsigned>(state.slot()),
                  core::moodToString(state.mood()),
                  state.isShowingLabel() ? 1u : 0u,
                  state.isSleeping() ? 1u : 0u,
                  static_cast<int>(WiFi.RSSI()),
                  static_cast<unsigned long>(nowMs));

    String payload;
    const int code = runHttp(fullUrl, HTTP_TIMEOUT_MS, token_, [&](HTTPClient& http) {
        const int c = http.GET();
        if (c == 200) payload = http.getString();
        return c;
    });
    if (code == 200) {
        if (core::parseRemoteBoardSyncJson(payload.c_str(), out) && out.ok) {
            return PollStatus::Ok;
        }
        return PollStatus::Failed;
    }
    return PollStatus::Failed;
}

bool C3WifiBridge::postEvent(const char* jsonBody) {
    if (!configured_ || !connected_ || !jsonBody || WiFi.status() != WL_CONNECTED) {
        return false;
    }
    char fullUrl[140];
    std::snprintf(fullUrl, sizeof(fullUrl), "%s/api/remote/event", url_);

    const int code = runHttp(fullUrl, HTTP_TIMEOUT_MS, token_, [&](HTTPClient& http) {
        http.addHeader("Content-Type", "application/json");
        return http.POST(
            const_cast<uint8_t*>(reinterpret_cast<const uint8_t*>(jsonBody)),
            std::strlen(jsonBody));
    });
    return code >= 200 && code < 300;
}

void C3WifiBridge::runWifiScanAndEmit(uint8_t restoreChannel, EspNowTransport& transport) {
    if (staStarted_ || connected_ || WiFi.status() == WL_CONNECTED) {
        WiFi.disconnect(false);
        staStarted_ = false;
        connected_ = false;
        delay(20);
    }
    struct ApRow { char ssid[33]; int rssi; int ch; const char* auth; };
    ApRow rows[16];
    size_t count = 0;

    const int n = WiFi.scanNetworks(/*async=*/false, /*show_hidden=*/false,
                                    /*passive=*/false, /*max_ms_per_chan=*/120);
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
    transport.restoreChannel(restoreChannel);
}
