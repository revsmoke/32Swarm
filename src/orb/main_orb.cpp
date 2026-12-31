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
#include "OrbInputActions.h"
#include "OrbStudioLayout.h"
#include "OrbStudioRenderer.h"
#include "OrbStudioTypes.h"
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
OrbStudioRenderer gStudioRenderer;
OrbWifiSync gWifi;
OrbEspNowFallback gEspNow;
core::OrbPowerState gPower;
core::ButtonDetector gBootBtn;

uint8_t gSelfMac[6] = {0};
core::A2uiSurfaceState gSurface;
core::A2uiSurfaceState gScratchSurface;
core::OrbStudioScreen gStudioPreviewScreen;
core::OrbSyncExtras gSyncExtras;
orb::OrbPmicStatus gPmicStatus{};
orb::OrbDateTime gRtcNow{};
core::OrbPowerSnapshot gPowerSnap{};

char gSerialBuf[SERIAL_LINE_MAX];
size_t gSerialLen = 0;

bool gUsingWifi = false;
bool gMuted = false;
size_t gViewIdx = 0;
size_t gBakedScreenIdx = 0;
bool gStudioPreviewActive = false;
uint32_t gLoadedStudioRev = 0;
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
    t.battPct = gPmicStatus.battPct; t.battMv = gPmicStatus.battMv;
    t.charging = gPmicStatus.charging; t.usbPresent = gPmicStatus.usbPresent;
    t.pwrState = core::orbPowerModeName(gPowerSnap.mode);
    t.brightness = gDisplay.brightness(); t.resetReason = gResetReason;
    t.bootCount = gBootCount; t.uptimeSec = nowMs / 1000u;
    t.freeHeap = ESP.getFreeHeap(); t.minFreeHeap = ESP.getMinFreeHeap();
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
        gViewIdx = 2;
    }
    maybeSyncRtc(ex.serverEpoch);

    // Live Face Studio preview sync
    if (ex.studioRev == 0u) {
        gStudioPreviewActive = false;
        gLoadedStudioRev = 0u;
    } else if (ex.studioRev != gLoadedStudioRev) {
        uint32_t fetchedRev = 0;
        if (gWifi.fetchStudioScreen(gStudioPreviewScreen, &fetchedRev) &&
            gStudioPreviewScreen.elementCount > 0u) {
            gStudioPreviewActive = true;
            gLoadedStudioRev = ex.studioRev;
            gPower.noteActivity(nowMs);
            Serial.printf("# ORB studio preview loaded rev=%lu els=%u\n",
                          static_cast<unsigned long>(ex.studioRev),
                          static_cast<unsigned>(gStudioPreviewScreen.elementCount));
        }
    }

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

orbinput::OrbActionCtx makeActionCtx() {
    return {
        gDisplay, gAudio, gRenderer, gWifi, gEspNow, gPower, gPowerSnap,
        gSurface, gStudioPreviewScreen, gStudioPreviewActive, gLoadedStudioRev,
        gBakedScreenIdx, gViewIdx, gMuted, gSuppressWakeTap, gCurrentTheme,
        gLocalRev, postAndSync, buildLocalOnboarding
    };
}

