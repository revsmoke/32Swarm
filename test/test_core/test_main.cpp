#include <cstring>
#include <unity.h>

#include "ButtonDetector.h"
#include "SwarmNodeState.h"
#include "SwarmProtocol.h"

using namespace core;

void setUp(void) {}
void tearDown(void) {}

static ButtonEvent feedSignal(ButtonDetector& btn, bool pinHigh, uint32_t startMs, uint32_t endMs, uint32_t stepMs = 10) {
    ButtonEvent captured = ButtonEvent::None;
    for (uint32_t t = startMs; t <= endMs; t += stepMs) {
        ButtonEvent ev = btn.update(pinHigh, t);
        if (ev != ButtonEvent::None) {
            captured = ev;
        }
        if (endMs - t < stepMs) {
            break;
        }
    }
    return captured;
}

// ---------------- ButtonDetector Tests ----------------

void test_button_ignores_short_bounce_glitches(void) {
    ButtonDetector btn;
    TEST_ASSERT_EQUAL_INT(static_cast<int>(ButtonEvent::None), static_cast<int>(btn.update(true, 0)));
    btn.update(false, 10);
    btn.update(false, 25);
    TEST_ASSERT_FALSE(btn.isPressed());
    btn.update(true, 30);
    TEST_ASSERT_EQUAL_INT(static_cast<int>(ButtonEvent::None), static_cast<int>(feedSignal(btn, true, 40, 500)));
}

void test_button_single_click(void) {
    ButtonDetector btn;
    btn.update(true, 0);
    btn.update(false, 100);
    btn.update(false, 130);
    TEST_ASSERT_TRUE(btn.isPressed());
    btn.update(true, 200);
    btn.update(true, 230);
    TEST_ASSERT_FALSE(btn.isPressed());
    TEST_ASSERT_EQUAL_INT(static_cast<int>(ButtonEvent::None), static_cast<int>(btn.update(true, 520)));
    TEST_ASSERT_EQUAL_INT(static_cast<int>(ButtonEvent::SingleClick), static_cast<int>(btn.update(true, 530)));
}

void test_button_double_click(void) {
    ButtonDetector btn;
    btn.update(true, 0);
    btn.update(false, 100);
    btn.update(false, 130);
    btn.update(true, 160);
    btn.update(true, 190);
    btn.update(false, 260);
    btn.update(false, 290);
    btn.update(true, 330);
    TEST_ASSERT_EQUAL_INT(static_cast<int>(ButtonEvent::DoubleClick), static_cast<int>(btn.update(true, 360)));
    TEST_ASSERT_EQUAL_INT(static_cast<int>(ButtonEvent::None), static_cast<int>(feedSignal(btn, true, 370, 900)));
}

void test_button_long_press_and_no_trailing_click(void) {
    ButtonDetector btn;
    btn.update(true, 0);
    btn.update(false, 100);
    btn.update(false, 130);
    TEST_ASSERT_EQUAL_INT(static_cast<int>(ButtonEvent::None), static_cast<int>(btn.update(false, 820)));
    TEST_ASSERT_EQUAL_INT(static_cast<int>(ButtonEvent::LongPress), static_cast<int>(btn.update(false, 830)));
    btn.update(true, 1100);
    btn.update(true, 1130);
    TEST_ASSERT_EQUAL_INT(static_cast<int>(ButtonEvent::None), static_cast<int>(feedSignal(btn, true, 1140, 1700)));
}

void test_button_handles_millis_wraparound(void) {
    ButtonDetector btn;
    const uint32_t nearMax = 0xFFFFFFE0u;
    btn.update(true, nearMax);
    btn.update(false, nearMax + 10u);
    btn.update(false, nearMax + 40u);
    btn.update(true, nearMax + 80u);
    btn.update(true, nearMax + 110u);
    TEST_ASSERT_EQUAL_INT(static_cast<int>(ButtonEvent::SingleClick),
                          static_cast<int>(btn.update(true, nearMax + 410u)));
}

