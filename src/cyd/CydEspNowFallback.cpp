#include "CydEspNowFallback.h"

#include <Arduino.h>
#include <WiFi.h>
#include <cstdio>
#include <cstring>
#include <esp_idf_version.h>
#include <esp_now.h>
#include <esp_wifi.h>
#include <freertos/FreeRTOS.h>
#include <freertos/portmacro.h>

namespace {

constexpr size_t RX_CAP = 16;
constexpr uint32_t HELLO_INTERVAL_MS = 2000;

struct RxItem {
    core::SwarmPacket pkt;
    int8_t rssi = 0;
};

portMUX_TYPE gMux = portMUX_INITIALIZER_UNLOCKED;
RxItem gRing[RX_CAP];
size_t gHead = 0;
size_t gTail = 0;

void pushRx(const uint8_t* data, int len, int8_t rssi) {
    if (!data || len != static_cast<int>(sizeof(core::SwarmPacket))) return;
    portENTER_CRITICAL(&gMux);
    const size_t next = (gHead + 1u) % RX_CAP;
    if (next != gTail) {
        std::memcpy(&gRing[gHead].pkt, data, sizeof(core::SwarmPacket));
        gRing[gHead].rssi = rssi;
        gHead = next;
    }
    portEXIT_CRITICAL(&gMux);
}

#if defined(ESP_IDF_VERSION_MAJOR) && ESP_IDF_VERSION_MAJOR >= 5
void onCydEspNowRecv(const esp_now_recv_info_t* info, const uint8_t* data, int len) {
    const int8_t rssi = (info && info->rx_ctrl) ? static_cast<int8_t>(info->rx_ctrl->rssi) : 0;
    pushRx(data, len, rssi);
}
#else
void onCydEspNowRecv(const uint8_t*, const uint8_t* data, int len) {
    pushRx(data, len, 0);
}
#endif

bool popRx(RxItem& out) {
    bool ok = false;
    portENTER_CRITICAL(&gMux);
    if (gTail != gHead) {
        out = gRing[gTail];
        gTail = (gTail + 1u) % RX_CAP;
        ok = true;
    }
    portEXIT_CRITICAL(&gMux);
    return ok;
}

core::A2uiAccent moodToAccent(core::SwarmMood m) {
    switch (m) {
        case core::SwarmMood::Coding:     return core::A2uiAccent::Emerald;
        case core::SwarmMood::NeedsInput: return core::A2uiAccent::Amber;
        case core::SwarmMood::Done:       return core::A2uiAccent::Lime;
        case core::SwarmMood::Error:      return core::A2uiAccent::Rose;
        case core::SwarmMood::Sleep:      return core::A2uiAccent::Indigo;
        case core::SwarmMood::Thinking:
        case core::SwarmMood::Idle:
        default:                          return core::A2uiAccent::Cyan;
    }
}

} // namespace

bool CydEspNowFallback::begin(uint8_t wifiChannel, uint8_t outSelfMac[6]) {
    WiFi.mode(WIFI_STA);
    WiFi.disconnect(false, false);
    WiFi.setSleep(false);
    WiFi.setTxPower(WIFI_POWER_15dBm);
    delay(30);

    uint8_t mac[6] = {0};
    WiFi.macAddress(mac);
    node_.init(mac);
    if (outSelfMac) std::memcpy(outSelfMac, mac, 6);

    return restoreChannel(wifiChannel);
}

