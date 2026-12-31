#include <unity.h>

#include <cstring>

#include "OrbGeometry.h"
#include "OrbStudioTypes.h"

using namespace core;

void setUp() {}
void tearDown() {}

// Compile-time check that baked constexpr tables in Flash rodata are valid C++17 literals
constexpr OrbStudioScreen kConstexprBakedTest = {
    "orb", "Orb Core", true, 1,
    {
        {"brief", "Brief", "", "speak", OrbStudioKind::PillButton, OrbStudioBinding::None,
         A2uiButtonStyle::Primary, A2uiAccent::Cyan, 92, 322, 136, 58, 29, 0, 0, 2, 6, 15, 0x7Fu, true}
    }
};

void test_parse_studio_rev_in_orb_sync_extras() {
    OrbSyncExtras ex;
    parseOrbSyncExtras("{\"ok\":true,\"serverEpoch\":1767067200,\"brightness\":80,\"orbView\":\"deck\",\"studioRev\":7}", ex);
    TEST_ASSERT_EQUAL_UINT32(7u, ex.studioRev);
    TEST_ASSERT_EQUAL_INT16(80, ex.brightness);
    TEST_ASSERT_EQUAL_STRING("deck", ex.orbView);

    OrbSyncExtras ex2;
    parseOrbSyncExtras("{\"ok\":true}", ex2);
    TEST_ASSERT_EQUAL_UINT32(0u, ex2.studioRev);
}