void test_button_held_at_boot_emits_no_spurious_event(void) {
    ButtonDetector btn;
    // Button is already LOW (pressed) at boot t=0
    TEST_ASSERT_EQUAL_INT(static_cast<int>(ButtonEvent::None), static_cast<int>(btn.update(false, 0)));
    TEST_ASSERT_TRUE(btn.isPressed());

    // Holding past longPressMs must NOT fire a spurious LongPress
    TEST_ASSERT_EQUAL_INT(static_cast<int>(ButtonEvent::None), static_cast<int>(feedSignal(btn, false, 10, 1200)));

    // Releasing must NOT fire a spurious SingleClick
    btn.update(true, 1210);
    btn.update(true, 1240);
    TEST_ASSERT_FALSE(btn.isPressed());
    TEST_ASSERT_EQUAL_INT(static_cast<int>(ButtonEvent::None), static_cast<int>(feedSignal(btn, true, 1250, 1900)));

    // Subsequent normal click works cleanly
    btn.update(false, 2000);
    btn.update(false, 2030);
    btn.update(true, 2080);
    btn.update(true, 2110);
    TEST_ASSERT_EQUAL_INT(static_cast<int>(ButtonEvent::SingleClick), static_cast<int>(btn.update(true, 2410)));
}

// ---------------- SwarmProtocol Tests ----------------

void test_swarm_packet_size_and_checksum_validation(void) {
    TEST_ASSERT_EQUAL_UINT32(65u, static_cast<uint32_t>(sizeof(SwarmPacket)));

    SwarmPacket pkt{};
    pkt.type = static_cast<uint8_t>(SwarmMsgType::StateUpdate);
    const uint8_t src[6] = {0xB8, 0xF8, 0x62, 0x37, 0x52, 0xD0};
    std::memcpy(pkt.srcMac, src, 6);
    std::memcpy(pkt.targetMac, BROADCAST_MAC, 6);
    pkt.swarmTick = 42;
    pkt.uptimeMs = 12345;
    pkt.slot = 2;
    pkt.mood = static_cast<uint8_t>(SwarmMood::Coding);
    copyCString("Claude", pkt.label, sizeof(pkt.label));
    copyCString("Writing tests", pkt.subtext, sizeof(pkt.subtext));

    finalizePacket(pkt);
    TEST_ASSERT_EQUAL_UINT8('S', pkt.magic[0]);
    TEST_ASSERT_EQUAL_UINT8('F', pkt.magic[1]);
    TEST_ASSERT_EQUAL_UINT8(1, pkt.version);
    TEST_ASSERT_TRUE(validatePacket(pkt));

    // Corrupted byte fails checksum
    pkt.slot = 3;
    TEST_ASSERT_FALSE(validatePacket(pkt));
}

void test_mac_format_parse_and_helpers(void) {
    const uint8_t expected[6] = {0xB8, 0xF8, 0x62, 0x37, 0x52, 0xD0};
    char full[18];
    char shortHex[5];
    macToString(expected, full, sizeof(full));
    macToShortHex(expected, shortHex, sizeof(shortHex));
    TEST_ASSERT_EQUAL_STRING("B8:F8:62:37:52:D0", full);
    TEST_ASSERT_EQUAL_STRING("52D0", shortHex);

    uint8_t parsed[6] = {0};
    TEST_ASSERT_TRUE(parseMacString("b8:f8:62:37:52:d0", parsed));
    TEST_ASSERT_TRUE(macEquals(expected, parsed));
    TEST_ASSERT_TRUE(isBroadcastMac(BROADCAST_MAC));
    TEST_ASSERT_FALSE(isBroadcastMac(expected));

    TEST_ASSERT_FALSE(parseMacString("B8:F8:62:37:52", parsed));
    TEST_ASSERT_FALSE(parseMacString("ZZ:F8:62:37:52:D0", parsed));
}

