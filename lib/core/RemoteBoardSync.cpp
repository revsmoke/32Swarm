#include "RemoteBoardSync.h"

#include <cctype>
#include <cstdlib>
#include <cstring>

namespace core {
namespace {

void skipWs(const char*& p) {
    while (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n') {
        ++p;
    }
}

bool parseJsonString(const char*& p, char* out, size_t outSize) {
    if (*p != '"') return false;
    ++p;
    size_t i = 0;
    while (*p != '\0' && *p != '"') {
        char ch = *p++;
        if (ch == '\\') {
            if (*p == '\0') return false;
            const char esc = *p++;
            switch (esc) {
                case '"':  ch = '"';  break;
                case '\\': ch = '\\'; break;
                case '/':  ch = '/';  break;
                case 'n':  ch = '\n'; break;
                case 'r':  ch = '\r'; break;
                case 't':  ch = '\t'; break;
                default:   ch = esc;  break;
            }
        }
        if (out && outSize > 0 && i + 1 < outSize) {
            out[i++] = ch;
        }
    }
    if (*p != '"') return false;
    ++p;
    if (out && outSize > 0) {
        out[i] = '\0';
    }
    return true;
}

bool parseJsonUint32(const char*& p, uint32_t& outVal) {
    if (*p == '-') return false;
    if (!std::isdigit(static_cast<unsigned char>(*p))) return false;
    char* endPtr = nullptr;
    const unsigned long v = std::strtoul(p, &endPtr, 10);
    if (endPtr == p) return false;
    p = endPtr;
    outVal = static_cast<uint32_t>(v);
    return true;
}

bool parseJsonBool(const char*& p, bool& outVal) {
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
    if (*p == '{' || *p == '[') {
        const char openCh = *p++;
        const char closeCh = (openCh == '{') ? '}' : ']';
        int depth = 1;
        while (*p != '\0' && depth > 0) {
            if (*p == '"') {
                if (!parseJsonString(p, nullptr, 0)) return false;
                continue;
            }
            if (*p == openCh) ++depth;
            else if (*p == closeCh) --depth;
            ++p;
        }
        return depth == 0;
    }
    const char* start = p;
    while (*p != '\0' && *p != ',' && *p != '}' && *p != ']' &&
           *p != ' ' && *p != '\t' && *p != '\r' && *p != '\n') {
        ++p;
    }
    return p > start;
}

} // namespace

bool parseRemoteBoardSyncJson(const char* body, RemoteBoardSyncData& out) {
    out = RemoteBoardSyncData{};
    if (!body) return false;

    const char* p = body;
    skipWs(p);
    if (*p != '{') return false;
    ++p;

    skipWs(p);
    if (*p == '}') return true;

    while (*p != '\0') {
        skipWs(p);
        char key[28] = "";
        if (!parseJsonString(p, key, sizeof(key))) {
            out = RemoteBoardSyncData{};
            return false;
        }
        skipWs(p);
        if (*p != ':') {
            out = RemoteBoardSyncData{};
            return false;
        }
        ++p;
        skipWs(p);

        bool valOk = true;
        if (std::strcmp(key, "ok") == 0) {
            valOk = parseJsonBool(p, out.ok);
        } else if (std::strcmp(key, "tick") == 0) {
            if (parseJsonUint32(p, out.tick)) out.hasTick = true;
            else valOk = skipJsonValue(p);
        } else if (std::strcmp(key, "slot") == 0) {
            uint32_t v = 0;
            if (parseJsonUint32(p, v)) {
                out.slot = static_cast<uint8_t>(v);
                out.hasSlot = true;
            } else {
                valOk = skipJsonValue(p);
            }
        } else if (std::strcmp(key, "mood") == 0) {
            char moodBuf[20] = "";
            if (*p == '"' && parseJsonString(p, moodBuf, sizeof(moodBuf))) {
                SwarmMood parsed = SwarmMood::Idle;
                if (parseMoodString(moodBuf, parsed)) {
                    out.mood = parsed;
                    out.hasMood = true;
                }
            } else {
                valOk = skipJsonValue(p);
            }
        } else if (std::strcmp(key, "label") == 0) {
            if (*p == '"') {
                valOk = parseJsonString(p, out.label, sizeof(out.label));
                if (valOk) out.hasLabel = true;
            } else {
                valOk = skipJsonValue(p);
            }
        } else if (std::strcmp(key, "subtext") == 0) {
            if (*p == '"') {
                valOk = parseJsonString(p, out.subtext, sizeof(out.subtext));
                if (valOk) out.hasSubtext = true;
            } else {
                valOk = skipJsonValue(p);
            }
        } else if (std::strcmp(key, "identifySeq") == 0) {
            if (!parseJsonUint32(p, out.identifySeq)) valOk = skipJsonValue(p);
        } else if (std::strcmp(key, "identifyActive") == 0) {
            if (!parseJsonBool(p, out.identifyActive)) valOk = skipJsonValue(p);
        } else if (std::strcmp(key, "microMsgSeq") == 0) {
            if (!parseJsonUint32(p, out.microMsgSeq)) valOk = skipJsonValue(p);
        } else if (std::strcmp(key, "microMsgTitle") == 0) {
            if (*p == '"') valOk = parseJsonString(p, out.microMsgTitle, sizeof(out.microMsgTitle));
            else valOk = skipJsonValue(p);
        } else if (std::strcmp(key, "microMsgText") == 0) {
            if (*p == '"') valOk = parseJsonString(p, out.microMsgText, sizeof(out.microMsgText));
            else valOk = skipJsonValue(p);
        } else if (std::strcmp(key, "microMsgMood") == 0) {
            char moodBuf[20] = "";
            if (*p == '"' && parseJsonString(p, moodBuf, sizeof(moodBuf))) {
                SwarmMood parsed = SwarmMood::Done;
                if (parseMoodString(moodBuf, parsed)) out.microMsgMood = parsed;
            } else {
                valOk = skipJsonValue(p);
            }
        } else if (std::strcmp(key, "microMsgMs") == 0) {
            uint32_t v = 0;
            if (parseJsonUint32(p, v)) out.microMsgMs = v;
            else valOk = skipJsonValue(p);
        } else if (std::strcmp(key, "qid") == 0) {
            if (!parseJsonUint32(p, out.qid)) valOk = skipJsonValue(p);
        } else if (std::strcmp(key, "qPrompt") == 0) {
            if (*p == '"') valOk = parseJsonString(p, out.qPrompt, sizeof(out.qPrompt));
            else valOk = skipJsonValue(p);
        } else if (std::strcmp(key, "qOptions") == 0) {
            if (*p == '"') valOk = parseJsonString(p, out.qOptions, sizeof(out.qOptions));
            else valOk = skipJsonValue(p);
        } else if (std::strcmp(key, "qMs") == 0) {
            if (!parseJsonUint32(p, out.qMs)) valOk = skipJsonValue(p);
        } else {
            valOk = skipJsonValue(p);
        }

        if (!valOk) {
            out = RemoteBoardSyncData{};
            return false;
        }

        skipWs(p);
        if (*p == ',') {
            ++p;
            continue;
        }
        if (*p == '}') {
            return true;
        }
        out = RemoteBoardSyncData{};
        return false;
    }

    out = RemoteBoardSyncData{};
    return false;
}

bool shouldTriggerIdentify(bool identifyActive, uint32_t identifySeq, uint32_t& lastIdentifySeq) {
    if (identifyActive && identifySeq > lastIdentifySeq) {
        lastIdentifySeq = identifySeq;
        return true;
    }
    return false;
}

bool shouldTriggerMicroMsg(uint32_t microMsgSeq, uint32_t& lastMicroMsgSeq) {
    if (microMsgSeq > 0u && microMsgSeq > lastMicroMsgSeq) {
        lastMicroMsgSeq = microMsgSeq;
        return true;
    }
    return false;
}

void C3WifiFallbackPolicy::init(uint32_t nowMs) {
    mode_ = Mode::EspNow;
    lastEspNowRxMs_ = nowMs;
    probeStartMs_ = nowMs;
    consecutiveFailures_ = 0;
}

void C3WifiFallbackPolicy::onEspNowActivity(uint32_t nowMs) {
    lastEspNowRxMs_ = nowMs;
    mode_ = Mode::EspNow;
    consecutiveFailures_ = 0;
}

bool C3WifiFallbackPolicy::onUsbConductorActive() {
    const bool needTeardown = (mode_ == Mode::WifiFallback);
    mode_ = Mode::EspNow;
    consecutiveFailures_ = 0;
    return needTeardown;
}

bool C3WifiFallbackPolicy::shouldUseWifi(uint32_t nowMs, bool isConductor, bool wifiConfigured) {
    if (isConductor || !wifiConfigured) {
        if (isConductor) {
            mode_ = Mode::EspNow;
            consecutiveFailures_ = 0;
        }
        return false;
    }

    if (mode_ == Mode::WifiFallback) {
        return true;
    }

    if (mode_ == Mode::EspNow) {
        if ((nowMs - lastEspNowRxMs_) >= ESPNOW_SILENCE_MS) {
            mode_ = Mode::WifiFallback;
            consecutiveFailures_ = 0;
            return true;
        }
        return false;
    }

    // Mode::EspNowProbe
    if ((nowMs - probeStartMs_) >= ESPNOW_PROBE_MS) {
        mode_ = Mode::WifiFallback;
        consecutiveFailures_ = 0;
        return true;
    }
    return false;
}

bool C3WifiFallbackPolicy::onWifiPollResult(bool httpOk, uint32_t nowMs) {
    if (httpOk) {
        consecutiveFailures_ = 0;
        return false;
    }
    if (consecutiveFailures_ < 255u) {
        ++consecutiveFailures_;
    }
    if (consecutiveFailures_ >= MAX_CONSECUTIVE_FAILURES) {
        consecutiveFailures_ = 0;
        mode_ = Mode::EspNowProbe;
        probeStartMs_ = nowMs;
        return true;
    }
    return false;
}

} // namespace core
