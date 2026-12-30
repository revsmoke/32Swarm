#include <Arduino.h>
#include <Preferences.h>
#include <Wire.h>
#include <cstdio>
#include <cstring>
#include <esp_system.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>

#include "A2uiMicro.h"
#include "ButtonDetector.h"
#include "LoraProtocol.h"
#include "OrbA2uiRenderer.h"
#include "OrbAudio.h"
#include "OrbBoard.h"
#include "OrbDisplay.h"
#include "OrbEspNowFallback.h"
#include "OrbFaceArt.h"
#include "OrbGeometry.h"
#include "OrbTouch.h"
#include "OrbWifiSync.h"
#include "SwarmProtocol.h"

namespace {

constexpr size_t SERIAL_LINE_MAX = 384;
constexpr uint32_t WIFI_RETRY_BACKOFF_MS = 15000;
constexpr uint32_t HEALTH_LOG_INTERVAL_MS = 30000;
constexpr uint32_t PMIC_POLL_INTERVAL_MS = 1000;
constexpr uint32_t RENDER_INTERVAL_MS = 80;
constexpr uint8_t WIFI_MAX_FAILURES = 3;

orb::OrbPmic gPmic;
orb::OrbRtc gRtc;
orb::OrbIoExpander gIoExp;
OrbDisplay gDisplay;
OrbTouch gTouch;
OrbAudio gAudio;
OrbA2uiRenderer gRenderer;
OrbWifiSync gWifi;
OrbEspNowFallback gEspNow;
core::OrbPowerState gPower;
core::ButtonDetector gBootBtn;

uint8_t gSelfMac[6] = {0};
core::A2uiSurfaceState gSurface;
core::A2uiSurfaceState gScratchSurface;
core::OrbSyncExtras gSyncExtras;
orb::OrbPmicStatus gPmicStatus{};
orb::OrbDateTime gRtcNow{};
core::OrbPowerSnapshot gPowerSnap{};

char gSerialBuf[SERIAL_LINE_MAX];
size_t gSerialLen = 0;

bool gUsingWifi = false;
bool gMuted = false;
size_t gViewIdx = 0; // 0=orb, 1=swarm, 2=card, 3=watch, 4=deck
core::A2uiTheme gCurrentTheme = core::A2uiTheme::Console;
uint8_t gWifiFailures = 0;
uint32_t gEspNowFallbackUntilMs = 0;
uint32_t gBootCount = 0;
const char* gResetReason = "UNKNOWN";
uint32_t gLastHealthLogMs = 0;
uint32_t gLastPmicPollMs = 0;
uint32_t gLastRenderMs = 0;
uint32_t gLastChimeId = 0;
uint32_t gLastAudioId = 0;
bool gHasSyncedOnce = false;
bool gSuppressWakeTap = false;
uint32_t gLocalRev = 1;
core::SwarmMood gPreviewMood = core::SwarmMood::Idle;

const char* currentLinkBadge() {
    if (gMuted) return "MUTED";
    if (gUsingWifi && gWifi.isConnected()) return "WIFI";
    if (gWifi.isConfigured() && gUsingWifi) return "WIFI...";
    return "ESP-NOW";
}

const char* resetReasonName(esp_reset_reason_t r) {
    switch (r) {
        case ESP_RST_POWERON:  return "POWERON";
        case ESP_RST_BROWNOUT: return "BROWNOUT";
        case ESP_RST_SW:       return "SW";
        case ESP_RST_TASK_WDT: return "TASK_WDT";
        case ESP_RST_INT_WDT:  return "INT_WDT";
        case ESP_RST_WDT:      return "WDT";
        case ESP_RST_PANIC:    return "PANIC";
        case ESP_RST_EXT:      return "EXT";
        default:               return "OTHER";
    }
}

OrbSyncTelemetry buildTelemetry(uint32_t nowMs) {
    OrbSyncTelemetry t;
    t.battPct = gPmicStatus.battPct;
    t.battMv = gPmicStatus.battMv;
    t.charging = gPmicStatus.charging;
    t.usbPresent = gPmicStatus.usbPresent;
    t.pwrState = core::orbPowerModeName(gPowerSnap.mode);
    t.brightness = gDisplay.brightness();
    t.resetReason = gResetReason;
    t.bootCount = gBootCount;
    t.uptimeSec = nowMs / 1000u;
    t.freeHeap = ESP.getFreeHeap();
    t.minFreeHeap = ESP.getMinFreeHeap();
    t.freePsram = ESP.getFreePsram();
    t.stackFree = static_cast<uint32_t>(uxTaskGetStackHighWaterMark(nullptr)) *
                  static_cast<uint32_t>(sizeof(StackType_t));
    return t;
}

void buildLocalOnboarding(uint32_t rev) {
    char diag[64];
    gWifi.formatDiag(diag, sizeof(diag));
    OrbA2uiRenderer::buildOnboardingSurface(
        gSelfMac, gWifi.isConfigured(), gEspNow.isReady(),
        gPreviewMood, gMuted, gCurrentTheme, rev, diag, gSurface);
}

void maybeSyncRtc(uint32_t serverEpoch) {
    if (!gRtc.isReady() || serverEpoch < 1700000000u) return;
    const uint32_t localEpoch = gRtc.readEpoch();
    const uint32_t diff = (localEpoch > serverEpoch) ? (localEpoch - serverEpoch) : (serverEpoch - localEpoch);
    if (localEpoch == 0u || diff > 10u) {
        if (gRtc.writeEpoch(serverEpoch)) {
            Serial.printf("# ORB RTC synced epoch=%lu\n", static_cast<unsigned long>(serverEpoch));
        }
    }
}

void applyWifiSync(const core::A2uiSurfaceState& next, const core::OrbSyncExtras& ex, uint32_t nowMs) {
    gSurface = next;
    gMuted = next.muted;
    gAudio.setMuted(gMuted);
    gAudio.setSpeakerGain(next.speakerGain);
    if (next.theme != gCurrentTheme) {
        gCurrentTheme = next.theme;
        orbface::saveThemeToNvs(gCurrentTheme);
    }
    if (ex.brightness >= 25) gPower.setUserBrightness(static_cast<uint8_t>(ex.brightness));
    if (ex.orbView[0] != '\0') {
        const int vi = core::orbViewIndex(ex.orbView);
        if (vi >= 0) gViewIdx = static_cast<size_t>(vi);
    } else if (next.layout == core::A2uiLayout::Card) {
        gViewIdx = 2; // Auto-foreground card view for pushed cards / questions
    }
    maybeSyncRtc(ex.serverEpoch);

    if (!gHasSyncedOnce) {
        gHasSyncedOnce = true;
        gLastChimeId = next.chimeId;
        gLastAudioId = next.audioId;
        return;
    }
    if (next.chimeId > gLastChimeId) {
        gLastChimeId = next.chimeId;
        const bool critical = (std::strcmp(next.chime, "alert") == 0 ||
                               std::strcmp(next.chime, "question") == 0 ||
                               std::strcmp(next.chime, "identify") == 0 ||
                               std::strcmp(next.chime, "error") == 0);
        if (critical) gPower.noteActivity(nowMs);
        if (critical || !gPowerSnap.skipNonCriticalChime) gAudio.playChimeByName(next.chime);
    }
    if (next.audioId > gLastAudioId) {
        gLastAudioId = next.audioId;
        if (next.audioLen > 0u) {
            gPower.noteActivity(nowMs);
            gWifi.fetchAndPlayAudio(next.audioId, next.audioLen, gAudio);
        }
    }
}

void postAndSync(const char* actionId, const char* payload, uint32_t nowMs) {
    if (!gUsingWifi || !gWifi.isConnected()) return;
    gWifi.postAction(gSelfMac, gSurface.surfaceId, actionId, payload ? payload : "");
    const OrbSyncTelemetry tel = buildTelemetry(nowMs);
    if (gWifi.pollSync(gSelfMac, core::orbViewName(gViewIdx), gMuted, nowMs,
                       gPowerSnap.pollIntervalMs, tel, gScratchSurface, gSyncExtras, true) ==
        OrbWifiSync::PollStatus::Ok) {
        applyWifiSync(gScratchSurface, gSyncExtras, nowMs);
    }
}

void handleUsbLine(const char* line, uint32_t nowMs) {
    core::SuperDaemonCommand scmd;
    if (!core::parseSuperDaemonCommand(line, scmd)) return;

    if (scmd.type == core::SuperDaemonCmdType::WifiConfig) {
        gWifi.saveConfig(scmd.hasSsid ? scmd.ssid : nullptr,
                         scmd.hasPass ? scmd.pass : nullptr,
                         scmd.hasUrl ? scmd.url : nullptr,
                         scmd.hasToken ? scmd.token : nullptr);
        gWifiFailures = 0;
        gEspNowFallbackUntilMs = 0;
        gUsingWifi = gWifi.isConfigured();
        if (gWifi.isConfigured()) {
            Serial.println("# Wi-Fi config saved to NVS");
            gAudio.playChimeByName("done");
        } else {
            Serial.println("# Wi-Fi config incomplete (missing SSID or URL)");
            gAudio.playChimeByName("alert");
        }
        if (!gEspNow.hasReceivedTraffic() || gUsingWifi) buildLocalOnboarding(++gLocalRev);
        gPower.noteActivity(nowMs);
    } else if (scmd.type == core::SuperDaemonCmdType::WifiScan) {
        gWifi.runWifiScanAndEmit();
        if (!gUsingWifi) gEspNow.restoreChannel(orb::SWARM_WIFI_CHANNEL);
    }
}

void pollUsbSerial(uint32_t nowMs) {
    while (Serial.available() > 0) {
        const int c = Serial.read();
        if (c < 0 || c == '\r') continue;
        if (c == '\n') {
            gSerialBuf[gSerialLen] = '\0';
            if (gSerialLen > 0) handleUsbLine(gSerialBuf, nowMs);
            gSerialLen = 0;
        } else if (gSerialLen + 1 < SERIAL_LINE_MAX) {
            gSerialBuf[gSerialLen++] = static_cast<char>(c);
        } else {
            gSerialLen = 0;
        }
    }
}

void handleTouchEvent(const OrbTouchEvent& ev, uint32_t nowMs) {
    const bool wasOff = (gPowerSnap.mode != core::OrbPowerMode::Active);
    gPower.noteActivity(nowMs);
    if (wasOff || gSuppressWakeTap) {
        gSuppressWakeTap = false;
        gAudio.playTap();
        return; // First tap wakes display cleanly without accidental button fire
    }

    if (ev.gesture == core::OrbSwipeDir::Left) {
        gViewIdx = (gViewIdx + 1u) % core::ORB_VIEW_COUNT;
        Serial.printf("# ORB touch gest=%u (%d,%d) hit=0:0\n",
                      static_cast<unsigned>(ev.gesture), static_cast<int>(ev.x), static_cast<int>(ev.y));
        gAudio.playTap();
        postAndSync("view", core::orbViewName(gViewIdx), nowMs);
        return;
    }
    if (ev.gesture == core::OrbSwipeDir::Right) {
        gViewIdx = (gViewIdx + core::ORB_VIEW_COUNT - 1u) % core::ORB_VIEW_COUNT;
        Serial.printf("# ORB touch gest=%u (%d,%d) hit=0:0\n",
                      static_cast<unsigned>(ev.gesture), static_cast<int>(ev.x), static_cast<int>(ev.y));
        gAudio.playTap();
        postAndSync("view", core::orbViewName(gViewIdx), nowMs);
        return;
    }

    const OrbHitTarget hit = gRenderer.hitTest(ev.x, ev.y);
    Serial.printf("# ORB touch gest=%u (%d,%d) hit=%u:%d\n",
                  static_cast<unsigned>(ev.gesture), static_cast<int>(ev.x), static_cast<int>(ev.y),
                  static_cast<unsigned>(hit.kind), static_cast<int>(hit.index));
    if (hit.kind == OrbHitKind::None) return;
    if (hit.kind != OrbHitKind::DeckChime) gAudio.playTap();

    if (hit.kind == OrbHitKind::OrbBrief) {
        postAndSync("speak", "", nowMs);
    } else if (hit.kind == OrbHitKind::OrbMute || hit.kind == OrbHitKind::DeckMute) {
        gMuted = !gMuted; gAudio.setMuted(gMuted); gSurface.muted = gMuted;
        postAndSync("mute", gMuted ? "1" : "0", nowMs);
    } else if (hit.kind == OrbHitKind::DeckChime) {
        gAudio.playChimeByName("done");
    } else if (hit.kind == OrbHitKind::StackPrev) {
        postAndSync("stack:prev", "", nowMs);
    } else if (hit.kind == OrbHitKind::StackNext) {
        postAndSync("stack:next", "", nowMs);
    } else if (hit.kind == OrbHitKind::OrbNode && hit.index >= 0 &&
               hit.index < static_cast<int8_t>(gSurface.tileCount)) {
        char act[20];
        std::snprintf(act, sizeof(act), "tile:%d", static_cast<int>(hit.index));
        postAndSync(act, gSurface.tiles[hit.index].label, nowMs);
    } else if (hit.kind == OrbHitKind::DeckBrightDown || hit.kind == OrbHitKind::DeckBrightUp) {
        int v = static_cast<int>(gPower.userBrightness()) + ((hit.kind == OrbHitKind::DeckBrightUp) ? 15 : -15);
        v = (v < 25) ? 25 : (v > 100 ? 100 : v);
        gPower.setUserBrightness(static_cast<uint8_t>(v)); gDisplay.setBrightness(static_cast<uint8_t>(v));
        char pay[8]; std::snprintf(pay, sizeof(pay), "%d", v);
        postAndSync("brightness", pay, nowMs);
    } else if (hit.kind == OrbHitKind::DeckVolDown || hit.kind == OrbHitKind::DeckVolUp) {
        int v = static_cast<int>(gAudio.speakerGain()) + ((hit.kind == OrbHitKind::DeckVolUp) ? 15 : -15);
        v = (v < 0) ? 0 : (v > 100 ? 100 : v);
        gAudio.setSpeakerGain(static_cast<uint8_t>(v));
        char pay[8]; std::snprintf(pay, sizeof(pay), "%d", v);
        postAndSync("widget:speakerGain", pay, nowMs);
    } else if (hit.kind == OrbHitKind::DeckThemeNext) {
        static constexpr const char* kThemeNames[4] = {"console", "amber", "phosphor", "daylight"};
        const uint8_t ti = static_cast<uint8_t>((static_cast<uint8_t>(gCurrentTheme) + 1u) % 4u);
        gCurrentTheme = static_cast<core::A2uiTheme>(ti);
        gSurface.theme = gCurrentTheme; orbface::saveThemeToNvs(gCurrentTheme);
        postAndSync("theme", kThemeNames[ti], nowMs);
    } else if (hit.kind == OrbHitKind::CardWidget && hit.index >= 0 &&
               hit.index < static_cast<int8_t>(gSurface.widgetCount)) {
        const auto& w = gSurface.widgets[hit.index];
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
            postAndSync(act, pay, nowMs);
        }
    } else if (hit.kind == OrbHitKind::CardButton && hit.index >= 0 &&
               hit.index < static_cast<int8_t>(gSurface.buttonCount)) {
        const auto& b = gSurface.buttons[hit.index];
        if (b.disabled) return;
        if (std::strcmp(b.id, "local:dismiss") == 0) {
            char diag[64];
            gWifi.formatDiag(diag, sizeof(diag));
            if (gEspNow.dismissActiveMicroMessage(nowMs, gMuted, diag, gSurface)) {
                gSurface.theme = gCurrentTheme;
                gViewIdx = 0;
            }
        } else if (std::strcmp(gSurface.surfaceId, "espnow_question") == 0 &&
                   std::strncmp(b.id, "opt:", 4) == 0) {
            if (gEspNow.answerActiveQuestion(static_cast<uint8_t>(b.id[4] - '0'), nowMs)) {
                gAudio.playChimeByName("done");
                buildLocalOnboarding(++gLocalRev);
                gViewIdx = 0;
            }
        } else {
            postAndSync(b.id, b.label, nowMs);
        }
    }
}

} // namespace