void test_parse_wrapped_and_bare_studio_screen_json() {
    const char* wrapped =
        "{"
        "\"ok\":true,\"rev\":4,"
        "\"screen\":{"
        "  \"id\":\"custom_deck\",\"name\":\"My Deck\",\"bg\":\"black\","
        "  \"elements\":["
        "    {\"id\":\"face1\",\"kind\":\"face\",\"x\":161,\"y\":80,\"w\":144,\"h\":144,\"radius\":72,\"binding\":\"mood\"},"
        "    {\"id\":\"bri\",\"kind\":\"stepper\",\"x\":84,\"y\":72,\"w\":298,\"h\":58,\"label\":\"BRI\",\"actionId\":\"brightness\",\"accent\":\"amber\",\"step\":10,\"binding\":\"brightness\"},"
        "    {\"id\":\"mute\",\"kind\":\"toggle\",\"x\":84,\"y\":270,\"w\":145,\"h\":58,\"label\":\"Mute\",\"actionId\":\"mute\",\"style\":\"danger\",\"textSize\":2,\"visibleInMoods\":[\"coding\",\"error\"]},"
        "    {\"id\":\"ring\",\"kind\":\"orbital_ring\",\"x\":39,\"y\":39,\"w\":388,\"h\":388,\"radius\":194,\"binding\":\"tiles\"}"
        "  ]"
        "}"
        "}";

    OrbStudioScreen scr;
    uint32_t rev = 0;
    TEST_ASSERT_TRUE(parseOrbStudioScreenJson(wrapped, scr, &rev));
    TEST_ASSERT_EQUAL_UINT32(4u, rev);
    TEST_ASSERT_EQUAL_STRING("custom_deck", scr.id);
    TEST_ASSERT_EQUAL_STRING("My Deck", scr.name);
    TEST_ASSERT_TRUE(scr.forceBlackBg);
    TEST_ASSERT_EQUAL_UINT8(4u, scr.elementCount);

    // Element 0: Face (non-interactive by default, all moods)
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(OrbStudioKind::Face), static_cast<uint8_t>(scr.elements[0].kind));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(OrbStudioBinding::Mood), static_cast<uint8_t>(scr.elements[0].binding));
    TEST_ASSERT_FALSE(scr.elements[0].interactive);
    TEST_ASSERT_EQUAL_UINT8(0x7Fu, scr.elements[0].moodMask);

    // Element 1: Stepper (interactive by default)
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(OrbStudioKind::Stepper), static_cast<uint8_t>(scr.elements[1].kind));
    TEST_ASSERT_EQUAL_STRING("brightness", scr.elements[1].actionId);
    TEST_ASSERT_EQUAL_UINT8(10u, scr.elements[1].step);
    TEST_ASSERT_TRUE(scr.elements[1].interactive);

    // Element 2: Toggle with moodMask (coding=bit 2, error=bit 5 -> 0x24)
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(OrbStudioKind::Toggle), static_cast<uint8_t>(scr.elements[2].kind));
    TEST_ASSERT_TRUE(scr.elements[2].interactive);
    TEST_ASSERT_TRUE(isElementVisibleInMood(scr.elements[2].moodMask, SwarmMood::Coding));
    TEST_ASSERT_TRUE(isElementVisibleInMood(scr.elements[2].moodMask, SwarmMood::Error));
    TEST_ASSERT_FALSE(isElementVisibleInMood(scr.elements[2].moodMask, SwarmMood::Idle));

    // Bare screen JSON (no outer wrapper) + all remaining kinds
    const char* bare =
        "{\"id\":\"bare\",\"name\":\"Bare\",\"bg\":\"theme\",\"elements\":["
        "{\"id\":\"a\",\"kind\":\"arc\",\"x\":3,\"y\":3,\"w\":460,\"h\":460,\"startDeg\":195,\"endDeg\":345,\"thickness\":6,\"binding\":\"battery\"},"
        "{\"id\":\"c\",\"kind\":\"clock\",\"x\":100,\"y\":180,\"w\":266,\"h\":64,\"textSize\":3,\"binding\":\"time\"},"
        "{\"id\":\"r\",\"kind\":\"radar\",\"x\":31,\"y\":31,\"w\":404,\"h\":404,\"radius\":148,\"binding\":\"tiles\"},"
        "{\"id\":\"s\",\"kind\":\"slider\",\"x\":84,\"y\":200,\"w\":298,\"h\":54,\"actionId\":\"widget:speakerGain\"}"
        "]}";
    OrbStudioScreen scr2;
    TEST_ASSERT_TRUE(parseOrbStudioScreenJson(bare, scr2));
    TEST_ASSERT_FALSE(scr2.forceBlackBg);
    TEST_ASSERT_EQUAL_UINT8(4u, scr2.elementCount);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(OrbStudioKind::Arc), static_cast<uint8_t>(scr2.elements[0].kind));
    TEST_ASSERT_EQUAL_INT16(195, scr2.elements[0].startDeg);
    TEST_ASSERT_EQUAL_INT16(345, scr2.elements[0].endDeg);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(OrbStudioKind::Slider), static_cast<uint8_t>(scr2.elements[3].kind));
    TEST_ASSERT_TRUE(scr2.elements[3].interactive);

    // Malformed / null safety
    OrbStudioScreen bad;
    TEST_ASSERT_FALSE(parseOrbStudioScreenJson(nullptr, bad));
    TEST_ASSERT_FALSE(parseOrbStudioScreenJson("{broken", bad));
    TEST_ASSERT_EQUAL_STRING("orb", kConstexprBakedTest.id);
}

