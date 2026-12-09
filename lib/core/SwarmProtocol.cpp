#include "SwarmProtocol.h"

#include <cctype>
#include <cstdio>
#include <cstring>

namespace core {

namespace {

int hexNibble(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'A' && c <= 'F') return 10 + (c - 'A');
    if (c >= 'a' && c <= 'f') return 10 + (c - 'a');
    return -1;
}

void skipWs(const char*& p) {
    while (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n') {
        ++p;
    }
}

bool parseJsonString(const char*& p, char* out, size_t outSize) {
    skipWs(p);
    if (*p != '"') {
        return false;
    }
    ++p;
    size_t idx = 0;
    while (*p != '\0' && *p != '"') {
        char ch = *p++;
        if (ch == '\\') {
            if (*p == '\0') {
                return false;
            }
            char esc = *p++;
            if (esc == '"' || esc == '\\' || esc == '/') {
                ch = esc;
            } else if (esc == 'n') {
                ch = '\n';
            } else if (esc == 't') {
                ch = '\t';
            } else {
                ch = esc;
            }
        }
        if (out && outSize > 0 && idx + 1 < outSize) {
            out[idx++] = ch;
        }
    }
    if (*p != '"') {
        return false;
    }
    ++p;
    if (out && outSize > 0) {
        out[idx] = '\0';
    }
    return true;
}

bool parseJsonUint(const char*& p, uint32_t& outVal) {
    skipWs(p);
    if (*p < '0' || *p > '9') {
        return false;
    }
    uint32_t val = 0;
    while (*p >= '0' && *p <= '9') {
        val = val * 10u + static_cast<uint32_t>(*p - '0');
        ++p;
    }
    outVal = val;
    return true;
}

bool parseJsonBool(const char*& p, bool& outVal) {
    skipWs(p);
    if (std::strncmp(p, "true", 4) == 0) {
        p += 4;
        outVal = true;
        return true;
    }
    if (std::strncmp(p, "false", 5) == 0) {
        p += 5;
        outVal = false;
        return true;
    }
    return false;
}

bool skipJsonValue(const char*& p) {
    skipWs(p);
    if (*p == '"') {
        return parseJsonString(p, nullptr, 0);
    }
    if (*p == 't' && std::strncmp(p, "true", 4) == 0) {
        p += 4;
        return true;
    }
    if (*p == 'f' && std::strncmp(p, "false", 5) == 0) {
        p += 5;
        return true;
    }
    if (*p == 'n' && std::strncmp(p, "null", 4) == 0) {
        p += 4;
        return true;
    }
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

uint8_t computeChecksum(const SwarmPacket& pkt) {
    const uint8_t* raw = reinterpret_cast<const uint8_t*>(&pkt);
    uint8_t x = 0;
    for (size_t i = 0; i < sizeof(SwarmPacket) - 1; ++i) {
        x ^= raw[i];
    }
    return x;
}

void finalizePacket(SwarmPacket& pkt) {
    pkt.magic[0] = SWARM_MAGIC_0;
    pkt.magic[1] = SWARM_MAGIC_1;
    pkt.version = SWARM_PROTOCOL_VERSION;
    pkt.label[SWARM_LABEL_SIZE - 1] = '\0';
    pkt.subtext[SWARM_SUBTEXT_SIZE - 1] = '\0';
    pkt.checksum = computeChecksum(pkt);
}

bool validatePacket(const SwarmPacket& pkt) {
    if (pkt.magic[0] != SWARM_MAGIC_0 || pkt.magic[1] != SWARM_MAGIC_1) {
        return false;
    }
    if (pkt.version != SWARM_PROTOCOL_VERSION) {
        return false;
    }
    if (pkt.type < static_cast<uint8_t>(SwarmMsgType::Hello) ||
        pkt.type > static_cast<uint8_t>(SwarmMsgType::QuestionAnswer)) {
        return false;
    }
    if (pkt.mood >= static_cast<uint8_t>(SwarmMood::Count)) {
        return false;
    }
    if (pkt.gesture > static_cast<uint8_t>(SwarmGesture::Hold)) {
        return false;
    }
    return computeChecksum(pkt) == pkt.checksum;
}

void macToString(const uint8_t mac[6], char* out, size_t outSize) {
    if (!out || outSize == 0) {
        return;
    }
    if (!mac || outSize < 18) {
        out[0] = '\0';
        return;
    }
    std::snprintf(out, outSize, "%02X:%02X:%02X:%02X:%02X:%02X",
                  mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
}

void macToShortHex(const uint8_t mac[6], char* out, size_t outSize) {
    if (!out || outSize == 0) {
        return;
    }
    if (!mac || outSize < 5) {
        out[0] = '\0';
        return;
    }
    std::snprintf(out, outSize, "%02X%02X", mac[4], mac[5]);
}

bool parseMacString(const char* str, uint8_t outMac[6]) {
    if (!str || !outMac || std::strlen(str) != 17) {
        return false;
    }
    for (int i = 0; i < 6; ++i) {
        const int hi = hexNibble(str[i * 3]);
        const int lo = hexNibble(str[i * 3 + 1]);
        if (hi < 0 || lo < 0) {
            return false;
        }
        if (i < 5 && str[i * 3 + 2] != ':') {
            return false;
        }
        outMac[i] = static_cast<uint8_t>((hi << 4) | lo);
    }
    return true;
}

bool isBroadcastMac(const uint8_t mac[6]) {
    return mac && std::memcmp(mac, BROADCAST_MAC, 6) == 0;
}

bool macEquals(const uint8_t a[6], const uint8_t b[6]) {
    return a && b && std::memcmp(a, b, 6) == 0;
}

const char* moodToString(SwarmMood mood) {
    switch (mood) {
        case SwarmMood::Idle:       return "idle";
        case SwarmMood::Thinking:   return "thinking";
        case SwarmMood::Coding:     return "coding";
        case SwarmMood::NeedsInput: return "needs_input";
        case SwarmMood::Done:       return "done";
        case SwarmMood::Error:      return "error";
        case SwarmMood::Sleep:      return "sleep";
        default:                    return "idle";
    }
}

bool parseMoodString(const char* str, SwarmMood& outMood) {
    if (!str) {
        return false;
    }
    if (std::strcmp(str, "idle") == 0)        { outMood = SwarmMood::Idle; return true; }
    if (std::strcmp(str, "thinking") == 0)    { outMood = SwarmMood::Thinking; return true; }
    if (std::strcmp(str, "coding") == 0)      { outMood = SwarmMood::Coding; return true; }
    if (std::strcmp(str, "needs_input") == 0) { outMood = SwarmMood::NeedsInput; return true; }
    if (std::strcmp(str, "done") == 0)        { outMood = SwarmMood::Done; return true; }
    if (std::strcmp(str, "error") == 0)       { outMood = SwarmMood::Error; return true; }
    if (std::strcmp(str, "sleep") == 0)       { outMood = SwarmMood::Sleep; return true; }
    return false;
}

const char* gestureToString(SwarmGesture gesture) {
    switch (gesture) {
        case SwarmGesture::Click:  return "click";
        case SwarmGesture::Double: return "double";
        case SwarmGesture::Hold:   return "hold";
        case SwarmGesture::None:
        default:                   return "none";
    }
}

void copyCString(const char* src, char* dst, size_t dstSize) {
    if (!dst || dstSize == 0) {
        return;
    }
    if (!src) {
        dst[0] = '\0';
        return;
    }
    const size_t len = std::strlen(src);
    const size_t n = (len < dstSize - 1) ? len : (dstSize - 1);
    std::memcpy(dst, src, n);
    dst[n] = '\0';
}

bool parseDaemonCommand(const char* line, DaemonCommand& outCmd) {
    outCmd = DaemonCommand{};
    if (!line) {
        return false;
    }

    const char* p = line;
    skipWs(p);
    if (*p != '{') {
        return false;
    }
    ++p;

    char key[24];
    char valBuf[32];
    bool badField = false;

    while (true) {
        skipWs(p);
        if (*p == '}') {
            ++p;
            break;
        }
        if (!parseJsonString(p, key, sizeof(key))) {
            return false;
        }
        skipWs(p);
        if (*p != ':') {
            return false;
        }
        ++p;
        skipWs(p);

        if (std::strcmp(key, "type") == 0) {
            if (!parseJsonString(p, valBuf, sizeof(valBuf))) return false;
            if (std::strcmp(valBuf, "conductor_hello") == 0) {
                outCmd.type = DaemonCmdType::ConductorHello;
            } else if (std::strcmp(valBuf, "set_board") == 0) {
                outCmd.type = DaemonCmdType::SetBoard;
            } else if (std::strcmp(valBuf, "broadcast_mood") == 0) {
                outCmd.type = DaemonCmdType::BroadcastMood;
            } else if (std::strcmp(valBuf, "micro_message") == 0) {
                outCmd.type = DaemonCmdType::MicroMessage;
            } else if (std::strcmp(valBuf, "conductor_demote") == 0) {
                outCmd.type = DaemonCmdType::ConductorDemote;
            } else if (std::strcmp(valBuf, "question_ask") == 0) {
                outCmd.type = DaemonCmdType::QuestionAsk;
            } else if (std::strcmp(valBuf, "question_clear") == 0) {
                outCmd.type = DaemonCmdType::QuestionClear;
            } else {
                outCmd.type = DaemonCmdType::Invalid;
            }
        } else if (std::strcmp(key, "tick") == 0) {
            if (!parseJsonUint(p, outCmd.tick)) return false;
            outCmd.hasTick = true;
        } else if (std::strcmp(key, "mac") == 0) {
            if (!parseJsonString(p, valBuf, sizeof(valBuf))) return false;
            if (!parseMacString(valBuf, outCmd.mac)) {
                badField = true;
            } else {
                outCmd.hasMac = true;
            }
        } else if (std::strcmp(key, "slot") == 0) {
            uint32_t slotVal = 0;
            if (!parseJsonUint(p, slotVal)) return false;
            outCmd.slot = static_cast<uint8_t>(slotVal > 255u ? 255u : slotVal);
            outCmd.hasSlot = true;
        } else if (std::strcmp(key, "mood") == 0) {
            if (!parseJsonString(p, valBuf, sizeof(valBuf))) return false;
            if (!parseMoodString(valBuf, outCmd.mood)) {
                badField = true;
            } else {
                outCmd.hasMood = true;
            }
        } else if (std::strcmp(key, "label") == 0 || std::strcmp(key, "title") == 0 ||
                   std::strcmp(key, "prompt") == 0) {
            if (!parseJsonString(p, outCmd.label, sizeof(outCmd.label))) return false;
            outCmd.hasLabel = true;
        } else if (std::strcmp(key, "subtext") == 0 || std::strcmp(key, "text") == 0 ||
                   std::strcmp(key, "options") == 0) {
            if (!parseJsonString(p, outCmd.subtext, sizeof(outCmd.subtext))) return false;
            outCmd.hasSubtext = true;
        } else if (std::strcmp(key, "durationMs") == 0 || std::strcmp(key, "timeoutMs") == 0) {
            if (!parseJsonUint(p, outCmd.durationMs)) return false;
            outCmd.hasDurationMs = true;
        } else if (std::strcmp(key, "qid") == 0) {
            if (!parseJsonUint(p, outCmd.qid)) return false;
        } else if (std::strcmp(key, "superOnly") == 0) {
            if (!parseJsonBool(p, outCmd.superOnly)) return false;
        } else if (std::strcmp(key, "identify") == 0) {
            if (!parseJsonBool(p, outCmd.identify)) return false;
            outCmd.hasIdentify = true;
        } else {
            if (!skipJsonValue(p)) return false;
        }

        skipWs(p);
        if (*p == ',') {
            ++p;
            continue;
        }
        if (*p == '}') {
            ++p;
            break;
        }
        return false;
    }

    if (badField) {
        return false;
    }

    switch (outCmd.type) {
        case DaemonCmdType::ConductorHello:
            return true;
        case DaemonCmdType::SetBoard:
            return outCmd.hasMac;
        case DaemonCmdType::BroadcastMood:
            return outCmd.hasMood;
        case DaemonCmdType::MicroMessage:
            if (!outCmd.hasMac) {
                std::memcpy(outCmd.mac, BROADCAST_MAC, 6);
                outCmd.hasMac = true;
            }
            return outCmd.hasSubtext || outCmd.hasLabel;
        case DaemonCmdType::ConductorDemote:
            return true;
        case DaemonCmdType::QuestionAsk:
            if (!outCmd.hasMac) {
                std::memcpy(outCmd.mac, BROADCAST_MAC, 6);
                outCmd.hasMac = true;
            }
            if (!outCmd.hasDurationMs) outCmd.durationMs = 60000u;
            return outCmd.qid > 0u && outCmd.hasLabel;
        case DaemonCmdType::QuestionClear:
            return true;
        case DaemonCmdType::Invalid:
        default:
            return false;
    }
}

size_t formatBoardSeenJson(char* out, size_t outSize,
                           const uint8_t mac[6], bool isConductor,
                           uint8_t slot, SwarmMood mood,
                           bool showingLabel, bool sleeping,
                           int8_t rssi, uint32_t uptimeMs) {
    if (!out || outSize == 0) {
        return 0;
    }
    char macStr[18];
    macToString(mac, macStr, sizeof(macStr));
    const int n = std::snprintf(
        out, outSize,
        "{\"type\":\"board_seen\",\"mac\":\"%s\",\"role\":\"%s\","
        "\"slot\":%u,\"mood\":\"%s\",\"showingLabel\":%s,\"sleeping\":%s,"
        "\"rssi\":%d,\"uptime\":%lu}",
        macStr,
        isConductor ? "conductor" : "satellite",
        static_cast<unsigned>(slot),
        moodToString(mood),
        showingLabel ? "true" : "false",
        sleeping ? "true" : "false",
        static_cast<int>(rssi),
        static_cast<unsigned long>(uptimeMs));
    return (n > 0) ? static_cast<size_t>(n) : 0;
}

size_t formatButtonEventJson(char* out, size_t outSize,
                             const uint8_t mac[6], SwarmGesture gesture,
                             bool showingLabel, bool sleeping, bool acked) {
    if (!out || outSize == 0) {
        return 0;
    }
    char macStr[18];
    macToString(mac, macStr, sizeof(macStr));
    const int n = std::snprintf(
        out, outSize,
        "{\"type\":\"button\",\"mac\":\"%s\",\"gesture\":\"%s\","
        "\"showingLabel\":%s,\"sleeping\":%s,\"acked\":%s}",
        macStr,
        gestureToString(gesture),
        showingLabel ? "true" : "false",
        sleeping ? "true" : "false",
        acked ? "true" : "false");
    return (n > 0) ? static_cast<size_t>(n) : 0;
}

size_t formatQuestionAnswerJson(char* out, size_t outSize,
                                const uint8_t mac[6], uint32_t qid,
                                int answerIndex, const char* option,
                                bool cancelled, const char* via,
                                int rssi, float snr) {
    if (!out || outSize == 0) return 0;
    char macStr[18];
    macToString(mac, macStr, sizeof(macStr));
    char escOpt[36];
    size_t ei = 0;
    if (!cancelled && option) {
        for (const unsigned char* s = reinterpret_cast<const unsigned char*>(option); *s != '\0'; ++s) {
            if (*s < 0x20u) continue;
            if (*s == '"' || *s == '\\') {
                if (ei + 2 >= sizeof(escOpt)) break;
                escOpt[ei++] = '\\';
                escOpt[ei++] = static_cast<char>(*s);
            } else {
                if (ei + 1 >= sizeof(escOpt)) break;
                escOpt[ei++] = static_cast<char>(*s);
            }
        }
    }
    escOpt[ei] = '\0';
    const int idx = cancelled ? -1 : answerIndex;
    const int n = std::snprintf(
        out, outSize,
        "{\"type\":\"question_answer\",\"mac\":\"%s\",\"qid\":%lu,"
        "\"index\":%d,\"option\":\"%s\",\"cancelled\":%s,"
        "\"via\":\"%s\",\"rssi\":%d,\"snr\":%.1f}",
        macStr, static_cast<unsigned long>(qid), idx, escOpt,
        cancelled ? "true" : "false", via ? via : "usb",
        rssi, static_cast<double>(snr));
    return (n > 0) ? static_cast<size_t>(n) : 0;
}

} // namespace core
