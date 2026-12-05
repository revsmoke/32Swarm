#include "WifiBridge.h"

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
constexpr uint32_t POLL_INTERVAL_MS = 2500;
constexpr uint32_t RECONNECT_INTERVAL_MS = 10000;

bool extractJsonField(const char* obj, const char* key, char* out, size_t outSize) {
    char pat[24];
    std::snprintf(pat, sizeof(pat), "\"%s\":", key);
    const char* p = std::strstr(obj, pat);
    if (!p) return false;
    p += std::strlen(pat);
    while (*p == ' ' || *p == '\t') ++p;
    if (*p == '"') {
        ++p;
        size_t i = 0;
        while (*p && *p != '"' && i + 1 < outSize) {
            if (*p == '\\' && *(p + 1)) ++p;
            out[i++] = *p++;
        }
        out[i] = '\0';
        return true;
    }
    size_t i = 0;
    while (*p && *p != ',' && *p != '}' && *p != ']' && i + 1 < outSize) {
        out[i++] = *p++;
    }
    out[i] = '\0';
    return i > 0;
}

} // namespace

void WifiBridge::begin() {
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

void WifiBridge::saveConfig(const char* ssid, const char* pass, const char* url, const char* token) {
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
    staStarted_ = false;
    connected_ = false;
}

bool WifiBridge::pollSync(bool usbDaemonActive, core::SuperSessionTable& sessions, uint32_t nowMs) {
    if (!configured_ || usbDaemonActive) {
        connected_ = false;
        return false;
    }

    if (WiFi.status() != WL_CONNECTED) {
        connected_ = false;
        if (!staStarted_ || (nowMs - lastConnectTryMs_) >= RECONNECT_INTERVAL_MS) {
            staStarted_ = true;
            lastConnectTryMs_ = nowMs;
            WiFi.begin(ssid_, pass_);
        }
        return false;
    }

    connected_ = true;
    if ((nowMs - lastPollMs_) < POLL_INTERVAL_MS) {
        return true;
    }
    lastPollMs_ = nowMs;

    char fullUrl[128];
    std::snprintf(fullUrl, sizeof(fullUrl), "%s/api/remote/sync", url_);

    HTTPClient http;
    WiFiClient plainClient;
    WiFiClientSecure tlsClient;
    const bool isHttps = (std::strncmp(fullUrl, "https://", 8) == 0);
    if (isHttps) {
        tlsClient.setInsecure();
        http.begin(tlsClient, fullUrl);
    } else {
        http.begin(plainClient, fullUrl);
    }
    http.setTimeout(1500);
    if (token_[0] != '\0') {
        char auth[80];
        std::snprintf(auth, sizeof(auth), "Bearer %s", token_);
        http.addHeader("Authorization", auth);
    }

    const int code = http.GET();
    if (code == 200) {
        String payload = http.getString();
        parseSyncResponse(payload.c_str(), sessions, nowMs);
    }
    http.end();
    return true;
}

bool WifiBridge::postEvent(const char* jsonBody) {
    if (!configured_ || !connected_ || !jsonBody || WiFi.status() != WL_CONNECTED) {
        return false;
    }
    char fullUrl[128];
    std::snprintf(fullUrl, sizeof(fullUrl), "%s/api/remote/event", url_);

    HTTPClient http;
    WiFiClient plainClient;
    WiFiClientSecure tlsClient;
    const bool isHttps = (std::strncmp(fullUrl, "https://", 8) == 0);
    if (isHttps) {
        tlsClient.setInsecure();
        http.begin(tlsClient, fullUrl);
    } else {
        http.begin(plainClient, fullUrl);
    }
    http.setTimeout(1500);
    http.addHeader("Content-Type", "application/json");
    if (token_[0] != '\0') {
        char auth[80];
        std::snprintf(auth, sizeof(auth), "Bearer %s", token_);
        http.addHeader("Authorization", auth);
    }

    const int code = http.POST(const_cast<uint8_t*>(reinterpret_cast<const uint8_t*>(jsonBody)),
                               std::strlen(jsonBody));
    http.end();
    return code >= 200 && code < 300;
}

void WifiBridge::parseSyncResponse(const char* body, core::SuperSessionTable& sessions, uint32_t nowMs) {
    if (!body) return;
    // Scan each flat {...} object containing a "sid" or "mac" field
    const char* p = body;
    while ((p = std::strchr(p, '{')) != nullptr) {
        const char* end = std::strchr(p, '}');
        if (!end) break;
        const size_t len = static_cast<size_t>(end - p + 1);
        if (len < 256) {
            char obj[256];
            std::memcpy(obj, p, len);
            obj[len] = '\0';

            char sid[40] = "", moodStr[16] = "", label[20] = "", sub[24] = "", slotStr[8] = "";
            if (extractJsonField(obj, "sid", sid, sizeof(sid)) &&
                extractJsonField(obj, "mood", moodStr, sizeof(moodStr))) {
                core::SwarmMood mood = core::SwarmMood::Idle;
                if (core::parseMoodString(moodStr, mood)) {
                    extractJsonField(obj, "label", label, sizeof(label));
                    extractJsonField(obj, "subtext", sub, sizeof(sub));
                    uint8_t slot = 0;
                    if (extractJsonField(obj, "slot", slotStr, sizeof(slotStr))) {
                        slot = static_cast<uint8_t>(std::atoi(slotStr));
                    }
                    sessions.upsertSession(sid, slot, mood, label, sub, nowMs);
                }
            }
        }
        p = end + 1;
    }
}
