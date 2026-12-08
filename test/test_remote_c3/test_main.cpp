#include <unity.h>

#include <cstring>

#include "RemoteBoardSync.h"

using namespace core;

void setUp() {}
void tearDown() {}

void test_parse_full_remote_board_sync_json() {
    const char* json =
        "{\"ok\":true,\"tick\":1234,\"slot\":2,\"mood\":\"coding\","
        "\"label\":\"CC:Auth\",\"subtext\":\"Edit src/auth.ts\","
        "\"identifySeq\":3,\"identifyActive\":false,"
        "\"microMsgSeq\":7,\"microMsgTitle\":\"Deploy\","
        "\"microMsgText\":\"v2.1 live!\",\"microMsgMood\":\"done\","
        "\"microMsgMs\":8000}";

    RemoteBoardSyncData d;
    TEST_ASSERT_TRUE(parseRemoteBoardSyncJson(json, d));
    TEST_ASSERT_TRUE(d.ok);
    TEST_ASSERT_TRUE(d.hasTick);
    TEST_ASSERT_EQUAL_UINT32(1234u, d.tick);
    TEST_ASSERT_TRUE(d.hasSlot);
    TEST_ASSERT_EQUAL_UINT8(2u, d.slot);
    TEST_ASSERT_TRUE(d.hasMood);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(SwarmMood::Coding), static_cast<uint8_t>(d.mood));
    TEST_ASSERT_TRUE(d.hasLabel);
    TEST_ASSERT_EQUAL_STRING("CC:Auth", d.label);
    TEST_ASSERT_TRUE(d.hasSubtext);
    TEST_ASSERT_EQUAL_STRING("Edit src/auth.ts", d.subtext);
    TEST_ASSERT_EQUAL_UINT32(3u, d.identifySeq);
    TEST_ASSERT_FALSE(d.identifyActive);
    TEST_ASSERT_EQUAL_UINT32(7u, d.microMsgSeq);
    TEST_ASSERT_EQUAL_STRING("Deploy", d.microMsgTitle);
    TEST_ASSERT_EQUAL_STRING("v2.1 live!", d.microMsgText);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(SwarmMood::Done), static_cast<uint8_t>(d.microMsgMood));
    TEST_ASSERT_EQUAL_UINT32(8000u, d.microMsgMs);
}

void test_parse_whitespace_escapes_and_embedded_keys() {
    const char* json =
        "  { \"ok\" : true , \"mood\" : \"needs_input\" , "
        "\"label\" : \"Say \\\"Hi\\\"\" , "
        "\"subtext\" : \"\\\"slot\\\":9 ok\\\\go\" , "
        "\"identifySeq\" : 11 , \"identifyActive\" : true , "
        "\"microMsgMood\" : \"error\" , \"microMsgMs\" : 12000 }  ";

    RemoteBoardSyncData d;
    TEST_ASSERT_TRUE(parseRemoteBoardSyncJson(json, d));
    TEST_ASSERT_TRUE(d.ok);
    TEST_ASSERT_FALSE(d.hasSlot); // embedded "\"slot\":9" inside subtext must NOT match
    TEST_ASSERT_FALSE(d.hasTick);
    TEST_ASSERT_TRUE(d.hasMood);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(SwarmMood::NeedsInput), static_cast<uint8_t>(d.mood));
    TEST_ASSERT_TRUE(d.hasLabel);
    TEST_ASSERT_EQUAL_STRING("Say \"Hi\"", d.label);
    TEST_ASSERT_TRUE(d.hasSubtext);
    TEST_ASSERT_EQUAL_STRING("\"slot\":9 ok\\go", d.subtext);
    TEST_ASSERT_EQUAL_UINT32(11u, d.identifySeq);
    TEST_ASSERT_TRUE(d.identifyActive);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(SwarmMood::Error), static_cast<uint8_t>(d.microMsgMood));
    TEST_ASSERT_EQUAL_UINT32(12000u, d.microMsgMs);
}

