#include <cstring>
#include <unity.h>

#include "LoraProtocol.h"
#include "SuperSessionTable.h"

using namespace core;

void setUp(void) {}
void tearDown(void) {}

// ---------------- LoraProtocol Tests ----------------

void test_lora_packet_size_crc16_and_validation(void) {
    TEST_ASSERT_EQUAL_UINT32(68u, static_cast<uint32_t>(sizeof(LoraSwarmPacket)));

    // Standard CRC-16 CCITT-FALSE check vector: "123456789" -> 0x29B1
    const uint8_t checkVec[9] = {'1', '2', '3', '4', '5', '6', '7', '8', '9'};
    TEST_ASSERT_EQUAL_HEX16(0x29B1, computeCrc16(checkVec, 9));

    LoraSwarmPacket pkt{};
    pkt.type = static_cast<uint8_t>(LoraMsgType::SessionSync);
    pkt.seq = 7;
    const uint8_t mac[6] = {0x90, 0x70, 0x69, 0x84, 0xD9, 0x48};
    std::memcpy(pkt.srcMac, mac, 6);
    pkt.slot = 1;
    pkt.mood = static_cast<uint8_t>(SwarmMood::NeedsInput);
    pkt.action = static_cast<uint8_t>(RemoteAction::None);
    pkt.battPct = 88;
    pkt.battMv = 4060;
    shortenSessionId("550e8400-e29b-41d4-a716-446655440000", pkt.sid, sizeof(pkt.sid));
    copyCString("mapbox", pkt.label, sizeof(pkt.label));
    copyCString("Approve?", pkt.subtext, sizeof(pkt.subtext));

    finalizeLoraPacket(pkt);
    TEST_ASSERT_EQUAL_UINT8('S', pkt.magic[0]);
    TEST_ASSERT_EQUAL_UINT8('L', pkt.magic[1]);
    TEST_ASSERT_EQUAL_UINT8(1, pkt.version);
    TEST_ASSERT_EQUAL_STRING("46655440000", pkt.sid);
    TEST_ASSERT_TRUE(validateLoraPacket(pkt));

    // Bit-flip corruption must fail CRC-16
    pkt.label[0] = 'M';
    TEST_ASSERT_FALSE(validateLoraPacket(pkt));
}

void test_lora_action_strings_and_shorten_sid(void) {
    const char* names[5] = {"none", "ack", "ping", "promote", "sleep"};
    for (uint8_t i = 0; i < 5; ++i) {
        const RemoteAction act = static_cast<RemoteAction>(i);
        TEST_ASSERT_EQUAL_STRING(names[i], actionToString(act));
        RemoteAction parsed = RemoteAction::None;
        TEST_ASSERT_TRUE(parseActionString(names[i], parsed));
        TEST_ASSERT_EQUAL_UINT8(i, static_cast<uint8_t>(parsed));
    }
    RemoteAction bad = RemoteAction::None;
    TEST_ASSERT_FALSE(parseActionString("reboot", bad));

    char sid[12];
    shortenSessionId("demo-ses-5", sid, sizeof(sid));
    TEST_ASSERT_EQUAL_STRING("demo-ses-5", sid);

    shortenSessionId("prefix-123456789ab", sid, sizeof(sid));
    TEST_ASSERT_EQUAL_STRING("123456789ab", sid);
}

