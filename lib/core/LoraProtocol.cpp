#include "LoraProtocol.h"

#include <cstdio>
#include <cstring>

namespace core {

namespace {

void skipWs(const char*& p) {
    while (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n') {
        ++p;
    }
}

bool parseJsonStr(const char*& p, char* out, size_t outSize) {
    skipWs(p);
    if (*p != '"') return false;
    ++p;
    size_t idx = 0;
    while (*p != '\0' && *p != '"') {
        char ch = *p++;
        if (ch == '\\') {
            if (*p == '\0') return false;
            char esc = *p++;
            if (esc == '"' || esc == '\\' || esc == '/') ch = esc;
            else if (esc == 'n') ch = '\n';
            else if (esc == 't') ch = '\t';
            else ch = esc;
        }
        if (out && outSize > 0 && idx + 1 < outSize) {
            out[idx++] = ch;
        }
    }
    if (*p != '"') return false;
    ++p;
    if (out && outSize > 0) out[idx] = '\0';
    return true;
}

bool parseJsonUint(const char*& p, uint32_t& outVal) {
    skipWs(p);
    if (*p < '0' || *p > '9') return false;
    uint32_t v = 0;
    while (*p >= '0' && *p <= '9') {
        v = v * 10u + static_cast<uint32_t>(*p - '0');
        ++p;
    }
    outVal = v;
    return true;
}

bool skipJsonVal(const char*& p) {
    skipWs(p);
    if (*p == '"') return parseJsonStr(p, nullptr, 0);
    if (std::strncmp(p, "true", 4) == 0)  { p += 4; return true; }
    if (std::strncmp(p, "false", 5) == 0) { p += 5; return true; }
    if (std::strncmp(p, "null", 4) == 0)  { p += 4; return true; }
    if (*p == '-' || (*p >= '0' && *p <= '9')) {
        if (*p == '-') ++p;
        if (*p < '0' || *p > '9') return false;
        while ((*p >= '0' && *p <= '9') || *p == '.' || *p == 'e' || *p == 'E' || *p == '+' || *p == '-') {
            ++p;
        }
        return true;
    }
    return false;
}

} // namespace

uint16_t computeCrc16(const uint8_t* data, size_t len) {
    uint16_t crc = 0xFFFFu;
    if (!data) return crc;
    for (size_t i = 0; i < len; ++i) {
        crc ^= static_cast<uint16_t>(data[i]) << 8;
        for (int b = 0; b < 8; ++b) {
            if (crc & 0x8000u) {
                crc = static_cast<uint16_t>((crc << 1) ^ 0x1021u);
            } else {
                crc = static_cast<uint16_t>(crc << 1);
            }
        }
    }
    return crc;
}

void finalizeLoraPacket(LoraSwarmPacket& pkt) {
    pkt.magic[0] = LORA_MAGIC_0;
    pkt.magic[1] = LORA_MAGIC_1;
    pkt.version = LORA_PROTOCOL_VERSION;
    pkt.sid[LORA_SID_SIZE - 1] = '\0';
    pkt.label[SWARM_LABEL_SIZE - 1] = '\0';
    pkt.subtext[SWARM_SUBTEXT_SIZE - 1] = '\0';
    pkt.crc16 = computeCrc16(reinterpret_cast<const uint8_t*>(&pkt), sizeof(LoraSwarmPacket) - sizeof(uint16_t));
}

bool validateLoraPacket(const LoraSwarmPacket& pkt) {
    if (pkt.magic[0] != LORA_MAGIC_0 || pkt.magic[1] != LORA_MAGIC_1) return false;
    if (pkt.version != LORA_PROTOCOL_VERSION) return false;
    if (pkt.type < static_cast<uint8_t>(LoraMsgType::SessionSync) ||
        pkt.type > static_cast<uint8_t>(LoraMsgType::QuestionAnswer)) {
        return false;
    }
    if (pkt.mood >= static_cast<uint8_t>(SwarmMood::Count)) return false;
    if (pkt.action > static_cast<uint8_t>(RemoteAction::Sleep)) return false;
    const uint16_t expected =
        computeCrc16(reinterpret_cast<const uint8_t*>(&pkt), sizeof(LoraSwarmPacket) - sizeof(uint16_t));
    return expected == pkt.crc16;
}

LoraSwarmPacket buildSuperIdentifyLoraPacket(const uint8_t srcMac[6],
                                             const uint8_t targetMac[6],
                                             uint16_t seq) {
    LoraSwarmPacket pkt{};
    pkt.type = static_cast<uint8_t>(LoraMsgType::SuperIdentify);
    pkt.seq = seq;
    if (srcMac) {
        std::memcpy(pkt.srcMac, srcMac, 6);
    }
    macToString(targetMac ? targetMac : BROADCAST_MAC, pkt.subtext, sizeof(pkt.subtext));
    finalizeLoraPacket(pkt);
    return pkt;
}

LoraSwarmPacket buildMicroMessageLoraPacket(const uint8_t srcMac[6],
                                            const uint8_t* targetMacOrNull,
                                            const char* title, const char* text,
                                            SwarmMood mood, uint8_t durationSec,
                                            uint16_t seq) {
    LoraSwarmPacket pkt{};
    pkt.type = static_cast<uint8_t>(LoraMsgType::MicroMessage);
    pkt.seq = seq;
    if (srcMac) {
        std::memcpy(pkt.srcMac, srcMac, 6);
    }
    const uint8_t clamped = (durationSec == 0) ? 8u : ((durationSec < 2u) ? 2u : ((durationSec > 30u) ? 30u : durationSec));
    pkt.slot = clamped;
    pkt.mood = static_cast<uint8_t>(mood);
    if (!targetMacOrNull || isBroadcastMac(targetMacOrNull)) {
        copyCString("ALL", pkt.sid, sizeof(pkt.sid));
    } else {
        macToShortHex(targetMacOrNull, pkt.sid, sizeof(pkt.sid));
    }
    copyCString((title && title[0] != '\0') ? title : "MSG", pkt.label, sizeof(pkt.label));
    copyCString(text ? text : "", pkt.subtext, sizeof(pkt.subtext));
    finalizeLoraPacket(pkt);
    return pkt;
}

LoraSwarmPacket buildQuestionAskLoraPacket(const uint8_t srcMac[6],
                                           const uint8_t* targetMacOrNull,
                                           uint32_t qid, const char* prompt,
                                           const char* pipeOptions,
                                           uint8_t optionCount,
                                           uint32_t timeoutMs, uint16_t seq) {
    LoraSwarmPacket pkt{};
    pkt.type = static_cast<uint8_t>(LoraMsgType::QuestionAsk);
    pkt.seq = seq;
    if (srcMac) std::memcpy(pkt.srcMac, srcMac, 6);
    pkt.battMv = static_cast<uint16_t>(qid & 0xFFFFu);
    const uint32_t sec = (timeoutMs == 0u) ? 60u : ((timeoutMs + 500u) / 1000u);
    pkt.slot = static_cast<uint8_t>((sec < 5u) ? 5u : ((sec > 255u) ? 255u : sec));
    pkt.mood = (optionCount >= 2u && optionCount <= 4u) ? optionCount : 2u;
    if (!targetMacOrNull || isBroadcastMac(targetMacOrNull)) {
        copyCString("*", pkt.sid, sizeof(pkt.sid));
    } else {
        macToShortHex(targetMacOrNull, pkt.sid, sizeof(pkt.sid));
    }
    copyCString((prompt && prompt[0] != '\0') ? prompt : "Confirm?", pkt.label, sizeof(pkt.label));
    copyCString((pipeOptions && pipeOptions[0] != '\0') ? pipeOptions : "Yes|No", pkt.subtext, sizeof(pkt.subtext));
    finalizeLoraPacket(pkt);
    return pkt;
}

LoraSwarmPacket buildQuestionClearLoraPacket(const uint8_t srcMac[6],
                                             uint32_t qid, uint16_t seq) {
    LoraSwarmPacket pkt{};
    pkt.type = static_cast<uint8_t>(LoraMsgType::QuestionClear);
    pkt.seq = seq;
    if (srcMac) std::memcpy(pkt.srcMac, srcMac, 6);
    pkt.battMv = static_cast<uint16_t>(qid & 0xFFFFu);
    copyCString("*", pkt.sid, sizeof(pkt.sid));
    finalizeLoraPacket(pkt);
    return pkt;
}

LoraSwarmPacket buildQuestionAnswerLoraPacket(const uint8_t srcMac[6],
                                              uint32_t qid, uint8_t answerIndex,
                                              const char* optionText, uint16_t seq) {
    LoraSwarmPacket pkt{};
    pkt.type = static_cast<uint8_t>(LoraMsgType::QuestionAnswer);
    pkt.seq = seq;
    if (srcMac) std::memcpy(pkt.srcMac, srcMac, 6);
    pkt.battMv = static_cast<uint16_t>(qid & 0xFFFFu);
    pkt.slot = answerIndex;
    copyCString((answerIndex != 255u && optionText) ? optionText : "", pkt.label, sizeof(pkt.label));
    finalizeLoraPacket(pkt);
    return pkt;
}

const char* actionToString(RemoteAction action) {
    switch (action) {
        case RemoteAction::Ack:     return "ack";
        case RemoteAction::Ping:    return "ping";
        case RemoteAction::Promote: return "promote";
        case RemoteAction::Sleep:   return "sleep";
        case RemoteAction::None:
        default:                    return "none";
    }
}

bool parseActionString(const char* str, RemoteAction& outAction) {
    if (!str) return false;
    if (std::strcmp(str, "none") == 0)    { outAction = RemoteAction::None; return true; }
    if (std::strcmp(str, "ack") == 0)     { outAction = RemoteAction::Ack; return true; }
    if (std::strcmp(str, "ping") == 0)    { outAction = RemoteAction::Ping; return true; }
    if (std::strcmp(str, "promote") == 0) { outAction = RemoteAction::Promote; return true; }
    if (std::strcmp(str, "sleep") == 0)   { outAction = RemoteAction::Sleep; return true; }
    return false;
}

void shortenSessionId(const char* src, char* dst, size_t dstSize) {
    if (!dst || dstSize == 0) return;
    if (!src) { dst[0] = '\0'; return; }
    const size_t limit = dstSize - 1;
    const size_t len = std::strlen(src);
    if (len <= limit) {
        std::memcpy(dst, src, len);
        dst[len] = '\0';
    } else {
        std::memcpy(dst, src + (len - limit), limit);
        dst[limit] = '\0';
    }
}

bool parseSuperDaemonCommand(const char* line, SuperDaemonCommand& outCmd) {
    outCmd = SuperDaemonCommand{};
    if (!line) return false;

    const char* p = line;
    skipWs(p);
    if (*p != '{') return false;
    ++p;

    char key[24];
    char valBuf[64];
    bool badField = false;

    while (true) {
        skipWs(p);
        if (*p == '}') { ++p; break; }
        if (!parseJsonStr(p, key, sizeof(key))) return false;
        skipWs(p);
        if (*p != ':') return false;
        ++p;
        skipWs(p);

        if (std::strcmp(key, "type") == 0) {
            if (!parseJsonStr(p, valBuf, sizeof(valBuf))) return false;
            if (std::strcmp(valBuf, "session_sync") == 0)        outCmd.type = SuperDaemonCmdType::SessionSync;
            else if (std::strcmp(valBuf, "session_remove") == 0) outCmd.type = SuperDaemonCmdType::SessionRemove;
            else if (std::strcmp(valBuf, "wifi_config") == 0)    outCmd.type = SuperDaemonCmdType::WifiConfig;
            else if (std::strcmp(valBuf, "super_identify") == 0) outCmd.type = SuperDaemonCmdType::SuperIdentify;
            else if (std::strcmp(valBuf, "wifi_scan") == 0)      outCmd.type = SuperDaemonCmdType::WifiScan;
            else                                                 outCmd.type = SuperDaemonCmdType::Invalid;
        } else if (std::strcmp(key, "mac") == 0) {
            if (!parseJsonStr(p, valBuf, sizeof(valBuf))) return false;
            if (!parseMacString(valBuf, outCmd.mac)) badField = true;
            else outCmd.hasMac = true;
        } else if (std::strcmp(key, "sid") == 0) {
            if (!parseJsonStr(p, valBuf, sizeof(valBuf))) return false;
            shortenSessionId(valBuf, outCmd.sid, sizeof(outCmd.sid));
            outCmd.hasSid = (outCmd.sid[0] != '\0');
        } else if (std::strcmp(key, "slot") == 0) {
            uint32_t v = 0;
            if (!parseJsonUint(p, v)) return false;
            outCmd.slot = static_cast<uint8_t>(v > 255u ? 255u : v);
            outCmd.hasSlot = true;
        } else if (std::strcmp(key, "mood") == 0) {
            if (!parseJsonStr(p, valBuf, sizeof(valBuf))) return false;
            if (!parseMoodString(valBuf, outCmd.mood)) badField = true;
            else outCmd.hasMood = true;
        } else if (std::strcmp(key, "label") == 0) {
            if (!parseJsonStr(p, outCmd.label, sizeof(outCmd.label))) return false;
            outCmd.hasLabel = true;
        } else if (std::strcmp(key, "subtext") == 0) {
            if (!parseJsonStr(p, outCmd.subtext, sizeof(outCmd.subtext))) return false;
            outCmd.hasSubtext = true;
        } else if (std::strcmp(key, "ssid") == 0) {
            if (!parseJsonStr(p, outCmd.ssid, sizeof(outCmd.ssid))) return false;
            outCmd.hasSsid = true;
        } else if (std::strcmp(key, "pass") == 0) {
            if (!parseJsonStr(p, outCmd.pass, sizeof(outCmd.pass))) return false;
            outCmd.hasPass = true;
        } else if (std::strcmp(key, "url") == 0) {
            if (!parseJsonStr(p, outCmd.url, sizeof(outCmd.url))) return false;
            outCmd.hasUrl = true;
        } else if (std::strcmp(key, "token") == 0) {
            if (!parseJsonStr(p, outCmd.token, sizeof(outCmd.token))) return false;
            outCmd.hasToken = true;
        } else {
            if (!skipJsonVal(p)) return false;
        }

        skipWs(p);
        if (*p == ',') { ++p; continue; }
        if (*p == '}') { ++p; break; }
        return false;
    }

    if (badField) return false;
    switch (outCmd.type) {
        case SuperDaemonCmdType::SessionSync:   return outCmd.hasSid;
        case SuperDaemonCmdType::SessionRemove: return outCmd.hasSid;
        case SuperDaemonCmdType::WifiConfig:    return outCmd.hasSsid || outCmd.hasUrl;
        case SuperDaemonCmdType::SuperIdentify: return outCmd.hasMac;
        case SuperDaemonCmdType::WifiScan:      return true;
        case SuperDaemonCmdType::Invalid:
        default:                                return false;
    }
}

size_t formatSuperSeenJson(char* out, size_t outSize,
                           const uint8_t mac[6], bool isConductor,
                           int rssi, float snr,
                           uint8_t battPct, uint16_t battMv,
                           uint8_t sessions, uint32_t uptimeMs) {
    if (!out || outSize == 0) return 0;
    char macStr[18];
    macToString(mac, macStr, sizeof(macStr));
    const int n = std::snprintf(
        out, outSize,
        "{\"type\":\"super_seen\",\"mac\":\"%s\",\"role\":\"%s\","
        "\"rssi\":%d,\"snr\":%.1f,\"battPct\":%u,\"battMv\":%u,"
        "\"sessions\":%u,\"uptime\":%lu}",
        macStr,
        isConductor ? "super_conductor" : "super_satellite",
        rssi, static_cast<double>(snr),
        static_cast<unsigned>(battPct), static_cast<unsigned>(battMv),
        static_cast<unsigned>(sessions), static_cast<unsigned long>(uptimeMs));
    return (n > 0) ? static_cast<size_t>(n) : 0;
}

size_t formatRemoteActionJson(char* out, size_t outSize,
                              const uint8_t mac[6], const char* sid,
                              RemoteAction action, int rssi, float snr) {
    if (!out || outSize == 0) return 0;
    char macStr[18];
    macToString(mac, macStr, sizeof(macStr));
    const int n = std::snprintf(
        out, outSize,
        "{\"type\":\"remote_action\",\"mac\":\"%s\",\"sid\":\"%s\","
        "\"action\":\"%s\",\"rssi\":%d,\"snr\":%.1f}",
        macStr, sid ? sid : "", actionToString(action),
        rssi, static_cast<double>(snr));
    return (n > 0) ? static_cast<size_t>(n) : 0;
}

size_t formatWifiApJson(char* out, size_t outSize,
                        const char* ssid, int rssi, int channel, const char* authStr) {
    if (!out || outSize == 0) return 0;
    char esc[72];
    size_t ei = 0;
    if (ssid) {
        for (const unsigned char* s = reinterpret_cast<const unsigned char*>(ssid); *s != '\0'; ++s) {
            if (*s < 0x20u) continue;
            if (*s == '"' || *s == '\\') {
                if (ei + 2 >= sizeof(esc)) break;
                esc[ei++] = '\\';
                esc[ei++] = static_cast<char>(*s);
            } else {
                if (ei + 1 >= sizeof(esc)) break;
                esc[ei++] = static_cast<char>(*s);
            }
        }
    }
    esc[ei] = '\0';
    const int n = std::snprintf(
        out, outSize,
        "{\"type\":\"wifi_ap\",\"ssid\":\"%s\",\"rssi\":%d,\"ch\":%d,\"auth\":\"%s\"}",
        esc, rssi, channel, authStr ? authStr : "UNKNOWN");
    return (n > 0) ? static_cast<size_t>(n) : 0;
}

size_t formatWifiScanDoneJson(char* out, size_t outSize, uint16_t count) {
    if (!out || outSize == 0) return 0;
    const int n = std::snprintf(out, outSize, "{\"type\":\"wifi_scan_done\",\"count\":%u}",
                                static_cast<unsigned>(count));
    return (n > 0) ? static_cast<size_t>(n) : 0;
}

bool SuperPacketDeduper::accept(const uint8_t srcMac[6], uint16_t seq, uint8_t type) {
    if (!srcMac) return false;
    for (size_t i = 0; i < CAPACITY; ++i) {
        if (ring_[i].used && ring_[i].seq == seq && ring_[i].type == type &&
            macEquals(ring_[i].srcMac, srcMac)) {
            return false;
        }
    }
    Entry& slot = ring_[writeIdx_];
    std::memcpy(slot.srcMac, srcMac, 6);
    slot.seq = seq;
    slot.type = type;
    slot.used = true;
    writeIdx_ = (writeIdx_ + 1u) % CAPACITY;
    return true;
}

void SuperPacketDeduper::reset() {
    for (size_t i = 0; i < CAPACITY; ++i) {
        ring_[i] = Entry{};
    }
    writeIdx_ = 0;
}

} // namespace core