void test_parse_partial_ok_false_and_malformed_inputs() {
    RemoteBoardSyncData d;

    // Missing optional fields should keep safe defaults
    TEST_ASSERT_TRUE(parseRemoteBoardSyncJson("{\"ok\":true,\"mood\":\"thinking\"}", d));
    TEST_ASSERT_TRUE(d.ok);
    TEST_ASSERT_FALSE(d.hasTick);
    TEST_ASSERT_FALSE(d.hasSlot);
    TEST_ASSERT_TRUE(d.hasMood);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(SwarmMood::Thinking), static_cast<uint8_t>(d.mood));
    TEST_ASSERT_FALSE(d.hasLabel);
    TEST_ASSERT_FALSE(d.hasSubtext);
    TEST_ASSERT_EQUAL_UINT32(0u, d.identifySeq);
    TEST_ASSERT_EQUAL_UINT32(0u, d.microMsgSeq);
    TEST_ASSERT_EQUAL_UINT32(8000u, d.microMsgMs);

    // Explicit ok:false
    TEST_ASSERT_TRUE(parseRemoteBoardSyncJson("{\"ok\":false,\"error\":\"unauth\"}", d));
    TEST_ASSERT_FALSE(d.ok);

    // Malformed / null / truncated inputs must not crash and must return false
    TEST_ASSERT_FALSE(parseRemoteBoardSyncJson(nullptr, d));
    TEST_ASSERT_FALSE(d.ok);
    TEST_ASSERT_FALSE(parseRemoteBoardSyncJson("", d));
    TEST_ASSERT_FALSE(parseRemoteBoardSyncJson("not json at all", d));
    TEST_ASSERT_FALSE(parseRemoteBoardSyncJson("{\"ok\":true", d));
    TEST_ASSERT_FALSE(parseRemoteBoardSyncJson("{\"label\":\"unterminated", d));
}

void test_seq_deduplication_helpers() {
    uint32_t lastId = 0;
    TEST_ASSERT_FALSE(shouldTriggerIdentify(false, 1, lastId));
    TEST_ASSERT_EQUAL_UINT32(0u, lastId);
    TEST_ASSERT_FALSE(shouldTriggerIdentify(true, 0, lastId));
    TEST_ASSERT_TRUE(shouldTriggerIdentify(true, 3, lastId));
    TEST_ASSERT_EQUAL_UINT32(3u, lastId);
    // Same or older seq must not re-trigger
    TEST_ASSERT_FALSE(shouldTriggerIdentify(true, 3, lastId));
    TEST_ASSERT_FALSE(shouldTriggerIdentify(true, 2, lastId));
    // Newer seq triggers once
    TEST_ASSERT_TRUE(shouldTriggerIdentify(true, 4, lastId));
    TEST_ASSERT_EQUAL_UINT32(4u, lastId);

    uint32_t lastMsg = 0;
    TEST_ASSERT_FALSE(shouldTriggerMicroMsg(0, lastMsg));
    TEST_ASSERT_TRUE(shouldTriggerMicroMsg(7, lastMsg));
    TEST_ASSERT_EQUAL_UINT32(7u, lastMsg);
    TEST_ASSERT_FALSE(shouldTriggerMicroMsg(7, lastMsg));
    TEST_ASSERT_FALSE(shouldTriggerMicroMsg(5, lastMsg));
    TEST_ASSERT_TRUE(shouldTriggerMicroMsg(8, lastMsg));
    TEST_ASSERT_EQUAL_UINT32(8u, lastMsg);
}

void test_policy_boot_silence_transitions_to_wifi_fallback() {
    C3WifiFallbackPolicy policy;
    policy.init(1000);

    // Before 10s silence: stay in EspNow
    TEST_ASSERT_FALSE(policy.shouldUseWifi(5000, false, true));
    TEST_ASSERT_FALSE(policy.shouldUseWifi(10999, false, true));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(C3WifiFallbackPolicy::Mode::EspNow),
                            static_cast<uint8_t>(policy.mode()));

    // Unconfigured Wi-Fi never enters WifiFallback even after 10s
    TEST_ASSERT_FALSE(policy.shouldUseWifi(15000, false, false));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(C3WifiFallbackPolicy::Mode::EspNow),
                            static_cast<uint8_t>(policy.mode()));

    // Configured Wi-Fi after >= 10s silence enters WifiFallback
    TEST_ASSERT_TRUE(policy.shouldUseWifi(11000, false, true));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(C3WifiFallbackPolicy::Mode::WifiFallback),
                            static_cast<uint8_t>(policy.mode()));
}

