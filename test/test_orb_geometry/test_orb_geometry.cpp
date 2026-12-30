#include <unity.h>

#include <cmath>
#include <cstring>

#include "OrbGeometry.h"

using namespace core;

void setUp() {}
void tearDown() {}

void test_chord_width_and_orbital_nodes_inside_safe_circle() {
    // At vertical center y=233, chord width = 2 * ORB_SAFE_RADIUS = 430
    TEST_ASSERT_EQUAL_INT16(430, chordWidthAtY(ORB_CENTER, ORB_SAFE_RADIUS));
    // Near top/bottom inside circle should be narrower but positive
    const int16_t topChord = chordWidthAtY(80, ORB_SAFE_RADIUS);
    TEST_ASSERT_TRUE(topChord > 260 && topChord < 340);
    // Outside circle returns 0
    TEST_ASSERT_EQUAL_INT16(0, chordWidthAtY(5, ORB_SAFE_RADIUS));
    TEST_ASSERT_EQUAL_INT16(0, chordWidthAtY(460, ORB_SAFE_RADIUS));

    // Orbital nodes for 1..8 nodes stay strictly within ORB_SAFE_RADIUS
    OrbPoint pts[MAX_A2UI_TILES];
    TEST_ASSERT_EQUAL_UINT32(8u, static_cast<uint32_t>(computeOrbitalNodes(8, 194, -90.0f, pts)));
    // First node at -90 deg (top center)
    TEST_ASSERT_INT16_WITHIN(2, ORB_CENTER, pts[0].x);
    TEST_ASSERT_INT16_WITHIN(2, ORB_CENTER - 194, pts[0].y);
    for (size_t i = 0; i < 8u; ++i) {
        const int32_t dx = pts[i].x - ORB_CENTER;
        const int32_t dy = pts[i].y - ORB_CENTER;
        const double dist = std::sqrt(static_cast<double>(dx * dx + dy * dy));
        TEST_ASSERT_TRUE(dist <= static_cast<double>(ORB_SAFE_RADIUS));
    }
    // Count capped to MAX_A2UI_TILES
    TEST_ASSERT_EQUAL_UINT32(MAX_A2UI_TILES, static_cast<uint32_t>(computeOrbitalNodes(12, 180, 0.0f, pts)));
}

