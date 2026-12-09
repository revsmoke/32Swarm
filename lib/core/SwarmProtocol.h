#pragma once

#include <cstddef>
#include <cstdint>

namespace core {

constexpr uint8_t SWARM_MAGIC_0 = 'S';
constexpr uint8_t SWARM_MAGIC_1 = 'F';
constexpr uint8_t SWARM_PROTOCOL_VERSION = 1;
constexpr uint8_t BROADCAST_MAC[6] = {0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF};

constexpr size_t SWARM_LABEL_SIZE = 16;
constexpr size_t SWARM_SUBTEXT_SIZE = 20;

constexpr uint8_t FLAG_SHOW_LABEL = 1u << 0;
constexpr uint8_t FLAG_SLEEPING   = 1u << 1;
constexpr uint8_t FLAG_IDENTIFY   = 1u << 2;
constexpr uint8_t FLAG_ACKED      = 1u << 3;
constexpr uint8_t FLAG_MICRO_MSG  = 1u << 4;

enum class SwarmMood : uint8_t {
    Idle = 0,
    Thinking = 1,
    Coding = 2,
    NeedsInput = 3,
    Done = 4,
    Error = 5,
    Sleep = 6,
    Count = 7
};

enum class SwarmGesture : uint8_t {
    None = 0,
    Click = 1,
    Double = 2,
    Hold = 3
};

enum class SwarmMsgType : uint8_t {
    Hello = 1,
    ConductorBeacon = 2,
    StateUpdate = 3,
    ButtonEvent = 4,
    QuestionAsk = 5,
    QuestionClear = 6,
    QuestionAnswer = 7
};

struct __attribute__((packed)) SwarmPacket {
    uint8_t  magic[2];
    uint8_t  version;
    uint8_t  type;
    uint8_t  srcMac[6];
    uint8_t  targetMac[6];
    uint32_t swarmTick;
    uint32_t uptimeMs;
    uint8_t  slot;
    uint8_t  mood;
    uint8_t  gesture;
    uint8_t  flags;
    char     label[SWARM_LABEL_SIZE];
    char     subtext[SWARM_SUBTEXT_SIZE];
    uint8_t  checksum;
};

static_assert(sizeof(SwarmPacket) == 65, "SwarmPacket must be exactly 65 bytes");

enum class DaemonCmdType : uint8_t {
    Invalid = 0,
    ConductorHello,
    SetBoard,
    BroadcastMood,
    MicroMessage,
    ConductorDemote,
    QuestionAsk,
    QuestionClear
};

struct DaemonCommand {
    DaemonCmdType type = DaemonCmdType::Invalid;
    uint32_t tick = 0;
    bool hasTick = false;
    uint8_t mac[6] = {0};
    bool hasMac = false;
    uint8_t slot = 0;
    bool hasSlot = false;
    SwarmMood mood = SwarmMood::Idle;
    bool hasMood = false;
    char label[SWARM_LABEL_SIZE] = "";
    bool hasLabel = false;
    char subtext[SWARM_SUBTEXT_SIZE] = "";
    bool hasSubtext = false;
    bool identify = false;
    bool hasIdentify = false;
    uint32_t durationMs = 8000;
    bool hasDurationMs = false;
    uint32_t qid = 0;
    bool superOnly = false;
};

inline uint8_t clampMicroMsgSeconds(uint32_t durationMs) {
    if (durationMs == 0) return 8;
    const uint32_t sec = (durationMs + 500u) / 1000u;
    if (sec < 2u) return 2;
    if (sec > 30u) return 30;
    return static_cast<uint8_t>(sec);
}

uint8_t computeChecksum(const SwarmPacket& pkt);
void finalizePacket(SwarmPacket& pkt);
bool validatePacket(const SwarmPacket& pkt);

void macToString(const uint8_t mac[6], char* out, size_t outSize);
void macToShortHex(const uint8_t mac[6], char* out, size_t outSize);
bool parseMacString(const char* str, uint8_t outMac[6]);
bool isBroadcastMac(const uint8_t mac[6]);
bool macEquals(const uint8_t a[6], const uint8_t b[6]);

const char* moodToString(SwarmMood mood);
bool parseMoodString(const char* str, SwarmMood& outMood);
const char* gestureToString(SwarmGesture gesture);
void copyCString(const char* src, char* dst, size_t dstSize);

bool parseDaemonCommand(const char* line, DaemonCommand& outCmd);

size_t formatBoardSeenJson(char* out, size_t outSize,
                           const uint8_t mac[6], bool isConductor,
                           uint8_t slot, SwarmMood mood,
                           bool showingLabel, bool sleeping,
                           int8_t rssi, uint32_t uptimeMs);

size_t formatButtonEventJson(char* out, size_t outSize,
                             const uint8_t mac[6], SwarmGesture gesture,
                             bool showingLabel, bool sleeping, bool acked);

size_t formatQuestionAnswerJson(char* out, size_t outSize,
                                const uint8_t mac[6], uint32_t qid,
                                int answerIndex, const char* option,
                                bool cancelled, const char* via,
                                int rssi, float snr);

} // namespace core
