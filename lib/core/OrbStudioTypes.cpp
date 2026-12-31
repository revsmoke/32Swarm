#include "OrbStudioTypes.h"

#include <cctype>
#include <cstdlib>
#include <cstring>

#include "OrbGeometry.h"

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
                case 'n': ch = ' '; break;
                case 'r': ch = ' '; break;
                case 't': ch = ' '; break;
                default:  ch = esc; break;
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

OrbStudioKind parseKind(const char* s) {
    if (std::strcmp(s, "face") == 0)         return OrbStudioKind::Face;
    if (std::strcmp(s, "arc") == 0)          return OrbStudioKind::Arc;
    if (std::strcmp(s, "orbital_ring") == 0) return OrbStudioKind::OrbitalRing;
    if (std::strcmp(s, "pill_button") == 0)  return OrbStudioKind::PillButton;
    if (std::strcmp(s, "stepper") == 0)      return OrbStudioKind::Stepper;
    if (std::strcmp(s, "metric") == 0)       return OrbStudioKind::Metric;
    if (std::strcmp(s, "clock") == 0)        return OrbStudioKind::Clock;
    if (std::strcmp(s, "radar") == 0)        return OrbStudioKind::Radar;
    if (std::strcmp(s, "toggle") == 0)       return OrbStudioKind::Toggle;
    if (std::strcmp(s, "panel") == 0)        return OrbStudioKind::Panel;
    if (std::strcmp(s, "dots") == 0)         return OrbStudioKind::Dots;
    if (std::strcmp(s, "slider") == 0)       return OrbStudioKind::Slider;
    return OrbStudioKind::Text;
}

OrbStudioBinding parseBinding(const char* s) {
    if (std::strcmp(s, "mood") == 0)       return OrbStudioBinding::Mood;
    if (std::strcmp(s, "headline") == 0)   return OrbStudioBinding::Headline;
    if (std::strcmp(s, "subtext") == 0)    return OrbStudioBinding::Subtext;
    if (std::strcmp(s, "battery") == 0)    return OrbStudioBinding::Battery;
    if (std::strcmp(s, "brightness") == 0) return OrbStudioBinding::Brightness;
    if (std::strcmp(s, "volume") == 0)     return OrbStudioBinding::Volume;
    if (std::strcmp(s, "theme") == 0)      return OrbStudioBinding::Theme;
    if (std::strcmp(s, "time") == 0)       return OrbStudioBinding::Time;
    if (std::strcmp(s, "date") == 0)       return OrbStudioBinding::Date;
    if (std::strcmp(s, "link") == 0)       return OrbStudioBinding::Link;
    if (std::strcmp(s, "health") == 0)     return OrbStudioBinding::Health;
    if (std::strcmp(s, "tiles") == 0)      return OrbStudioBinding::Tiles;
    return OrbStudioBinding::None;
}