void test_mood_and_gesture_strings(void) {
    const char* names[7] = {"idle", "thinking", "coding", "needs_input", "done", "error", "sleep"};
    for (uint8_t i = 0; i < 7; ++i) {
        const SwarmMood m = static_cast<SwarmMood>(i);
        TEST_ASSERT_EQUAL_STRING(names[i], moodToString(m));
        SwarmMood parsed = SwarmMood::Idle;
        TEST_ASSERT_TRUE(parseMoodString(names[i], parsed));
        TEST_ASSERT_EQUAL_UINT8(i, static_cast<uint8_t>(parsed));
    }
    SwarmMood bad = SwarmMood::Idle;
    TEST_ASSERT_FALSE(parseMoodString("angry", bad));

    TEST_ASSERT_EQUAL_STRING("none", gestureToString(SwarmGesture::None));
    TEST_ASSERT_EQUAL_STRING("click", gestureToString(SwarmGesture::Click));
    TEST_ASSERT_EQUAL_STRING("double", gestureToString(SwarmGesture::Double));
    TEST_ASSERT_EQUAL_STRING("hold", gestureToString(SwarmGesture::Hold));
}

void test_parse_daemon_commands(void) {
    DaemonCommand cmd;
    TEST_ASSERT_TRUE(parseDaemonCommand("{\"type\":\"conductor_hello\",\"tick\":42}", cmd));
    TEST_ASSERT_EQUAL_INT(static_cast<int>(DaemonCmdType::ConductorHello), static_cast<int>(cmd.type));
    TEST_ASSERT_TRUE(cmd.hasTick);
    TEST_ASSERT_EQUAL_UINT32(42u, cmd.tick);

    const char* setLine =
        "{\"type\":\"set_board\",\"mac\":\"B8:F8:62:38:61:64\",\"slot\":2,"
        "\"mood\":\"thinking\",\"label\":\"Claude\",\"subtext\":\"Writing tests\",\"identify\":true}";
    TEST_ASSERT_TRUE(parseDaemonCommand(setLine, cmd));
    TEST_ASSERT_EQUAL_INT(static_cast<int>(DaemonCmdType::SetBoard), static_cast<int>(cmd.type));
    TEST_ASSERT_TRUE(cmd.hasMac);
    TEST_ASSERT_EQUAL_UINT8(0x64, cmd.mac[5]);
    TEST_ASSERT_TRUE(cmd.hasSlot);
    TEST_ASSERT_EQUAL_UINT8(2, cmd.slot);
    TEST_ASSERT_TRUE(cmd.hasMood);
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SwarmMood::Thinking), static_cast<int>(cmd.mood));
    TEST_ASSERT_EQUAL_STRING("Claude", cmd.label);
    TEST_ASSERT_EQUAL_STRING("Writing tests", cmd.subtext);
    TEST_ASSERT_TRUE(cmd.hasIdentify);
    TEST_ASSERT_TRUE(cmd.identify);

    const char* bcastLine = "{\"type\":\"broadcast_mood\",\"mood\":\"done\",\"label\":\"Swarm\",\"subtext\":\"All green!\"}";
    TEST_ASSERT_TRUE(parseDaemonCommand(bcastLine, cmd));
    TEST_ASSERT_EQUAL_INT(static_cast<int>(DaemonCmdType::BroadcastMood), static_cast<int>(cmd.type));
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SwarmMood::Done), static_cast<int>(cmd.mood));
    TEST_ASSERT_EQUAL_STRING("Swarm", cmd.label);
    TEST_ASSERT_EQUAL_STRING("All green!", cmd.subtext);

    // Reject comments, empty lines, missing required fields
    TEST_ASSERT_FALSE(parseDaemonCommand("# debug line", cmd));
    TEST_ASSERT_FALSE(parseDaemonCommand("", cmd));
    TEST_ASSERT_FALSE(parseDaemonCommand("{\"type\":\"set_board\",\"slot\":1}", cmd));
    TEST_ASSERT_FALSE(parseDaemonCommand("{\"type\":\"broadcast_mood\"}", cmd));
}

