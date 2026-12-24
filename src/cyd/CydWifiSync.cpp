#include "CydWifiSync.h"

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
constexpr uint32_t POLL_INTERVAL_MS = 1500;
constexpr uint32_t CONNECT_CHECK_MS = 4000;
constexpr uint32_t RECONNECT_RETRY_MS = 8000;
constexpr uint16_t HTTP_TIMEOUT_MS = 2500;

uint8_t gAudioBuf[core::A2UI_MAX_AUDIO_LEN];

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

bool beginHttp(HTTPClient& http, WiFiClient& plain, WiFiClientSecure& tls, const char* url) {
    if (std::strncmp(url, "https://", 8) == 0) {
        tls.setInsecure();
        return http.begin(tls, url);
    }
    return http.begin(plain, url);
}

} // namespace

void CydWifiSync::begin() {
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

void CydWifiSync::saveConfig(const char* ssid, const char* pass, const char* url, const char* token) {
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
    lastHttpCode_ = 0;
    wifiFailReason_ = 0;
    hadWifiConnectBeforeFail_ = false;
    disconnect();
}

void CydWifiSync::disconnect() {
    if (staStarted_ || connected_ || WiFi.status() == WL_CONNECTED) {
        WiFi.disconnect(false);
        delay(20);
    }
    staStarted_ = false;
    connected_ = false;
}

int CydWifiSync::rssi() const {
    return connected_ ? static_cast<int>(WiFi.RSSI()) : 0;
}

void CydWifiSync::formatDiag(char* out, size_t outSize) const {
    const bool showHttpDiag = connected_ || hadWifiConnectBeforeFail_;
    core::formatCydWifiDiag(hasSsid(), hasUrl(), showHttpDiag,
                            lastHttpCode_, wifiFailReason_, out, outSize);
}

CydWifiSync::PollStatus CydWifiSync::pollSync(const uint8_t selfMac[6],
                                              const char* viewStr,
                                              bool muted,
                                              uint32_t nowMs,
                                              core::A2uiSurfaceState& out,
                                              bool forceImmediate) {
    out = core::A2uiSurfaceState{};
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
            WiFi.setTxPower(WIFI_POWER_15dBm);
            WiFi.begin(ssid_, pass_);
            return PollStatus::Idle;
        }
        if ((nowMs - lastConnectCheckMs_) >= CONNECT_CHECK_MS) {
            lastConnectCheckMs_ = nowMs;
            const wl_status_t ws = WiFi.status();
            if (ws == WL_NO_SSID_AVAIL) wifiFailReason_ = 1u;
            else if (ws == WL_CONNECT_FAILED) wifiFailReason_ = 2u;
            else wifiFailReason_ = 3u;
            hadWifiConnectBeforeFail_ = false;
            Serial.printf("# CYD Wi-Fi HTTP=0 status=%d\n", static_cast<int>(ws));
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
    wifiFailReason_ = 0u;
    if (!forceImmediate && !justConnected && (nowMs - lastPollMs_) < POLL_INTERVAL_MS) {
        return PollStatus::Idle;
    }
    lastPollMs_ = nowMs;

    char macStr[18];
    core::macToString(selfMac, macStr, sizeof(macStr));
    char fullUrl[240];
    std::snprintf(fullUrl, sizeof(fullUrl),
                  "%s/api/cyd/sync?mac=%s&rssi=%d&view=%s&muted=%u",
                  url_, macStr, static_cast<int>(WiFi.RSSI()),
                  (viewStr && viewStr[0]) ? viewStr : "face",
                  muted ? 1u : 0u);

    HTTPClient http;
    WiFiClient plain;
    WiFiClientSecure tls;
    if (!beginHttp(http, plain, tls, fullUrl)) {
        hadWifiConnectBeforeFail_ = true;
        lastHttpCode_ = -1;
        Serial.printf("# CYD Wi-Fi HTTP=-1 status=%d\n", static_cast<int>(WiFi.status()));
        return PollStatus::Failed;
    }
    http.setTimeout(HTTP_TIMEOUT_MS);
    attachAuthHeader(http, token_);

    const int code = http.GET();
    hadWifiConnectBeforeFail_ = true;
    lastHttpCode_ = code;
    if (code == 200) {
        String payload = http.getString();
        http.end();
        if (core::parseA2uiSyncJson(payload.c_str(), out) && out.ok) {
            return PollStatus::Ok;
        }
        Serial.printf("# CYD Wi-Fi HTTP=200(bad_json) status=%d\n", static_cast<int>(WiFi.status()));
        return PollStatus::Failed;
    }
    http.end();
    Serial.printf("# CYD Wi-Fi HTTP=%d status=%d\n", code, static_cast<int>(WiFi.status()));
    return PollStatus::Failed;
}

bool CydWifiSync::fetchAndPlayAudio(uint32_t audioId, uint32_t expectedLen, CydAudio& audio) {
    if (!configured_ || !connected_ || audio.isMuted()) return false;
    if (audioId == 0u || expectedLen == 0u || expectedLen > core::A2UI_MAX_AUDIO_LEN) return false;
    if (WiFi.status() != WL_CONNECTED) return false;

    char fullUrl[160];
    std::snprintf(fullUrl, sizeof(fullUrl), "%s/api/cyd/audio/%lu",
                  url_, static_cast<unsigned long>(audioId));

    HTTPClient http;
    WiFiClient plain;
    WiFiClientSecure tls;
    if (!beginHttp(http, plain, tls, fullUrl)) return false;
    http.setTimeout(3500);
    attachAuthHeader(http, token_);

    const int code = http.GET();
    size_t totalRead = 0;
    if (code == 200) {
        WiFiClient* stream = http.getStreamPtr();
        int remaining = http.getSize();
        const uint32_t startMs = millis();
        while (http.connected() && (remaining > 0 || remaining == -1) &&
               totalRead < core::A2UI_MAX_AUDIO_LEN && (millis() - startMs) < 4000u) {
            const size_t avail = stream->available();
            if (avail > 0u) {
                const size_t space = core::A2UI_MAX_AUDIO_LEN - totalRead;
                const size_t toRead = (avail < space) ? avail : space;
                const int got = stream->readBytes(gAudioBuf + totalRead, toRead);
                if (got > 0) {
                    totalRead += static_cast<size_t>(got);
                    if (remaining > 0) remaining -= got;
                }
            } else {
                delay(2);
            }
        }
    }
    http.end();

    if (totalRead > 0u) {
        delay(25); // let Wi-Fi TCP ACK/FIN settle before SC8002B speaker amp ramps up
        audio.playPcm8k(gAudioBuf, totalRead);
        return true;
    }
    return false;
}

bool CydWifiSync::postAction(const uint8_t selfMac[6],
                             const char* surfaceId,
                             const char* actionId,
                             const char* payload) {
    if (!configured_ || !connected_ || WiFi.status() != WL_CONNECTED) return false;
    char body[256];
    core::formatCydActionJson(body, sizeof(body), selfMac, surfaceId, actionId, payload);

    char fullUrl[144];
    std::snprintf(fullUrl, sizeof(fullUrl), "%s/api/cyd/action", url_);

    HTTPClient http;
    WiFiClient plain;
    WiFiClientSecure tls;
    if (!beginHttp(http, plain, tls, fullUrl)) return false;
    http.setTimeout(4500);
    http.addHeader("Content-Type", "application/json");
    attachAuthHeader(http, token_);

    const int code = http.POST(
        const_cast<uint8_t*>(reinterpret_cast<const uint8_t*>(body)),
        std::strlen(body));
    http.end();
    return code >= 200 && code < 300;
}

void CydWifiSync::runWifiScanAndEmit() {
    const bool wasActive = isStaActive();
    if (wasActive) disconnect();

    struct ApRow { char ssid[33]; int rssi; int ch; const char* auth; };
    ApRow rows[16];
    size_t count = 0;

    const int n = WiFi.scanNetworks(false, false, false, 120);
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
}
