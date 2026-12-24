#include "A2uiWidgets.h"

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

bool parseBool(const char*& p, bool& outVal) {
    skipWs(p);
    if (std::strncmp(p, "true", 4) == 0)  { p += 4; outVal = true;  return true; }
    if (std::strncmp(p, "false", 5) == 0) { p += 5; outVal = false; return true; }
    return false;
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

A2uiWidgetKind parseWidgetKindStr(const char* s) {
    if (std::strcmp(s, "check") == 0)     return A2uiWidgetKind::Check;
    if (std::strcmp(s, "slider") == 0)    return A2uiWidgetKind::Slider;
    if (std::strcmp(s, "segmented") == 0) return A2uiWidgetKind::Segmented;
    return A2uiWidgetKind::Toggle;
}

bool parseMetricObj(const char*& p, A2uiMetric& m) {
    m = A2uiMetric{};
    skipWs(p);
    if (*p != '{') return false;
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
            ok = parseStr(p, m.label, sizeof(m.label));
        } else if (std::strcmp(k, "value") == 0) {
            ok = parseStr(p, m.value, sizeof(m.value));
        } else if (std::strcmp(k, "accent") == 0) {
            char a[16] = "";
            if (parseStr(p, a, sizeof(a))) m.accent = parseAccentStr(a);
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

bool parseWidgetObj(const char*& p, A2uiWidget& w) {
    w = A2uiWidget{};
    skipWs(p);
    if (*p != '{') return false;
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
        if (std::strcmp(k, "id") == 0) {
            ok = parseStr(p, w.id, sizeof(w.id));
        } else if (std::strcmp(k, "kind") == 0) {
            char ks[16] = "";
            if (parseStr(p, ks, sizeof(ks))) w.kind = parseWidgetKindStr(ks);
            else ok = skipVal(p);
        } else if (std::strcmp(k, "label") == 0) {
            ok = parseStr(p, w.label, sizeof(w.label));
        } else if (std::strcmp(k, "options") == 0) {
            ok = parseStr(p, w.options, sizeof(w.options));
        } else if (std::strcmp(k, "value") == 0) {
            uint32_t v = 0;
            bool bv = false;
            if (parseUint32(p, v)) w.value = static_cast<uint8_t>(v > 100u ? 100u : v);
            else if (parseBool(p, bv)) w.value = bv ? 1u : 0u;
            else ok = skipVal(p);
        } else if (std::strcmp(k, "disabled") == 0) {
            if (!parseBool(p, w.disabled)) ok = skipVal(p);
        } else if (std::strcmp(k, "accent") == 0) {
            char a[16] = "";
            if (parseStr(p, a, sizeof(a))) w.accent = parseAccentStr(a);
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

bool parseFeedObj(const char*& p, A2uiFeedItem& f) {
    f = A2uiFeedItem{};
    skipWs(p);
    if (*p != '{') return false;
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
        if (std::strcmp(k, "tag") == 0) {
            ok = parseStr(p, f.tag, sizeof(f.tag));
        } else if (std::strcmp(k, "text") == 0) {
            ok = parseStr(p, f.text, sizeof(f.text));
        } else if (std::strcmp(k, "accent") == 0) {
            char a[16] = "";
            if (parseStr(p, a, sizeof(a))) f.accent = parseAccentStr(a);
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

} // namespace

const char* a2uiTabId(size_t index) {
    static constexpr const char* kIds[A2UI_TAB_COUNT] = {"face", "overview", "feed", "widgets"};
    return (index < A2UI_TAB_COUNT) ? kIds[index] : "";
}

const char* a2uiTabLabel(size_t index) {
    static constexpr const char* kLabels[A2UI_TAB_COUNT] = {"Face", "Swarm", "Feed", "Deck"};
    return (index < A2UI_TAB_COUNT) ? kLabels[index] : "";
}

void computeA2uiTabRects(TouchRect out[A2UI_TAB_COUNT]) {
    if (!out) return;
    for (size_t i = 0; i < A2UI_TAB_COUNT; ++i) {
        out[i] = {static_cast<int16_t>(6 + static_cast<int16_t>(i) * 78), 25, 74, 21};
    }
}

size_t computeA2uiTileRects(size_t tileCount, bool hasTabs, TouchRect out[MAX_A2UI_TILES]) {
    if (!out || tileCount == 0u) return 0u;
    const size_t n = (tileCount > MAX_A2UI_TILES) ? MAX_A2UI_TILES : tileCount;
    const int16_t y0 = hasTabs ? 50 : 30;
    for (size_t i = 0; i < n; ++i) {
        const int16_t col = static_cast<int16_t>(i % 4u);
        const int16_t row = static_cast<int16_t>(i / 4u);
        out[i] = {static_cast<int16_t>(8 + col * 77), static_cast<int16_t>(y0 + row * 54), 73, 50};
    }
    return n;
}

size_t computeA2uiWidgetRects(uint8_t widgetCount, int16_t startY, int16_t rowH, int16_t gap,
                              TouchRect out[MAX_A2UI_WIDGETS]) {
    if (!out || widgetCount == 0u || rowH <= 0) return 0u;
    const size_t n = (widgetCount > MAX_A2UI_WIDGETS) ? MAX_A2UI_WIDGETS : widgetCount;
    for (size_t i = 0; i < n; ++i) {
        out[i] = {8, static_cast<int16_t>(startY + static_cast<int16_t>(i) * (rowH + gap)), 304, rowH};
    }
    return n;
}

uint8_t computeSliderValueFromX(int16_t tx, int16_t trackX, int16_t trackW) {
    if (trackW <= 0 || tx <= trackX) return 0u;
    if (tx >= trackX + trackW) return 100u;
    const int32_t rel = static_cast<int32_t>(tx - trackX);
    const int32_t pct = (rel * 100 + trackW / 2) / trackW;
    int32_t snapped = ((pct + 2) / 5) * 5;
    if (snapped < 0) snapped = 0;
    if (snapped > 100) snapped = 100;
    return static_cast<uint8_t>(snapped);
}

bool parseA2uiMetricsArray(const char*& p, A2uiSurfaceState& out) {
    skipWs(p);
    if (*p != '[') return skipVal(p);
    ++p;
    skipWs(p);
    if (*p == ']') { ++p; return true; }
    while (*p != '\0') {
        A2uiMetric m;
        if (!parseMetricObj(p, m)) return false;
        if (out.metricCount < MAX_A2UI_METRICS) out.metrics[out.metricCount++] = m;
        skipWs(p);
        if (*p == ',') { ++p; continue; }
        if (*p == ']') { ++p; return true; }
        return false;
    }
    return false;
}

bool parseA2uiWidgetsArray(const char*& p, A2uiSurfaceState& out) {
    skipWs(p);
    if (*p != '[') return skipVal(p);
    ++p;
    skipWs(p);
    if (*p == ']') { ++p; return true; }
    while (*p != '\0') {
        A2uiWidget w;
        if (!parseWidgetObj(p, w)) return false;
        if (out.widgetCount < MAX_A2UI_WIDGETS) out.widgets[out.widgetCount++] = w;
        skipWs(p);
        if (*p == ',') { ++p; continue; }
        if (*p == ']') { ++p; return true; }
        return false;
    }
    return false;
}

bool parseA2uiFeedArray(const char*& p, A2uiSurfaceState& out) {
    skipWs(p);
    if (*p != '[') return skipVal(p);
    ++p;
    skipWs(p);
    if (*p == ']') { ++p; return true; }
    while (*p != '\0') {
        A2uiFeedItem f;
        if (!parseFeedObj(p, f)) return false;
        if (out.feedCount < MAX_A2UI_FEED) out.feedItems[out.feedCount++] = f;
        skipWs(p);
        if (*p == ',') { ++p; continue; }
        if (*p == ']') { ++p; return true; }
        return false;
    }
    return false;
}

} // namespace core