bool CydEspNowFallback::restoreChannel(uint8_t wifiChannel) {
    WiFi.setSleep(false);
    WiFi.setTxPower(WIFI_POWER_15dBm);
    esp_wifi_set_promiscuous(true);
    esp_wifi_set_channel(wifiChannel, WIFI_SECOND_CHAN_NONE);
    esp_wifi_set_promiscuous(false);

    if (!ready_) {
        const esp_err_t initErr = esp_now_init();
        if (initErr != ESP_OK && initErr != ESP_ERR_ESPNOW_EXIST) {
            ready_ = false;
            return false;
        }
        esp_now_register_recv_cb(onCydEspNowRecv);
    }

    esp_now_peer_info_t peer{};
    std::memcpy(peer.peer_addr, core::BROADCAST_MAC, 6);
    peer.channel = wifiChannel;
    peer.encrypt = false;

    if (esp_now_is_peer_exist(core::BROADCAST_MAC)) {
        if (esp_now_mod_peer(&peer) == ESP_OK) {
            ready_ = true;
            return true;
        }
    }

    const esp_err_t err = esp_now_add_peer(&peer);
    if (err != ESP_OK && err != ESP_ERR_ESPNOW_EXIST) {
        ready_ = false;
        return false;
    }
    ready_ = true;
    return true;
}

void CydEspNowFallback::deinit() {
    if (!ready_) return;
    esp_now_unregister_recv_cb();
    esp_now_deinit();
    ready_ = false;
}

bool CydEspNowFallback::broadcastPacket(const core::SwarmPacket& pkt) {
    if (!ready_) return false;
    return esp_now_send(core::BROADCAST_MAC,
                        reinterpret_cast<const uint8_t*>(&pkt),
                        sizeof(core::SwarmPacket)) == ESP_OK;
}

void CydEspNowFallback::broadcastQuestionReliably(const core::SwarmPacket& pkt) {
    if (!ready_) return;
    broadcastPacket(pkt);
    delay(35);
    broadcastPacket(pkt);
    delay(60);
    broadcastPacket(pkt);
}

void CydEspNowFallback::sendHelloIfDue(uint32_t nowMs) {
    if (!ready_ || (nowMs - lastHelloMs_) < HELLO_INTERVAL_MS) return;
    lastHelloMs_ = nowMs;
    broadcastPacket(node_.buildHelloPacket(nowMs));
}

bool CydEspNowFallback::answerActiveQuestion(uint8_t optionIndex, uint32_t nowMs) {
    if (!question_.isActive(nowMs) || optionIndex >= question_.optionCount()) return false;
    const uint32_t qid = question_.qid();
    char opt[core::QUESTION_OPTION_SIZE];
    core::copyCString(question_.optionAt(optionIndex), opt, sizeof(opt));
    question_.clear(qid);
    broadcastQuestionReliably(core::buildQuestionAnswerPacket(node_.selfMac(), qid, optionIndex, opt));
    ++rev_;
    lastSnap_ = makeSnapshot(nowMs, lastSnap_.muted, lastSnap_.wifiDiag);
    hasLastSnap_ = true;
    return true;
}

bool CydEspNowFallback::cancelActiveQuestion(uint32_t nowMs) {
    if (!question_.isActive(nowMs)) return false;
    const uint32_t qid = question_.qid();
    question_.clear(qid);
    broadcastQuestionReliably(core::buildQuestionAnswerPacket(node_.selfMac(), qid, core::QUESTION_CANCEL_INDEX, ""));
    ++rev_;
    lastSnap_ = makeSnapshot(nowMs, lastSnap_.muted, lastSnap_.wifiDiag);
    hasLastSnap_ = true;
    return true;
}

bool CydEspNowFallback::dismissActiveMicroMessage(uint32_t nowMs, bool muted,
                                                  const char* wifiDiag,
                                                  core::A2uiSurfaceState& outSurface) {
    if (!node_.isMicroMessageActive(nowMs)) return false;
    node_.dismissMicroMessage();
    ++rev_;
    rebuildSurface(nowMs, muted, wifiDiag, outSurface);
    lastSnap_ = makeSnapshot(nowMs, muted, wifiDiag);
    hasLastSnap_ = true;
    return true;
}