void test_circular_hit_tests_swipes_and_card_buttons() {
    TEST_ASSERT_TRUE(hitTestCircle(233, 233, 233, 233, 30));
    TEST_ASSERT_TRUE(hitTestCircle(263, 233, 233, 233, 30));
    TEST_ASSERT_FALSE(hitTestCircle(264, 233, 233, 233, 30));

    // Swipe classification (64 px default threshold + 1.3x axis dominance)
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(OrbSwipeDir::Tap),
                            static_cast<uint8_t>(classifyOrbSwipe(200, 200, 215, 210)));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(OrbSwipeDir::Tap),
                            static_cast<uint8_t>(classifyOrbSwipe(200, 233, 250, 233))); // 50px wobble -> Tap
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(OrbSwipeDir::Tap),
                            static_cast<uint8_t>(classifyOrbSwipe(200, 200, 270, 265))); // diagonal -> Tap
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(OrbSwipeDir::Left),
                            static_cast<uint8_t>(classifyOrbSwipe(300, 233, 210, 240)));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(OrbSwipeDir::Right),
                            static_cast<uint8_t>(classifyOrbSwipe(150, 233, 240, 225)));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(OrbSwipeDir::Up),
                            static_cast<uint8_t>(classifyOrbSwipe(233, 310, 240, 210)));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(OrbSwipeDir::Down),
                            static_cast<uint8_t>(classifyOrbSwipe(233, 150, 225, 260)));

    // Card button rects stay inside the circular safe boundary and hit-test cleanly
    TouchRect rects[MAX_A2UI_BUTTONS];
    TEST_ASSERT_EQUAL_UINT32(2u, static_cast<uint32_t>(computeOrbCardButtonRects(2, 326, 60, rects)));
    TEST_ASSERT_EQUAL_INT16(58, rects[0].h);
    TEST_ASSERT_EQUAL_INT(0, hitTestOrbButtons(rects[0].x + 10, rects[0].y + 10, rects, 2));
    TEST_ASSERT_EQUAL_INT(1, hitTestOrbButtons(rects[1].x + 10, rects[1].y + 10, rects, 2));
    TEST_ASSERT_EQUAL_INT(-1, hitTestOrbButtons(10, 10, rects, 2));

    // 4-button 2x2 chord layout (~50 px tall) stays inside circle
    TEST_ASSERT_EQUAL_UINT32(4u, static_cast<uint32_t>(computeOrbCardButtonRects(4, 286, 108, rects)));
    TEST_ASSERT_EQUAL_INT16(50, rects[0].h);
    for (size_t i = 0; i < 4u; ++i) {
        const int16_t midY = static_cast<int16_t>(rects[i].y + rects[i].h / 2);
        const int16_t halfChord = static_cast<int16_t>(chordWidthAtY(midY, ORB_SAFE_RADIUS) / 2);
        TEST_ASSERT_TRUE(rects[i].x >= ORB_CENTER - halfChord - 2);
        TEST_ASSERT_TRUE(rects[i].x + rects[i].w <= ORB_CENTER + halfChord + 2);
    }

    // View helpers
    TEST_ASSERT_EQUAL_STRING("orb", orbViewName(0));
    TEST_ASSERT_EQUAL_STRING("deck", orbViewName(4));
    TEST_ASSERT_EQUAL_INT(2, orbViewIndex("card"));
    TEST_ASSERT_EQUAL_INT(-1, orbViewIndex("unknown"));
}

void test_parse_orb_sync_extras() {
    const char* json =
        "{\"ok\":true,\"rev\":9,\"serverEpoch\":1767067200,\"brightness\":72,\"orbView\":\"swarm\"}";
    OrbSyncExtras ex;
    parseOrbSyncExtras(json, ex);
    TEST_ASSERT_EQUAL_UINT32(1767067200u, ex.serverEpoch);
    TEST_ASSERT_EQUAL_INT16(72, ex.brightness);
    TEST_ASSERT_EQUAL_STRING("swarm", ex.orbView);

    // Clamping brightness & handling missing keys cleanly
    OrbSyncExtras ex2;
    parseOrbSyncExtras("{\"ok\":true,\"brightness\":150}", ex2);
    TEST_ASSERT_EQUAL_UINT32(0u, ex2.serverEpoch);
    TEST_ASSERT_EQUAL_INT16(100, ex2.brightness);
    TEST_ASSERT_EQUAL_STRING("", ex2.orbView);

    // Null / malformed input safe
    OrbSyncExtras ex3;
    parseOrbSyncExtras(nullptr, ex3);
    TEST_ASSERT_EQUAL_UINT32(0u, ex3.serverEpoch);
    TEST_ASSERT_EQUAL_INT16(-1, ex3.brightness);
}

