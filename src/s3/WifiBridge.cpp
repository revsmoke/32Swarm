#include "WifiBridge.h"

#include <Arduino.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <cstdio>
#include <cstring>
#include <esp_wifi.h>

#include "LoraProtocol.h"

namespace {

constexpr const char* NVS_NS = "swarm_wifi";
constexpr uint32_t POLL_INTERVAL_MS = 2000;
constexpr uint32_t RECONNECT_INTERVAL_MS = 10000;

bool extractJsonField(const char* obj, const char* key, char* out, size_t outSize) {
    char pat[28];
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

const char* findJsonArraySpan(const char* body, const char* key, const char*& outEnd) {
    char pat[28];
    std::snprintf(pat, sizeof(pat), "\"%s\"", key);
    const char* p = std::strstr(body, pat);
    if (!p) return nullptr;
    p = std::strchr(p + std::strlen(pat), '[');
    if (!p) return nullptr;
    int depth = 0;
    bool inStr = false;
    for (const char* q = p; *q; ++q) {
        if (*q == '"' && (q == p || *(q - 1) != '\\')) inStr = !inStr;
        if (inStr) continue;
        if (*q == '[') ++depth;
        else if (*q == ']') {
            --depth;
            if (depth == 0) { outEnd = q; return p + 1; }
        }
    }
    return nullptr;
}

bool sessionUnchanged(const core::SuperSessionTable& sessions, const char* shortSid,
                      uint8_t slot, core::SwarmMood mood, const char* label, const char* sub) {
    for (size_t i = 0; i < sessions.count(); ++i) {
        const auto* e = sessions.entryAt(i);
        if (e && std::strcmp(e->sid, shortSid) == 0) {
            return e->slot == slot && e->mood == mood &&
                   std::strcmp(e->label, label[0] ? label : "Agent") == 0 &&
                   std::strcmp(e->subtext, sub) == 0;
        }
    }
    return false;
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

void WifiBridge::disconnectAndRestoreChannel(uint8_t espNowChannel) {
    if (!staStarted_ && !connected_ && WiFi.status() != WL_CONNECTED) return;
    WiFi.disconnect(false);
    staStarted_ = false;
    connected_ = false;
    delay(20);
    esp_wifi_set_promiscuous(true);
    esp_wifi_set_channel(espNowChannel, WIFI_SECOND_CHAN_NONE);
    esp_wifi_set_promiscuous(false);
}

int WifiBridge::rssi() const {
    return connected_ ? static_cast<int>(WiFi.RSSI()) : 0;
}

bool WifiBridge::pollSync(bool usbDaemonActive,
                          const uint8_t selfMac[6], uint8_t battPct, uint16_t battMv,
                          core::SuperSessionTable& sessions, uint32_t nowMs,
                          WifiSyncOutcome& out,
                          void (*onCommand)(const char* cmdJson, uint32_t nowMs)) {
    out = WifiSyncOutcome{};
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
    if ((nowMs - lastPollMs_) < POLL_INTERVAL_MS) return true;
    lastPollMs_ = nowMs;

    char macStr[18];
    core::macToString(selfMac, macStr, sizeof(macStr));
    char fullUrl[192];
    std::snprintf(fullUrl, sizeof(fullUrl),
                  "%s/api/remote/sync?mac=%s&battPct=%u&battMv=%u&sessions=%u",
                  url_, macStr, static_cast<unsigned>(battPct),
                  static_cast<unsigned>(battMv), static_cast<unsigned>(sessions.count()));

    String payload;
    const int code = runHttp(fullUrl, 1500, token_, [&](HTTPClient& http) {
        const int c = http.GET();
        if (c == 200) payload = http.getString();
        return c;
    });
    if (code == 200) {
        out.httpOk = true;
        parseSyncResponse(payload.c_str(), sessions, nowMs, out, onCommand);
    }
    return true;
}

bool WifiBridge::postEvent(const char* jsonBody) {
    if (!configured_ || !connected_ || !jsonBody || WiFi.status() != WL_CONNECTED) return false;
    char fullUrl[128];
    std::snprintf(fullUrl, sizeof(fullUrl), "%s/api/remote/event", url_);

    const int code = runHttp(fullUrl, 1500, token_, [&](HTTPClient& http) {
        http.addHeader("Content-Type", "application/json");
        return http.POST(const_cast<uint8_t*>(reinterpret_cast<const uint8_t*>(jsonBody)),
                         std::strlen(jsonBody));
    });
    return code >= 200 && code < 300;
}

void WifiBridge::parseSyncResponse(const char* body, core::SuperSessionTable& sessions,
                                   uint32_t nowMs, WifiSyncOutcome& out,
                                   void (*onCommand)(const char* cmdJson, uint32_t nowMs)) {
    if (!body) return;
    if (std::strstr(body, "\"promoteConductor\":true") != nullptr ||
        std::strstr(body, "\"promoteConductor\": true") != nullptr) {
        out.promotedConductor = true;
    }

    const char* sesEnd = nullptr;
    const char* sesStart = findJsonArraySpan(body, "sessions", sesEnd);
    const char* p = sesStart ? sesStart : body;
    const char* limit = sesStart ? sesEnd : (body + std::strlen(body));
    while (p < limit) {
        const char* open = std::strchr(p, '{');
        if (!open || open >= limit) break;
        const char* close = std::strchr(open, '}');
        if (!close || close >= limit) break;
        const size_t len = static_cast<size_t>(close - open + 1);
        if (len < 256) {
            char obj[256];
            std::memcpy(obj, open, len);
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
                    char shortSid[core::LORA_SID_SIZE];
                    core::shortenSessionId(sid, shortSid, sizeof(shortSid));
                    const bool changed = !sessionUnchanged(sessions, shortSid, slot, mood, label, sub);
                    sessions.upsertSession(sid, slot, mood, label, sub, nowMs);
                    if (changed && out.changedCount < core::MAX_SUPER_SESSIONS) {
                        for (size_t idx = 0; idx < sessions.count(); ++idx) {
                            const auto* e = sessions.entryAt(idx);
                            if (e && std::strcmp(e->sid, shortSid) == 0) {
                                out.changedIndices[out.changedCount++] = static_cast<uint8_t>(idx);
                                break;
                            }
                        }
                    }
                }
            }
        }
        p = close + 1;
    }

    if (onCommand) {
        const char* cmdEnd = nullptr;
        const char* cmdStart = findJsonArraySpan(body, "commands", cmdEnd);
        const char* cp = cmdStart;
        while (cp && cp < cmdEnd) {
            const char* open = std::strchr(cp, '{');
            if (!open || open >= cmdEnd) break;
            const char* close = std::strchr(open, '}');
            if (!close || close >= cmdEnd) break;
            const size_t len = static_cast<size_t>(close - open + 1);
            if (len < 256) {
                char obj[256];
                std::memcpy(obj, open, len);
                obj[len] = '\0';
                onCommand(obj, nowMs);
            }
            cp = close + 1;
        }
    }
}
