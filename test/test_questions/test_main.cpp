#include <unity.h>

#include <cstring>

#include "LoraProtocol.h"
#include "QuestionState.h"
#include "RemoteBoardSync.h"
#include "SwarmProtocol.h"

using namespace core;

void setUp() {}
void tearDown() {}

void test_parse_pipe_options_and_fallbacks() {
    char opts[MAX_QUESTION_OPTIONS][QUESTION_OPTION_SIZE];

    TEST_ASSERT_EQUAL_UINT8(2u, QuestionState::parsePipeOptions("Yes|No", opts));
    TEST_ASSERT_EQUAL_STRING("Yes", opts[0]);
    TEST_ASSERT_EQUAL_STRING("No", opts[1]);

    TEST_ASSERT_EQUAL_UINT8(3u, QuestionState::parsePipeOptions(" Run | Dry | Skip ", opts));
    TEST_ASSERT_EQUAL_STRING("Run", opts[0]);
    TEST_ASSERT_EQUAL_STRING("Dry", opts[1]);
    TEST_ASSERT_EQUAL_STRING("Skip", opts[2]);

    TEST_ASSERT_EQUAL_UINT8(4u, QuestionState::parsePipeOptions("A|B|C|D|E", opts));
    TEST_ASSERT_EQUAL_STRING("A", opts[0]);
    TEST_ASSERT_EQUAL_STRING("D", opts[3]);

    // < 2 valid options falls back to ["Yes", "No"]
    TEST_ASSERT_EQUAL_UINT8(2u, QuestionState::parsePipeOptions("OnlyOne", opts));
    TEST_ASSERT_EQUAL_STRING("Yes", opts[0]);
    TEST_ASSERT_EQUAL_STRING("No", opts[1]);

    TEST_ASSERT_EQUAL_UINT8(2u, QuestionState::parsePipeOptions("", opts));
    TEST_ASSERT_EQUAL_STRING("Yes", opts[0]);
    TEST_ASSERT_EQUAL_STRING("No", opts[1]);

    TEST_ASSERT_EQUAL_UINT8(2u, QuestionState::parsePipeOptions(nullptr, opts));
}

void test_question_state_cycle_submit_cancel_and_expiry() {
    QuestionState q;
    TEST_ASSERT_FALSE(q.isActive(1000));

    TEST_ASSERT_TRUE(q.ask(42, "Deploy v2.4?", "Run|Dry|Skip", 60000, 1000));
    TEST_ASSERT_TRUE(q.isActive(1000));
    TEST_ASSERT_EQUAL_UINT32(42u, q.qid());
    TEST_ASSERT_EQUAL_STRING("Deploy v2.4?", q.prompt());
    TEST_ASSERT_EQUAL_UINT8(3u, q.optionCount());
    TEST_ASSERT_EQUAL_UINT8(0u, q.selectedIndex());
    TEST_ASSERT_EQUAL_STRING("Run", q.selectedOption());
    TEST_ASSERT_EQUAL_UINT32(60u, q.remainingSeconds(1000));

    // SingleClick cycles selection without firing
    auto r1 = q.onButton(ButtonEvent::SingleClick, 2000);
    TEST_ASSERT_FALSE(r1.fired);
    TEST_ASSERT_EQUAL_UINT8(1u, q.selectedIndex());
    TEST_ASSERT_EQUAL_STRING("Dry", q.selectedOption());

    // LongPress submits selected option & triggers 1800ms toast
    auto r2 = q.onButton(ButtonEvent::LongPress, 3000);
    TEST_ASSERT_TRUE(r2.fired);
    TEST_ASSERT_FALSE(r2.cancelled);
    TEST_ASSERT_EQUAL_UINT32(42u, r2.qid);
    TEST_ASSERT_EQUAL_UINT8(1u, r2.answerIndex);
    TEST_ASSERT_EQUAL_STRING("Dry", r2.optionText);
    TEST_ASSERT_FALSE(q.isActive(3000));
    TEST_ASSERT_TRUE(q.isToastActive(3500));
    TEST_ASSERT_EQUAL_STRING("SENT: Dry", q.toastText());
    TEST_ASSERT_FALSE(q.isToastActive(4800));

    // DoubleClick cancels & triggers 1200ms DISMISSED toast
    TEST_ASSERT_TRUE(q.ask(43, "Reboot?", "Yes|No", 10000, 5000));
    auto r3 = q.onButton(ButtonEvent::DoubleClick, 6000);
    TEST_ASSERT_TRUE(r3.fired);
    TEST_ASSERT_TRUE(r3.cancelled);
    TEST_ASSERT_EQUAL_UINT32(43u, r3.qid);
    TEST_ASSERT_EQUAL_UINT8(QUESTION_CANCEL_INDEX, r3.answerIndex);
    TEST_ASSERT_EQUAL_STRING("", r3.optionText);
    TEST_ASSERT_TRUE(q.isToastActive(6500));
    TEST_ASSERT_EQUAL_STRING("DISMISSED", q.toastText());
    TEST_ASSERT_FALSE(q.isToastActive(7200));

    // Expiry clamp (min 5000 ms) and clear(qid)
    TEST_ASSERT_TRUE(q.ask(44, "Fast?", "Yes|No", 1000, 10000));
    TEST_ASSERT_FALSE(q.checkExpiry(14999));
    TEST_ASSERT_TRUE(q.isActive(14999));
    TEST_ASSERT_TRUE(q.checkExpiry(15000));
    TEST_ASSERT_FALSE(q.isActive(15000));

    TEST_ASSERT_TRUE(q.ask(45, "Clear me?", "Yes|No", 30000, 20000));
    q.clear(99); // wrong qid keeps it active
    TEST_ASSERT_TRUE(q.isActive(20500));
    q.clear(45);
    TEST_ASSERT_FALSE(q.isActive(20500));

    TEST_ASSERT_TRUE(q.ask(46, "Clear any?", "Yes|No", 30000, 21000));
    q.clear(0); // qid 0 clears any active question
    TEST_ASSERT_FALSE(q.isActive(21500));
}