void test_parse_super_daemon_commands(void) {
    SuperDaemonCommand cmd;

    const char* syncLine =
        "{\"type\":\"session_sync\",\"sid\":\"uuid-long-99887766554\",\"slot\":0,"
        "\"mood\":\"coding\",\"label\":\"overflow-agent\",\"subtext\":\"Write\",\"hook\":\"PreToolUse\"}";
    TEST_ASSERT_TRUE(parseSuperDaemonCommand(syncLine, cmd));
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SuperDaemonCmdType::SessionSync), static_cast<int>(cmd.type));
    TEST_ASSERT_TRUE(cmd.hasSid);
    TEST_ASSERT_EQUAL_STRING("99887766554", cmd.sid);
    TEST_ASSERT_TRUE(cmd.hasSlot);
    TEST_ASSERT_EQUAL_UINT8(0, cmd.slot);
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SwarmMood::Coding), static_cast<int>(cmd.mood));
    TEST_ASSERT_EQUAL_STRING("overflow-agent", cmd.label);
    TEST_ASSERT_EQUAL_STRING("Write", cmd.subtext);

    const char* rmLine = "{\"type\":\"session_remove\",\"sid\":\"demo-ses-5\"}";
    TEST_ASSERT_TRUE(parseSuperDaemonCommand(rmLine, cmd));
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SuperDaemonCmdType::SessionRemove), static_cast<int>(cmd.type));
    TEST_ASSERT_EQUAL_STRING("demo-ses-5", cmd.sid);

    const char* wifiLine =
        "{\"type\":\"wifi_config\",\"ssid\":\"MyWiFi\",\"pass\":\"s3cr3t\","
        "\"url\":\"https://mac.tailnet.ts.net\",\"token\":\"tok-123\"}";
    TEST_ASSERT_TRUE(parseSuperDaemonCommand(wifiLine, cmd));
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SuperDaemonCmdType::WifiConfig), static_cast<int>(cmd.type));
    TEST_ASSERT_EQUAL_STRING("MyWiFi", cmd.ssid);
    TEST_ASSERT_EQUAL_STRING("s3cr3t", cmd.pass);
    TEST_ASSERT_EQUAL_STRING("https://mac.tailnet.ts.net", cmd.url);
    TEST_ASSERT_EQUAL_STRING("tok-123", cmd.token);

    // Reject invalid / v1 lines
    TEST_ASSERT_FALSE(parseSuperDaemonCommand("{\"type\":\"conductor_hello\",\"tick\":1}", cmd));
    TEST_ASSERT_FALSE(parseSuperDaemonCommand("{\"type\":\"session_sync\",\"slot\":1}", cmd));
    TEST_ASSERT_FALSE(parseSuperDaemonCommand("{\"type\":\"session_remove\"}", cmd));
}

void test_format_super_seen_and_remote_action_json(void) {
    const uint8_t mac[6] = {0x90, 0x70, 0x69, 0x83, 0x77, 0xA8};
    char buf[256];

    formatSuperSeenJson(buf, sizeof(buf), mac, false, -42, 10.5f, 88, 4060, 4, 12345);
    TEST_ASSERT_EQUAL_STRING(
        "{\"type\":\"super_seen\",\"mac\":\"90:70:69:83:77:A8\",\"role\":\"super_satellite\","
        "\"rssi\":-42,\"snr\":10.5,\"battPct\":88,\"battMv\":4060,\"sessions\":4,\"uptime\":12345}",
        buf);

    formatRemoteActionJson(buf, sizeof(buf), mac, "demo-ses-3", RemoteAction::Ack, -42, 10.5f);
    TEST_ASSERT_EQUAL_STRING(
        "{\"type\":\"remote_action\",\"mac\":\"90:70:69:83:77:A8\",\"sid\":\"demo-ses-3\","
        "\"action\":\"ack\",\"rssi\":-42,\"snr\":10.5}",
        buf);
}

// ---------------- SuperSessionTable Tests ----------------

