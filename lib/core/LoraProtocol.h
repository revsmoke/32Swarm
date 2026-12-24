#pragma once

#include <cstddef>
#include <cstdint>

#include "SwarmProtocol.h"

namespace core {

constexpr uint8_t LORA_MAGIC_0 = 'S';
constexpr uint8_t LORA_MAGIC_1 = 'L';
constexpr uint8_t LORA_PROTOCOL_VERSION = 1;
constexpr size_t LORA_SID_SIZE = 12;
constexpr uint8_t LORA_BATT_UNKNOWN = 255;

enum class LoraMsgType : uint8_t {
    SessionSync = 1,
    SessionRemove = 2,
    RemoteAction = 3,
    SuperHeartbeat = 4,
    SuperIdentify = 5,
    MicroMessage = 6,
    QuestionAsk = 7,
    QuestionClear = 8,
    QuestionAnswer = 9
};

enum class RemoteAction : uint8_t {
    None = 0,
    Ack = 1,
    Ping = 2,
    Promote = 3,
    Sleep = 4
};

struct __attribute__((packed)) LoraSwarmPacket {
    uint8_t  magic[2];
    uint8_t  version;
    uint8_t  type;
    uint16_t seq;
    uint8_t  srcMac[6];
    uint8_t  slot;
    uint8_t  mood;
    uint8_t  action;
    uint8_t  battPct;
    uint16_t battMv;
    char     sid[LORA_SID_SIZE];
    char     label[SWARM_LABEL_SIZE];
    char     subtext[SWARM_SUBTEXT_SIZE];
    uint16_t crc16;
};

static_assert(sizeof(LoraSwarmPacket) == 68, "LoraSwarmPacket must be exactly 68 bytes");

enum class SuperDaemonCmdType : uint8_t {
    Invalid = 0,
    SessionSync,
    SessionRemove,
    WifiConfig,
    SuperIdentify,
    WifiScan
};

struct SuperDaemonCommand {
    SuperDaemonCmdType type = SuperDaemonCmdType::Invalid;
    uint8_t mac[6] = {0};
    bool hasMac = false;
    char sid[LORA_SID_SIZE] = "";
    bool hasSid = false;
    uint8_t slot = 0;
    bool hasSlot = false;
    SwarmMood mood = SwarmMood::Idle;
    bool hasMood = false;
    char label[SWARM_LABEL_SIZE] = "";
    bool hasLabel = false;
    char subtext[SWARM_SUBTEXT_SIZE] = "";
    bool hasSubtext = false;
    char ssid[33] = "";
    bool hasSsid = false;
    char pass[65] = "";
    bool hasPass = false;
    char url[96] = "";
    bool hasUrl = false;
    char token[65] = "";
    bool hasToken = false;
};

uint16_t computeCrc16(const uint8_t* data, size_t len);
void finalizeLoraPacket(LoraSwarmPacket& pkt);
bool validateLoraPacket(const LoraSwarmPacket& pkt);
LoraSwarmPacket buildSuperIdentifyLoraPacket(const uint8_t srcMac[6],
                                             const uint8_t targetMac[6],
                                             uint16_t seq);
LoraSwarmPacket buildMicroMessageLoraPacket(const uint8_t srcMac[6],
                                            const uint8_t* targetMacOrNull,
                                            const char* title, const char* text,
                                            SwarmMood mood, uint8_t durationSec,
                                            uint16_t seq);
LoraSwarmPacket buildQuestionAskLoraPacket(const uint8_t srcMac[6],
                                           const uint8_t* targetMacOrNull,
                                           uint32_t qid, const char* prompt,
                                           const char* pipeOptions,
                                           uint8_t optionCount,
                                           uint32_t timeoutMs, uint16_t seq);
LoraSwarmPacket buildQuestionClearLoraPacket(const uint8_t srcMac[6],
                                             uint32_t qid, uint16_t seq);
LoraSwarmPacket buildQuestionAnswerLoraPacket(const uint8_t srcMac[6],
                                              uint32_t qid, uint8_t answerIndex,
                                              const char* optionText, uint16_t seq);

const char* actionToString(RemoteAction action);
bool parseActionString(const char* str, RemoteAction& outAction);
void shortenSessionId(const char* src, char* dst, size_t dstSize);

bool parseSuperDaemonCommand(const char* line, SuperDaemonCommand& outCmd);

size_t formatSuperSeenJson(char* out, size_t outSize,
                           const uint8_t mac[6], bool isConductor,
                           int rssi, float snr,
                           uint8_t battPct, uint16_t battMv,
                           uint8_t sessions, uint32_t uptimeMs);

size_t formatRemoteActionJson(char* out, size_t outSize,
                              const uint8_t mac[6], const char* sid,
                              RemoteAction action, int rssi, float snr);

size_t formatWifiApJson(char* out, size_t outSize,
                        const char* ssid, int rssi, int channel, const char* authStr);

size_t formatWifiScanDoneJson(char* out, size_t outSize, uint16_t count);

class SuperPacketDeduper {
public:
    static constexpr size_t CAPACITY = 16;

    SuperPacketDeduper() = default;

    bool accept(const uint8_t srcMac[6], uint16_t seq, uint8_t type);
    void reset();

private:
    struct Entry {
        uint8_t srcMac[6] = {0};
        uint16_t seq = 0;
        uint8_t type = 0;
        bool used = false;
    };
    Entry ring_[CAPACITY];
    size_t writeIdx_ = 0;
};

} // namespace core
