#include "A2uiTelemetry.h"

#include <cctype>
#include <cstdlib>
#include <cstring>

namespace core {
namespace {

void skipWs(const char*& p) {
    while (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n') ++p;
}

bool parseStr(const char*& p, char* out, size_t outSize) {
    skipWs(p);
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
                case 'n':  ch = ' ';  break;
                case 'r':  ch = ' ';  break;
                case 't':  ch = ' ';  break;
                default:   ch = esc;  break;
            }
        }
        if (out && outSize > 0 && i + 1 < outSize) out[i++] = ch;
    }
    if (*p != '"') return false;
    ++p;
    if (out && outSize > 0) out[i] = '\0';
    return true;
}

bool parseUint32(const char*& p, uint32_t& outVal) {
    skipWs(p);
    if (*p == '-' || !std::isdigit(static_cast<unsigned char>(*p))) return false;
    char* endPtr = nullptr;
    const unsigned long v = std::strtoul(p, &endPtr, 10);
    if (endPtr == p) return false;
    p = endPtr;
    outVal = static_cast<uint32_t>(v);
    return true;
}

bool skipVal(const char*& p) {
    skipWs(p);
    if (*p == '"') return parseStr(p, nullptr, 0);
    if (*p == '{' || *p == '[') {
        const char openCh = *p++;
        const char closeCh = (openCh == '{') ? '}' : ']';
        int depth = 1;
        while (*p != '\0' && depth > 0) {
            if (*p == '"') { if (!parseStr(p, nullptr, 0)) return false; continue; }
            if (*p == openCh) ++depth;
            else if (*p == closeCh) --depth;
            ++p;
        }
        return depth == 0;
    }
    const char* start = p;
    while (*p != '\0' && *p != ',' && *p != '}' && *p != ']' &&
           *p != ' ' && *p != '\t' && *p != '\r' && *p != '\n') ++p;
    return p > start;
}

A2uiAccent parseAccentStr(const char* s) {
    if (std::strcmp(s, "emerald") == 0) return A2uiAccent::Emerald;
    if (std::strcmp(s, "amber") == 0)   return A2uiAccent::Amber;
    if (std::strcmp(s, "lime") == 0)    return A2uiAccent::Lime;
    if (std::strcmp(s, "rose") == 0)    return A2uiAccent::Rose;
    if (std::strcmp(s, "indigo") == 0)  return A2uiAccent::Indigo;
    if (std::strcmp(s, "white") == 0)   return A2uiAccent::White;
    return A2uiAccent::Cyan;
}

bool parseGaugeObj(const char*& p, A2uiGauge& g) {
    g = A2uiGauge{};
    skipWs(p);
    if (*p != '{') return skipVal(p);
    ++p;
    skipWs(p);
    if (*p == '}') { ++p; return true; }
    g.present = true;
    while (*p != '\0') {
        char k[16] = "";
        if (!parseStr(p, k, sizeof(k))) return false;
        skipWs(p);
        if (*p != ':') return false;
        ++p;
        bool ok = true;
        if (std::strcmp(k, "label") == 0) {
            ok = parseStr(p, g.label, sizeof(g.label));
        } else if (std::strcmp(k, "valueText") == 0) {
            ok = parseStr(p, g.valueText, sizeof(g.valueText));
        } else if (std::strcmp(k, "pct") == 0) {
            uint32_t v = 0;
            if (parseUint32(p, v)) g.pct = static_cast<uint8_t>(v > 100u ? 100u : v);
            else ok = skipVal(p);
        } else if (std::strcmp(k, "accent") == 0) {
            char a[16] = "";
            if (parseStr(p, a, sizeof(a))) g.accent = parseAccentStr(a);
            else ok = skipVal(p);
        } else {
            ok = skipVal(p);
        }
        if (!ok) return false;
        skipWs(p);
        if (*p == ',') { ++p; continue; }
        if (*p == '}') { ++p; return true; }
        return false;
    }
    return false;
}

bool parsePointsArray(const char*& p, A2uiSparkline& sp) {
    skipWs(p);
    if (*p != '[') return skipVal(p);
    ++p;
    skipWs(p);
    if (*p == ']') { ++p; return true; }
    while (*p != '\0') {
        uint32_t v = 0;
        if (parseUint32(p, v)) {
            if (sp.count < MAX_A2UI_SPARK_POINTS) {
                sp.points[sp.count++] = static_cast<uint8_t>(v > 100u ? 100u : v);
            }
        } else if (!skipVal(p)) {
            return false;
        }
        skipWs(p);
        if (*p == ',') { ++p; continue; }
        if (*p == ']') { ++p; return true; }
        return false;
    }
    return false;
}

