#include <Arduino.h>
#include <Preferences.h>
#include <cstdio>
#include <cstring>
#include <esp_system.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>

#include "A2uiMicro.h"
#include "A2uiWidgets.h"
#include "ButtonDetector.h"
#include "CydA2uiRenderer.h"
#include "CydAudio.h"
#include "CydBoard.h"
#include "CydEspNowFallback.h"
#include "CydTheme.h"
#include "CydTouchCal.h"
#include "CydWifiSync.h"
#include "LoraProtocol.h"
#include "SwarmProtocol.h"

namespace {

constexpr size_t SERIAL_LINE_MAX = 384;
constexpr uint32_t TOUCH_DEBOUNCE_MS = 250;
constexpr uint32_t FLASH_DURATION_MS = 160;
constexpr uint32_t WIFI_RETRY_BACKOFF_MS = 15000;
constexpr uint32_t HEALTH_LOG_INTERVAL_MS = 30000;
constexpr uint8_t WIFI_MAX_FAILURES = 3;
constexpr uint8_t BACKLIGHT_NORMAL = 200;
constexpr uint8_t BACKLIGHT_AUDIO = 145;

cyd::CydLgfx gTft;
CydAudio gAudio;
CydA2uiRenderer gRenderer;
CydWifiSync gWifi;
CydEspNowFallback gEspNow;
core::ButtonDetector gBootBtn;

uint8_t gSelfMac[6] = {0};
core::A2uiSurfaceState gSurface;
core::A2uiSurfaceState gScratchSurface;
char gSerialBuf[SERIAL_LINE_MAX];
size_t gSerialLen = 0;

bool gUsingWifi = false;
bool gMuted = false;
char gView[12] = "face";
core::A2uiTheme gCurrentTheme = core::A2uiTheme::Console;
uint32_t gBootCount = 0;
const char* gResetReason = "UNKNOWN";
uint32_t gLastHealthLogMs = 0;
uint8_t gWifiFailures = 0;
uint32_t gEspNowFallbackUntilMs = 0;
uint32_t gWifiStartAfterMs = 0;
uint32_t gLastChimeId = 0;
uint32_t gLastAudioId = 0;
uint32_t gLastCalibrateSeq = 0;
bool gHasSyncedOnce = false;
uint32_t gLastTouchMs = 0;
int8_t gFlashBtnIdx = -1;
uint32_t gFlashUntilMs = 0;
uint32_t gLocalRev = 1;
core::SwarmMood gPreviewMood = core::SwarmMood::Idle;

const char* currentLinkBadge() {
    if (gMuted) return "MUTED";
    if (gUsingWifi && gWifi.isConnected()) return "WIFI LIVE";
    if (gWifi.isConfigured() && gUsingWifi) return "WIFI...";
    return "ESP-NOW CH1";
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

void playChimeSafe(const char* name) {
    if (!name || name[0] == '\0' || gAudio.isMuted()) return;
    gTft.setBrightness(BACKLIGHT_AUDIO);
    gAudio.playChimeByName(name);
    gTft.setBrightness(BACKLIGHT_NORMAL);
    gLastTouchMs = millis();
}

void playFetchedAudioSafe(uint32_t audioId, uint32_t audioLen) {
    gTft.setBrightness(BACKLIGHT_AUDIO);
    gWifi.fetchAndPlayAudio(audioId, audioLen, gAudio);
    gTft.setBrightness(BACKLIGHT_NORMAL);
    gLastTouchMs = millis();
}

void processWifiSyncEffects(const core::A2uiSurfaceState& next) {
    if (!gHasSyncedOnce) {
        gHasSyncedOnce = true;
        gLastChimeId = next.chimeId;
        gLastAudioId = next.audioId;
        gLastCalibrateSeq = next.calibrateSeq;
        return;
    }
    if (next.chimeId > gLastChimeId) {
        gLastChimeId = next.chimeId;
        playChimeSafe(next.chime);
    }
    if (next.audioId > gLastAudioId) {
        gLastAudioId = next.audioId;
        if (next.audioLen > 0u) {
            playFetchedAudioSafe(next.audioId, next.audioLen);
        }
    }
    if (next.calibrateSeq > gLastCalibrateSeq) {
        gLastCalibrateSeq = next.calibrateSeq;
        cydcal::runAndSaveTouchCalibration(gTft, gAudio);
        gLastTouchMs = millis();
        gRenderer.render(gTft, gSurface, currentLinkBadge(), -1, millis(), true);
    }
}

void applyWifiSyncSurface(const core::A2uiSurfaceState& next) {
    gSurface = next;
    gMuted = next.muted;
    gAudio.setMuted(gMuted);
    gAudio.setSpeakerGain(next.speakerGain);
    if (next.theme != gCurrentTheme) {
        gCurrentTheme = next.theme;
        cydtheme::saveThemeToNvs(gCurrentTheme);
    }
    if (next.activeTab[0] != '\0') {
        core::copyCString(next.activeTab, gView, sizeof(gView));
    } else if (std::strcmp(next.surfaceId, "swarm_overview") == 0) {
        core::copyCString("overview", gView, sizeof(gView));
    } else if (std::strcmp(next.surfaceId, "swarm_face") == 0) {
        core::copyCString("face", gView, sizeof(gView));
    }
}

void buildLocalOnboarding(uint32_t rev) {
    char diag[64];
    gWifi.formatDiag(diag, sizeof(diag));
    CydA2uiRenderer::buildOnboardingSurface(
        gSelfMac, gWifi.isConfigured(), gEspNow.isReady(),
        gPreviewMood, gMuted, rev, diag, gSurface);
    gSurface.theme = gCurrentTheme;
}

CydHealthInfo buildHealthInfo(uint32_t nowMs) {
    CydHealthInfo h;
    h.bootCount = gBootCount;
    h.resetReason = gResetReason;
    h.uptimeSec = nowMs / 1000u;
    h.freeHeap = ESP.getFreeHeap();
    h.minFreeHeap = ESP.getMinFreeHeap();
    h.stackFree = static_cast<uint32_t>(uxTaskGetStackHighWaterMark(nullptr)) *
                  static_cast<uint32_t>(sizeof(StackType_t));
    return h;
}

void postAndSync(const char* actionId, const char* payload, uint32_t nowMs) {
    if (!gUsingWifi || !gWifi.isConnected()) return;
    gWifi.postAction(gSelfMac, gSurface.surfaceId, actionId, payload ? payload : "");
    const CydHealthInfo h = buildHealthInfo(nowMs);
    if (gWifi.pollSync(gSelfMac, gView, gMuted, nowMs, h, gScratchSurface, true) ==
        CydWifiSync::PollStatus::Ok) {
        applyWifiSyncSurface(gScratchSurface);
        if (!core::isIdentifySurface(gSurface)) {
            gRenderer.render(gTft, gSurface, currentLinkBadge(), -1, millis());
        }
        processWifiSyncEffects(gSurface);
    }
}

void handleUsbLine(const char* line, uint32_t nowMs) {
    if (std::strstr(line, "\"cyd_calibrate\"") != nullptr) {
        cydcal::runAndSaveTouchCalibration(gTft, gAudio);
        gLastTouchMs = millis();
        gRenderer.render(gTft, gSurface, currentLinkBadge(), -1, millis(), true);
        return;
    }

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
            Serial.println("# Wi-Fi config saved to NVS (ready)");
            playChimeSafe("done");
        } else {
            Serial.println("# Wi-Fi config incomplete (missing SSID or URL)");
            playChimeSafe("alert");
        }
        if (!gEspNow.hasReceivedTraffic() || gUsingWifi) {
            buildLocalOnboarding(++gLocalRev);
            gRenderer.render(gTft, gSurface, currentLinkBadge(), -1, nowMs, false);
        }
    } else if (scmd.type == core::SuperDaemonCmdType::WifiScan) {
        gWifi.runWifiScanAndEmit();
        if (!gUsingWifi) gEspNow.restoreChannel(cyd::SWARM_WIFI_CHANNEL);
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

void handleButtonAction(uint8_t idx, uint32_t nowMs) {
    if (idx >= gSurface.buttonCount) return;
    const auto& btn = gSurface.buttons[idx];
    if (btn.disabled) return;

    gFlashBtnIdx = static_cast<int8_t>(idx);
    gFlashUntilMs = nowMs + FLASH_DURATION_MS;
    gRenderer.render(gTft, gSurface, currentLinkBadge(), gFlashBtnIdx, nowMs, false);
    if (std::strcmp(btn.id, "local:chime") != 0) {
        gAudio.playTap();
    }

    if (std::strcmp(btn.id, "mute") == 0) {
        gMuted = !gMuted;
        gAudio.setMuted(gMuted);
        if (gUsingWifi && gWifi.isConnected()) {
            postAndSync("mute", gMuted ? "1" : "0", nowMs);
        } else if (!gEspNow.hasReceivedTraffic()) {
            buildLocalOnboarding(++gLocalRev);
        }
        return;
    }

    if (std::strcmp(btn.id, "overview") == 0 || std::strcmp(btn.id, "face") == 0 ||
        std::strcmp(btn.id, "feed") == 0 || std::strcmp(btn.id, "widgets") == 0 ||
        std::strcmp(btn.id, "telemetry") == 0) {
        core::copyCString(btn.id, gView, sizeof(gView));
        postAndSync(btn.id, btn.label, nowMs);
        return;
    }

    if (std::strcmp(btn.id, "local:mood") == 0) {
        gPreviewMood = static_cast<core::SwarmMood>(
            (static_cast<uint8_t>(gPreviewMood) + 1u) % static_cast<uint8_t>(core::SwarmMood::Count));
        buildLocalOnboarding(++gLocalRev);
        return;
    }

    if (std::strcmp(btn.id, "local:chime") == 0) {
        playChimeSafe("chime");
        return;
    }

    if (std::strcmp(btn.id, "local:dismiss") == 0) {
        char diag[64];
        gWifi.formatDiag(diag, sizeof(diag));
        if (gEspNow.dismissActiveMicroMessage(nowMs, gMuted, diag, gSurface)) {
            gSurface.theme = gCurrentTheme;
            gRenderer.render(gTft, gSurface, currentLinkBadge(), -1, nowMs, false);
        }
        return;
    }

    if (std::strcmp(gSurface.surfaceId, "espnow_question") == 0 &&
        std::strncmp(btn.id, "opt:", 4) == 0) {
        const uint8_t optIdx = static_cast<uint8_t>(btn.id[4] - '0');
        if (gEspNow.answerActiveQuestion(optIdx, nowMs)) {
            playChimeSafe("done");
            buildLocalOnboarding(++gLocalRev);
            gSurface.mood = core::SwarmMood::Done;
            core::copyCString("ANSWER SENT!", gSurface.headline, sizeof(gSurface.headline));
            core::copyCString(btn.label, gSurface.subtext, sizeof(gSurface.subtext));
        }
        return;
    }

    postAndSync(btn.id, btn.label, nowMs);
}

void handleTouchInput(uint32_t nowMs) {
    uint16_t tx = 0, ty = 0;
    if ((nowMs - gLastTouchMs) < TOUCH_DEBOUNCE_MS || !gTft.getTouch(&tx, &ty)) return;
    gLastTouchMs = nowMs;

    const CydHitTarget hit = gRenderer.hitTestTarget(static_cast<int16_t>(tx), static_cast<int16_t>(ty));
    Serial.printf("# CYD touch tx=%u ty=%u kind=%u idx=%d\n",
                  static_cast<unsigned>(tx), static_cast<unsigned>(ty),
                  static_cast<unsigned>(hit.kind), static_cast<int>(hit.index));

    if (hit.kind == CydHitKind::Tab && hit.index >= 0 && hit.index < static_cast<int8_t>(core::A2UI_TAB_COUNT)) {
        const char* tabId = core::a2uiTabId(static_cast<size_t>(hit.index));
        gAudio.playTap();
        core::copyCString(tabId, gView, sizeof(gView));
        char act[24];
        std::snprintf(act, sizeof(act), "tab:%s", tabId);
        postAndSync(act, tabId, nowMs);
    } else if (hit.kind == CydHitKind::StackPrev) {
        gAudio.playTap();
        postAndSync("stack:prev", "", nowMs);
    } else if (hit.kind == CydHitKind::StackNext) {
        gAudio.playTap();
        postAndSync("stack:next", "", nowMs);
    } else if (hit.kind == CydHitKind::Tile && hit.index >= 0 &&
               hit.index < static_cast<int8_t>(gSurface.tileCount)) {
        gAudio.playTap();
        char act[20];
        std::snprintf(act, sizeof(act), "tile:%d", static_cast<int>(hit.index));
        postAndSync(act, gSurface.tiles[hit.index].label, nowMs);
    } else if (hit.kind == CydHitKind::Widget && hit.index >= 0 &&
               hit.index < static_cast<int8_t>(gSurface.widgetCount)) {
        const auto& w = gSurface.widgets[hit.index];
        if (!w.disabled) {
            gAudio.playTap();
            char act[32], pay[8];
            std::snprintf(act, sizeof(act), "widget:%s", w.id);
            if (w.kind == core::A2uiWidgetKind::Slider || w.kind == core::A2uiWidgetKind::Segmented) {
                std::snprintf(pay, sizeof(pay), "%u", static_cast<unsigned>(hit.value));
            } else {
                core::copyCString(w.value ? "0" : "1", pay, sizeof(pay));
            }
            postAndSync(act, pay, nowMs);
        }
    } else if (hit.kind == CydHitKind::Button && hit.index >= 0 &&
               hit.index < static_cast<int8_t>(gSurface.buttonCount)) {
        if (!gSurface.buttons[hit.index].disabled) {
            handleButtonAction(static_cast<uint8_t>(hit.index), nowMs);
        }
    }
}

} // namespace

void setup() {
    Serial.setRxBufferSize(1024);
    Serial.begin(cyd::SERIAL_BAUD);
    delay(100);

    const esp_reset_reason_t rst = esp_reset_reason();
    gResetReason = resetReasonName(rst);
    if (Preferences diagPrefs; diagPrefs.begin("swarm_diag", false)) {
        gBootCount = diagPrefs.getUInt("boots", 0u) + 1u;
        diagPrefs.putUInt("boots", gBootCount);
        diagPrefs.end();
    }
    cyd::initGpio(); gAudio.begin();
    gCurrentTheme = cydtheme::loadSavedTheme();
    gRenderer.begin(gTft); cydcal::loadTouchCalibration(gTft);
    gWifi.begin();
    const bool espOk = gEspNow.begin(cyd::SWARM_WIFI_CHANNEL, gSelfMac);
    gUsingWifi = gWifi.isConfigured();

    char macStr[18];
    core::macToString(gSelfMac, macStr, sizeof(macStr));
    const CydHealthInfo bh = buildHealthInfo(millis());
    Serial.printf("# CYD Commander v1 boot MAC=%s WIFI=%s ESPNOW=%s RST=%s BOOT=%lu HEAP=%u STACK=%u\n",
                  macStr, gWifi.isConfigured() ? "CFG" : "OFF", espOk ? "OK" : "FAIL",
                  gResetReason, static_cast<unsigned long>(gBootCount),
                  static_cast<unsigned>(bh.freeHeap), static_cast<unsigned>(bh.stackFree));

    buildLocalOnboarding(++gLocalRev);
    gRenderer.render(gTft, gSurface, currentLinkBadge(), -1, millis(), true);
    if (rst != ESP_RST_BROWNOUT) gAudio.playBoot();
    delay(120); gTft.setBrightness(145); delay(30); gTft.setBrightness(BACKLIGHT_NORMAL);
    gWifiStartAfterMs = millis() + 250u;
}

void loop() {
    const uint32_t nowMs = millis();
    pollUsbSerial(nowMs);

    if (gFlashBtnIdx >= 0 && static_cast<int32_t>(nowMs - gFlashUntilMs) >= 0) {
        gFlashBtnIdx = -1;
    }

    if (!gUsingWifi && gWifi.isConfigured() &&
        static_cast<int32_t>(nowMs - gEspNowFallbackUntilMs) >= 0) {
        gUsingWifi = true;
        gWifiFailures = 0;
    }

    if ((nowMs - gLastHealthLogMs) >= HEALTH_LOG_INTERVAL_MS) {
        gLastHealthLogMs = nowMs;
        const CydHealthInfo h = buildHealthInfo(nowMs);
        Serial.printf("# CYD health up=%lus boot=%lu rst=%s heap=%lu minHeap=%lu stack=%lu rssi=%d wifi=%s\n",
                      static_cast<unsigned long>(h.uptimeSec), static_cast<unsigned long>(h.bootCount),
                      h.resetReason, static_cast<unsigned long>(h.freeHeap),
                      static_cast<unsigned long>(h.minFreeHeap), static_cast<unsigned long>(h.stackFree),
                      gWifi.rssi(), gWifi.isConnected() ? "UP" : "DOWN");
    }

    if (gUsingWifi) {
        if (static_cast<int32_t>(nowMs - gWifiStartAfterMs) >= 0) {
            if (!gWifi.isStaActive()) gEspNow.deinit();
            const CydHealthInfo h = buildHealthInfo(nowMs);
            const auto st = gWifi.pollSync(gSelfMac, gView, gMuted, nowMs, h, gScratchSurface);
            if (st == CydWifiSync::PollStatus::Ok) {
                gWifiFailures = 0;
                applyWifiSyncSurface(gScratchSurface);
                if (!core::isIdentifySurface(gSurface)) {
                    gRenderer.render(gTft, gSurface, currentLinkBadge(), gFlashBtnIdx, nowMs);
                }
                processWifiSyncEffects(gSurface);
            } else if (st == CydWifiSync::PollStatus::Failed) {
                if (++gWifiFailures >= WIFI_MAX_FAILURES) {
                    gWifiFailures = 0;
                    gUsingWifi = false;
                    gEspNowFallbackUntilMs = nowMs + WIFI_RETRY_BACKOFF_MS;
                    gWifi.disconnect();
                    gEspNow.restoreChannel(cyd::SWARM_WIFI_CHANNEL);
                    Serial.println("# CYD Wi-Fi failed 3x -> ESP-NOW Ch 1 fallback");
                    if (!gEspNow.hasReceivedTraffic()) {
                        buildLocalOnboarding(++gLocalRev);
                    }
                }
            }
        }
    } else {
        char diag[64];
        gWifi.formatDiag(diag, sizeof(diag));
        const char* chime = nullptr;
        if (gEspNow.pollPackets(nowMs, gMuted, diag, gScratchSurface, chime)) {
            gScratchSurface.theme = gCurrentTheme;
            gSurface = gScratchSurface;
            if (!gEspNow.isIdentifyActive(nowMs)) {
                gRenderer.render(gTft, gSurface, currentLinkBadge(), gFlashBtnIdx, nowMs, false);
            }
            if (chime) playChimeSafe(chime);
        }
        gEspNow.sendHelloIfDue(nowMs);
    }

    handleTouchInput(nowMs);

    const core::ButtonEvent ev = gBootBtn.update(cyd::isBootButtonHigh(), nowMs);
    if (ev == core::ButtonEvent::SingleClick) {
        gAudio.playTap();
        const char* targetView = (std::strcmp(gView, "overview") == 0) ? "face" : "overview";
        core::copyCString(targetView, gView, sizeof(gView));
        postAndSync(targetView, "", nowMs);
    } else if (ev == core::ButtonEvent::DoubleClick) {
        gMuted = !gMuted;
        gAudio.setMuted(gMuted);
        postAndSync("mute", gMuted ? "1" : "0", nowMs);
    } else if (ev == core::ButtonEvent::LongPress) {
        for (uint8_t i = 0; i < gSurface.buttonCount; ++i) {
            if (!gSurface.buttons[i].disabled) {
                handleButtonAction(i, nowMs);
                break;
            }
        }
    }

    const bool identifyActive = gEspNow.isIdentifyActive(nowMs) || core::isIdentifySurface(gSurface);
    cyd::updateMoodRgb(gSurface.mood, gEspNow.isQuestionActive(nowMs), nowMs, identifyActive);
    if (identifyActive) {
        gRenderer.renderIdentifyOverlay(gTft, gSelfMac, gEspNow.slot(), nowMs);
    } else {
        gRenderer.render(gTft, gSurface, currentLinkBadge(), gFlashBtnIdx, nowMs);
    }
    delay(10);
}