void test_session_table_upsert_eviction_and_remove(void) {
    SuperSessionTable table;
    TEST_ASSERT_EQUAL_UINT32(0, static_cast<uint32_t>(table.count()));

    // Insert 8 sessions: #0 is alert, #1 is oldest non-alert
    TEST_ASSERT_TRUE(table.upsertSession("ses-0", 1, SwarmMood::NeedsInput, "alert-repo", "Approve?", 100));
    TEST_ASSERT_TRUE(table.upsertSession("ses-1", 2, SwarmMood::Coding, "oldest-norm", "Edit", 200));
    for (int i = 2; i < 8; ++i) {
        char sid[12];
        sid[0] = 's'; sid[1] = 'e'; sid[2] = 's'; sid[3] = '-'; sid[4] = static_cast<char>('0' + i); sid[5] = '\0';
        TEST_ASSERT_TRUE(table.upsertSession(sid, 0, SwarmMood::Idle, "repo", "ok", static_cast<uint32_t>((i + 1) * 100)));
    }
    TEST_ASSERT_EQUAL_UINT32(8, static_cast<uint32_t>(table.count()));
    TEST_ASSERT_TRUE(table.hasAlertSession());
    TEST_ASSERT_EQUAL_UINT32(1, static_cast<uint32_t>(table.alertCount()));

    // 9th session evicts oldest NON-alert ("ses-1"), keeping "ses-0" alert intact
    TEST_ASSERT_TRUE(table.upsertSession("ses-8", 0, SwarmMood::Thinking, "new-agent", "Plan", 1000));
    TEST_ASSERT_EQUAL_UINT32(8, static_cast<uint32_t>(table.count()));
    TEST_ASSERT_EQUAL_STRING("ses-0", table.entryAt(0)->sid);
    TEST_ASSERT_EQUAL_STRING("ses-8", table.entryAt(1)->sid);

    // Updating existing session modifies in place
    TEST_ASSERT_TRUE(table.upsertSession("ses-8", 3, SwarmMood::Done, "new-agent", "All green", 1100));
    TEST_ASSERT_EQUAL_UINT32(8, static_cast<uint32_t>(table.count()));
    TEST_ASSERT_EQUAL_UINT8(3, table.entryAt(1)->slot);
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SwarmMood::Done), static_cast<int>(table.entryAt(1)->mood));

    // Remove compacts table
    TEST_ASSERT_TRUE(table.removeSession("ses-0"));
    TEST_ASSERT_EQUAL_UINT32(7, static_cast<uint32_t>(table.count()));
    TEST_ASSERT_FALSE(table.hasAlertSession());
}

void test_session_table_auto_select_and_ui_navigation(void) {
    SuperSessionTable table;
    table.upsertSession("s1", 1, SwarmMood::Coding, "esp32", "Edit", 100);
    table.upsertSession("s2", 2, SwarmMood::Idle, "xiao", "Ready", 200);
    TEST_ASSERT_EQUAL_UINT32(0, static_cast<uint32_t>(table.selectedIndex()));
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SuperUiMode::Focus), static_cast<int>(table.uiMode()));

    // SingleClick advances Focus(0) -> Focus(1) -> Overview -> Focus(0)
    table.handleButton(ButtonEvent::SingleClick);
    TEST_ASSERT_EQUAL_UINT32(1, static_cast<uint32_t>(table.selectedIndex()));
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SuperUiMode::Focus), static_cast<int>(table.uiMode()));

    table.handleButton(ButtonEvent::SingleClick);
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SuperUiMode::Overview), static_cast<int>(table.uiMode()));

    table.handleButton(ButtonEvent::SingleClick);
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SuperUiMode::Focus), static_cast<int>(table.uiMode()));
    TEST_ASSERT_EQUAL_UINT32(0, static_cast<uint32_t>(table.selectedIndex()));

    // Alert transition auto-selects s2
    table.upsertSession("s2", 2, SwarmMood::NeedsInput, "xiao", "Confirm?", 300);
    TEST_ASSERT_EQUAL_UINT32(1, static_cast<uint32_t>(table.selectedIndex()));
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SuperUiMode::Focus), static_cast<int>(table.uiMode()));

    // DoubleClick immediately emits Ack for alert session
    auto ackOut = table.handleButton(ButtonEvent::DoubleClick);
    TEST_ASSERT_EQUAL_INT(static_cast<int>(RemoteAction::Ack), static_cast<int>(ackOut.action));
    TEST_ASSERT_EQUAL_STRING("s2", ackOut.sid);
    TEST_ASSERT_EQUAL_UINT8(2, ackOut.slot);
}