void test_policy_espnow_activity_keeps_wifi_off() {
    C3WifiFallbackPolicy policy;
    policy.init(0);

    policy.onEspNowActivity(6000);
    TEST_ASSERT_FALSE(policy.shouldUseWifi(12000, false, true));
    policy.onEspNowActivity(12500);
    TEST_ASSERT_FALSE(policy.shouldUseWifi(22499, false, true));
    // Only after 10s since last ESP-NOW RX does Wi-Fi activate
    TEST_ASSERT_TRUE(policy.shouldUseWifi(22500, false, true));
}

void test_policy_usb_conductor_tears_down_wifi() {
    C3WifiFallbackPolicy policy;
    policy.init(0);

    // Not in Wi-Fi yet -> returns false
    TEST_ASSERT_FALSE(policy.onUsbConductorActive());

    // Enter Wi-Fi fallback
    TEST_ASSERT_TRUE(policy.shouldUseWifi(10000, false, true));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(C3WifiFallbackPolicy::Mode::WifiFallback),
                            static_cast<uint8_t>(policy.mode()));

    // USB Conductor activates -> returns true signaling STA teardown
    TEST_ASSERT_TRUE(policy.onUsbConductorActive());
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(C3WifiFallbackPolicy::Mode::EspNow),
                            static_cast<uint8_t>(policy.mode()));
    // While Conductor, Wi-Fi stays off
    TEST_ASSERT_FALSE(policy.shouldUseWifi(50000, true, true));
}

void test_policy_three_wifi_failures_probe_then_retry_or_recover() {
    C3WifiFallbackPolicy policy;
    policy.init(0);
    TEST_ASSERT_TRUE(policy.shouldUseWifi(10000, false, true));

    // Failures 1 and 2 stay in WifiFallback
    TEST_ASSERT_FALSE(policy.onWifiPollResult(false, 12000));
    TEST_ASSERT_EQUAL_UINT8(1u, policy.consecutiveFailures());
    TEST_ASSERT_FALSE(policy.onWifiPollResult(false, 14000));
    TEST_ASSERT_EQUAL_UINT8(2u, policy.consecutiveFailures());

    // A success resets failure count
    TEST_ASSERT_FALSE(policy.onWifiPollResult(true, 16000));
    TEST_ASSERT_EQUAL_UINT8(0u, policy.consecutiveFailures());

    // Now 3 consecutive failures trigger EspNowProbe and return true (teardown + restore Ch 1)
    TEST_ASSERT_FALSE(policy.onWifiPollResult(false, 18000));
    TEST_ASSERT_FALSE(policy.onWifiPollResult(false, 20000));
    TEST_ASSERT_TRUE(policy.onWifiPollResult(false, 22000));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(C3WifiFallbackPolicy::Mode::EspNowProbe),
                            static_cast<uint8_t>(policy.mode()));

    // Stay in probe for 6,000 ms
    TEST_ASSERT_FALSE(policy.shouldUseWifi(25000, false, true));
    TEST_ASSERT_FALSE(policy.shouldUseWifi(27999, false, true));

    // After 6,000 ms with no ESP-NOW RX, retry WifiFallback
    TEST_ASSERT_TRUE(policy.shouldUseWifi(28000, false, true));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(C3WifiFallbackPolicy::Mode::WifiFallback),
                            static_cast<uint8_t>(policy.mode()));

    // Trigger probe again, then hear ESP-NOW during probe -> stay in EspNow!
    TEST_ASSERT_FALSE(policy.onWifiPollResult(false, 30000));
    TEST_ASSERT_FALSE(policy.onWifiPollResult(false, 32000));
    TEST_ASSERT_TRUE(policy.onWifiPollResult(false, 34000));
    policy.onEspNowActivity(36000);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(C3WifiFallbackPolicy::Mode::EspNow),
                            static_cast<uint8_t>(policy.mode()));
    TEST_ASSERT_FALSE(policy.shouldUseWifi(45999, false, true));
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_parse_full_remote_board_sync_json);
    RUN_TEST(test_parse_whitespace_escapes_and_embedded_keys);
    RUN_TEST(test_parse_partial_ok_false_and_malformed_inputs);
    RUN_TEST(test_seq_deduplication_helpers);
    RUN_TEST(test_policy_boot_silence_transitions_to_wifi_fallback);
    RUN_TEST(test_policy_espnow_activity_keeps_wifi_off);
    RUN_TEST(test_policy_usb_conductor_tears_down_wifi);
    RUN_TEST(test_policy_three_wifi_failures_probe_then_retry_or_recover);
    return UNITY_END();
}
