#include <Arduino.h>

#include "BoardConfig.h"
#include "ButtonDetector.h"
#include "C3WifiBridge.h"
#include "EspNowTransport.h"
#include "FaceRenderer.h"
#include "LoraProtocol.h"
#include "QuestionState.h"
#include "RemoteBoardSync.h"
#include "SwarmNodeState.h"
#include "SwarmProtocol.h"

namespace {

constexpr size_t SERIAL_LINE_MAX = 384;
constexpr uint32_t BEACON_INTERVAL_MS = 1000;
constexpr uint32_t SELF_SEEN_INTERVAL_MS = 2000;
constexpr uint32_t SATELLITE_HELLO_INTERVAL_MS = 1500;
constexpr uint32_t RENDER_INTERVAL_MS = 50;

core::ButtonDetector gButton;
core::SwarmNodeState gState;
FaceRenderer gFace;
EspNowTransport gTransport;
C3WifiBridge gWifi;
core::C3WifiFallbackPolicy gWifiPolicy;
core::QuestionState gQuestion;

char gSerialBuf[SERIAL_LINE_MAX];
size_t gSerialLen = 0;

uint32_t gLastBeaconMs = 0;
uint32_t gLastSelfSeenMs = 0;
uint32_t gLastHelloMs = 0;
uint32_t gLastRenderMs = 0;
uint32_t gLastTickSyncMs = 0;
uint32_t gLocalTickDelta = 0;
uint32_t gMoodChangedMs = 0;
uint32_t gLastIdentifySeq = 0;
uint32_t gLastMicroMsgSeq = 0;
uint32_t gLastWifiQid = 0;
bool gQuestionFromWifi = false;
core::SwarmMood gPrevMood = core::SwarmMood::Idle;

void trackMoodChange(uint32_t nowMs) {
    if (gState.mood() != gPrevMood) {
        gPrevMood = gState.mood();
        gMoodChangedMs = nowMs;
    }
}

void emitBoardSeen(const uint8_t mac[6], bool isConductor, uint8_t slot, core::SwarmMood mood,
                   bool showingLabel, bool sleeping, int8_t rssi, uint32_t uptimeMs) {
    char json[224];
    core::formatBoardSeenJson(json, sizeof(json), mac, isConductor, slot, mood,
                              showingLabel, sleeping, rssi, uptimeMs);
    Serial.println(json);
}

void emitSelfBoardSeen(uint32_t nowMs) {
    emitBoardSeen(gState.selfMac(), gState.isConductor(), gState.slot(), gState.mood(),
                  gState.isShowingLabel(), gState.isSleeping(), 0, nowMs);
}

void emitButtonJson(const uint8_t mac[6], core::SwarmGesture gesture,
                    bool showingLabel, bool sleeping, bool acked) {
    char json[192];
    core::formatButtonEventJson(json, sizeof(json), mac, gesture, showingLabel, sleeping, acked);
    Serial.println(json);
}

void emitQuestionAnswerJson(const uint8_t mac[6], uint32_t qid, int answerIndex,
                            const char* option, bool cancelled, const char* via,
                            int rssi, float snr) {
    char json[256];
    core::formatQuestionAnswerJson(json, sizeof(json), mac, qid, answerIndex,
                                   option, cancelled, via, rssi, snr);
    Serial.println(json);
}

void sendConductorBeacon(uint32_t nowMs, bool bumpDelta) {
    if (bumpDelta) ++gLocalTickDelta;
    core::SwarmPacket beacon = gState.buildBeaconPacket(nowMs);
    beacon.swarmTick = gState.swarmTick() + gLocalTickDelta;
    core::finalizePacket(beacon);
    gTransport.broadcastPacket(beacon);
    gLastBeaconMs = nowMs;
}

void broadcastStateReliably(const core::SwarmPacket& pkt) {
    gTransport.broadcastPacket(pkt);
    delay(10);
    gTransport.broadcastPacket(pkt);
}

void broadcastQuestionReliably(const core::SwarmPacket& pkt) {
    gTransport.broadcastPacket(pkt);
    delay(35);
    gTransport.broadcastPacket(pkt);
    delay(60);
    gTransport.broadcastPacket(pkt);
}

void handleDaemonLine(const char* line, uint32_t nowMs) {
    core::SuperDaemonCommand scmd;
    if (core::parseSuperDaemonCommand(line, scmd)) {
        if (scmd.type == core::SuperDaemonCmdType::WifiConfig) {
            gWifi.saveConfig(scmd.hasSsid ? scmd.ssid : nullptr,
                             scmd.hasPass ? scmd.pass : nullptr,
                             scmd.hasUrl ? scmd.url : nullptr,
                             scmd.hasToken ? scmd.token : nullptr);
            Serial.println("# Wi-Fi config saved to NVS");
            return;
        }
        if (scmd.type == core::SuperDaemonCmdType::WifiScan) {
            gWifi.runWifiScanAndEmit(board::SWARM_WIFI_CHANNEL, gTransport);
            return;
        }
    }

    core::DaemonCommand cmd;
    if (!core::parseDaemonCommand(line, cmd)) return;

    if (cmd.type == core::DaemonCmdType::ConductorDemote) {
        if (gState.demoteToSatellite()) {
            gLocalTickDelta = 0;
            gWifiPolicy.onEspNowActivity(nowMs);
            Serial.println("# Demoted to satellite (daemon)");
        }
        return;
    }

    if (gWifiPolicy.onUsbConductorActive() || gWifi.isStaActive()) {
        gWifi.disconnectAndRestoreChannel(board::SWARM_WIFI_CHANNEL, gTransport);
    }

    const bool wasConductor = gState.isConductor();
    gState.onUsbDaemonHeartbeat(nowMs, cmd.hasTick, cmd.tick);
    if (cmd.hasTick) {
        gLastTickSyncMs = nowMs;
        gLocalTickDelta = 0;
    }
    if (!wasConductor) {
        emitSelfBoardSeen(nowMs);
        gLastSelfSeenMs = nowMs;
    }

    if (cmd.type == core::DaemonCmdType::ConductorHello) {
        sendConductorBeacon(nowMs, false);
    } else if (cmd.type == core::DaemonCmdType::SetBoard) {
        if (core::macEquals(cmd.mac, gState.selfMac())) {
            gState.applyStateUpdate(cmd.slot, cmd.hasSlot, cmd.mood, cmd.hasMood,
                                    cmd.label, cmd.hasLabel, cmd.subtext, cmd.hasSubtext,
                                    cmd.hasIdentify && cmd.identify, nowMs);
            trackMoodChange(nowMs);
            emitSelfBoardSeen(nowMs);
            gLastSelfSeenMs = nowMs;
        } else {
            const core::SwarmPacket upd = gState.buildStateUpdatePacket(
                cmd.mac, cmd.hasSlot ? cmd.slot : 0,
                cmd.hasMood ? cmd.mood : core::SwarmMood::Idle,
                cmd.hasLabel ? cmd.label : "", cmd.hasSubtext ? cmd.subtext : "",
                cmd.hasIdentify && cmd.identify, nowMs);
            broadcastStateReliably(upd);
        }
    } else if (cmd.type == core::DaemonCmdType::BroadcastMood) {
        gState.applyStateUpdate(0, false, cmd.mood, true, cmd.label, cmd.hasLabel,
                                cmd.subtext, cmd.hasSubtext, cmd.hasIdentify && cmd.identify, nowMs);
        trackMoodChange(nowMs);
        const core::SwarmPacket upd = gState.buildStateUpdatePacket(
            core::BROADCAST_MAC, 0, cmd.mood,
            cmd.hasLabel ? cmd.label : "", cmd.hasSubtext ? cmd.subtext : "",
            cmd.hasIdentify && cmd.identify, nowMs);
        broadcastStateReliably(upd);
        emitSelfBoardSeen(nowMs);
        gLastSelfSeenMs = nowMs;
    } else if (cmd.type == core::DaemonCmdType::MicroMessage) {
        const uint8_t sec = core::clampMicroMsgSeconds(cmd.hasDurationMs ? cmd.durationMs : 8000u);
        const char* title = cmd.hasLabel ? cmd.label : "MSG";
        const core::SwarmMood mood = cmd.hasMood ? cmd.mood : core::SwarmMood::Done;
        const bool isSelf = core::macEquals(cmd.mac, gState.selfMac());
        const bool isBcast = core::isBroadcastMac(cmd.mac);
        if (isSelf || isBcast) {
            gState.triggerMicroMessage(title, cmd.subtext, static_cast<uint32_t>(sec) * 1000u, nowMs);
        }
        if (!isSelf || isBcast) {
            broadcastStateReliably(gState.buildMicroMessagePacket(cmd.mac, title, cmd.subtext, mood, sec, nowMs));
        }
    } else if (cmd.type == core::DaemonCmdType::QuestionAsk) {
        if (!cmd.superOnly) {
            char parsedOpts[core::MAX_QUESTION_OPTIONS][core::QUESTION_OPTION_SIZE];
            const uint8_t optCount = core::QuestionState::parsePipeOptions(cmd.subtext, parsedOpts);
            const bool isSelf = core::macEquals(cmd.mac, gState.selfMac());
            const bool isBcast = core::isBroadcastMac(cmd.mac);
            if (isSelf || isBcast) {
                gQuestion.ask(cmd.qid, cmd.label, cmd.subtext, cmd.durationMs, nowMs);
                gQuestionFromWifi = false;
                gLastWifiQid = cmd.qid;
            }
            if (!isSelf || isBcast) {
                broadcastQuestionReliably(core::buildQuestionAskPacket(
                    gState.selfMac(), cmd.mac, cmd.qid, cmd.label, cmd.subtext, optCount, cmd.durationMs));
            }
        }
    } else if (cmd.type == core::DaemonCmdType::QuestionClear) {
        gQuestion.clear(cmd.qid);
        if (cmd.qid == 0u || cmd.qid == gLastWifiQid) gQuestionFromWifi = false;
        broadcastQuestionReliably(core::buildQuestionClearPacket(gState.selfMac(), cmd.qid));
    }
}

void pollUsbSerial(uint32_t nowMs) {
    while (Serial.available() > 0) {
        const int c = Serial.read();
        if (c < 0 || c == '\r') continue;
        if (c == '\n') {
            gSerialBuf[gSerialLen] = '\0';
            if (gSerialLen > 0) handleDaemonLine(gSerialBuf, nowMs);
            gSerialLen = 0;
        } else if (gSerialLen + 1 < SERIAL_LINE_MAX) {
            gSerialBuf[gSerialLen++] = static_cast<char>(c);
        } else {
            gSerialLen = 0;
        }
    }
}

bool pollEspNowRx(uint32_t nowMs) {
    bool changed = false;
    EspNowRxFrame frame;
    while (gTransport.popPacket(frame)) {
        const core::SwarmPacket& pkt = frame.packet;
        if (!core::validatePacket(pkt) || core::macEquals(pkt.srcMac, gState.selfMac())) continue;

        const core::SwarmMsgType type = static_cast<core::SwarmMsgType>(pkt.type);
        if (gState.isConductor()) {
            if (type == core::SwarmMsgType::Hello) {
                emitBoardSeen(pkt.srcMac, false, pkt.slot, static_cast<core::SwarmMood>(pkt.mood),
                              (pkt.flags & core::FLAG_SHOW_LABEL) != 0,
                              (pkt.flags & core::FLAG_SLEEPING) != 0,
                              frame.rssi, pkt.uptimeMs);
            } else if (type == core::SwarmMsgType::ButtonEvent) {
                emitButtonJson(pkt.srcMac, static_cast<core::SwarmGesture>(pkt.gesture),
                               (pkt.flags & core::FLAG_SHOW_LABEL) != 0,
                               (pkt.flags & core::FLAG_SLEEPING) != 0,
                               (pkt.flags & core::FLAG_ACKED) != 0);
            } else if (type == core::SwarmMsgType::QuestionAnswer) {
                const bool cancelled = (pkt.slot == core::QUESTION_CANCEL_INDEX);
                emitQuestionAnswerJson(pkt.srcMac, pkt.swarmTick,
                                       cancelled ? -1 : static_cast<int>(pkt.slot),
                                       pkt.label, cancelled, "espnow", frame.rssi, 0.0f);
            }
        } else {
            if (type == core::SwarmMsgType::ConductorBeacon ||
                type == core::SwarmMsgType::StateUpdate ||
                type == core::SwarmMsgType::QuestionAsk ||
                type == core::SwarmMsgType::QuestionClear) {
                gWifiPolicy.onEspNowActivity(nowMs);
            }
            if (type == core::SwarmMsgType::QuestionAsk) {
                if (core::isBroadcastMac(pkt.targetMac) || core::macEquals(pkt.targetMac, gState.selfMac())) {
                    gQuestion.ask(pkt.swarmTick, pkt.label, pkt.subtext, pkt.uptimeMs, nowMs);
                    gQuestionFromWifi = false;
                    gLastWifiQid = pkt.swarmTick;
                    changed = true;
                }
            } else if (type == core::SwarmMsgType::QuestionClear) {
                gQuestion.clear(pkt.swarmTick);
                if (pkt.swarmTick == 0u || pkt.swarmTick == gLastWifiQid) gQuestionFromWifi = false;
                changed = true;
            } else {
                const uint32_t prevTick = gState.swarmTick();
                if (gState.handleIncomingPacket(pkt, frame.rssi, nowMs)) {
                    if (gState.swarmTick() != prevTick || type == core::SwarmMsgType::ConductorBeacon) {
                        gLastTickSyncMs = nowMs;
                    }
                    trackMoodChange(nowMs);
                    changed = true;
                }
            }
        }
    }
    return changed;
}

bool applyRemoteSync(const core::RemoteBoardSyncData& sync, uint32_t nowMs) {
    if (sync.hasTick) {
        gState.setSwarmTick(sync.tick);
        gLastTickSyncMs = nowMs;
    }
    const bool doIdentify = core::shouldTriggerIdentify(
        sync.identifyActive, sync.identifySeq, gLastIdentifySeq);
    gState.applyStateUpdate(sync.slot, sync.hasSlot,
                            sync.mood, sync.hasMood,
                            sync.label, sync.hasLabel,
                            sync.subtext, sync.hasSubtext,
                            doIdentify, nowMs);
    trackMoodChange(nowMs);
    if (core::shouldTriggerMicroMsg(sync.microMsgSeq, gLastMicroMsgSeq)) {
        const uint8_t sec = core::clampMicroMsgSeconds(sync.microMsgMs);
        const char* title = sync.microMsgTitle[0] ? sync.microMsgTitle : "MSG";
        gState.triggerMicroMessage(title, sync.microMsgText,
                                   static_cast<uint32_t>(sec) * 1000u, nowMs);
    }
    if (sync.qid == 0u) {
        if (gQuestionFromWifi && gQuestion.isActive(nowMs)) {
            gQuestion.clear(0u);
            gQuestionFromWifi = false;
        }
    } else if (sync.qid != gLastWifiQid) {
        gLastWifiQid = sync.qid;
        gQuestion.ask(sync.qid, sync.qPrompt, sync.qOptions,
                      sync.qMs > 0u ? sync.qMs : core::QUESTION_DEFAULT_TIMEOUT_MS, nowMs);
        gQuestionFromWifi = true;
    }
    return true;
}

} // namespace