void test_session_table_action_menu_and_empty_ping(void) {
    SuperSessionTable table;

    // LongPress with 0 sessions emits RemoteAction::Ping
    auto pingOut = table.handleButton(ButtonEvent::LongPress);
    TEST_ASSERT_EQUAL_INT(static_cast<int>(RemoteAction::Ping), static_cast<int>(pingOut.action));

    // Add a session, LongPress opens ActionMenu (0=Ack, 1=Ping, 2=Promote, 3=Sleep, 4=Cancel)
    table.upsertSession("s1", 0, SwarmMood::Coding, "mapbox", "Build", 100);
    auto openOut = table.handleButton(ButtonEvent::LongPress);
    TEST_ASSERT_EQUAL_INT(static_cast<int>(RemoteAction::None), static_cast<int>(openOut.action));
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SuperUiMode::ActionMenu), static_cast<int>(table.uiMode()));
    TEST_ASSERT_EQUAL_UINT8(0, table.menuIndex());

    // Incoming alert while in ActionMenu must NOT hijack ActionMenu
    table.upsertSession("s2", 1, SwarmMood::Error, "broken", "Fail", 200);
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SuperUiMode::ActionMenu), static_cast<int>(table.uiMode()));

    // Click twice -> index 2 (Promote), LongPress fires Promote and returns to Focus
    table.handleButton(ButtonEvent::SingleClick);
    table.handleButton(ButtonEvent::SingleClick);
    TEST_ASSERT_EQUAL_UINT8(2, table.menuIndex());
    auto fireOut = table.handleButton(ButtonEvent::LongPress);
    TEST_ASSERT_EQUAL_INT(static_cast<int>(RemoteAction::Promote), static_cast<int>(fireOut.action));
    TEST_ASSERT_EQUAL_STRING("s1", fireOut.sid);
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SuperUiMode::Focus), static_cast<int>(table.uiMode()));

    // Open ActionMenu, DoubleClick exits back to Focus with None
    table.handleButton(ButtonEvent::LongPress);
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SuperUiMode::ActionMenu), static_cast<int>(table.uiMode()));
    auto exitOut = table.handleButton(ButtonEvent::DoubleClick);
    TEST_ASSERT_EQUAL_INT(static_cast<int>(RemoteAction::None), static_cast<int>(exitOut.action));
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SuperUiMode::Focus), static_cast<int>(table.uiMode()));
}

void test_super_identify_command_and_lora_packet(void) {
    SuperDaemonCommand cmd;
    TEST_ASSERT_TRUE(parseSuperDaemonCommand("{\"type\":\"super_identify\",\"mac\":\"90:70:69:83:77:a8\"}", cmd));
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SuperDaemonCmdType::SuperIdentify), static_cast<int>(cmd.type));
    TEST_ASSERT_TRUE(cmd.hasMac);
    const uint8_t expectedTarget[6] = {0x90, 0x70, 0x69, 0x83, 0x77, 0xA8};
    TEST_ASSERT_TRUE(macEquals(expectedTarget, cmd.mac));

    // Reject missing or malformed MAC
    TEST_ASSERT_FALSE(parseSuperDaemonCommand("{\"type\":\"super_identify\"}", cmd));
    TEST_ASSERT_FALSE(parseSuperDaemonCommand("{\"type\":\"super_identify\",\"mac\":\"bad-mac\"}", cmd));

    // Build and validate SuperIdentify LoRa packet
    const uint8_t srcMac[6] = {0x90, 0x70, 0x69, 0x84, 0xD9, 0x48};
    LoraSwarmPacket pkt = buildSuperIdentifyLoraPacket(srcMac, expectedTarget, 42);
    TEST_ASSERT_EQUAL_UINT32(68u, static_cast<uint32_t>(sizeof(LoraSwarmPacket)));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(LoraMsgType::SuperIdentify), pkt.type);
    TEST_ASSERT_EQUAL_UINT16(42u, pkt.seq);
    TEST_ASSERT_TRUE(macEquals(srcMac, pkt.srcMac));
    TEST_ASSERT_EQUAL_STRING("90:70:69:83:77:A8", pkt.subtext);
    TEST_ASSERT_TRUE(validateLoraPacket(pkt));

    // Corrupting subtext invalidates CRC-16
    pkt.subtext[0] = '0';
    TEST_ASSERT_FALSE(validateLoraPacket(pkt));
}