A2uiButtonStyle parseStyle(const char* s) {
    if (std::strcmp(s, "primary") == 0) return A2uiButtonStyle::Primary;
    if (std::strcmp(s, "danger") == 0)  return A2uiButtonStyle::Danger;
    if (std::strcmp(s, "success") == 0) return A2uiButtonStyle::Success;
    if (std::strcmp(s, "ghost") == 0)   return A2uiButtonStyle::Ghost;
    return A2uiButtonStyle::Secondary;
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

bool isDefaultInteractive(OrbStudioKind k) {
    return k == OrbStudioKind::PillButton || k == OrbStudioKind::Stepper ||
           k == OrbStudioKind::Toggle || k == OrbStudioKind::Slider ||
           k == OrbStudioKind::OrbitalRing || k == OrbStudioKind::Radar;
}

bool parseMoodMaskArray(const char*& p, uint8_t& outMask) {
    skipWs(p);
    if (*p != '[') return skipVal(p);
    ++p;
    skipWs(p);
    if (*p == ']') { ++p; outMask = 0x7Fu; return true; }
    uint8_t mask = 0;
    while (*p != '\0') {
        char m[16] = "";
        if (!parseStr(p, m, sizeof(m))) return false;
        SwarmMood mood = SwarmMood::Idle;
        if (parseMoodString(m, mood)) {
            mask |= static_cast<uint8_t>(1u << static_cast<uint8_t>(mood));
        }
        skipWs(p);
        if (*p == ',') { ++p; continue; }
        if (*p == ']') { ++p; outMask = (mask != 0u) ? mask : 0x7Fu; return true; }
        return false;
    }
    return false;
}

void resetStudioScreen(OrbStudioScreen& s) {
    std::memset(static_cast<void*>(&s), 0, sizeof(s));
}

void resetStudioElement(OrbStudioElement& el) {
    std::memset(static_cast<void*>(&el), 0, sizeof(el));
    el.kind = OrbStudioKind::Text;
    el.binding = OrbStudioBinding::None;
    el.style = A2uiButtonStyle::Secondary;
    el.accent = A2uiAccent::Cyan;
    el.textSize = 1u;
    el.thickness = 6u;
    el.step = 15u;
    el.moodMask = 0x7Fu;
}

bool parseElementObj(const char*& p, OrbStudioElement& el) {
    resetStudioElement(el);
    bool interactiveExplicit = false;
    skipWs(p);
    if (*p != '{') return false;
    ++p;
    skipWs(p);
    if (*p == '}') { ++p; return true; }
    while (*p != '\0') {
        char k[20] = "";
        if (!parseStr(p, k, sizeof(k))) return false;
        skipWs(p);
        if (*p != ':') return false;
        ++p;
        skipWs(p);
        bool ok = true;
        char tmp[24] = "";
        int32_t iv = 0;
        if (std::strcmp(k, "id") == 0) {
            ok = parseStr(p, el.id, sizeof(el.id));
        } else if (std::strcmp(k, "label") == 0) {
            ok = parseStr(p, el.label, sizeof(el.label));
        } else if (std::strcmp(k, "sublabel") == 0) {
            ok = parseStr(p, el.sublabel, sizeof(el.sublabel));
        } else if (std::strcmp(k, "actionId") == 0) {
            ok = parseStr(p, el.actionId, sizeof(el.actionId));
        } else if (std::strcmp(k, "kind") == 0) {
            if (parseStr(p, tmp, sizeof(tmp))) el.kind = parseKind(tmp);
            else ok = skipVal(p);
        } else if (std::strcmp(k, "binding") == 0) {
            if (parseStr(p, tmp, sizeof(tmp))) el.binding = parseBinding(tmp);
            else ok = skipVal(p);
        } else if (std::strcmp(k, "style") == 0) {
            if (parseStr(p, tmp, sizeof(tmp))) el.style = parseStyle(tmp);
            else ok = skipVal(p);
        } else if (std::strcmp(k, "accent") == 0) {
            if (parseStr(p, tmp, sizeof(tmp))) el.accent = parseAccent(tmp);
            else ok = skipVal(p);
        } else if (std::strcmp(k, "x") == 0) {
            if (parseInt32(p, iv)) el.x = static_cast<int16_t>(iv); else ok = skipVal(p);
        } else if (std::strcmp(k, "y") == 0) {
            if (parseInt32(p, iv)) el.y = static_cast<int16_t>(iv); else ok = skipVal(p);
        } else if (std::strcmp(k, "w") == 0) {
            if (parseInt32(p, iv)) el.w = static_cast<int16_t>(iv); else ok = skipVal(p);
        } else if (std::strcmp(k, "h") == 0) {
            if (parseInt32(p, iv)) el.h = static_cast<int16_t>(iv); else ok = skipVal(p);
        } else if (std::strcmp(k, "radius") == 0) {
            if (parseInt32(p, iv)) el.radius = static_cast<int16_t>(iv); else ok = skipVal(p);
        } else if (std::strcmp(k, "startDeg") == 0) {
            if (parseInt32(p, iv)) el.startDeg = static_cast<int16_t>(iv); else ok = skipVal(p);
        } else if (std::strcmp(k, "endDeg") == 0) {
            if (parseInt32(p, iv)) el.endDeg = static_cast<int16_t>(iv); else ok = skipVal(p);
        } else if (std::strcmp(k, "textSize") == 0) {
            if (parseInt32(p, iv)) el.textSize = static_cast<uint8_t>(iv < 1 ? 1 : (iv > 6 ? 6 : iv)); else ok = skipVal(p);
        } else if (std::strcmp(k, "thickness") == 0) {
            if (parseInt32(p, iv)) el.thickness = static_cast<uint8_t>(iv < 1 ? 1 : (iv > 32 ? 32 : iv)); else ok = skipVal(p);
        } else if (std::strcmp(k, "step") == 0) {
            if (parseInt32(p, iv)) el.step = static_cast<uint8_t>(iv < 1 ? 1 : (iv > 50 ? 50 : iv)); else ok = skipVal(p);
        } else if (std::strcmp(k, "interactive") == 0) {
            if (parseBool(p, el.interactive)) interactiveExplicit = true; else ok = skipVal(p);
        } else if (std::strcmp(k, "visibleInMoods") == 0) {
            ok = parseMoodMaskArray(p, el.moodMask);
        } else {
            ok = skipVal(p);
        }
        if (!ok) return false;
        skipWs(p);
        if (*p == ',') { ++p; continue; }
        if (*p == '}') {
            ++p;
            if (!interactiveExplicit) el.interactive = isDefaultInteractive(el.kind);
            return true;
        }
        return false;
    }
    return false;
}

bool parseElementsArray(const char*& p, OrbStudioScreen& out) {
    skipWs(p);
    if (*p != '[') return skipVal(p);
    ++p;
    skipWs(p);
    if (*p == ']') { ++p; return true; }
    while (*p != '\0') {
        OrbStudioElement el;
        if (!parseElementObj(p, el)) return false;
        if (out.elementCount < MAX_STUDIO_ELEMENTS) out.elements[out.elementCount++] = el;
        skipWs(p);
        if (*p == ',') { ++p; continue; }
        if (*p == ']') { ++p; return true; }
        return false;
    }
    return false;
}

bool parseScreenObj(const char*& p, OrbStudioScreen& out) {
    resetStudioScreen(out);
    skipWs(p);
    if (*p != '{') return false;
    ++p;
    skipWs(p);
    if (*p == '}') { ++p; return true; }
    while (*p != '\0') {
        char k[20] = "";
        if (!parseStr(p, k, sizeof(k))) return false;
        skipWs(p);
        if (*p != ':') return false;
        ++p;
        skipWs(p);
        bool ok = true;
        char tmp[16] = "";
        if (std::strcmp(k, "id") == 0) {
            ok = parseStr(p, out.id, sizeof(out.id));
        } else if (std::strcmp(k, "name") == 0) {
            ok = parseStr(p, out.name, sizeof(out.name));
        } else if (std::strcmp(k, "bg") == 0) {
            if (parseStr(p, tmp, sizeof(tmp))) out.forceBlackBg = (std::strcmp(tmp, "black") == 0);
            else ok = skipVal(p);
        } else if (std::strcmp(k, "elements") == 0) {
            ok = parseElementsArray(p, out);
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

bool parseOrbStudioScreenJson(const char* json, OrbStudioScreen& out, uint32_t* outRev) {
    resetStudioScreen(out);
    if (outRev) *outRev = 0u;
    if (!json) return false;

    const char* p = json;
    skipWs(p);
    if (*p != '{') return false;
    ++p;
    skipWs(p);
    if (*p == '}') return false;

    bool foundScreenWrapper = false;
    bool hasBareFields = false;

    while (*p != '\0') {
        char k[20] = "";
        if (!parseStr(p, k, sizeof(k))) { resetStudioScreen(out); return false; }
        skipWs(p);
        if (*p != ':') { resetStudioScreen(out); return false; }
        ++p;
        skipWs(p);

        bool ok = true;
        char tmp[16] = "";
        if (std::strcmp(k, "rev") == 0) {
            uint32_t rv = 0;
            if (parseUint32(p, rv)) { if (outRev) *outRev = rv; } else ok = skipVal(p);
        } else if (std::strcmp(k, "screen") == 0) {
            if (*p == '{') {
                ok = parseScreenObj(p, out);
                foundScreenWrapper = ok;
            } else {
                ok = skipVal(p);
            }
        } else if (!foundScreenWrapper && std::strcmp(k, "id") == 0) {
            ok = parseStr(p, out.id, sizeof(out.id));
            hasBareFields = true;
        } else if (!foundScreenWrapper && std::strcmp(k, "name") == 0) {
            ok = parseStr(p, out.name, sizeof(out.name));
            hasBareFields = true;
        } else if (!foundScreenWrapper && std::strcmp(k, "bg") == 0) {
            if (parseStr(p, tmp, sizeof(tmp))) out.forceBlackBg = (std::strcmp(tmp, "black") == 0);
            else ok = skipVal(p);
            hasBareFields = true;
        } else if (!foundScreenWrapper && std::strcmp(k, "elements") == 0) {
            ok = parseElementsArray(p, out);
            hasBareFields = true;
        } else {
            ok = skipVal(p);
        }

        if (!ok) { resetStudioScreen(out); return false; }
        skipWs(p);
        if (*p == ',') { ++p; continue; }
        if (*p == '}') {
            return foundScreenWrapper || hasBareFields;
        }
        resetStudioScreen(out);
        return false;
    }
    resetStudioScreen(out);
    return false;
}

OrbStudioHit hitTestStudioScreen(const OrbStudioScreen& screen,
                                 SwarmMood currentMood,
                                 int16_t tx, int16_t ty,
                                 uint8_t tileCount) {
    const size_t n = (screen.elementCount > MAX_STUDIO_ELEMENTS)
        ? MAX_STUDIO_ELEMENTS : static_cast<size_t>(screen.elementCount);
    for (size_t rev = n; rev > 0u; --rev) {
        const size_t i = rev - 1u;
        const auto& el = screen.elements[i];
        if (!el.interactive || !isElementVisibleInMood(el.moodMask, currentMood)) continue;

        if (el.kind == OrbStudioKind::OrbitalRing || el.kind == OrbStudioKind::Radar) {
            if (tileCount == 0u) continue;
            const int16_t orbitR = (el.radius > 0) ? el.radius :
                                   ((el.kind == OrbStudioKind::Radar) ? 148 : 194);
            const int16_t hitR = (el.kind == OrbStudioKind::Radar) ? 36 : 28;
            OrbPoint pts[MAX_A2UI_TILES];
            const size_t cnt = computeOrbitalNodes(tileCount, orbitR, -90.0f, pts);
            for (size_t t = 0; t < cnt; ++t) {
                if (hitTestCircle(tx, ty, pts[t].x, pts[t].y, hitR)) {
                    return {true, static_cast<int8_t>(i), static_cast<int8_t>(t)};
                }
            }
            continue;
        }

        if (el.w <= 0 || el.h <= 0) continue;
        if (tx < el.x || tx >= (el.x + el.w) || ty < el.y || ty >= (el.y + el.h)) continue;

        if (el.kind == OrbStudioKind::Stepper) {
            const int16_t third = static_cast<int16_t>(el.w / 3);
            if (tx < (el.x + third)) return {true, static_cast<int8_t>(i), -1};
            if (tx >= (el.x + el.w - third)) return {true, static_cast<int8_t>(i), 1};
            continue; // Center value readout is non-clickable
        }
        if (el.kind == OrbStudioKind::Slider) {
            const int8_t dir = (tx < (el.x + el.w / 2)) ? -1 : 1;
            return {true, static_cast<int8_t>(i), dir};
        }
        return {true, static_cast<int8_t>(i), 0};
    }
    return {};
}

} // namespace core