void test_espnow_question_packets_65_bytes() {
    const uint8_t src[6] = {0x90, 0x70, 0x69, 0x84, 0xD9, 0x48};
    const uint8_t dst[6] = {0xB8, 0xF8, 0x62, 0x38, 0x61, 0x64};

    SwarmPacket ask = buildQuestionAskPacket(src, dst, 42, "Deploy v2.4?", "Yes|No", 2, 60000);
    TEST_ASSERT_EQUAL_UINT32(65u, static_cast<uint32_t>(sizeof(SwarmPacket)));
    TEST_ASSERT_TRUE(validatePacket(ask));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(SwarmMsgType::QuestionAsk), ask.type);
    TEST_ASSERT_EQUAL_UINT32(42u, ask.swarmTick);
    TEST_ASSERT_EQUAL_UINT32(60000u, ask.uptimeMs);
    TEST_ASSERT_EQUAL_UINT8(2u, ask.slot);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(SwarmMood::NeedsInput), ask.mood);
    TEST_ASSERT_EQUAL_STRING("Deploy v2.4?", ask.label);
    TEST_ASSERT_EQUAL_STRING("Yes|No", ask.subtext);

    SwarmPacket clr = buildQuestionClearPacket(src, 42);
    TEST_ASSERT_TRUE(validatePacket(clr));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(SwarmMsgType::QuestionClear), clr.type);
    TEST_ASSERT_TRUE(isBroadcastMac(clr.targetMac));
    TEST_ASSERT_EQUAL_UINT32(42u, clr.swarmTick);

    SwarmPacket ans = buildQuestionAnswerPacket(dst, 42, 0, "Yes");
    TEST_ASSERT_TRUE(validatePacket(ans));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(SwarmMsgType::QuestionAnswer), ans.type);
    TEST_ASSERT_EQUAL_UINT32(42u, ans.swarmTick);
    TEST_ASSERT_EQUAL_UINT8(0u, ans.slot);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(SwarmGesture::Hold), ans.gesture);
    TEST_ASSERT_EQUAL_STRING("Yes", ans.label);

    SwarmPacket can = buildQuestionAnswerPacket(dst, 42, QUESTION_CANCEL_INDEX, "");
    TEST_ASSERT_TRUE(validatePacket(can));
    TEST_ASSERT_EQUAL_UINT8(QUESTION_CANCEL_INDEX, can.slot);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(SwarmGesture::Double), can.gesture);
}