void setup() {
    Serial.setRxBufferSize(1024);
    Serial.begin(orb::SERIAL_BAUD);
    delay(150);

    const esp_reset_reason_t rst = esp_reset_reason();
    gResetReason = resetReasonName(rst);
    if (Preferences dp; dp.begin("swarm_diag", false)) {
        gBootCount = dp.getUInt("boots", 0u) + 1u;
        dp.putUInt("boots", gBootCount);
        dp.end();
    }

    orb::initBootButton();
    Wire.begin(orb::PIN_I2C_SDA, orb::PIN_I2C_SCL, orb::I2C_FREQ_HZ);
    const bool pmicOk = gPmic.begin();
    const bool dispOk = gDisplay.begin();
    const bool touchOk = gTouch.begin();
    const bool rtcOk = gRtc.begin();
    const bool ioOk = gIoExp.begin();
    const bool audioOk = gAudio.begin();

    gCurrentTheme = orbface::loadSavedTheme();
    gWifi.begin();
    const bool espOk = gEspNow.begin(orb::SWARM_WIFI_CHANNEL, gSelfMac);
    gUsingWifi = gWifi.isConfigured();
    gPower.init(millis());
    gPmicStatus = gPmic.poll();
    if (rtcOk) gRtcNow = gRtc.read();

    char macStr[18];
    core::macToString(gSelfMac, macStr, sizeof(macStr));
    Serial.printf("# ORB v1 boot MAC=%s RST=%s BOOT=%lu PMIC=%d DISP=%d TOUCH=%d RTC=%d IO=%d AUD=%d ESP=%d PSRAM=%lu\n",
                  macStr, gResetReason, static_cast<unsigned long>(gBootCount),
                  pmicOk, dispOk, touchOk, rtcOk, ioOk, audioOk, espOk,
                  static_cast<unsigned long>(ESP.getFreePsram()));

    buildLocalOnboarding(++gLocalRev);
    if (audioOk && rst != ESP_RST_BROWNOUT) gAudio.playBoot();
}