void test_wifi_scan_command_and_json_formatters(void) {
    SuperDaemonCommand cmd;
    TEST_ASSERT_TRUE(parseSuperDaemonCommand("{\"type\":\"wifi_scan\"}", cmd));
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SuperDaemonCmdType::WifiScan), static_cast<int>(cmd.type));

    char buf[192];
    formatWifiApJson(buf, sizeof(buf), "Home-2.4G", -54, 6, "WPA2_PSK");
    TEST_ASSERT_EQUAL_STRING(
        "{\"type\":\"wifi_ap\",\"ssid\":\"Home-2.4G\",\"rssi\":-54,\"ch\":6,\"auth\":\"WPA2_PSK\"}",
        buf);

    // JSON-escape quotes, backslashes, and strip/ignore control chars < 0x20
    formatWifiApJson(buf, sizeof(buf), "Bob\"s\\WiFi\x07\n", -68, 11, "OPEN");
    TEST_ASSERT_EQUAL_STRING(
        "{\"type\":\"wifi_ap\",\"ssid\":\"Bob\\\"s\\\\WiFi\",\"rssi\":-68,\"ch\":11,\"auth\":\"OPEN\"}",
        buf);

    formatWifiScanDoneJson(buf, sizeof(buf), 10);
    TEST_ASSERT_EQUAL_STRING("{\"type\":\"wifi_scan_done\",\"count\":10}", buf);
}

void test_lora_micro_message_packet_builder_and_crc(void) {
    const uint8_t srcMac[6] = {0x90, 0x70, 0x69, 0x84, 0xD9, 0x48};
    const uint8_t dstMac[6] = {0x90, 0x70, 0x69, 0x83, 0x77, 0xA8};

    LoraSwarmPacket bcast = buildMicroMessageLoraPacket(srcMac, BROADCAST_MAC, "Coffee", "Fresh pot ready!", SwarmMood::Done, 8, 99);
    TEST_ASSERT_EQUAL_UINT32(68u, static_cast<uint32_t>(sizeof(LoraSwarmPacket)));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(LoraMsgType::MicroMessage), bcast.type);
    TEST_ASSERT_EQUAL_UINT8(8, bcast.slot);
    TEST_ASSERT_EQUAL_STRING("ALL", bcast.sid);
    TEST_ASSERT_EQUAL_STRING("Coffee", bcast.label);
    TEST_ASSERT_EQUAL_STRING("Fresh pot ready!", bcast.subtext);
    TEST_ASSERT_TRUE(validateLoraPacket(bcast));

    LoraSwarmPacket targeted = buildMicroMessageLoraPacket(srcMac, dstMac, "", "Ping!", SwarmMood::NeedsInput, 0, 100);
    TEST_ASSERT_EQUAL_STRING("77A8", targeted.sid);
    TEST_ASSERT_EQUAL_STRING("MSG", targeted.label);
    TEST_ASSERT_EQUAL_UINT8(8, targeted.slot);
    TEST_ASSERT_TRUE(validateLoraPacket(targeted));

    targeted.subtext[0] = 'X';
    TEST_ASSERT_FALSE(validateLoraPacket(targeted));
}

