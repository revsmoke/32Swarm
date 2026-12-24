#include <Arduino.h>
#include <cstdio>
#include <cstring>

#include "ButtonDetector.h"
#include "EspNowBridge.h"
#include "HeltecBoard.h"
#include "LoraProtocol.h"
#include "LoraTransport.h"
#include "QuestionState.h"
#include "SuperOledRenderer.h"
#include "SuperRelayHelpers.h"
#include "SuperSessionTable.h"
#include "SwarmNodeState.h"
#include "SwarmProtocol.h"
#include "WifiBridge.h"
#include "WifiScanHelper.h"

namespace {

constexpr size_t SERIAL_LINE_MAX = 384;
constexpr uint32_t BEACON_MS = 1000, SELF_SEEN_MS = 2000, SUPER_HB_MS = 5000;
constexpr uint32_t BATT_READ_MS = 15000, RENDER_MS = 50, TOAST_MS = 2000;
constexpr uint32_t IDENTIFY_MS = 6000, WIFI_CND_TTL_MS = 12000, LORA_REFRESH_MS = 4000;
constexpr uint32_t LINK_TTL_MS = 15000;

core::ButtonDetector gButton;
core::SwarmNodeState gNode;
core::SuperSessionTable gSessions;
core::QuestionState gQuestion;
core::SuperPacketDeduper gSuperDeduper;
SuperOledRenderer gOled;
EspNowBridge gEspNow;
LoraTransport gLora;
WifiBridge gWifi;
s3relay::LoraTxQueue gLoraTx;
s3relay::C3PeerTracker gC3Peers;

char gSerialBuf[SERIAL_LINE_MAX];
size_t gSerialLen = 0;
uint32_t gLastBeaconMs = 0, gLastSelfSeenMs = 0, gLastSuperHbMs = 0;
uint32_t gLastBattMs = 0, gLastRenderMs = 0, gLedFlashUntilMs = 0;
uint32_t gLocalTickDelta = 0, gToastUntilMs = 0, gIdentifyStartMs = 0, gLastWifiPromoteMs = 0;
uint32_t gLastLoraRefreshMs = 0, gLastLoraRxMs = 0, gLastEspNowSuperRxMs = 0;
size_t gLoraRefreshIdx = 0;
uint8_t gBattPct = core::LORA_BATT_UNKNOWN;
uint16_t gBattMv = 0;
bool gIdentifyActive = false, gWifiConductorActive = false;
int gLastLoraRssi = 0, gLastEspNowSuperRssi = 0;
float gLastLoraSnr = 0.0f;
char gTicker[32] = "", gToast[24] = "";

bool isAnyConductor() { return gNode.isConductor() || gWifiConductorActive; }
bool allowEspNowSuper() { return isAnyConductor() ? gNode.isConductor() : !gWifi.isStaActive(); }
bool loraLinkFresh(uint32_t nowMs) { return gLastLoraRxMs > 0u && (nowMs - gLastLoraRxMs) < LINK_TTL_MS; }
bool espNowSuperFresh(uint32_t nowMs) { return gLastEspNowSuperRxMs > 0u && (nowMs - gLastEspNowSuperRxMs) < LINK_TTL_MS; }
void triggerIdentify(uint32_t nowMs) { gIdentifyActive = true; gIdentifyStartMs = nowMs; }

void emitSelfSeen(uint32_t nowMs) {
    char json[224];
    core::formatSuperSeenJson(json, sizeof(json), gNode.selfMac(), true, 0, 0.0f, gBattPct, gBattMv,
                              static_cast<uint8_t>(gSessions.count()), nowMs);
    Serial.println(json);
}

void onUsbActivated(uint32_t nowMs, bool hasTick, uint32_t tick) {
    if (gWifi.isStaActive()) {
        gWifi.disconnectAndRestoreChannel(heltec::SWARM_WIFI_CHANNEL);
    }
    gWifiConductorActive = false;
    const bool wasCnd = gNode.isConductor();
    gNode.onUsbDaemonHeartbeat(nowMs, hasTick, tick);
    if (hasTick) gLocalTickDelta = 0;
    if (!wasCnd) { emitSelfSeen(nowMs); gLastSelfSeenMs = nowMs; }
}

void handleSuperCommand(const core::SuperDaemonCommand& scmd, uint32_t nowMs) {
    if (scmd.type == core::SuperDaemonCmdType::SessionSync) {
        const core::SwarmMood mood = scmd.hasMood ? scmd.mood : core::SwarmMood::Idle;
        gSessions.upsertSession(scmd.sid, scmd.slot, mood, scmd.label, scmd.subtext, nowMs);
        s3relay::sendDualSessionSync(gLoraTx, gEspNow, allowEspNowSuper(), gNode.selfMac(),
                                     scmd.sid, scmd.slot, mood, scmd.label, scmd.subtext, gBattPct, gBattMv);
        std::snprintf(gTicker, sizeof(gTicker), "TX %s %s", scmd.label, core::moodToString(mood));
    } else if (scmd.type == core::SuperDaemonCmdType::SessionRemove) {
        gSessions.removeSession(scmd.sid);
        core::LoraSwarmPacket pkt{};
        pkt.type = static_cast<uint8_t>(core::LoraMsgType::SessionRemove);
        core::copyCString(scmd.sid, pkt.sid, sizeof(pkt.sid));
        s3relay::sendDualSuper(gLoraTx, gEspNow, allowEspNowSuper(), false, pkt, gNode.selfMac());
    } else if (scmd.type == core::SuperDaemonCmdType::SuperIdentify) {
        const bool isSelf = core::macEquals(scmd.mac, gNode.selfMac());
        const bool isBcast = core::isBroadcastMac(scmd.mac);
        if (isSelf || isBcast) triggerIdentify(nowMs);
        if (!isSelf || isBcast) {
            s3relay::sendDualSuperPrebuilt(
                gLoraTx, gEspNow, allowEspNowSuper(), true,
                core::buildSuperIdentifyLoraPacket(gNode.selfMac(), scmd.mac, gLoraTx.nextSeq()));
            char macShort[5];
            core::macToShortHex(scmd.mac, macShort, sizeof(macShort));
            std::snprintf(gTicker, sizeof(gTicker), "ID %s -> DUAL", macShort);
        }
    } else if (scmd.type == core::SuperDaemonCmdType::WifiConfig) {
        gWifi.saveConfig(scmd.hasSsid ? scmd.ssid : nullptr, scmd.hasPass ? scmd.pass : nullptr,
                         scmd.hasUrl ? scmd.url : nullptr, scmd.hasToken ? scmd.token : nullptr);
        Serial.println("# Wi-Fi config saved to NVS");
    } else if (scmd.type == core::SuperDaemonCmdType::WifiScan) {
        s3wifi::runWifiScanAndEmit(heltec::SWARM_WIFI_CHANNEL);
    }
}

void executeCommandLine(const char* line, uint32_t nowMs, bool fromUsb) {
    core::SuperDaemonCommand scmd;
    if (core::parseSuperDaemonCommand(line, scmd)) {
        if (fromUsb) onUsbActivated(nowMs, false, 0);
        handleSuperCommand(scmd, nowMs);
        return;
    }

    core::DaemonCommand cmd;
    if (!core::parseDaemonCommand(line, cmd)) return;
    if (cmd.type == core::DaemonCmdType::ConductorDemote) {
        if (gNode.demoteToSatellite() || gWifiConductorActive) {
            gWifiConductorActive = false;
            gLocalTickDelta = 0;
            Serial.println("# Demoted to super_satellite (daemon)");
        }
        return;
    }
    if (fromUsb) onUsbActivated(nowMs, cmd.hasTick, cmd.tick);

    if (cmd.type == core::DaemonCmdType::ConductorHello) {
        gEspNow.broadcastPacket(gNode.buildBeaconPacket(nowMs));
        gLastBeaconMs = nowMs;
    } else if (cmd.type == core::DaemonCmdType::SetBoard) {
        if (core::macEquals(cmd.mac, gNode.selfMac())) {
            gNode.applyStateUpdate(cmd.slot, cmd.hasSlot, cmd.mood, cmd.hasMood, cmd.label, cmd.hasLabel,
                                   cmd.subtext, cmd.hasSubtext, cmd.hasIdentify && cmd.identify, nowMs);
            if (cmd.hasIdentify && cmd.identify) triggerIdentify(nowMs);
        } else if (gNode.isConductor()) {
            gEspNow.broadcastReliably(gNode.buildStateUpdatePacket(
                cmd.mac, cmd.hasSlot ? cmd.slot : 0, cmd.hasMood ? cmd.mood : core::SwarmMood::Idle,
                cmd.hasLabel ? cmd.label : "", cmd.hasSubtext ? cmd.subtext : "",
                cmd.hasIdentify && cmd.identify, nowMs));
        }
    } else if (cmd.type == core::DaemonCmdType::BroadcastMood) {
        gNode.applyStateUpdate(0, false, cmd.mood, true, cmd.label, cmd.hasLabel,
                               cmd.subtext, cmd.hasSubtext, cmd.hasIdentify && cmd.identify, nowMs);
        if (cmd.hasIdentify && cmd.identify) triggerIdentify(nowMs);
        if (gNode.isConductor()) {
            gEspNow.broadcastReliably(gNode.buildStateUpdatePacket(
                core::BROADCAST_MAC, 0, cmd.mood, cmd.hasLabel ? cmd.label : "",
                cmd.hasSubtext ? cmd.subtext : "", cmd.hasIdentify && cmd.identify, nowMs));
        }
    } else if (cmd.type == core::DaemonCmdType::MicroMessage) {
        const uint8_t sec = core::clampMicroMsgSeconds(cmd.hasDurationMs ? cmd.durationMs : 8000u);
        const char* title = cmd.hasLabel ? cmd.label : "MSG";
        const core::SwarmMood mood = cmd.hasMood ? cmd.mood : core::SwarmMood::Done;
        const bool isSelf = core::macEquals(cmd.mac, gNode.selfMac());
        const bool isBcast = core::isBroadcastMac(cmd.mac);
        if (isSelf || isBcast) gNode.triggerMicroMessage(title, cmd.subtext, static_cast<uint32_t>(sec) * 1000u, nowMs);
        if (!isSelf || isBcast) {
            if (gNode.isConductor()) {
                gEspNow.broadcastReliably(gNode.buildMicroMessagePacket(cmd.mac, title, cmd.subtext, mood, sec, nowMs));
            }
            s3relay::sendDualSuperPrebuilt(
                gLoraTx, gEspNow, allowEspNowSuper(), true,
                core::buildMicroMessageLoraPacket(
                    gNode.selfMac(), cmd.mac, title, cmd.subtext, mood, sec, gLoraTx.nextSeq()));
            std::snprintf(gTicker, sizeof(gTicker), "MSG %s", title);
        }
    } else if (cmd.type == core::DaemonCmdType::QuestionAsk) {
        char parsedOpts[core::MAX_QUESTION_OPTIONS][core::QUESTION_OPTION_SIZE];
        const uint8_t optCount = core::QuestionState::parsePipeOptions(cmd.subtext, parsedOpts);
        const bool isSelf = core::macEquals(cmd.mac, gNode.selfMac());
        const bool isBcast = core::isBroadcastMac(cmd.mac);
        if (isSelf || isBcast) {
            gQuestion.ask(cmd.qid, cmd.label, cmd.subtext, cmd.durationMs, nowMs);
        }
        if (!cmd.superOnly && (!isSelf || isBcast) && gNode.isConductor()) {
            gEspNow.broadcastQuestionReliably(core::buildQuestionAskPacket(
                gNode.selfMac(), cmd.mac, cmd.qid, cmd.label, cmd.subtext, optCount, cmd.durationMs));
        }
        if (!isSelf || isBcast) {
            s3relay::sendDualSuperPrebuilt(
                gLoraTx, gEspNow, allowEspNowSuper(), true,
                core::buildQuestionAskLoraPacket(
                    gNode.selfMac(), cmd.mac, cmd.qid, cmd.label, cmd.subtext, optCount, cmd.durationMs, gLoraTx.nextSeq()));
            std::snprintf(gTicker, sizeof(gTicker), "Q#%lu %s", static_cast<unsigned long>(cmd.qid), cmd.label);
        }
    } else if (cmd.type == core::DaemonCmdType::QuestionClear) {
        gQuestion.clear(cmd.qid);
        if (gNode.isConductor()) {
            gEspNow.broadcastQuestionReliably(core::buildQuestionClearPacket(gNode.selfMac(), cmd.qid));
        }
        s3relay::sendDualSuperPrebuilt(
            gLoraTx, gEspNow, allowEspNowSuper(), true,
            core::buildQuestionClearLoraPacket(gNode.selfMac(), cmd.qid, gLoraTx.nextSeq()));
    }
}

void handleUsbLine(const char* line, uint32_t nowMs) { executeCommandLine(line, nowMs, true); }
void handleWifiCmd(const char* line, uint32_t nowMs) { executeCommandLine(line, nowMs, false); }

void forwardUpstreamEvent(const char* json) {
    if (gNode.isConductor()) Serial.println(json);
    else if (gWifiConductorActive && gWifi.isConnected()) gWifi.postEvent(json);
}

void handleSuperPacket(const core::LoraSwarmPacket& pkt, int rssi, float snr,
                       bool fromEspNow, uint32_t nowMs) {
    if (!core::validateLoraPacket(pkt) || core::macEquals(pkt.srcMac, gNode.selfMac())) return;

    const uint32_t stamp = (nowMs > 0u) ? nowMs : 1u;
    if (fromEspNow) {
        gLastEspNowSuperRxMs = stamp;
        gLastEspNowSuperRssi = rssi;
    } else {
        gLastLoraRxMs = stamp;
        gLastLoraRssi = rssi;
        gLastLoraSnr = snr;
    }
    gLedFlashUntilMs = nowMs + 80u;

    if (!gSuperDeduper.accept(pkt.srcMac, pkt.seq, pkt.type)) return;

    const char* radioTag = fromEspNow ? "ESP-NOW" : "LoRa";
    const auto type = static_cast<core::LoraMsgType>(pkt.type);
    if (type == core::LoraMsgType::SuperIdentify) {
        uint8_t targetMac[6] = {0};
        if (core::parseMacString(pkt.subtext, targetMac) &&
            (core::macEquals(targetMac, gNode.selfMac()) || core::isBroadcastMac(targetMac))) {
            triggerIdentify(nowMs);
            Serial.printf("# %s RX identify target=%s rssi=%d snr=%.1f\n",
                          radioTag, pkt.subtext, rssi, static_cast<double>(snr));
        }
        return;
    }
    if (type == core::LoraMsgType::MicroMessage) {
        if (s3relay::isMicroMsgTargetedAtSelf(pkt.sid, gNode.selfMac())) {
            const uint8_t sec = (pkt.slot == 0) ? 8u : pkt.slot;
            gNode.triggerMicroMessage(pkt.label, pkt.subtext, static_cast<uint32_t>(sec) * 1000u, nowMs);
            Serial.printf("# %s RX micro_msg title=%s rssi=%d snr=%.1f\n",
                          radioTag, pkt.label, rssi, static_cast<double>(snr));
        }
        return;
    }
    if (type == core::LoraMsgType::QuestionAsk) {
        if (s3relay::isMicroMsgTargetedAtSelf(pkt.sid, gNode.selfMac())) {
            const uint32_t timeoutMs = static_cast<uint32_t>(pkt.slot ? pkt.slot : 60u) * 1000u;
            gQuestion.ask(pkt.battMv, pkt.label, pkt.subtext, timeoutMs, nowMs);
            Serial.printf("# %s RX question qid=%u prompt=%s rssi=%d snr=%.1f\n",
                          radioTag, static_cast<unsigned>(pkt.battMv), pkt.label,
                          rssi, static_cast<double>(snr));
        }
        return;
    }
    if (type == core::LoraMsgType::QuestionClear) {
        gQuestion.clear(pkt.battMv);
        return;
    }
    if (isAnyConductor()) {
        char json[256];
        if (type == core::LoraMsgType::SuperHeartbeat) {
            core::formatSuperSeenJson(json, sizeof(json), pkt.srcMac, false, rssi, snr,
                                      pkt.battPct, pkt.battMv, pkt.slot, nowMs);
            forwardUpstreamEvent(json);
            if (fromEspNow) std::snprintf(gTicker, sizeof(gTicker), "SAT NOW %ddBm", rssi);
            else std::snprintf(gTicker, sizeof(gTicker), "SAT %ddBm SNR %.1f", rssi, static_cast<double>(snr));
        } else if (type == core::LoraMsgType::RemoteAction) {
            const auto act = static_cast<core::RemoteAction>(pkt.action);
            core::formatRemoteActionJson(json, sizeof(json), pkt.srcMac, pkt.sid, act, rssi, snr);
            forwardUpstreamEvent(json);
            std::snprintf(gTicker, sizeof(gTicker), "ACT %s %s", core::actionToString(act), pkt.sid);
        } else if (type == core::LoraMsgType::QuestionAnswer) {
            const bool cancelled = (pkt.slot == core::QUESTION_CANCEL_INDEX);
            core::formatQuestionAnswerJson(json, sizeof(json), pkt.srcMac, pkt.battMv,
                                           cancelled ? -1 : static_cast<int>(pkt.slot),
                                           pkt.label, cancelled, fromEspNow ? "espnow" : "lora", rssi, snr);
            forwardUpstreamEvent(json);
            std::snprintf(gTicker, sizeof(gTicker), "ANS #%u %s",
                          static_cast<unsigned>(pkt.battMv), cancelled ? "X" : pkt.label);
        }
    } else {
        if (type == core::LoraMsgType::SessionSync) {
            const auto mood = static_cast<core::SwarmMood>(pkt.mood);
            gSessions.upsertSession(pkt.sid, pkt.slot, mood, pkt.label, pkt.subtext, nowMs);
            Serial.printf("# %s RX sync sid=%s mood=%s rssi=%d snr=%.1f\n",
                          radioTag, pkt.sid, core::moodToString(mood), rssi, static_cast<double>(snr));
        } else if (type == core::LoraMsgType::SessionRemove) {
            gSessions.removeSession(pkt.sid);
        }
    }
}

void pollLora(uint32_t nowMs) {
    LoraRxFrame rx;
    if (gLora.pollReceive(rx)) {
        handleSuperPacket(rx.packet, rx.rssi, rx.snr, false, nowMs);
    }
}

void pollEspNowSuper(uint32_t nowMs) {
    S3SuperEspNowRxFrame rx;
    while (gEspNow.popSuperPacket(rx)) {
        handleSuperPacket(rx.packet, rx.rssi, 0.0f, true, nowMs);
    }
}

} // namespace

