#pragma once

#include <Arduino.h>
#include <cstddef>
#include <cstdint>
#include <cstring>

#include "EspNowBridge.h"
#include "LoraProtocol.h"
#include "LoraTransport.h"
#include "QuestionState.h"
#include "SwarmProtocol.h"

namespace s3relay {

class LoraTxQueue {
public:
    static constexpr size_t CAPACITY = 16;
    static constexpr uint32_t TX_GAP_MS = 180;

    bool isEmpty() const { return head_ == tail_; }
    uint16_t nextSeq() { return ++seq_; }

    void enqueuePrebuilt(const core::LoraSwarmPacket& pkt) {
        const size_t next = (head_ + 1u) % CAPACITY;
        if (next != tail_) {
            ring_[head_] = pkt;
            head_ = next;
        }
    }

    void enqueue(core::LoraSwarmPacket pkt, const uint8_t selfMac[6]) {
        pkt.seq = ++seq_;
        std::memcpy(pkt.srcMac, selfMac, 6);
        core::finalizeLoraPacket(pkt);
        enqueuePrebuilt(pkt);
    }

    bool pump(LoraTransport& lora, uint32_t nowMs) {
        if (tail_ == head_ || (nowMs - lastTxMs_) < TX_GAP_MS) return false;
        const bool ok = lora.transmitPacket(ring_[tail_]);
        tail_ = (tail_ + 1u) % CAPACITY;
        lastTxMs_ = nowMs;
        return ok;
    }

private:
    core::LoraSwarmPacket ring_[CAPACITY];
    size_t head_ = 0;
    size_t tail_ = 0;
    uint16_t seq_ = 0;
    uint32_t lastTxMs_ = 0;
};

class C3PeerTracker {
public:
    static constexpr size_t MAX_PEERS = 8;
    static constexpr uint32_t TTL_MS = 15000;

    void markSeen(const uint8_t mac[6], uint32_t nowMs) {
        size_t freeIdx = MAX_PEERS;
        for (size_t i = 0; i < MAX_PEERS; ++i) {
            if (peers_[i].used && core::macEquals(peers_[i].mac, mac)) {
                peers_[i].seenMs = nowMs;
                return;
            }
            if (!peers_[i].used && freeIdx == MAX_PEERS) freeIdx = i;
        }
        if (freeIdx < MAX_PEERS) {
            std::memcpy(peers_[freeIdx].mac, mac, 6);
            peers_[freeIdx].seenMs = nowMs;
            peers_[freeIdx].used = true;
        }
    }