void test_lora_question_packets_68_bytes() {
    const uint8_t cnd[6] = {0x90, 0x70, 0x69, 0x84, 0xD9, 0x48};
    const uint8_t sat[6] = {0x90, 0x70, 0x69, 0x83, 0x77, 0xA8};

    LoraSwarmPacket ask = buildQuestionAskLoraPacket(cnd, BROADCAST_MAC, 42, "Deploy?", "Yes|No", 2, 60000, 10);
    TEST_ASSERT_EQUAL_UINT32(68u, static_cast<uint32_t>(sizeof(LoraSwarmPacket)));
    TEST_ASSERT_TRUE(validateLoraPacket(ask));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(LoraMsgType::QuestionAsk), ask.type);
    TEST_ASSERT_EQUAL_STRING("*", ask.sid);
    TEST_ASSERT_EQUAL_UINT16(42u, ask.battMv);
    TEST_ASSERT_EQUAL_UINT8(60u, ask.slot);
    TEST_ASSERT_EQUAL_UINT8(2u, ask.mood);
    TEST_ASSERT_EQUAL_STRING("Deploy?", ask.label);
    TEST_ASSERT_EQUAL_STRING("Yes|No", ask.subtext);

    LoraSwarmPacket targeted = buildQuestionAskLoraPacket(cnd, sat, 77, "Merge?", "Go|No", 2, 300000, 11);
    TEST_ASSERT_TRUE(validateLoraPacket(targeted));
    TEST_ASSERT_EQUAL_STRING("77A8", targeted.sid);
    TEST_ASSERT_EQUAL_UINT8(255u, targeted.slot); // clamped 5..255s

    LoraSwarmPacket clr = buildQuestionClearLoraPacket(cnd, 42, 12);
    TEST_ASSERT_TRUE(validateLoraPacket(clr));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(LoraMsgType::QuestionClear), clr.type);
    TEST_ASSERT_EQUAL_UINT16(42u, clr.battMv);

    LoraSwarmPacket ans = buildQuestionAnswerLoraPacket(sat, 42, 1, "No", 13);
    TEST_ASSERT_TRUE(validateLoraPacket(ans));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(LoraMsgType::QuestionAnswer), ans.type);
    TEST_ASSERT_EQUAL_UINT16(42u, ans.battMv);
    TEST_ASSERT_EQUAL_UINT8(1u, ans.slot);
    TEST_ASSERT_EQUAL_STRING("No", ans.label);
}