core::CydEspNowSnapshot CydEspNowFallback::makeSnapshot(uint32_t nowMs, bool muted,
                                                        const char* wifiDiag) const {
    core::CydEspNowSnapshot s{};
    s.mood = node_.mood();
    core::copyCString(node_.label(), s.label, sizeof(s.label));
    core::copyCString(node_.subtext(), s.subtext, sizeof(s.subtext));
    s.msgActive = node_.isMicroMessageActive(nowMs);
    if (s.msgActive) {
        core::copyCString(node_.microMsgTitle(), s.msgTitle, sizeof(s.msgTitle));
        core::copyCString(node_.microMsgText(), s.msgText, sizeof(s.msgText));
    }
    s.identifyActive = node_.isIdentifyActive(nowMs);
    s.questionActive = question_.isActive(nowMs);
    s.questionRemSec = s.questionActive ? question_.remainingSeconds(nowMs) : 0u;
    s.muted = muted;
    s.hasTraffic = hasTraffic_;
    core::copyCString(wifiDiag ? wifiDiag : "", s.wifiDiag, sizeof(s.wifiDiag));
    return s;
}

bool CydEspNowFallback::pollPackets(uint32_t nowMs, bool muted, const char* wifiDiag,
                                    core::A2uiSurfaceState& outSurface,
                                    const char*& outChime) {
    outChime = nullptr;
    node_.checkConductorTimeout(nowMs);
    question_.checkExpiry(nowMs);

    const bool prevIdentify = hasLastSnap_ && lastSnap_.identifyActive;
    const bool prevMsg = hasLastSnap_ && lastSnap_.msgActive;
    const core::SwarmMood prevMood = hasLastSnap_ ? lastSnap_.mood : node_.mood();

    RxItem item;
    while (popRx(item)) {
        const auto& pkt = item.pkt;
        if (!core::validatePacket(pkt) || core::macEquals(pkt.srcMac, node_.selfMac())) continue;
        const auto type = static_cast<core::SwarmMsgType>(pkt.type);

        if (type == core::SwarmMsgType::QuestionAsk) {
            if (core::isBroadcastMac(pkt.targetMac) || core::macEquals(pkt.targetMac, node_.selfMac())) {
                if (question_.ask(pkt.swarmTick, pkt.label, pkt.subtext, pkt.uptimeMs, nowMs)) {
                    hasTraffic_ = true;
                    outChime = "question";
                }
            }
        } else if (type == core::SwarmMsgType::QuestionClear) {
            hasTraffic_ = true;
            question_.clear(pkt.swarmTick);
        } else if (type == core::SwarmMsgType::StateUpdate || type == core::SwarmMsgType::ConductorBeacon) {
            if (node_.handleIncomingPacket(pkt, item.rssi, nowMs)) {
                hasTraffic_ = true;
            }
        }
    }

    const core::CydEspNowSnapshot after = makeSnapshot(nowMs, muted, wifiDiag);
    if (!prevIdentify && after.identifyActive) {
        outChime = "identify";
    } else if (!outChime && !prevMsg && after.msgActive) {
        outChime = "alert";
    } else if (!outChime && hasLastSnap_ && after.mood != prevMood) {
        if (after.mood == core::SwarmMood::NeedsInput) outChime = "alert";
        else if (after.mood == core::SwarmMood::Done) outChime = "done";
        else if (after.mood == core::SwarmMood::Error) outChime = "error";
    }

    if (hasTraffic_ && (!hasLastSnap_ || core::hasCydVisibleChange(lastSnap_, after))) {
        ++rev_;
        rebuildSurface(nowMs, muted, wifiDiag, outSurface);
        lastSnap_ = after;
        hasLastSnap_ = true;
        return true;
    }
    return false;
}

