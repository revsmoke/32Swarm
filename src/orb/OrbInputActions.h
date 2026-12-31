#pragma once

#include <cstdio>
#include <cstring>

#include "A2uiMicro.h"
#include "OrbA2uiRenderer.h"
#include "OrbAudio.h"
#include "OrbDisplay.h"
#include "OrbEspNowFallback.h"
#include "OrbFaceArt.h"
#include "OrbGeometry.h"
#include "OrbStudioLayout.h"
#include "OrbStudioTypes.h"
#include "OrbTouch.h"
#include "OrbWifiSync.h"

namespace orbinput {

struct OrbActionCtx {
    OrbDisplay& display;
    OrbAudio& audio;
    OrbA2uiRenderer& renderer;
    OrbWifiSync& wifi;
    OrbEspNowFallback& espNow;
    core::OrbPowerState& power;
    core::OrbPowerSnapshot& powerSnap;
    core::A2uiSurfaceState& surface;
    core::OrbStudioScreen& studioPreview;
    bool& studioPreviewActive;
    uint32_t& loadedStudioRev;
    size_t& bakedIdx;
    size_t& viewIdx;
    bool& muted;
    bool& suppressWakeTap;
    core::A2uiTheme& theme;
    uint32_t& localRev;
    void (*postAndSync)(const char* actionId, const char* payload, uint32_t nowMs);
    void (*rebuildOnboarding)(uint32_t rev);
};

inline size_t activeViewCount() {
#if ORB_STUDIO_BAKED_ENABLED
    if (orb_studio::BAKED_COUNT > 0u) return orb_studio::BAKED_COUNT;
#endif
    return core::ORB_VIEW_COUNT;
}

inline void advanceView(OrbActionCtx& c, int delta, uint32_t nowMs) {
    if (c.studioPreviewActive) {
        c.studioPreviewActive = false;
        c.loadedStudioRev = 0u;
        c.postAndSync("studio:clear", "", nowMs);
        return;
    }
#if ORB_STUDIO_BAKED_ENABLED
    if (orb_studio::BAKED_COUNT > 0u) {
        c.bakedIdx = (c.bakedIdx + orb_studio::BAKED_COUNT + static_cast<size_t>(delta)) % orb_studio::BAKED_COUNT;
        c.postAndSync("view:next", orb_studio::kBakedScreens[c.bakedIdx].id, nowMs);
        return;
    }
#endif
    c.viewIdx = (c.viewIdx + core::ORB_VIEW_COUNT + static_cast<size_t>(delta)) % core::ORB_VIEW_COUNT;
    c.postAndSync("view", core::orbViewName(c.viewIdx), nowMs);
}

inline void applyBrightnessDelta(OrbActionCtx& c, int delta, uint32_t nowMs) {
    int v = static_cast<int>(c.power.userBrightness()) + delta;
    v = (v < 25) ? 25 : (v > 100 ? 100 : v);
    c.power.setUserBrightness(static_cast<uint8_t>(v));
    c.display.setBrightness(static_cast<uint8_t>(v));
    char pay[8];
    std::snprintf(pay, sizeof(pay), "%d", v);
    c.postAndSync("brightness", pay, nowMs);
}

inline void applyVolumeDelta(OrbActionCtx& c, int delta, uint32_t nowMs) {
    int v = static_cast<int>(c.audio.speakerGain()) + delta;
    v = (v < 0) ? 0 : (v > 100 ? 100 : v);
    c.audio.setSpeakerGain(static_cast<uint8_t>(v));
    char pay[8];
    std::snprintf(pay, sizeof(pay), "%d", v);
    c.postAndSync("widget:speakerGain", pay, nowMs);
}

inline void cycleTheme(OrbActionCtx& c, uint32_t nowMs) {
    static constexpr const char* kNames[4] = {"console", "amber", "phosphor", "daylight"};
    const uint8_t ti = static_cast<uint8_t>((static_cast<uint8_t>(c.theme) + 1u) % 4u);
    c.theme = static_cast<core::A2uiTheme>(ti);
    c.surface.theme = c.theme;
    orbface::saveThemeToNvs(c.theme);
    c.postAndSync("theme", kNames[ti], nowMs);
}

inline void toggleMute(OrbActionCtx& c, uint32_t nowMs) {
    c.muted = !c.muted;
    c.audio.setMuted(c.muted);
    c.surface.muted = c.muted;
    c.postAndSync("mute", c.muted ? "1" : "0", nowMs);
}

inline void handleStudioElementHit(OrbActionCtx& c, const core::OrbStudioScreen& scr,
                                   const core::OrbStudioHit& hit, uint32_t nowMs) {
    if (!hit.valid || hit.index < 0 || hit.index >= static_cast<int8_t>(scr.elementCount)) return;
    const auto& el = scr.elements[hit.index];

    if (std::strcmp(el.actionId, "chime") == 0) {
        c.audio.playChimeByName("done");
        return;
    }
    c.audio.playTap();

    if (el.kind == core::OrbStudioKind::OrbitalRing || el.kind == core::OrbStudioKind::Radar) {
        if (hit.subPart >= 0 && hit.subPart < static_cast<int8_t>(c.surface.tileCount)) {
            char act[20];
            std::snprintf(act, sizeof(act), "tile:%d", static_cast<int>(hit.subPart));
            c.postAndSync(act, c.surface.tiles[hit.subPart].label, nowMs);
        }
        return;
    }

    if (el.kind == core::OrbStudioKind::Stepper || el.kind == core::OrbStudioKind::Slider) {
        const int step = (el.step > 0u) ? static_cast<int>(el.step) : 15;
        const int delta = (hit.subPart >= 0) ? step : -step;
        if (std::strcmp(el.actionId, "brightness") == 0 || el.binding == core::OrbStudioBinding::Brightness) {
            applyBrightnessDelta(c, delta, nowMs);
        } else if (std::strcmp(el.actionId, "widget:speakerGain") == 0 || el.binding == core::OrbStudioBinding::Volume) {
            applyVolumeDelta(c, delta, nowMs);
        } else if (el.actionId[0] != '\0') {
            c.postAndSync(el.actionId, hit.subPart >= 0 ? "+1" : "-1", nowMs);
        }
        return;
    }

    if (std::strcmp(el.actionId, "theme") == 0 || el.binding == core::OrbStudioBinding::Theme) {
        cycleTheme(c, nowMs);
    } else if (std::strcmp(el.actionId, "mute") == 0) {
        toggleMute(c, nowMs);
    } else if (std::strcmp(el.actionId, "view:next") == 0) {
        advanceView(c, 1, nowMs);
    } else if (el.actionId[0] != '\0') {
        c.postAndSync(el.actionId, el.label, nowMs);
    }
}

inline const core::OrbStudioScreen* activeStudioScreenForInput(const OrbActionCtx& c, bool questionActive) {
    if (questionActive) return nullptr;
    if (c.studioPreviewActive && c.studioPreview.elementCount > 0u) return &c.studioPreview;
#if ORB_STUDIO_BAKED_ENABLED
    if (orb_studio::BAKED_COUNT > 0u) return &orb_studio::kBakedScreens[c.bakedIdx % orb_studio::BAKED_COUNT];
#endif
    return nullptr;
}

inline void handleTouchEvent(OrbActionCtx& c, const OrbTouchEvent& ev, uint32_t nowMs) {
    const bool wasOff = (c.powerSnap.mode != core::OrbPowerMode::Active);
    c.power.noteActivity(nowMs);
    if (wasOff || c.suppressWakeTap) {
        c.suppressWakeTap = false;
        c.audio.playTap();
        return;
    }

    if (ev.gesture == core::OrbSwipeDir::Left || ev.gesture == core::OrbSwipeDir::Right) {
        Serial.printf("# ORB touch gest=%u (%d,%d) hit=0:0\n",
                      static_cast<unsigned>(ev.gesture), static_cast<int>(ev.x), static_cast<int>(ev.y));
        c.audio.playTap();
        if (c.studioPreviewActive) {
            c.studioPreviewActive = false;
            c.loadedStudioRev = 0u;
            c.postAndSync("studio:clear", "", nowMs);
            return;
        }
        advanceView(c, (ev.gesture == core::OrbSwipeDir::Left) ? 1 : -1, nowMs);
        return;
    }

    const bool questionActive = c.espNow.isQuestionActive(nowMs) ||
                                (std::strcmp(c.surface.surfaceId, "swarm_question") == 0);
    if (const core::OrbStudioScreen* studioScr = activeStudioScreenForInput(c, questionActive)) {
        const auto sHit = core::hitTestStudioScreen(
            *studioScr, c.surface.mood, ev.x, ev.y, c.surface.tileCount);
        Serial.printf("# ORB studio touch (%d,%d) hit=%d:%d\n",
                      static_cast<int>(ev.x), static_cast<int>(ev.y),
                      static_cast<int>(sHit.index), static_cast<int>(sHit.subPart));
        handleStudioElementHit(c, *studioScr, sHit, nowMs);
        return;
    }

    const OrbHitTarget hit = c.renderer.hitTest(ev.x, ev.y);
    Serial.printf("# ORB touch gest=%u (%d,%d) hit=%u:%d\n",
                  static_cast<unsigned>(ev.gesture), static_cast<int>(ev.x), static_cast<int>(ev.y),
                  static_cast<unsigned>(hit.kind), static_cast<int>(hit.index));
    if (hit.kind == OrbHitKind::None) return;
    if (hit.kind != OrbHitKind::DeckChime) c.audio.playTap();

    if (hit.kind == OrbHitKind::OrbBrief) {
        c.postAndSync("speak", "", nowMs);
    } else if (hit.kind == OrbHitKind::OrbMute || hit.kind == OrbHitKind::DeckMute) {
        toggleMute(c, nowMs);
    } else if (hit.kind == OrbHitKind::DeckChime) {
        c.audio.playChimeByName("done");
    } else if (hit.kind == OrbHitKind::StackPrev) {
        c.postAndSync("stack:prev", "", nowMs);
    } else if (hit.kind == OrbHitKind::StackNext) {
        c.postAndSync("stack:next", "", nowMs);
    } else if (hit.kind == OrbHitKind::OrbNode && hit.index >= 0 &&
               hit.index < static_cast<int8_t>(c.surface.tileCount)) {
        char act[20];
        std::snprintf(act, sizeof(act), "tile:%d", static_cast<int>(hit.index));
        c.postAndSync(act, c.surface.tiles[hit.index].label, nowMs);
    } else if (hit.kind == OrbHitKind::DeckBrightDown || hit.kind == OrbHitKind::DeckBrightUp) {
        applyBrightnessDelta(c, (hit.kind == OrbHitKind::DeckBrightUp) ? 15 : -15, nowMs);
    } else if (hit.kind == OrbHitKind::DeckVolDown || hit.kind == OrbHitKind::DeckVolUp) {
        applyVolumeDelta(c, (hit.kind == OrbHitKind::DeckVolUp) ? 15 : -15, nowMs);
    } else if (hit.kind == OrbHitKind::DeckThemeNext) {
        cycleTheme(c, nowMs);
    } else if (hit.kind == OrbHitKind::CardWidget && hit.index >= 0 &&
               hit.index < static_cast<int8_t>(c.surface.widgetCount)) {
        const auto& w = c.surface.widgets[hit.index];
        if (!w.disabled) {
            char act[32], pay[8];
            std::snprintf(act, sizeof(act), "widget:%s", w.id);
            if (w.kind == core::A2uiWidgetKind::Slider) {
                int nv = static_cast<int>(w.value) + (hit.value ? 15 : -15);
                nv = (nv < 0) ? 0 : (nv > 100 ? 100 : nv);
                std::snprintf(pay, sizeof(pay), "%d", nv);
            } else if (w.kind == core::A2uiWidgetKind::Segmented) {
                std::snprintf(pay, sizeof(pay), "%u", static_cast<unsigned>(hit.value));
            } else {
                core::copyCString(w.value ? "0" : "1", pay, sizeof(pay));
            }
            c.postAndSync(act, pay, nowMs);
        }
    } else if (hit.kind == OrbHitKind::CardButton && hit.index >= 0 &&
               hit.index < static_cast<int8_t>(c.surface.buttonCount)) {
        const auto& b = c.surface.buttons[hit.index];
        if (b.disabled) return;
        if (std::strcmp(b.id, "local:dismiss") == 0) {
            char diag[64];
            c.wifi.formatDiag(diag, sizeof(diag));
            if (c.espNow.dismissActiveMicroMessage(nowMs, c.muted, diag, c.surface)) {
                c.surface.theme = c.theme;
                c.viewIdx = 0;
            }
        } else if (std::strcmp(c.surface.surfaceId, "espnow_question") == 0 &&
                   std::strncmp(b.id, "opt:", 4) == 0) {
            if (c.espNow.answerActiveQuestion(static_cast<uint8_t>(b.id[4] - '0'), nowMs)) {
                c.audio.playChimeByName("done");
                c.rebuildOnboarding(++c.localRev);
                c.viewIdx = 0;
            }
        } else {
            c.postAndSync(b.id, b.label, nowMs);
        }
    }
}

} // namespace orbinput