void test_format_board_seen_and_button_json(void) {
    const uint8_t mac[6] = {0xB8, 0xF8, 0x62, 0x38, 0x61, 0x64};
    char buf[256];

    formatBoardSeenJson(buf, sizeof(buf), mac, false, 2, SwarmMood::Thinking, false, false, -44, 12000);
    TEST_ASSERT_EQUAL_STRING(
        "{\"type\":\"board_seen\",\"mac\":\"B8:F8:62:38:61:64\",\"role\":\"satellite\","
        "\"slot\":2,\"mood\":\"thinking\",\"showingLabel\":false,\"sleeping\":false,"
        "\"rssi\":-44,\"uptime\":12000}",
        buf);

    formatButtonEventJson(buf, sizeof(buf), mac, SwarmGesture::Double, false, false, true);
    TEST_ASSERT_EQUAL_STRING(
        "{\"type\":\"button\",\"mac\":\"B8:F8:62:38:61:64\",\"gesture\":\"double\","
        "\"showingLabel\":false,\"sleeping\":false,\"acked\":true}",
        buf);
}

// ---------------- SwarmNodeState Tests ----------------

void test_node_role_promotion_and_10s_demotion(void) {
    const uint8_t selfMac[6] = {0xB8, 0xF8, 0x62, 0x37, 0x52, 0xD0};
    SwarmNodeState node;
    node.init(selfMac);

    TEST_ASSERT_EQUAL_INT(static_cast<int>(SwarmRole::Satellite), static_cast<int>(node.role()));
    TEST_ASSERT_FALSE(node.isConductor());

    node.onUsbDaemonHeartbeat(1000, true, 55);
    TEST_ASSERT_TRUE(node.isConductor());
    TEST_ASSERT_EQUAL_UINT32(55u, node.swarmTick());

    TEST_ASSERT_FALSE(node.checkConductorTimeout(10999));
    TEST_ASSERT_TRUE(node.isConductor());

    TEST_ASSERT_TRUE(node.checkConductorTimeout(11000));
    TEST_ASSERT_FALSE(node.isConductor());
}