void loop() {
    const uint32_t nowMs = millis();
    pollUsbSerial(nowMs);

    if ((nowMs - gLastPmicPollMs) >= PMIC_POLL_INTERVAL_MS) {
        gLastPmicPollMs = nowMs;
        gPmicStatus = gPmic.poll();
        if (gRtc.isReady()) gRtcNow = gRtc.read();
        if (gPmicStatus.pwrShort) {
            gPower.noteActivity(nowMs);
            gViewIdx = (gViewIdx + 1u) % core::ORB_VIEW_COUNT;
            gAudio.playTap();
            postAndSync("view", core::orbViewName(gViewIdx), nowMs);
        } else if (gPmicStatus.pwrLong) {
            gPower.noteActivity(nowMs);
            gViewIdx = 3; // Quick jump to watch view
            postAndSync("view", core::orbViewName(gViewIdx), nowMs);
        }
    }

    if (gTouch.hasPendingIrq() && gPowerSnap.mode == core::OrbPowerMode::ScreenOff) {
        gSuppressWakeTap = true;
        gPower.noteActivity(nowMs);
    }
    if (const OrbTouchEvent tev = gTouch.poll(nowMs); tev.valid) handleTouchEvent(tev, nowMs);

    const core::ButtonEvent bev = gBootBtn.update(orb::isBootButtonHigh(), nowMs);
    if (bev == core::ButtonEvent::SingleClick) {
        gPower.noteActivity(nowMs);
        gViewIdx = (gViewIdx + 1u) % core::ORB_VIEW_COUNT;
        gAudio.playTap();
        postAndSync("view", core::orbViewName(gViewIdx), nowMs);
    } else if (bev == core::ButtonEvent::DoubleClick) {
        gPower.noteActivity(nowMs);
        gMuted = !gMuted;
        gAudio.setMuted(gMuted);
        gSurface.muted = gMuted;
        postAndSync("mute", gMuted ? "1" : "0", nowMs);
    }

    const bool alertActive = gEspNow.isIdentifyActive(nowMs) || core::isIdentifySurface(gSurface) ||
                             gEspNow.isQuestionActive(nowMs) || gEspNow.isMicroMessageActive(nowMs);
    gPowerSnap = gPower.evaluate(nowMs, gPmicStatus.usbPresent, gPmicStatus.battPct, alertActive);
    gDisplay.setDisplayOn(gPowerSnap.displayOn);
    if (gPowerSnap.displayOn && gDisplay.brightness() != gPowerSnap.targetBrightness) {
        gDisplay.setBrightness(gPowerSnap.targetBrightness);
    }
    gWifi.setModemSleep(gPowerSnap.wifiModemSleep);

    if (!gUsingWifi && gWifi.isConfigured() &&
        static_cast<int32_t>(nowMs - gEspNowFallbackUntilMs) >= 0) {
        gUsingWifi = true;
        gWifiFailures = 0;
    }

    if (gUsingWifi) {
        if (!gWifi.isStaActive()) gEspNow.deinit();
        const OrbSyncTelemetry tel = buildTelemetry(nowMs);
        const auto st = gWifi.pollSync(gSelfMac, core::orbViewName(gViewIdx), gMuted, nowMs,
                                       gPowerSnap.pollIntervalMs, tel, gScratchSurface, gSyncExtras);
        if (st == OrbWifiSync::PollStatus::Ok) {
            gWifiFailures = 0;
            applyWifiSync(gScratchSurface, gSyncExtras, nowMs);
        } else if (st == OrbWifiSync::PollStatus::Failed) {
            if (++gWifiFailures >= WIFI_MAX_FAILURES) {
                gWifiFailures = 0;
                gUsingWifi = false;
                gEspNowFallbackUntilMs = nowMs + WIFI_RETRY_BACKOFF_MS;
                gWifi.disconnect();
                gEspNow.restoreChannel(orb::SWARM_WIFI_CHANNEL);
                if (!gEspNow.hasReceivedTraffic()) buildLocalOnboarding(++gLocalRev);
            }
        }
    } else {
        char diag[64];
        gWifi.formatDiag(diag, sizeof(diag));
        const char* chime = nullptr;
        if (gEspNow.pollPackets(nowMs, gMuted, diag, gScratchSurface, chime)) {
            gScratchSurface.theme = gCurrentTheme;
            gSurface = gScratchSurface;
            if (gSurface.layout == core::A2uiLayout::Card) gViewIdx = 2;
            if (chime) {
                gPower.noteActivity(nowMs);
                gAudio.playChimeByName(chime);
            }
        }
        gEspNow.sendHelloIfDue(nowMs);
    }

    if ((nowMs - gLastHealthLogMs) >= HEALTH_LOG_INTERVAL_MS) {
        gLastHealthLogMs = nowMs;
        const OrbSyncTelemetry tel = buildTelemetry(nowMs);
        Serial.printf("# ORB health up=%lus boot=%lu rst=%s heap=%lu minHeap=%lu psram=%lu stack=%lu batt=%u%%(%umV) pwr=%s rssi=%d wifi=%s\n",
                      static_cast<unsigned long>(tel.uptimeSec), static_cast<unsigned long>(tel.bootCount),
                      tel.resetReason, static_cast<unsigned long>(tel.freeHeap),
                      static_cast<unsigned long>(tel.minFreeHeap), static_cast<unsigned long>(tel.freePsram),
                      static_cast<unsigned long>(tel.stackFree), static_cast<unsigned>(tel.battPct),
                      static_cast<unsigned>(tel.battMv), tel.pwrState, gWifi.rssi(),
                      gWifi.isConnected() ? "UP" : "DOWN");
    }

    if (gPowerSnap.displayOn && (nowMs - gLastRenderMs) >= RENDER_INTERVAL_MS) {
        gLastRenderMs = nowMs;
        if (gEspNow.isIdentifyActive(nowMs) || core::isIdentifySurface(gSurface)) {
            gRenderer.renderIdentifyOverlay(gDisplay, gSelfMac, gEspNow.slot(), nowMs);
        } else {
            OrbRenderContext ctx;
            ctx.activeView = (gPowerSnap.mode == core::OrbPowerMode::DimWatch) ? "watch" : core::orbViewName(gViewIdx);
            ctx.linkBadge = currentLinkBadge(); ctx.powerMode = core::orbPowerModeName(gPowerSnap.mode);
            ctx.usbPresent = gPmicStatus.usbPresent; ctx.charging = gPmicStatus.charging;
            ctx.battPct = gPmicStatus.battPct; ctx.battMv = gPmicStatus.battMv;
            ctx.brightnessPct = gDisplay.brightness(); ctx.volumePct = gAudio.speakerGain();
            ctx.rssi = gWifi.rssi(); ctx.uptimeSec = nowMs / 1000u; ctx.bootCount = gBootCount;
            ctx.freeHeap = ESP.getFreeHeap(); ctx.freePsram = ESP.getFreePsram(); ctx.rtc = gRtcNow;
            gRenderer.render(gDisplay, gSurface, ctx, nowMs);
        }
        if (const OrbTouchEvent tev2 = gTouch.poll(millis()); tev2.valid) handleTouchEvent(tev2, millis());
    }
    delay(2);
}