void setup() {
    Serial.setRxBufferSize(1024);
    Serial.begin(heltec::SERIAL_BAUD);
    const uint32_t t0 = millis();
    while (!Serial && (millis() - t0) < 800u) delay(10);

    heltec::initGpio();
    heltec::readBattery(gBattPct, gBattMv);
    uint8_t selfMac[6] = {0};
    const bool espOk = gEspNow.begin(heltec::SWARM_WIFI_CHANNEL, selfMac);
    gNode.init(selfMac);
    const bool oledOk = gOled.begin();
    const bool loraOk = gLora.begin();
    gWifi.begin();

    char macStr[18];
    core::macToString(selfMac, macStr, sizeof(macStr));
    Serial.printf("# SuperNode v2 boot MAC=%s OLED=%s LORA=%s(%d) ESPNOW=%s batt=%umV\n",
                  macStr, oledOk ? "OK" : "FAIL", loraOk ? "OK" : "FAIL",
                  gLora.lastInitCode(), espOk ? "OK" : "FAIL", static_cast<unsigned>(gBattMv));
}

void loop() {
    const uint32_t nowMs = millis();
    s3relay::pollSerialLines(gSerialBuf, SERIAL_LINE_MAX, gSerialLen, handleUsbLine, nowMs);
    s3relay::relayEspNowToSerial(gEspNow, gC3Peers, gNode.selfMac(), gNode.isConductor(), nowMs, forwardUpstreamEvent);
    pollLora(nowMs);
    pollEspNowSuper(nowMs);
    gQuestion.checkExpiry(nowMs);
    if (gLoraTx.pump(gLora, nowMs)) gLedFlashUntilMs = nowMs + 80u;
    if (gIdentifyActive && (nowMs - gIdentifyStartMs) >= IDENTIFY_MS) gIdentifyActive = false;

    if (gNode.checkConductorTimeout(nowMs)) {
        Serial.println("# Demoted to super_satellite (USB timeout)");
        gLocalTickDelta = 0;
    }
    if ((nowMs - gLastBattMs) >= BATT_READ_MS) { gLastBattMs = nowMs; heltec::readBattery(gBattPct, gBattMv); }

    const core::ButtonEvent ev = gButton.update(heltec::isPrgButtonHigh(), nowMs);
    if (ev != core::ButtonEvent::None && gQuestion.isActive(nowMs)) {
        const auto res = gQuestion.onButton(ev, nowMs);
        if (res.fired) {
            char json[256];
            if (gNode.isConductor()) {
                core::formatQuestionAnswerJson(json, sizeof(json), gNode.selfMac(), res.qid,
                                               res.cancelled ? -1 : static_cast<int>(res.answerIndex),
                                               res.optionText, res.cancelled, "usb", 0, 0.0f);
                Serial.println(json);
            } else if (gWifiConductorActive && gWifi.isConnected()) {
                core::formatQuestionAnswerJson(json, sizeof(json), gNode.selfMac(), res.qid,
                                               res.cancelled ? -1 : static_cast<int>(res.answerIndex),
                                               res.optionText, res.cancelled, "wifi", gWifi.rssi(), 0.0f);
                gWifi.postEvent(json);
            } else {
                s3relay::sendDualSuperPrebuilt(
                    gLoraTx, gEspNow, allowEspNowSuper(), true,
                    core::buildQuestionAnswerLoraPacket(
                        gNode.selfMac(), res.qid, res.answerIndex, res.optionText, gLoraTx.nextSeq()));
                if (gWifi.isConnected()) {
                    core::formatQuestionAnswerJson(json, sizeof(json), gNode.selfMac(), res.qid,
                                                   res.cancelled ? -1 : static_cast<int>(res.answerIndex),
                                                   res.optionText, res.cancelled, "wifi", gWifi.rssi(), 0.0f);
                    gWifi.postEvent(json);
                }
            }
        }
    } else if (ev == core::ButtonEvent::SingleClick && gNode.isMicroMessageActive(nowMs)) {
        gNode.dismissMicroMessage();
    } else if (ev != core::ButtonEvent::None && !isAnyConductor()) {
        const auto out = gSessions.handleButton(ev);
        if (out.action != core::RemoteAction::None) {
            core::LoraSwarmPacket pkt{};
            pkt.type = static_cast<uint8_t>(core::LoraMsgType::RemoteAction);
            pkt.slot = out.slot; pkt.action = static_cast<uint8_t>(out.action);
            pkt.battPct = gBattPct; pkt.battMv = gBattMv;
            core::copyCString(out.sid, pkt.sid, sizeof(pkt.sid));
            s3relay::sendDualSuper(gLoraTx, gEspNow, allowEspNowSuper(), true, pkt, gNode.selfMac());
            if (gWifi.isConnected()) {
                char json[192];
                core::formatRemoteActionJson(json, sizeof(json), gNode.selfMac(), out.sid, out.action, 0, 0.0f);
                gWifi.postEvent(json);
            }
            std::snprintf(gToast, sizeof(gToast), "SENT %s!", core::actionToString(out.action));
            gToastUntilMs = nowMs + TOAST_MS;
        }
    }

    if (gNode.isConductor()) {
        if ((nowMs - gLastBeaconMs) >= BEACON_MS) {
            gLastBeaconMs = nowMs;
            core::SwarmPacket b = gNode.buildBeaconPacket(nowMs);
            b.swarmTick = gNode.swarmTick() + (++gLocalTickDelta);
            core::finalizePacket(b);
            gEspNow.broadcastPacket(b);
        }
        if ((nowMs - gLastSelfSeenMs) >= SELF_SEEN_MS) { gLastSelfSeenMs = nowMs; emitSelfSeen(nowMs); }
    } else {
        WifiSyncOutcome syncOut;
        gWifi.pollSync(false, gNode.selfMac(), gBattPct, gBattMv, gSessions, nowMs, syncOut, handleWifiCmd);
        if (syncOut.promotedConductor) {
            gWifiConductorActive = true;
            gLastWifiPromoteMs = nowMs;
            for (uint8_t i = 0; i < syncOut.changedCount; ++i) {
                const auto* e = gSessions.entryAt(syncOut.changedIndices[i]);
                if (e) s3relay::sendDualSessionSync(gLoraTx, gEspNow, allowEspNowSuper(), gNode.selfMac(),
                                                    e->sid, e->slot, e->mood, e->label, e->subtext, gBattPct, gBattMv);
            }
        } else if (gWifiConductorActive && (nowMs - gLastWifiPromoteMs) >= WIFI_CND_TTL_MS) {
            gWifiConductorActive = false;
        }
        if (!isAnyConductor() && (nowMs - gLastSuperHbMs) >= SUPER_HB_MS) {
            gLastSuperHbMs = nowMs;
            core::LoraSwarmPacket hb{};
            hb.type = static_cast<uint8_t>(core::LoraMsgType::SuperHeartbeat);
            hb.slot = static_cast<uint8_t>(gSessions.count());
            hb.battPct = gBattPct; hb.battMv = gBattMv;
            s3relay::sendDualSuper(gLoraTx, gEspNow, allowEspNowSuper(), false, hb, gNode.selfMac());
        }
    }

    if (isAnyConductor() && gSessions.count() > 0 && gLoraTx.isEmpty() &&
        (nowMs - gLastLoraRefreshMs) >= LORA_REFRESH_MS) {
        gLastLoraRefreshMs = nowMs;
        const auto* e = gSessions.entryAt(gLoraRefreshIdx % gSessions.count());
        ++gLoraRefreshIdx;
        if (e) {
            s3relay::sendDualSessionSync(gLoraTx, gEspNow, allowEspNowSuper(), gNode.selfMac(),
                                         e->sid, e->slot, e->mood, e->label, e->subtext, gBattPct, gBattMv);
        }
    }

    const bool qPending = gQuestion.isActive(nowMs);
    const bool qPulse = qPending && ((nowMs % 900u) < 160u);
    const bool msgActive = gNode.isMicroMessageActive(nowMs);
    const bool msgBlip = msgActive && ((nowMs - gNode.microMsgStartMs()) < 1000u) &&
                         (((nowMs - gNode.microMsgStartMs()) % 250u) < 120u);
    heltec::setWhiteLed(gIdentifyActive ? (((nowMs / 100u) % 2u) == 0u)
                                        : (qPulse || msgBlip ||
                                           (gSessions.hasAlertSession() && ((nowMs % 700u) < 220u)) ||
                                           (nowMs < gLedFlashUntilMs)));

    if ((nowMs - gLastRenderMs) >= RENDER_MS) {
        gLastRenderMs = nowMs;
        SuperRenderStatus st{
            isAnyConductor(), gNode.isConductor(), gWifi.isConnected(), gLora.isReady(),
            gC3Peers.activeCount(nowMs), gLora.txCount(), gLora.rxCount(),
            loraLinkFresh(nowMs), gLastLoraRssi, gLastLoraSnr,
            espNowSuperFresh(nowMs), gLastEspNowSuperRssi,
            gBattPct, gIdentifyActive, msgActive,
            gNode.selfMac(), gNode.microMsgTitle(), gNode.microMsgText(),
            gTicker, (nowMs < gToastUntilMs) ? gToast : nullptr, &gQuestion
        };
        gOled.render(gSessions, st, nowMs);
    }
    delay(5);
}