void test_node_incoming_packets_and_sleep_wake(void) {
    const uint8_t selfMac[6] = {0xB8, 0xF8, 0x62, 0x38, 0x61, 0x64};
    const uint8_t otherMac[6] = {0xB8, 0xF8, 0x62, 0x37, 0x52, 0xD0};
    const uint8_t thirdMac[6] = {0xB8, 0xF8, 0x62, 0x38, 0x61, 0x2C};

    SwarmNodeState node;
    node.init(selfMac);

    // Beacon updates swarmTick and RSSI
    SwarmPacket beacon{};
    beacon.type = static_cast<uint8_t>(SwarmMsgType::ConductorBeacon);
    std::memcpy(beacon.srcMac, otherMac, 6);
    std::memcpy(beacon.targetMac, BROADCAST_MAC, 6);
    beacon.swarmTick = 99;
    finalizePacket(beacon);
    TEST_ASSERT_TRUE(node.handleIncomingPacket(beacon, -42, 500));
    TEST_ASSERT_EQUAL_UINT32(99u, node.swarmTick());
    TEST_ASSERT_EQUAL_INT8(-42, node.lastConductorRssi());

    // Packet targeted at another MAC is ignored
    SwarmPacket forOther{};
    forOther.type = static_cast<uint8_t>(SwarmMsgType::StateUpdate);
    std::memcpy(forOther.srcMac, otherMac, 6);
    std::memcpy(forOther.targetMac, thirdMac, 6);
    forOther.slot = 3;
    forOther.mood = static_cast<uint8_t>(SwarmMood::Error);
    finalizePacket(forOther);
    TEST_ASSERT_FALSE(node.handleIncomingPacket(forOther, -40, 600));
    TEST_ASSERT_EQUAL_UINT8(0, node.slot());

    // Targeted update sets slot, mood, label, subtext, identify
    SwarmPacket forSelf{};
    forSelf.type = static_cast<uint8_t>(SwarmMsgType::StateUpdate);
    std::memcpy(forSelf.srcMac, otherMac, 6);
    std::memcpy(forSelf.targetMac, selfMac, 6);
    forSelf.slot = 2;
    forSelf.mood = static_cast<uint8_t>(SwarmMood::Coding);
    forSelf.flags = FLAG_IDENTIFY;
    copyCString("Coder", forSelf.label, sizeof(forSelf.label));
    copyCString("Editing main.cpp", forSelf.subtext, sizeof(forSelf.subtext));
    finalizePacket(forSelf);

    TEST_ASSERT_TRUE(node.handleIncomingPacket(forSelf, -44, 1000));
    TEST_ASSERT_EQUAL_UINT8(2, node.slot());
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SwarmMood::Coding), static_cast<int>(node.mood()));
    TEST_ASSERT_EQUAL_STRING("Coder", node.label());
    TEST_ASSERT_EQUAL_STRING("Editing main.cpp", node.subtext());
    TEST_ASSERT_TRUE(node.isIdentifyActive(3499));
    TEST_ASSERT_FALSE(node.isIdentifyActive(3500));

    // Put board to sleep locally, then broadcast Done mood wakes it & preserves slot 2
    node.handleLocalButton(ButtonEvent::LongPress, 4000);
    TEST_ASSERT_TRUE(node.isSleeping());
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SwarmMood::Sleep), static_cast<int>(node.mood()));

    SwarmPacket bcast{};
    bcast.type = static_cast<uint8_t>(SwarmMsgType::StateUpdate);
    std::memcpy(bcast.srcMac, otherMac, 6);
    std::memcpy(bcast.targetMac, BROADCAST_MAC, 6);
    bcast.slot = 0; // broadcast does not assign slot
    bcast.mood = static_cast<uint8_t>(SwarmMood::Done);
    copyCString("Swarm", bcast.label, sizeof(bcast.label));
    copyCString("All green!", bcast.subtext, sizeof(bcast.subtext));
    finalizePacket(bcast);

    TEST_ASSERT_TRUE(node.handleIncomingPacket(bcast, -45, 5000));
    TEST_ASSERT_FALSE(node.isSleeping());
    TEST_ASSERT_EQUAL_UINT8(2, node.slot());
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SwarmMood::Done), static_cast<int>(node.mood()));
}

void test_node_local_button_gestures(void) {
    const uint8_t selfMac[6] = {0xB8, 0xF8, 0x62, 0x37, 0x52, 0xD0};
    SwarmNodeState node;
    node.init(selfMac);

    // SingleClick toggles showingLabel
    auto out = node.handleLocalButton(ButtonEvent::SingleClick, 100);
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SwarmGesture::Click), static_cast<int>(out.gesture));
    TEST_ASSERT_TRUE(node.isShowingLabel());
    node.handleLocalButton(ButtonEvent::SingleClick, 200);
    TEST_ASSERT_FALSE(node.isShowingLabel());

    // DoubleClick clears NeedsInput -> Idle and sets acked=true
    node.applyStateUpdate(1, true, SwarmMood::NeedsInput, true, "QA", true, "Confirm?", true, false, 300);
    out = node.handleLocalButton(ButtonEvent::DoubleClick, 400);
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SwarmGesture::Double), static_cast<int>(out.gesture));
    TEST_ASSERT_TRUE(out.acked);
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SwarmMood::Idle), static_cast<int>(node.mood()));

    // LongPress toggles sleeping and restores prior mood on wake
    node.applyStateUpdate(1, true, SwarmMood::Thinking, true, nullptr, false, nullptr, false, false, 500);
    out = node.handleLocalButton(ButtonEvent::LongPress, 600);
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SwarmGesture::Hold), static_cast<int>(out.gesture));
    TEST_ASSERT_TRUE(node.isSleeping());
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SwarmMood::Sleep), static_cast<int>(node.mood()));

    out = node.handleLocalButton(ButtonEvent::LongPress, 700);
    TEST_ASSERT_FALSE(node.isSleeping());
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SwarmMood::Thinking), static_cast<int>(node.mood()));
}