void test_compute_session_page_windows(void) {
    // 0 sessions -> 1 page, 0 visible
    auto p0 = computeSessionPage(0, 4, 0);
    TEST_ASSERT_EQUAL_UINT32(0u, static_cast<uint32_t>(p0.pageIndex));
    TEST_ASSERT_EQUAL_UINT32(1u, static_cast<uint32_t>(p0.pageCount));
    TEST_ASSERT_EQUAL_UINT32(0u, static_cast<uint32_t>(p0.startIndex));
    TEST_ASSERT_EQUAL_UINT32(0u, static_cast<uint32_t>(p0.visibleCount));

    // 4 sessions -> stays on page 0 at any timestamp
    auto p4a = computeSessionPage(4, 4, 0);
    TEST_ASSERT_EQUAL_UINT32(0u, static_cast<uint32_t>(p4a.pageIndex));
    TEST_ASSERT_EQUAL_UINT32(1u, static_cast<uint32_t>(p4a.pageCount));
    TEST_ASSERT_EQUAL_UINT32(0u, static_cast<uint32_t>(p4a.startIndex));
    TEST_ASSERT_EQUAL_UINT32(4u, static_cast<uint32_t>(p4a.visibleCount));

    auto p4b = computeSessionPage(4, 4, 3500);
    TEST_ASSERT_EQUAL_UINT32(0u, static_cast<uint32_t>(p4b.pageIndex));
    TEST_ASSERT_EQUAL_UINT32(1u, static_cast<uint32_t>(p4b.pageCount));
    TEST_ASSERT_EQUAL_UINT32(0u, static_cast<uint32_t>(p4b.startIndex));
    TEST_ASSERT_EQUAL_UINT32(4u, static_cast<uint32_t>(p4b.visibleCount));

    // 5 sessions -> 2 pages alternating [0..3] and [4..4] every 3500 ms
    auto p5_0 = computeSessionPage(5, 4, 0);
    TEST_ASSERT_EQUAL_UINT32(0u, static_cast<uint32_t>(p5_0.pageIndex));
    TEST_ASSERT_EQUAL_UINT32(2u, static_cast<uint32_t>(p5_0.pageCount));
    TEST_ASSERT_EQUAL_UINT32(0u, static_cast<uint32_t>(p5_0.startIndex));
    TEST_ASSERT_EQUAL_UINT32(4u, static_cast<uint32_t>(p5_0.visibleCount));

    auto p5_3499 = computeSessionPage(5, 4, 3499);
    TEST_ASSERT_EQUAL_UINT32(0u, static_cast<uint32_t>(p5_3499.pageIndex));
    TEST_ASSERT_EQUAL_UINT32(0u, static_cast<uint32_t>(p5_3499.startIndex));
    TEST_ASSERT_EQUAL_UINT32(4u, static_cast<uint32_t>(p5_3499.visibleCount));

    auto p5_3500 = computeSessionPage(5, 4, 3500);
    TEST_ASSERT_EQUAL_UINT32(1u, static_cast<uint32_t>(p5_3500.pageIndex));
    TEST_ASSERT_EQUAL_UINT32(2u, static_cast<uint32_t>(p5_3500.pageCount));
    TEST_ASSERT_EQUAL_UINT32(4u, static_cast<uint32_t>(p5_3500.startIndex));
    TEST_ASSERT_EQUAL_UINT32(1u, static_cast<uint32_t>(p5_3500.visibleCount));

    auto p5_7000 = computeSessionPage(5, 4, 7000);
    TEST_ASSERT_EQUAL_UINT32(0u, static_cast<uint32_t>(p5_7000.pageIndex));
    TEST_ASSERT_EQUAL_UINT32(0u, static_cast<uint32_t>(p5_7000.startIndex));
    TEST_ASSERT_EQUAL_UINT32(4u, static_cast<uint32_t>(p5_7000.visibleCount));

    // 8 sessions -> 2 full pages [0..3] and [4..7]
    auto p8_3500 = computeSessionPage(8, 4, 3500);
    TEST_ASSERT_EQUAL_UINT32(1u, static_cast<uint32_t>(p8_3500.pageIndex));
    TEST_ASSERT_EQUAL_UINT32(2u, static_cast<uint32_t>(p8_3500.pageCount));
    TEST_ASSERT_EQUAL_UINT32(4u, static_cast<uint32_t>(p8_3500.startIndex));
    TEST_ASSERT_EQUAL_UINT32(4u, static_cast<uint32_t>(p8_3500.visibleCount));

    auto p8_7000 = computeSessionPage(8, 4, 7000);
    TEST_ASSERT_EQUAL_UINT32(0u, static_cast<uint32_t>(p8_7000.pageIndex));
    TEST_ASSERT_EQUAL_UINT32(0u, static_cast<uint32_t>(p8_7000.startIndex));
    TEST_ASSERT_EQUAL_UINT32(4u, static_cast<uint32_t>(p8_7000.visibleCount));

    // Defensive edge cases: pageSize == 0 or pageIntervalMs == 0 must never divide by zero
    auto pZeroSize = computeSessionPage(5, 0, 3500);
    TEST_ASSERT_EQUAL_UINT32(1u, static_cast<uint32_t>(pZeroSize.pageCount));
    TEST_ASSERT_EQUAL_UINT32(0u, static_cast<uint32_t>(pZeroSize.visibleCount));

    auto pZeroInterval = computeSessionPage(6, 4, 3500, 0);
    TEST_ASSERT_EQUAL_UINT32(0u, static_cast<uint32_t>(pZeroInterval.pageIndex));
    TEST_ASSERT_EQUAL_UINT32(2u, static_cast<uint32_t>(pZeroInterval.pageCount));
    TEST_ASSERT_EQUAL_UINT32(4u, static_cast<uint32_t>(pZeroInterval.visibleCount));
}

