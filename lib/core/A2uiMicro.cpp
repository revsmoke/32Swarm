#include "A2uiMicro.h"
#include "A2uiTelemetry.h"
#include "A2uiWidgets.h"

#include <cctype>
#include <cstdio>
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

bool parseInt32(const char*& p, int32_t& outVal) {
    skipWs(p);
    if (*p != '-' && !std::isdigit(static_cast<unsigned char>(*p))) return false;
    char* endPtr = nullptr;
    const long v = std::strtol(p, &endPtr, 10);
    if (endPtr == p) return false;
    p = endPtr;
    outVal = static_cast<int32_t>(v);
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

A2uiLayout parseLayout(const char* s) {
    if (std::strcmp(s, "card") == 0)     return A2uiLayout::Card;
    if (std::strcmp(s, "overview") == 0) return A2uiLayout::Overview;
    if (std::strcmp(s, "feed") == 0)     return A2uiLayout::Feed;
    if (std::strcmp(s, "widgets") == 0)  return A2uiLayout::Widgets;
    return A2uiLayout::Face;
}

A2uiAccent parseAccent(const char* s) {
    if (std::strcmp(s, "emerald") == 0) return A2uiAccent::Emerald;
    if (std::strcmp(s, "amber") == 0)   return A2uiAccent::Amber;
    if (std::strcmp(s, "lime") == 0)    return A2uiAccent::Lime;
    if (std::strcmp(s, "rose") == 0)    return A2uiAccent::Rose;
    if (std::strcmp(s, "indigo") == 0)  return A2uiAccent::Indigo;
    if (std::strcmp(s, "white") == 0)   return A2uiAccent::White;
    return A2uiAccent::Cyan;
}

A2uiButtonStyle parseBtnStyle(const char* s) {
    if (std::strcmp(s, "primary") == 0) return A2uiButtonStyle::Primary;
    if (std::strcmp(s, "danger") == 0)  return A2uiButtonStyle::Danger;
    if (std::strcmp(s, "success") == 0) return A2uiButtonStyle::Success;
    if (std::strcmp(s, "ghost") == 0)   return A2uiButtonStyle::Ghost;
    return A2uiButtonStyle::Secondary;
}

bool parseTileObj(const char*& p, A2uiTile& tile) {
    tile = A2uiTile{};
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
        if (std::strcmp(k, "slot") == 0) {
            uint32_t v = 0;
            if (parseUint32(p, v)) tile.slot = static_cast<uint8_t>(v);
            else ok = skipVal(p);
        } else if (std::strcmp(k, "label") == 0) {
            ok = parseStr(p, tile.label, sizeof(tile.label));
        } else if (std::strcmp(k, "mood") == 0) {
            char m[16] = "";
            if (parseStr(p, m, sizeof(m))) parseMoodString(m, tile.mood);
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

bool parseButtonObj(const char*& p, A2uiButton& btn) {
    btn = A2uiButton{};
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
            ok = parseStr(p, btn.id, sizeof(btn.id));
        } else if (std::strcmp(k, "label") == 0) {
            ok = parseStr(p, btn.label, sizeof(btn.label));
        } else if (std::strcmp(k, "style") == 0) {
            char s[16] = "";
            if (parseStr(p, s, sizeof(s))) btn.style = parseBtnStyle(s);
            else ok = skipVal(p);
        } else if (std::strcmp(k, "disabled") == 0) {
            if (!parseBool(p, btn.disabled)) ok = skipVal(p);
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

bool parseTilesArray(const char*& p, A2uiSurfaceState& out) {
    skipWs(p);
    if (*p != '[') return skipVal(p);
    ++p;
    skipWs(p);
    if (*p == ']') { ++p; return true; }
    while (*p != '\0') {
        A2uiTile t;
        if (!parseTileObj(p, t)) return false;
        if (out.tileCount < MAX_A2UI_TILES) out.tiles[out.tileCount++] = t;
        skipWs(p);
        if (*p == ',') { ++p; continue; }
        if (*p == ']') { ++p; return true; }
        return false;
    }
    return false;
}

bool parseButtonsArray(const char*& p, A2uiSurfaceState& out) {
    skipWs(p);
    if (*p != '[') return skipVal(p);
    ++p;
    skipWs(p);
    if (*p == ']') { ++p; return true; }
    while (*p != '\0') {
        A2uiButton b;
        if (!parseButtonObj(p, b)) return false;
        if (out.buttonCount < MAX_A2UI_BUTTONS) out.buttons[out.buttonCount++] = b;
        skipWs(p);
        if (*p == ',') { ++p; continue; }
        if (*p == ']') { ++p; return true; }
        return false;
    }
    return false;
}

void escapeJson(const char* src, char* dst, size_t dstSize) {
    if (!dst || dstSize == 0) return;
    size_t ei = 0;
    if (src) {
        for (const unsigned char* s = reinterpret_cast<const unsigned char*>(src); *s != '\0'; ++s) {
            if (*s < 0x20u) continue;
            if (*s == '"' || *s == '\\') {
                if (ei + 2 >= dstSize) break;
                dst[ei++] = '\\';
                dst[ei++] = static_cast<char>(*s);
            } else {
                if (ei + 1 >= dstSize) break;
                dst[ei++] = static_cast<char>(*s);
            }
        }
    }
    dst[ei] = '\0';
}

} // namespace

bool parseA2uiSyncJson(const char* body, A2uiSurfaceState& out) {
    out = A2uiSurfaceState{};
    if (!body) return false;
    const char* p = body;
    skipWs(p);
    if (*p != '{') return false;
    ++p;
    skipWs(p);
    if (*p == '}') return true;

    while (*p != '\0') {
        char k[24] = "";
        if (!parseStr(p, k, sizeof(k))) { out = A2uiSurfaceState{}; return false; }
        skipWs(p);
        if (*p != ':') { out = A2uiSurfaceState{}; return false; }
        ++p;
        skipWs(p);

        bool ok = true;
        char tmp[24] = "";
        if (std::strcmp(k, "ok") == 0) {
            ok = parseBool(p, out.ok);
        } else if (std::strcmp(k, "rev") == 0) {
            if (!parseUint32(p, out.rev)) ok = skipVal(p);
        } else if (std::strcmp(k, "surfaceId") == 0) {
            ok = (*p == '"') ? parseStr(p, out.surfaceId, sizeof(out.surfaceId)) : skipVal(p);
        } else if (std::strcmp(k, "layout") == 0) {
            if (*p == '"' && parseStr(p, tmp, sizeof(tmp))) out.layout = parseLayout(tmp);
            else ok = skipVal(p);
        } else if (std::strcmp(k, "activeTab") == 0) {
            ok = (*p == '"') ? parseStr(p, out.activeTab, sizeof(out.activeTab)) : skipVal(p);
        } else if (std::strcmp(k, "title") == 0) {
            ok = (*p == '"') ? parseStr(p, out.title, sizeof(out.title)) : skipVal(p);
        } else if (std::strcmp(k, "badge") == 0) {
            ok = (*p == '"') ? parseStr(p, out.badge, sizeof(out.badge)) : skipVal(p);
        } else if (std::strcmp(k, "mood") == 0) {
            if (*p == '"' && parseStr(p, tmp, sizeof(tmp))) parseMoodString(tmp, out.mood);
            else ok = skipVal(p);
        } else if (std::strcmp(k, "accent") == 0) {
            if (*p == '"' && parseStr(p, tmp, sizeof(tmp))) out.accent = parseAccent(tmp);
            else ok = skipVal(p);
        } else if (std::strcmp(k, "headline") == 0) {
            ok = (*p == '"') ? parseStr(p, out.headline, sizeof(out.headline)) : skipVal(p);
        } else if (std::strcmp(k, "subtext") == 0) {
            ok = (*p == '"') ? parseStr(p, out.subtext, sizeof(out.subtext)) : skipVal(p);
        } else if (std::strcmp(k, "body") == 0) {
            ok = (*p == '"') ? parseStr(p, out.body, sizeof(out.body)) : skipVal(p);
        } else if (std::strcmp(k, "progress") == 0) {
            int32_t pv = -1;
            if (parseInt32(p, pv)) {
                out.progress = (pv < 0) ? -1 : static_cast<int16_t>(pv > 100 ? 100 : pv);
            } else ok = skipVal(p);
        } else if (std::strcmp(k, "tiles") == 0) {
            ok = parseTilesArray(p, out);
        } else if (std::strcmp(k, "buttons") == 0) {
            ok = parseButtonsArray(p, out);
        } else if (std::strcmp(k, "metrics") == 0) {
            ok = parseA2uiMetricsArray(p, out);
        } else if (std::strcmp(k, "widgets") == 0) {
            ok = parseA2uiWidgetsArray(p, out);
        } else if (std::strcmp(k, "feedItems") == 0) {
            ok = parseA2uiFeedArray(p, out);
        } else if (std::strcmp(k, "chimeId") == 0) {
            if (!parseUint32(p, out.chimeId)) ok = skipVal(p);
        } else if (std::strcmp(k, "chime") == 0) {
            ok = (*p == '"') ? parseStr(p, out.chime, sizeof(out.chime)) : skipVal(p);
        } else if (std::strcmp(k, "audioId") == 0) {
            if (!parseUint32(p, out.audioId)) ok = skipVal(p);
        } else if (std::strcmp(k, "audioLen") == 0) {
            if (!parseUint32(p, out.audioLen)) ok = skipVal(p);
        } else if (std::strcmp(k, "calibrateSeq") == 0) {
            if (!parseUint32(p, out.calibrateSeq)) ok = skipVal(p);
        } else if (std::strcmp(k, "speakerGain") == 0) {
            uint32_t gv = 55;
            if (parseUint32(p, gv)) out.speakerGain = static_cast<uint8_t>(gv > 100u ? 100u : gv);
            else ok = skipVal(p);
        } else if (std::strcmp(k, "muted") == 0) {
            if (!parseBool(p, out.muted)) ok = skipVal(p);
        } else {
            ok = skipVal(p);
        }

        if (!ok) { out = A2uiSurfaceState{}; return false; }
        skipWs(p);
        if (*p == ',') { ++p; continue; }
        if (*p == '}') { parseA2uiTelemetryExtras(body, out); return true; }
        out = A2uiSurfaceState{};
        return false;
    }
    out = A2uiSurfaceState{};
    return false;
}

size_t computeA2uiButtonRects(uint8_t buttonCount, int16_t areaY, int16_t areaH,
                              TouchRect outRects[MAX_A2UI_BUTTONS],
                              bool allowTwoRow) {
    if (!outRects || buttonCount == 0u || areaH <= 0) return 0u;
    const size_t n = (buttonCount > MAX_A2UI_BUTTONS) ? MAX_A2UI_BUTTONS : buttonCount;
    const int16_t kMargin = (n == 4u && !allowTwoRow) ? 6 : 8;
    const int16_t kGap = (n == 4u && !allowTwoRow) ? 4 : 6;
    const int16_t usableW = static_cast<int16_t>(CYD_SCREEN_W - 2 * kMargin);

    if (n <= 3u || !allowTwoRow) {
        const int16_t btnW = static_cast<int16_t>((usableW - static_cast<int16_t>(n - 1u) * kGap) / static_cast<int16_t>(n));
        const int16_t btnH = (areaH > 42) ? 40 : (areaH - 4);
        const int16_t y = static_cast<int16_t>(areaY + (areaH - btnH) / 2);
        for (size_t i = 0; i < n; ++i) {
            outRects[i] = {static_cast<int16_t>(kMargin + static_cast<int16_t>(i) * (btnW + kGap)), y, btnW, btnH};
        }
        return n;
    }

    // 4 buttons -> crisp 2x2 grid
    const int16_t btnW = static_cast<int16_t>((usableW - kGap) / 2);
    const int16_t btnH = static_cast<int16_t>((areaH - kGap - 4) / 2);
    const int16_t topY = static_cast<int16_t>(areaY + 2);
    for (size_t i = 0; i < 4u; ++i) {
        const int16_t col = static_cast<int16_t>(i % 2u);
        const int16_t row = static_cast<int16_t>(i / 2u);
        outRects[i] = {
            static_cast<int16_t>(kMargin + col * (btnW + kGap)),
            static_cast<int16_t>(topY + row * (btnH + kGap)),
            btnW,
            btnH
        };
    }
    return 4u;
}

int hitTestA2uiButtons(int16_t tx, int16_t ty,
                       const TouchRect rects[MAX_A2UI_BUTTONS], size_t count) {
    if (!rects) return -1;
    const size_t n = (count > MAX_A2UI_BUTTONS) ? MAX_A2UI_BUTTONS : count;
    for (size_t i = 0; i < n; ++i) {
        const auto& r = rects[i];
        if (tx >= r.x && tx < (r.x + r.w) && ty >= r.y && ty < (r.y + r.h)) {
            return static_cast<int>(i);
        }
    }
    return -1;
}

size_t formatCydActionJson(char* out, size_t outSize,
                           const uint8_t mac[6],
                           const char* surfaceId,
                           const char* actionId,
                           const char* payload) {
    if (!out || outSize == 0) return 0u;
    char macStr[18];
    macToString(mac, macStr, sizeof(macStr));
    char eSurf[40], eAct[40], ePay[48];
    escapeJson(surfaceId ? surfaceId : "", eSurf, sizeof(eSurf));
    escapeJson(actionId ? actionId : "", eAct, sizeof(eAct));
    escapeJson(payload ? payload : "", ePay, sizeof(ePay));
    const int n = std::snprintf(
        out, outSize,
        "{\"mac\":\"%s\",\"surfaceId\":\"%s\",\"actionId\":\"%s\",\"payload\":\"%s\"}",
        macStr, eSurf, eAct, ePay);
    return (n > 0) ? static_cast<size_t>(n) : 0u;
}

bool hasCydVisibleChange(const CydEspNowSnapshot& prev, const CydEspNowSnapshot& next) {
    if (prev.mood != next.mood) return true;
    if (prev.msgActive != next.msgActive) return true;
    if (prev.identifyActive != next.identifyActive) return true;
    if (prev.questionActive != next.questionActive) return true;
    if (prev.questionActive && prev.questionRemSec != next.questionRemSec) return true;
    if (prev.muted != next.muted) return true;
    if (prev.hasTraffic != next.hasTraffic) return true;
    if (std::strcmp(prev.label, next.label) != 0) return true;
    if (std::strcmp(prev.subtext, next.subtext) != 0) return true;
    if (std::strcmp(prev.wifiDiag, next.wifiDiag) != 0) return true;
    if (next.msgActive) {
        if (std::strcmp(prev.msgTitle, next.msgTitle) != 0) return true;
        if (std::strcmp(prev.msgText, next.msgText) != 0) return true;
    }
    return false;
}

CydRedrawKind computeCydRedrawKind(bool forceFull,
                                   uint32_t rev, uint32_t lastRev,
                                   A2uiLayout layout, A2uiLayout lastLayout,
                                   const char* badge, const char* lastBadge,
                                   int8_t flashIdx, int8_t lastFlashIdx,
                                   bool animDue,
                                   uint8_t btnCount, uint8_t lastBtnCount,
                                   bool hasTabs, bool lastHasTabs) {
    const bool twoRow = (btnCount == 4u) && !hasTabs && (layout == A2uiLayout::Card);
    const bool lastTwoRow = (lastBtnCount == 4u) && !lastHasTabs && (lastLayout == A2uiLayout::Card);
    if (forceFull || lastRev == 0xFFFFFFFFu || layout != lastLayout ||
        hasTabs != lastHasTabs || twoRow != lastTwoRow) {
        return CydRedrawKind::Full;
    }
    const char* b1 = badge ? badge : "";
    const char* b2 = lastBadge ? lastBadge : "";
    if (rev != lastRev || std::strcmp(b1, b2) != 0) {
        return CydRedrawKind::InPlace;
    }
    if (flashIdx != lastFlashIdx) {
        return CydRedrawKind::ButtonsOnly;
    }
    if (animDue) {
        return CydRedrawKind::FaceOnly;
    }
    return CydRedrawKind::None;
}

bool isIdentifySurface(const A2uiSurfaceState& surface) {
    return std::strcmp(surface.surfaceId, "swarm_identify") == 0;
}

size_t formatCydWifiDiag(bool hasSsid, bool hasUrl, bool wifiConnected,
                         int lastHttpCode, uint8_t wifiFailReason,
                         char* out, size_t outSize) {
    if (!out || outSize == 0) return 0u;
    const char* msg = nullptr;
    if (!hasSsid && !hasUrl) {
        msg = "Provision Wi-Fi + URL in HUD for A2UI + TTS.";
    } else if (hasSsid && !hasUrl) {
        msg = "Wi-Fi saved, but Companion URL is blank in HUD!";
    } else if (!hasSsid && hasUrl) {
        msg = "URL saved, but Wi-Fi SSID is blank in HUD!";
    } else if (!wifiConnected) {
        if (wifiFailReason == 1u)      msg = "Wi-Fi SSID not found (needs 2.4GHz). Retrying...";
        else if (wifiFailReason == 2u) msg = "Wi-Fi auth failed (check password). Retrying...";
        else if (wifiFailReason == 3u) msg = "Wi-Fi timed out. Retrying...";
        else                           msg = "Connecting Wi-Fi... ESP-NOW Ch 1 active.";
    } else {
        if (lastHttpCode == 200)       msg = "Wi-Fi live!";
        else if (lastHttpCode == 401)  msg = "Wi-Fi OK. Auth 401: re-push USB config.";
        else if (lastHttpCode == 404)  msg = "Wi-Fi OK. HTTP 404: check URL / Funnel.";
        else if (lastHttpCode <= 0)    msg = "Wi-Fi OK. Mac unreachable: check --lan / Funnel.";
        else {
            const int n = std::snprintf(out, outSize, "Wi-Fi OK. HTTP %d (retrying...)", lastHttpCode);
            return (n > 0) ? static_cast<size_t>(n) : 0u;
        }
    }
    copyCString(msg, out, outSize);
    return std::strlen(out);
}

} // namespace core