void test_node_packet_builders(void) {
    const uint8_t selfMac[6] = {0xB8, 0xF8, 0x62, 0x37, 0x52, 0xD0};
    const uint8_t targetMac[6] = {0xB8, 0xF8, 0x62, 0x38, 0x61, 0x64};
    SwarmNodeState node;
    node.init(selfMac);
    node.onUsbDaemonHeartbeat(100, true, 77);
    node.applyStateUpdate(1, true, SwarmMood::Coding, true, "Lead", true, "Orchestrating", true, false, 200);

    SwarmPacket hello = node.buildHelloPacket(500);
    TEST_ASSERT_TRUE(validatePacket(hello));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(SwarmMsgType::Hello), hello.type);
    TEST_ASSERT_EQUAL_UINT8(1, hello.slot);

    SwarmPacket beacon = node.buildBeaconPacket(600);
    TEST_ASSERT_TRUE(validatePacket(beacon));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(SwarmMsgType::ConductorBeacon), beacon.type);
    TEST_ASSERT_EQUAL_UINT32(77u, beacon.swarmTick);

    SwarmPacket btnPkt = node.buildButtonPacket(SwarmGesture::Double, true, 700);
    TEST_ASSERT_TRUE(validatePacket(btnPkt));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(SwarmMsgType::ButtonEvent), btnPkt.type);
    TEST_ASSERT_TRUE((btnPkt.flags & FLAG_ACKED) != 0);

    SwarmPacket upd = node.buildStateUpdatePacket(targetMac, 2, SwarmMood::Done, "QA", "Passed", true, 800);
    TEST_ASSERT_TRUE(validatePacket(upd));
    TEST_ASSERT_TRUE(macEquals(targetMac, upd.targetMac));
    TEST_ASSERT_TRUE((upd.flags & FLAG_IDENTIFY) != 0);
}

void test_micro_message_parse_and_node_overlay(void) {
    DaemonCommand cmd;
    const char* line =
        "{\"type\":\"micro_message\",\"mac\":\"FF:FF:FF:FF:FF:FF\","
        "\"title\":\"Coffee\",\"text\":\"Fresh pot ready!\",\"mood\":\"done\",\"durationMs\":8000}";
    TEST_ASSERT_TRUE(parseDaemonCommand(line, cmd));
    TEST_ASSERT_EQUAL_INT(static_cast<int>(DaemonCmdType::MicroMessage), static_cast<int>(cmd.type));
    TEST_ASSERT_TRUE(isBroadcastMac(cmd.mac));
    TEST_ASSERT_EQUAL_STRING("Coffee", cmd.label);
    TEST_ASSERT_EQUAL_STRING("Fresh pot ready!", cmd.subtext);
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SwarmMood::Done), static_cast<int>(cmd.mood));
    TEST_ASSERT_EQUAL_UINT32(8000u, cmd.durationMs);
    TEST_ASSERT_EQUAL_UINT8(8, clampMicroMsgSeconds(cmd.durationMs));
    TEST_ASSERT_EQUAL_UINT8(2, clampMicroMsgSeconds(500));
    TEST_ASSERT_EQUAL_UINT8(30, clampMicroMsgSeconds(60000));

    // Verify ESP-NOW FLAG_MICRO_MSG packet preserves underlying agent label/subtext/mood
    const uint8_t selfMac[6] = {0xB8, 0xF8, 0x62, 0x38, 0x61, 0x64};
    const uint8_t cndMac[6]  = {0xB8, 0xF8, 0x62, 0x37, 0x52, 0xD0};
    SwarmNodeState cnd, sat;
    cnd.init(cndMac);
    sat.init(selfMac);
    sat.applyStateUpdate(2, true, SwarmMood::Coding, true, "RepoA", true, "Building", true, false, 100);

    SwarmPacket pkt = cnd.buildMicroMessagePacket(BROADCAST_MAC, "Coffee", "Fresh pot ready!", SwarmMood::Done, 6, 500);
    TEST_ASSERT_EQUAL_UINT32(65u, static_cast<uint32_t>(sizeof(SwarmPacket)));
    TEST_ASSERT_TRUE(validatePacket(pkt));
    TEST_ASSERT_TRUE((pkt.flags & FLAG_MICRO_MSG) != 0);
    TEST_ASSERT_EQUAL_UINT8(6, pkt.slot);

    TEST_ASSERT_TRUE(sat.handleIncomingPacket(pkt, -45, 1000));
    TEST_ASSERT_TRUE(sat.isMicroMessageActive(1000));
    TEST_ASSERT_TRUE(sat.isMicroMessageActive(6999));
    TEST_ASSERT_FALSE(sat.isMicroMessageActive(7000));
    TEST_ASSERT_EQUAL_STRING("Coffee", sat.microMsgTitle());
    TEST_ASSERT_EQUAL_STRING("Fresh pot ready!", sat.microMsgText());

    // Underlying agent state must NOT be clobbered!
    TEST_ASSERT_EQUAL_UINT8(2, sat.slot());
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SwarmMood::Coding), static_cast<int>(sat.mood()));
    TEST_ASSERT_EQUAL_STRING("RepoA", sat.label());
    TEST_ASSERT_EQUAL_STRING("Building", sat.subtext());

    // SingleClick dismisses active micro-message without toggling showingLabel
    TEST_ASSERT_FALSE(sat.isShowingLabel());
    auto out = sat.handleLocalButton(ButtonEvent::SingleClick, 2000);
    TEST_ASSERT_FALSE(sat.isMicroMessageActive(2000));
    TEST_ASSERT_FALSE(sat.isShowingLabel());
    TEST_ASSERT_EQUAL_INT(static_cast<int>(SwarmGesture::None), static_cast<int>(out.gesture));
}