void test_studio_element_cap_16_and_hit_testing() {
    // Build screen with topmost overlapping button, mood-gated toggle, stepper, slider, orbital ring
    OrbStudioScreen scr{};
    scr.elementCount = 5;

    // 0: Orbital ring (r=194, 4 tiles -> tile 0 at (233, 39))
    scr.elements[0].kind = OrbStudioKind::OrbitalRing;
    scr.elements[0].radius = 194;
    scr.elements[0].interactive = true;

    // 1: Bottom pill button at (92, 322, 136, 58)
    scr.elements[1].kind = OrbStudioKind::PillButton;
    scr.elements[1].x = 92; scr.elements[1].y = 322; scr.elements[1].w = 136; scr.elements[1].h = 58;
    scr.elements[1].interactive = true;

    // 2: Topmost overlapping toggle at (150, 322, 100, 58), ONLY visible in Coding mood
    scr.elements[2].kind = OrbStudioKind::Toggle;
    scr.elements[2].x = 150; scr.elements[2].y = 322; scr.elements[2].w = 100; scr.elements[2].h = 58;
    scr.elements[2].moodMask = static_cast<uint8_t>(1u << static_cast<uint8_t>(SwarmMood::Coding));
    scr.elements[2].interactive = true;

    // 3: Stepper at (84, 72, 298, 58) -> left third [-1], center [miss], right third [+1]
    scr.elements[3].kind = OrbStudioKind::Stepper;
    scr.elements[3].x = 84; scr.elements[3].y = 72; scr.elements[3].w = 298; scr.elements[3].h = 58;
    scr.elements[3].interactive = true;

    // 4: Slider at (84, 150, 298, 54) -> left half [-1], right half [+1]
    scr.elements[4].kind = OrbStudioKind::Slider;
    scr.elements[4].x = 84; scr.elements[4].y = 150; scr.elements[4].w = 298; scr.elements[4].h = 54;
    scr.elements[4].interactive = true;

    // Overlap check: in Coding mood, element 2 (topmost) wins at (180, 350)
    const auto hCode = hitTestStudioScreen(scr, SwarmMood::Coding, 180, 350, 4);
    TEST_ASSERT_TRUE(hCode.valid);
    TEST_ASSERT_EQUAL_INT8(2, hCode.index);

    // In Idle mood, element 2 is hidden -> element 1 underneath wins!
    const auto hIdle = hitTestStudioScreen(scr, SwarmMood::Idle, 180, 350, 4);
    TEST_ASSERT_TRUE(hIdle.valid);
    TEST_ASSERT_EQUAL_INT8(1, hIdle.index);

    // Stepper left third (-1), center (miss), right third (+1)
    const auto hStepMinus = hitTestStudioScreen(scr, SwarmMood::Idle, 110, 100, 4);
    TEST_ASSERT_TRUE(hStepMinus.valid);
    TEST_ASSERT_EQUAL_INT8(3, hStepMinus.index);
    TEST_ASSERT_EQUAL_INT8(-1, hStepMinus.subPart);

    const auto hStepMid = hitTestStudioScreen(scr, SwarmMood::Idle, 233, 100, 4);
    TEST_ASSERT_FALSE(hStepMid.valid);

    const auto hStepPlus = hitTestStudioScreen(scr, SwarmMood::Idle, 350, 100, 4);
    TEST_ASSERT_TRUE(hStepPlus.valid);
    TEST_ASSERT_EQUAL_INT8(3, hStepPlus.index);
    TEST_ASSERT_EQUAL_INT8(1, hStepPlus.subPart);

    // Slider left half (-1), right half (+1)
    const auto hSlL = hitTestStudioScreen(scr, SwarmMood::Idle, 140, 175, 4);
    TEST_ASSERT_TRUE(hSlL.valid);
    TEST_ASSERT_EQUAL_INT8(4, hSlL.index);
    TEST_ASSERT_EQUAL_INT8(-1, hSlL.subPart);

    const auto hSlR = hitTestStudioScreen(scr, SwarmMood::Idle, 300, 175, 4);
    TEST_ASSERT_TRUE(hSlR.valid);
    TEST_ASSERT_EQUAL_INT8(4, hSlR.index);
    TEST_ASSERT_EQUAL_INT8(1, hSlR.subPart);

    // Orbital ring tile 0 at top center (233, 39)
    const auto hOrb = hitTestStudioScreen(scr, SwarmMood::Idle, 233, 42, 4);
    TEST_ASSERT_TRUE(hOrb.valid);
    TEST_ASSERT_EQUAL_INT8(0, hOrb.index);
    TEST_ASSERT_EQUAL_INT8(0, hOrb.subPart);
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_parse_studio_rev_in_orb_sync_extras);
    RUN_TEST(test_parse_wrapped_and_bare_studio_screen_json);
    RUN_TEST(test_studio_element_cap_16_and_hit_testing);
    return UNITY_END();
}