void handleUsbLine(const char* line, uint32_t nowMs) {
    core::SuperDaemonCommand scmd;
    if (!core::parseSuperDaemonCommand(line, scmd)) return;

    if (scmd.type == core::SuperDaemonCmdType::WifiConfig) {
        gWifi.saveConfig(scmd.hasSsid ? scmd.ssid : nullptr,
                         scmd.hasPass ? scmd.pass : nullptr,
                         scmd.hasUrl ? scmd.url : nullptr,
                         scmd.hasToken ? scmd.token : nullptr);
        gWifiFailures = 0; gEspNowFallbackUntilMs = 0;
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

void renderCurrentFrame(uint32_t nowMs) {
    // 1. Highest priority: Identify overlay
    if (gEspNow.isIdentifyActive(nowMs) || core::isIdentifySurface(gSurface)) {
        gRenderer.renderIdentifyOverlay(gDisplay, gSelfMac, gEspNow.slot(), nowMs);
        return;
    }

    OrbRenderContext ctx;
    ctx.activeView = (gPowerSnap.mode == core::OrbPowerMode::DimWatch)
        ? "watch" : core::orbViewName(gViewIdx);
    ctx.linkBadge = currentLinkBadge(); ctx.powerMode = core::orbPowerModeName(gPowerSnap.mode);
    ctx.usbPresent = gPmicStatus.usbPresent; ctx.charging = gPmicStatus.charging;
    ctx.battPct = gPmicStatus.battPct; ctx.battMv = gPmicStatus.battMv;
    ctx.brightnessPct = gDisplay.brightness(); ctx.volumePct = gAudio.speakerGain();
    ctx.rssi = gWifi.rssi(); ctx.uptimeSec = nowMs / 1000u; ctx.bootCount = gBootCount;
    ctx.freeHeap = ESP.getFreeHeap(); ctx.freePsram = ESP.getFreePsram(); ctx.rtc = gRtcNow;

    // 2. Active Question (never blocked by Studio preview or baked screens!)
    const bool questionActive = gEspNow.isQuestionActive(nowMs) ||
                                (std::strcmp(gSurface.surfaceId, "swarm_question") == 0);
    if (questionActive) {
        ctx.activeView = "card";
        gRenderer.render(gDisplay, gSurface, ctx, nowMs);
        return;
    }

    // DimWatch auto-face stays minimal when idle on battery
    if (gPowerSnap.mode == core::OrbPowerMode::DimWatch) {
        gRenderer.render(gDisplay, gSurface, ctx, nowMs);
        return;
    }

    // 3. Live Studio Preview
    if (gStudioPreviewActive && gStudioPreviewScreen.elementCount > 0u) {
        gStudioRenderer.render(gDisplay, gStudioPreviewScreen, gSurface, ctx, nowMs);
        return;
    }

    // 4. Baked Studio Screens (Flash rodata)
#if ORB_STUDIO_BAKED_ENABLED
    if (orb_studio::BAKED_COUNT > 0u) {
        gStudioRenderer.render(gDisplay, orb_studio::kBakedScreens[gBakedScreenIdx % orb_studio::BAKED_COUNT],
                               gSurface, ctx, nowMs);
        return;
    }
#endif

    // 5. Built-in 5 Orb Views
    gRenderer.render(gDisplay, gSurface, ctx, nowMs);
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
    auto actCtx = makeActionCtx();

    if ((nowMs - gLastPmicPollMs) >= PMIC_POLL_INTERVAL_MS) {
        gLastPmicPollMs = nowMs;
        gPmicStatus = gPmic.poll();
        if (gRtc.isReady()) gRtcNow = gRtc.read();
        if (gPmicStatus.pwrShort) {
            gPower.noteActivity(nowMs); gAudio.playTap();
            orbinput::advanceView(actCtx, 1, nowMs);
        } else if (gPmicStatus.pwrLong) {
            gPower.noteActivity(nowMs); gViewIdx = 3;
            postAndSync("view", core::orbViewName(gViewIdx), nowMs);
        }
    }

    if (gTouch.hasPendingIrq() && gPowerSnap.mode == core::OrbPowerMode::ScreenOff) {
        gSuppressWakeTap = true;
        gPower.noteActivity(nowMs);
    }
    if (const OrbTouchEvent tev = gTouch.poll(nowMs); tev.valid) {
        orbinput::handleTouchEvent(actCtx, tev, nowMs);
    }

    const core::ButtonEvent bev = gBootBtn.update(orb::isBootButtonHigh(), nowMs);
    if (bev == core::ButtonEvent::SingleClick) {
        gPower.noteActivity(nowMs); gAudio.playTap();
        orbinput::advanceView(actCtx, 1, nowMs);
    } else if (bev == core::ButtonEvent::DoubleClick) {
        gPower.noteActivity(nowMs);
        orbinput::toggleMute(actCtx, nowMs);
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
        gUsingWifi = true; gWifiFailures = 0;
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
                gWifiFailures = 0; gUsingWifi = false;
                gEspNowFallbackUntilMs = nowMs + WIFI_RETRY_BACKOFF_MS;
                gWifi.disconnect(); gEspNow.restoreChannel(orb::SWARM_WIFI_CHANNEL);
                if (!gEspNow.hasReceivedTraffic()) buildLocalOnboarding(++gLocalRev);
            }
        }
    } else {
        char diag[64];
        gWifi.formatDiag(diag, sizeof(diag));
        const char* chime = nullptr;
        if (gEspNow.pollPackets(nowMs, gMuted, diag, gScratchSurface, chime)) {
            gScratchSurface.theme = gCurrentTheme; gSurface = gScratchSurface;
            if (gSurface.layout == core::A2uiLayout::Card) gViewIdx = 2;
            if (chime) { gPower.noteActivity(nowMs); gAudio.playChimeByName(chime); }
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
        renderCurrentFrame(nowMs);
        if (const OrbTouchEvent tev2 = gTouch.poll(millis()); tev2.valid) {
            orbinput::handleTouchEvent(actCtx, tev2, millis());
        }
    }
    delay(2);
}