void test_conductor_demote_command_and_state(void) {
    DaemonCommand cmd;
    TEST_ASSERT_TRUE(parseDaemonCommand("{\"type\":\"conductor_demote\"}", cmd));
    TEST_ASSERT_EQUAL_INT(static_cast<int>(DaemonCmdType::ConductorDemote), static_cast<int>(cmd.type));

    const uint8_t selfMac[6] = {0xB8, 0xF8, 0x62, 0x37, 0x52, 0xD0};
    SwarmNodeState node;
    node.init(selfMac);

    // Already Satellite -> returns false
    TEST_ASSERT_FALSE(node.demoteToSatellite());
    TEST_ASSERT_FALSE(node.isConductor());

    // Promote to Conductor -> demoteToSatellite() returns true and immediately demotes
    node.onUsbDaemonHeartbeat(1000, true, 10);
    TEST_ASSERT_TRUE(node.isConductor());
    TEST_ASSERT_TRUE(node.demoteToSatellite());
    TEST_ASSERT_FALSE(node.isConductor());

    // Second call returns false
    TEST_ASSERT_FALSE(node.demoteToSatellite());
}

int main(int argc, char** argv) {
    (void)argc;
    (void)argv;
    UNITY_BEGIN();

    RUN_TEST(test_button_ignores_short_bounce_glitches);
    RUN_TEST(test_button_single_click);
    RUN_TEST(test_button_double_click);
    RUN_TEST(test_button_long_press_and_no_trailing_click);
    RUN_TEST(test_button_handles_millis_wraparound);
    RUN_TEST(test_button_held_at_boot_emits_no_spurious_event);

    RUN_TEST(test_swarm_packet_size_and_checksum_validation);
    RUN_TEST(test_mac_format_parse_and_helpers);
    RUN_TEST(test_mood_and_gesture_strings);
    RUN_TEST(test_parse_daemon_commands);
    RUN_TEST(test_format_board_seen_and_button_json);

    RUN_TEST(test_node_role_promotion_and_10s_demotion);
    RUN_TEST(test_node_incoming_packets_and_sleep_wake);
    RUN_TEST(test_node_local_button_gestures);
    RUN_TEST(test_node_packet_builders);
    RUN_TEST(test_micro_message_parse_and_node_overlay);
    RUN_TEST(test_conductor_demote_command_and_state);

    return UNITY_END();
}