    uint8_t activeCount(uint32_t nowMs) const {
        uint8_t n = 0;
        for (size_t i = 0; i < MAX_PEERS; ++i) {
            if (peers_[i].used && (nowMs - peers_[i].seenMs) < TTL_MS) ++n;
        }
        return n;
    }

private:
    struct Entry {
        uint8_t mac[6] = {0};
        uint32_t seenMs = 0;
        bool used = false;
    };
    Entry peers_[MAX_PEERS];
};

inline void relayEspNowToSerial(EspNowBridge& espNow, C3PeerTracker& peers,
                                const uint8_t selfMac[6], bool isConductor, uint32_t nowMs,
                                void (*onJson)(const char*) = nullptr) {
    S3EspNowRxFrame frame;
    while (espNow.popPacket(frame)) {
        const auto& pkt = frame.packet;
        if (!core::validatePacket(pkt) || core::macEquals(pkt.srcMac, selfMac) || !isConductor) continue;
        peers.markSeen(pkt.srcMac, nowMs);
        char json[256];
        const auto type = static_cast<core::SwarmMsgType>(pkt.type);
        if (type == core::SwarmMsgType::Hello) {
            core::formatBoardSeenJson(json, sizeof(json), pkt.srcMac, false, pkt.slot,
                                      static_cast<core::SwarmMood>(pkt.mood),
                                      (pkt.flags & core::FLAG_SHOW_LABEL) != 0,
                                      (pkt.flags & core::FLAG_SLEEPING) != 0, frame.rssi, pkt.uptimeMs);
            if (onJson) onJson(json); else Serial.println(json);
        } else if (type == core::SwarmMsgType::ButtonEvent) {
            core::formatButtonEventJson(json, sizeof(json), pkt.srcMac,
                                        static_cast<core::SwarmGesture>(pkt.gesture),
                                        (pkt.flags & core::FLAG_SHOW_LABEL) != 0,
                                        (pkt.flags & core::FLAG_SLEEPING) != 0,
                                        (pkt.flags & core::FLAG_ACKED) != 0);
            if (onJson) onJson(json); else Serial.println(json);
        } else if (type == core::SwarmMsgType::QuestionAnswer) {
            const bool cancelled = (pkt.slot == core::QUESTION_CANCEL_INDEX);
            core::formatQuestionAnswerJson(json, sizeof(json), pkt.srcMac, pkt.swarmTick,
                                           cancelled ? -1 : static_cast<int>(pkt.slot),
                                           pkt.label, cancelled, "espnow", frame.rssi, 0.0f);
            if (onJson) onJson(json); else Serial.println(json);
        }
    }
}

inline void pollSerialLines(char* buf, size_t maxLen, size_t& curLen,
                            void (*onLine)(const char*, uint32_t), uint32_t nowMs) {
    while (Serial.available() > 0) {
        const int c = Serial.read();
        if (c < 0 || c == '\r') continue;
        if (c == '\n') {
            buf[curLen] = '\0';
            if (curLen > 0) onLine(buf, nowMs);
            curLen = 0;
        } else if (curLen + 1 < maxLen) {
            buf[curLen++] = static_cast<char>(c);
        } else {
            curLen = 0;
        }
    }
}

inline bool isMicroMsgTargetedAtSelf(const char* sid, const uint8_t selfMac[6]) {
    if (!sid || sid[0] == '\0' || std::strcmp(sid, "ALL") == 0 || std::strcmp(sid, "*") == 0) return true;
    char selfShort[5];
    core::macToShortHex(selfMac, selfShort, sizeof(selfShort));
    return std::strcmp(sid, selfShort) == 0;
}

inline void sendDualSuperPrebuilt(LoraTxQueue& loraTx, EspNowBridge& espNow,
                                  bool allowEspNow, bool reliableEspNow,
                                  const core::LoraSwarmPacket& pkt) {
    loraTx.enqueuePrebuilt(pkt);
    if (allowEspNow) {
        if (reliableEspNow) espNow.broadcastSuperReliably(pkt);
        else espNow.broadcastSuperPacket(pkt);
    }
}

inline void sendDualSuper(LoraTxQueue& loraTx, EspNowBridge& espNow,
                          bool allowEspNow, bool reliableEspNow,
                          core::LoraSwarmPacket pkt, const uint8_t selfMac[6]) {
    pkt.seq = loraTx.nextSeq();
    std::memcpy(pkt.srcMac, selfMac, 6);
    core::finalizeLoraPacket(pkt);
    sendDualSuperPrebuilt(loraTx, espNow, allowEspNow, reliableEspNow, pkt);
}

inline void sendDualSessionSync(LoraTxQueue& loraTx, EspNowBridge& espNow,
                                bool allowEspNow, const uint8_t selfMac[6],
                                const char* sid, uint8_t slot, core::SwarmMood mood,
                                const char* label, const char* subtext,
                                uint8_t battPct, uint16_t battMv) {
    core::LoraSwarmPacket pkt{};
    pkt.type = static_cast<uint8_t>(core::LoraMsgType::SessionSync);
    pkt.slot = slot;
    pkt.mood = static_cast<uint8_t>(mood);
    pkt.battPct = battPct;
    pkt.battMv = battMv;
    core::copyCString(sid, pkt.sid, sizeof(pkt.sid));
    core::copyCString(label, pkt.label, sizeof(pkt.label));
    core::copyCString(subtext, pkt.subtext, sizeof(pkt.subtext));
    sendDualSuper(loraTx, espNow, allowEspNow, false, pkt, selfMac);
}

} // namespace s3relay