void test_super_packet_deduper_ring_and_reset(void) {
    const uint8_t macA[6] = {0x90, 0x70, 0x69, 0x84, 0xD9, 0x48};
    const uint8_t macB[6] = {0x90, 0x70, 0x69, 0x83, 0x77, 0xA8};
    SuperPacketDeduper d;

    // First arrival from radio #1 accepted, immediate duplicate from radio #2 rejected
    TEST_ASSERT_TRUE(d.accept(macA, 42, static_cast<uint8_t>(LoraMsgType::SessionSync)));
    TEST_ASSERT_FALSE(d.accept(macA, 42, static_cast<uint8_t>(LoraMsgType::SessionSync)));

    // Different seq, different type, or different srcMac all accepted
    TEST_ASSERT_TRUE(d.accept(macA, 43, static_cast<uint8_t>(LoraMsgType::SessionSync)));
    TEST_ASSERT_TRUE(d.accept(macA, 42, static_cast<uint8_t>(LoraMsgType::SuperIdentify)));
    TEST_ASSERT_TRUE(d.accept(macB, 42, static_cast<uint8_t>(LoraMsgType::SessionSync)));
    TEST_ASSERT_FALSE(d.accept(macB, 42, static_cast<uint8_t>(LoraMsgType::SessionSync)));

    // Ring eviction (> 16 entries): oldest entry (macA, seq 42, SessionSync) is evicted cleanly
    for (uint16_t s = 100; s < 116; ++s) {
        TEST_ASSERT_TRUE(d.accept(macA, s, static_cast<uint8_t>(LoraMsgType::SessionSync)));
    }
    // Latest entry still deduplicated
    TEST_ASSERT_FALSE(d.accept(macA, 115, static_cast<uint8_t>(LoraMsgType::SessionSync)));
    // Evicted entry can be accepted again
    TEST_ASSERT_TRUE(d.accept(macA, 42, static_cast<uint8_t>(LoraMsgType::SessionSync)));

    // reset() clears everything
    d.reset();
    TEST_ASSERT_TRUE(d.accept(macA, 115, static_cast<uint8_t>(LoraMsgType::SessionSync)));
    TEST_ASSERT_TRUE(d.accept(macA, 42, static_cast<uint8_t>(LoraMsgType::SessionSync)));
}

int main(int argc, char** argv) {
    (void)argc;
    (void)argv;
    UNITY_BEGIN();

    RUN_TEST(test_lora_packet_size_crc16_and_validation);
    RUN_TEST(test_lora_action_strings_and_shorten_sid);
    RUN_TEST(test_parse_super_daemon_commands);
    RUN_TEST(test_format_super_seen_and_remote_action_json);
    RUN_TEST(test_super_identify_command_and_lora_packet);
    RUN_TEST(test_wifi_scan_command_and_json_formatters);
    RUN_TEST(test_lora_micro_message_packet_builder_and_crc);

    RUN_TEST(test_session_table_upsert_eviction_and_remove);
    RUN_TEST(test_session_table_auto_select_and_ui_navigation);
    RUN_TEST(test_session_table_action_menu_and_empty_ping);
    RUN_TEST(test_compute_session_page_windows);
    RUN_TEST(test_super_packet_deduper_ring_and_reset);

    return UNITY_END();
}