void CydEspNowFallback::rebuildSurface(uint32_t nowMs, bool muted, const char* wifiDiag,
                                       core::A2uiSurfaceState& out) {
    out = core::A2uiSurfaceState{};
    out.ok = true;
    out.rev = rev_;
    out.muted = muted;
    core::copyCString("32SWARM ESP-NOW", out.title, sizeof(out.title));
    core::copyCString("ESP-NOW CH1", out.badge, sizeof(out.badge));

    if (question_.isActive(nowMs)) {
        core::copyCString("espnow_question", out.surfaceId, sizeof(out.surfaceId));
        out.layout = core::A2uiLayout::Card;
        out.mood = core::SwarmMood::NeedsInput;
        out.accent = core::A2uiAccent::Amber;
        core::copyCString(question_.prompt(), out.headline, sizeof(out.headline));
        std::snprintf(out.subtext, sizeof(out.subtext), "Question #%lu (%lus)",
                      static_cast<unsigned long>(question_.qid()),
                      static_cast<unsigned long>(question_.remainingSeconds(nowMs)));
        core::copyCString("Tap an answer below to send via ESP-NOW.", out.body, sizeof(out.body));
        const uint8_t n = question_.optionCount();
        out.buttonCount = (n > core::MAX_A2UI_BUTTONS) ? core::MAX_A2UI_BUTTONS : n;
        for (uint8_t i = 0; i < out.buttonCount; ++i) {
            std::snprintf(out.buttons[i].id, sizeof(out.buttons[i].id), "opt:%u", static_cast<unsigned>(i));
            core::copyCString(question_.optionAt(i), out.buttons[i].label, sizeof(out.buttons[i].label));
            out.buttons[i].style = (i == 0u) ? core::A2uiButtonStyle::Success
                                             : ((i == 1u) ? core::A2uiButtonStyle::Danger
                                                          : core::A2uiButtonStyle::Secondary);
        }
        return;
    }

    if (node_.isMicroMessageActive(nowMs)) {
        core::copyCString("espnow_msg", out.surfaceId, sizeof(out.surfaceId));
        out.layout = core::A2uiLayout::Card;
        out.mood = core::SwarmMood::Done;
        out.accent = core::A2uiAccent::Lime;
        core::copyCString(node_.microMsgTitle(), out.headline, sizeof(out.headline));
        core::copyCString("Micro-Message", out.subtext, sizeof(out.subtext));
        core::copyCString(node_.microMsgText(), out.body, sizeof(out.body));
        out.buttonCount = 1;
        core::copyCString("local:dismiss", out.buttons[0].id, sizeof(out.buttons[0].id));
        core::copyCString("OK", out.buttons[0].label, sizeof(out.buttons[0].label));
        out.buttons[0].style = core::A2uiButtonStyle::Primary;
        return;
    }

    core::copyCString("espnow_face", out.surfaceId, sizeof(out.surfaceId));
    out.layout = core::A2uiLayout::Face;
    out.mood = node_.mood();
    out.accent = moodToAccent(node_.mood());
    core::copyCString(node_.label(), out.headline, sizeof(out.headline));
    core::copyCString(node_.subtext(), out.subtext, sizeof(out.subtext));
    const char* diag = (wifiDiag && wifiDiag[0] != '\0')
        ? wifiDiag
        : "Provision Wi-Fi + URL in HUD for A2UI + TTS.";
    std::snprintf(out.body, sizeof(out.body), "RSSI %ddBm. %s",
                  static_cast<int>(node_.lastConductorRssi()), diag);
    out.buttonCount = 2;
    core::copyCString("local:chime", out.buttons[0].id, sizeof(out.buttons[0].id));
    core::copyCString("Chime", out.buttons[0].label, sizeof(out.buttons[0].label));
    out.buttons[0].style = core::A2uiButtonStyle::Secondary;
    core::copyCString("mute", out.buttons[1].id, sizeof(out.buttons[1].id));
    core::copyCString(muted ? "Unmute" : "Mute", out.buttons[1].label, sizeof(out.buttons[1].label));
    out.buttons[1].style = core::A2uiButtonStyle::Ghost;
}