bool parseSparklineObj(const char*& p, A2uiSparkline& sp) {
    sp = A2uiSparkline{};
    skipWs(p);
    if (*p != '{') return skipVal(p);
    ++p;
    skipWs(p);
    if (*p == '}') { ++p; return true; }
    while (*p != '\0') {
        char k[16] = "";
        if (!parseStr(p, k, sizeof(k))) return false;
        skipWs(p);
        if (*p != ':') return false;
        ++p;
        bool ok = true;
        if (std::strcmp(k, "label") == 0) {
            ok = parseStr(p, sp.label, sizeof(sp.label));
        } else if (std::strcmp(k, "unit") == 0) {
            ok = parseStr(p, sp.unit, sizeof(sp.unit));
        } else if (std::strcmp(k, "accent") == 0) {
            char a[16] = "";
            if (parseStr(p, a, sizeof(a))) sp.accent = parseAccentStr(a);
            else ok = skipVal(p);
        } else if (std::strcmp(k, "points") == 0) {
            ok = parsePointsArray(p, sp);
        } else {
            ok = skipVal(p);
        }
        if (!ok) return false;
        skipWs(p);
        if (*p == ',') { ++p; continue; }
        if (*p == '}') { ++p; return true; }
        return false;
    }
    return false;
}

} // namespace

bool parseA2uiThemeString(const char* str, A2uiTheme& outTheme) {
    if (!str) return false;
    if (std::strcmp(str, "console") == 0)  { outTheme = A2uiTheme::Console;  return true; }
    if (std::strcmp(str, "amber") == 0)    { outTheme = A2uiTheme::Amber;    return true; }
    if (std::strcmp(str, "phosphor") == 0) { outTheme = A2uiTheme::Phosphor; return true; }
    if (std::strcmp(str, "daylight") == 0) { outTheme = A2uiTheme::Daylight; return true; }
    return false;
}

void parseA2uiTelemetryExtras(const char* json, A2uiSurfaceState& out) {
    if (!json) return;
    const char* p = json;
    skipWs(p);
    if (*p != '{') return;
    ++p;
    skipWs(p);
    if (*p == '}') return;

    while (*p != '\0') {
        char k[24] = "";
        if (!parseStr(p, k, sizeof(k))) return;
        skipWs(p);
        if (*p != ':') return;
        ++p;
        skipWs(p);

        bool ok = true;
        char tmp[24] = "";
        if (std::strcmp(k, "layout") == 0) {
            if (*p == '"' && parseStr(p, tmp, sizeof(tmp))) {
                if (std::strcmp(tmp, "telemetry") == 0) out.layout = A2uiLayout::Telemetry;
            } else ok = skipVal(p);
        } else if (std::strcmp(k, "theme") == 0) {
            if (*p == '"' && parseStr(p, tmp, sizeof(tmp))) {
                A2uiTheme th = out.theme;
                if (parseA2uiThemeString(tmp, th)) out.theme = th;
            } else ok = skipVal(p);
        } else if (std::strcmp(k, "stackIndex") == 0) {
            uint32_t v = 0;
            if (parseUint32(p, v)) out.stackIndex = static_cast<uint8_t>(v > 255u ? 255u : v);
            else ok = skipVal(p);
        } else if (std::strcmp(k, "stackCount") == 0) {
            uint32_t v = 0;
            if (parseUint32(p, v)) out.stackCount = static_cast<uint8_t>(v > 255u ? 255u : v);
            else ok = skipVal(p);
        } else if (std::strcmp(k, "gauge") == 0) {
            ok = parseGaugeObj(p, out.gauge);
        } else if (std::strcmp(k, "sparkline") == 0) {
            ok = parseSparklineObj(p, out.sparkline);
        } else {
            ok = skipVal(p);
        }

        if (!ok) return;
        skipWs(p);
        if (*p == ',') { ++p; continue; }
        if (*p == '}') return;
        return;
    }
}

void computeA2uiStackNavRects(TouchRect& outPrev, TouchRect& outNext) {
    outPrev = {6, 25, 68, 21};
    outNext = {246, 25, 68, 21};
}

uint8_t computeSegmentedOptionIndex(int16_t tx, int16_t trackX, int16_t trackW, uint8_t optionCount) {
    if (optionCount <= 1u || trackW <= 0 || tx <= trackX) return 0u;
    if (tx >= trackX + trackW) return static_cast<uint8_t>(optionCount - 1u);
    const int32_t rel = static_cast<int32_t>(tx - trackX);
    const int32_t idx = (rel * static_cast<int32_t>(optionCount)) / trackW;
    if (idx < 0) return 0u;
    if (idx >= static_cast<int32_t>(optionCount)) return static_cast<uint8_t>(optionCount - 1u);
    return static_cast<uint8_t>(idx);
}

uint8_t splitPipeOptions(const char* pipeStr, char out[4][10]) {
    if (!out) return 0u;
    for (uint8_t i = 0; i < 4u; ++i) out[i][0] = '\0';
    if (!pipeStr || pipeStr[0] == '\0') return 0u;

    uint8_t count = 0;
    const char* p = pipeStr;
    while (*p != '\0' && count < 4u) {
        size_t len = 0;
        while (*p != '\0' && *p != '|') {
            if (len < 9u) out[count][len++] = *p;
            ++p;
        }
        out[count][len] = '\0';
        ++count;
        if (*p == '|') ++p;
    }
    return count;
}

} // namespace core