void setup() {
    Serial.setRxBufferSize(1024);
    Serial.begin(board::SERIAL_BAUD);
    const uint32_t waitStart = millis();
    while (!Serial && (millis() - waitStart) < 800u) delay(10);

    board::initGpio();

    uint8_t selfMac[6] = {0};
    const bool radioOk = gTransport.begin(board::SWARM_WIFI_CHANNEL, selfMac);
    gState.init(selfMac);
    const bool oledOk = gFace.begin();
    gWifi.begin();

    char macStr[18];
    core::macToString(selfMac, macStr, sizeof(macStr));
    Serial.printf("# SwarmFaces v1 boot MAC=%s OLED=%s ESPNOW=%s WIFI=%s ch=%u\n",
                  macStr, oledOk ? "OK" : "FAIL", radioOk ? "OK" : "FAIL",
                  gWifi.isConfigured() ? "CFG" : "OFF",
                  static_cast<unsigned>(board::SWARM_WIFI_CHANNEL));

    const uint32_t nowMs = millis();
    gWifiPolicy.init(nowMs);
    gLastTickSyncMs = nowMs;
    gLastRenderMs = nowMs;
    gMoodChangedMs = nowMs;
    gFace.render(gState, gQuestion, nowMs, 0);
}

void loop() {
    const uint32_t nowMs = millis();
    bool needsRender = false;

    pollUsbSerial(nowMs);
    if (pollEspNowRx(nowMs)) needsRender = true;
    if (gQuestion.checkExpiry(nowMs)) {
        gQuestionFromWifi = false;
        needsRender = true;
    }

    if (gState.checkConductorTimeout(nowMs)) {
        Serial.println("# Demoted to satellite (USB timeout)");
        gLocalTickDelta = 0;
        gWifiPolicy.onEspNowActivity(nowMs);
        needsRender = true;
    }

    const bool useWifi = gWifiPolicy.shouldUseWifi(nowMs, gState.isConductor(), gWifi.isConfigured());
    if (useWifi) {
        core::RemoteBoardSyncData sync;
        const auto pollStatus = gWifi.pollBoardSync(gState, nowMs, sync);
        if (pollStatus == C3WifiBridge::PollStatus::Ok) {
            gWifiPolicy.onWifiPollResult(true, nowMs);
            if (applyRemoteSync(sync, nowMs)) needsRender = true;
        } else if (pollStatus == C3WifiBridge::PollStatus::Failed) {
            if (gWifiPolicy.onWifiPollResult(false, nowMs)) {
                gWifi.disconnectAndRestoreChannel(board::SWARM_WIFI_CHANNEL, gTransport);
                Serial.println("# Wi-Fi failed 3x -> probing ESP-NOW ch 1");
            }
        }
    } else if (gWifi.isStaActive()) {
        gWifi.disconnectAndRestoreChannel(board::SWARM_WIFI_CHANNEL, gTransport);
    }

    const core::ButtonEvent ev = gButton.update(board::isBootButtonHigh(), nowMs);
    if (ev != core::ButtonEvent::None) {
        if (gQuestion.isActive(nowMs)) {
            const auto res = gQuestion.onButton(ev, nowMs);
            if (res.fired) {
                gQuestionFromWifi = false;
                if (gState.isConductor()) {
                    emitQuestionAnswerJson(gState.selfMac(), res.qid,
                                           res.cancelled ? -1 : static_cast<int>(res.answerIndex),
                                           res.optionText, res.cancelled, "usb", 0, 0.0f);
                } else if (useWifi && gWifi.isConnected()) {
                    char json[256];
                    core::formatQuestionAnswerJson(json, sizeof(json), gState.selfMac(), res.qid,
                                                   res.cancelled ? -1 : static_cast<int>(res.answerIndex),
                                                   res.optionText, res.cancelled, "wifi", gWifi.rssi(), 0.0f);
                    gWifi.postEvent(json);
                } else {
                    broadcastQuestionReliably(core::buildQuestionAnswerPacket(
                        gState.selfMac(), res.qid, res.answerIndex, res.optionText));
                }
            }
            needsRender = true;
        } else {
            const auto outcome = gState.handleLocalButton(ev, nowMs);
            trackMoodChange(nowMs);
            if (outcome.gesture != core::SwarmGesture::None) {
                if (gState.isConductor()) {
                    emitButtonJson(gState.selfMac(), outcome.gesture,
                                   gState.isShowingLabel(), gState.isSleeping(), outcome.acked);
                    emitSelfBoardSeen(nowMs);
                    gLastSelfSeenMs = nowMs;
                } else if (useWifi && gWifi.isConnected()) {
                    char json[192];
                    core::formatButtonEventJson(json, sizeof(json), gState.selfMac(), outcome.gesture,
                                                gState.isShowingLabel(), gState.isSleeping(), outcome.acked);
                    gWifi.postEvent(json);
                } else {
                    gTransport.broadcastPacket(gState.buildButtonPacket(outcome.gesture, outcome.acked, nowMs));
                }
            }
            needsRender = true;
        }
    }

    if (gState.isConductor()) {
        if ((nowMs - gLastBeaconMs) >= BEACON_INTERVAL_MS) sendConductorBeacon(nowMs, true);
        if ((nowMs - gLastSelfSeenMs) >= SELF_SEEN_INTERVAL_MS) {
            gLastSelfSeenMs = nowMs;
            emitSelfBoardSeen(nowMs);
        }
    } else if (!useWifi && (nowMs - gLastHelloMs) >= SATELLITE_HELLO_INTERVAL_MS) {
        gLastHelloMs = nowMs;
        gTransport.broadcastPacket(gState.buildHelloPacket(nowMs));
    }

    if (gQuestion.isActive(nowMs)) {
        board::setLed((nowMs % 900u) < 150u);
    } else if (gQuestion.isToastActive(nowMs) && !gQuestion.wasLastToastCancelled()) {
        const uint32_t dt = nowMs - gQuestion.toastStartMs();
        board::setLed((dt < 120u) || (dt >= 220u && dt < 340u));
    } else if (gState.isMicroMessageActive(nowMs) && (nowMs - gState.microMsgStartMs()) < 900u) {
        board::setLed(((nowMs - gState.microMsgStartMs()) % 300u) < 120u);
    } else {
        board::updateMoodLed(gState.mood(), nowMs, gMoodChangedMs);
    }

    if (needsRender || (nowMs - gLastRenderMs) >= RENDER_INTERVAL_MS) {
        gLastRenderMs = nowMs;
        const uint32_t effectiveTick = gState.swarmTick() + (gState.isConductor() ? gLocalTickDelta : 0u);
        const uint32_t syncAnimMs = effectiveTick * 1000u + (nowMs - gLastTickSyncMs);
        gFace.render(gState, gQuestion, nowMs, syncAnimMs);
    }

    delay(5);
}