void test_orb_power_state_machine_usb_battery_wake_and_low_batt() {
    OrbPowerState pwr;
    pwr.init(1000);
    pwr.setUserBrightness(85);
    TEST_ASSERT_EQUAL_STRING("ACTIVE", orbPowerModeName(OrbPowerMode::Active));
    TEST_ASSERT_EQUAL_STRING("WATCH", orbPowerModeName(OrbPowerMode::DimWatch));
    TEST_ASSERT_EQUAL_STRING("SLEEP", orbPowerModeName(OrbPowerMode::ScreenOff));

    // USB power stays Active indefinitely with 1500ms poll & no modem sleep
    auto sUsb = pwr.evaluate(500000, /*usbPresent=*/true, /*battPct=*/90, /*alertActive=*/false);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(OrbPowerMode::Active), static_cast<uint8_t>(sUsb.mode));
    TEST_ASSERT_EQUAL_UINT8(85u, sUsb.targetBrightness);
    TEST_ASSERT_EQUAL_UINT32(1500u, sUsb.pollIntervalMs);
    TEST_ASSERT_FALSE(sUsb.wifiModemSleep);
    TEST_ASSERT_TRUE(sUsb.displayOn);

    // Battery 0..25s -> Active (2000ms poll)
    pwr.noteActivity(10000);
    auto sBatActive = pwr.evaluate(25000, false, 80, false);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(OrbPowerMode::Active), static_cast<uint8_t>(sBatActive.mode));
    TEST_ASSERT_EQUAL_UINT32(2000u, sBatActive.pollIntervalMs);
    TEST_ASSERT_FALSE(sBatActive.wifiModemSleep);

    // Battery 25..180s -> DimWatch (18% brightness, 4000ms poll)
    auto sDim = pwr.evaluate(40000, false, 80, false);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(OrbPowerMode::DimWatch), static_cast<uint8_t>(sDim.mode));
    TEST_ASSERT_EQUAL_UINT8(18u, sDim.targetBrightness);
    TEST_ASSERT_EQUAL_UINT32(4000u, sDim.pollIntervalMs);
    TEST_ASSERT_TRUE(sDim.displayOn);
    TEST_ASSERT_FALSE(sDim.wifiModemSleep);

    // Battery >180s -> ScreenOff (0% brightness, 8000ms poll, modem sleep ON)
    auto sOff = pwr.evaluate(200000, false, 80, false);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(OrbPowerMode::ScreenOff), static_cast<uint8_t>(sOff.mode));
    TEST_ASSERT_EQUAL_UINT8(0u, sOff.targetBrightness);
    TEST_ASSERT_EQUAL_UINT32(8000u, sOff.pollIntervalMs);
    TEST_ASSERT_FALSE(sOff.displayOn);
    TEST_ASSERT_TRUE(sOff.wifiModemSleep);

    // Incoming alert immediately wakes from ScreenOff -> Active
    auto sAlert = pwr.evaluate(205000, false, 80, /*alertActive=*/true);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(OrbPowerMode::Active), static_cast<uint8_t>(sAlert.mode));
    TEST_ASSERT_TRUE(sAlert.displayOn);
    TEST_ASSERT_FALSE(sAlert.wifiModemSleep);

    // Low-battery guard (<= 10% on battery) caps active brightness at 40% & skips non-critical chimes
    pwr.noteActivity(210000);
    auto sLow = pwr.evaluate(212000, false, 8, false);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(OrbPowerMode::Active), static_cast<uint8_t>(sLow.mode));
    TEST_ASSERT_TRUE(sLow.lowBatteryGuard);
    TEST_ASSERT_TRUE(sLow.skipNonCriticalChime);
    TEST_ASSERT_EQUAL_UINT8(40u, sLow.targetBrightness);
}

void test_mirror_orb_coord_clamping_and_inversion() {
    TEST_ASSERT_EQUAL_INT16(465, mirrorOrbCoord(0));
    TEST_ASSERT_EQUAL_INT16(0, mirrorOrbCoord(465));
    TEST_ASSERT_EQUAL_INT16(360, mirrorOrbCoord(105));
    TEST_ASSERT_EQUAL_INT16(233, mirrorOrbCoord(232));
    // Out-of-bounds clamped before mirroring
    TEST_ASSERT_EQUAL_INT16(465, mirrorOrbCoord(-20));
    TEST_ASSERT_EQUAL_INT16(0, mirrorOrbCoord(999));
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_chord_width_and_orbital_nodes_inside_safe_circle);
    RUN_TEST(test_circular_hit_tests_swipes_and_card_buttons);
    RUN_TEST(test_parse_orb_sync_extras);
    RUN_TEST(test_orb_power_state_machine_usb_battery_wake_and_low_batt);
    RUN_TEST(test_mirror_orb_coord_clamping_and_inversion);
    return UNITY_END();
}