void test_daemon_question_commands_json_and_remote_sync() {
    DaemonCommand cmd;
    TEST_ASSERT_TRUE(parseDaemonCommand(
        "{\"type\":\"question_ask\",\"mac\":\"FF:FF:FF:FF:FF:FF\",\"qid\":42,"
        "\"prompt\":\"Deploy v2.4?\",\"options\":\"Yes|No\",\"timeoutMs\":60000,\"superOnly\":true}",
        cmd));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(DaemonCmdType::QuestionAsk), static_cast<uint8_t>(cmd.type));
    TEST_ASSERT_TRUE(isBroadcastMac(cmd.mac));
    TEST_ASSERT_EQUAL_UINT32(42u, cmd.qid);
    TEST_ASSERT_EQUAL_STRING("Deploy v2.4?", cmd.label);
    TEST_ASSERT_EQUAL_STRING("Yes|No", cmd.subtext);
    TEST_ASSERT_EQUAL_UINT32(60000u, cmd.durationMs);
    TEST_ASSERT_TRUE(cmd.superOnly);

    TEST_ASSERT_TRUE(parseDaemonCommand("{\"type\":\"question_clear\",\"qid\":42}", cmd));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(DaemonCmdType::QuestionClear), static_cast<uint8_t>(cmd.type));
    TEST_ASSERT_EQUAL_UINT32(42u, cmd.qid);

    const uint8_t mac[6] = {0xB8, 0xF8, 0x62, 0x38, 0x61, 0x64};
    char json[256];
    formatQuestionAnswerJson(json, sizeof(json), mac, 42, 0, "Yes", false, "espnow", -54, 0.0f);
    TEST_ASSERT_EQUAL_STRING(
        "{\"type\":\"question_answer\",\"mac\":\"B8:F8:62:38:61:64\",\"qid\":42,"
        "\"index\":0,\"option\":\"Yes\",\"cancelled\":false,\"via\":\"espnow\",\"rssi\":-54,\"snr\":0.0}",
        json);

    formatQuestionAnswerJson(json, sizeof(json), mac, 42, -1, "", true, "wifi", -61, 0.0f);
    TEST_ASSERT_EQUAL_STRING(
        "{\"type\":\"question_answer\",\"mac\":\"B8:F8:62:38:61:64\",\"qid\":42,"
        "\"index\":-1,\"option\":\"\",\"cancelled\":true,\"via\":\"wifi\",\"rssi\":-61,\"snr\":0.0}",
        json);

    // Remote Wi-Fi C3 sync flat JSON fields
    RemoteBoardSyncData sync;
    TEST_ASSERT_TRUE(parseRemoteBoardSyncJson(
        "{\"ok\":true,\"mood\":\"needs_input\",\"qid\":88,\"qPrompt\":\"Ship it?\",\"qOptions\":\"Yes|Wait\",\"qMs\":45000}",
        sync));
    TEST_ASSERT_TRUE(sync.ok);
    TEST_ASSERT_EQUAL_UINT32(88u, sync.qid);
    TEST_ASSERT_EQUAL_STRING("Ship it?", sync.qPrompt);
    TEST_ASSERT_EQUAL_STRING("Yes|Wait", sync.qOptions);
    TEST_ASSERT_EQUAL_UINT32(45000u, sync.qMs);
}

void test_question_ask_idempotent_duplicate_qid() {
    QuestionState q;
    TEST_ASSERT_TRUE(q.ask(101, "Deploy?", "Run|Dry|Skip", 30000, 1000));
    // User selects option 1 ("Dry") at t=1020ms
    q.onButton(ButtonEvent::SingleClick, 1020);
    TEST_ASSERT_EQUAL_UINT8(1u, q.selectedIndex());

    // Staggered duplicate packet #2 arrives 35ms later -> must NOT reset selection or startMs!
    TEST_ASSERT_FALSE(q.ask(101, "Deploy?", "Run|Dry|Skip", 30000, 1055));
    TEST_ASSERT_TRUE(q.isActive(1055));
    TEST_ASSERT_EQUAL_UINT8(1u, q.selectedIndex());
    TEST_ASSERT_EQUAL_STRING("Dry", q.selectedOption());
    // Original startMs=1000 preserved -> expires at 31000, not 31055
    TEST_ASSERT_FALSE(q.isActive(31000));

    // User submits qid 101 at t=2000; delayed replay at t=2060 must NOT re-open it
    auto res = q.onButton(ButtonEvent::LongPress, 2000);
    TEST_ASSERT_TRUE(res.fired);
    TEST_ASSERT_FALSE(q.ask(101, "Deploy?", "Run|Dry|Skip", 30000, 2060));
    TEST_ASSERT_FALSE(q.isActive(2060));

    // A brand-new qid 102 activates cleanly
    TEST_ASSERT_TRUE(q.ask(102, "Next?", "Yes|No", 20000, 2100));
    TEST_ASSERT_TRUE(q.isActive(2100));
    TEST_ASSERT_EQUAL_UINT8(0u, q.selectedIndex());

    // Explicit clear(102) also blocks delayed replay of 102
    q.clear(102);
    TEST_ASSERT_FALSE(q.ask(102, "Next?", "Yes|No", 20000, 2150));
    TEST_ASSERT_FALSE(q.isActive(2150));
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_parse_pipe_options_and_fallbacks);
    RUN_TEST(test_question_state_cycle_submit_cancel_and_expiry);
    RUN_TEST(test_espnow_question_packets_65_bytes);
    RUN_TEST(test_lora_question_packets_68_bytes);
    RUN_TEST(test_daemon_question_commands_json_and_remote_sync);
    RUN_TEST(test_question_ask_idempotent_duplicate_qid);
    return UNITY_END();
}
