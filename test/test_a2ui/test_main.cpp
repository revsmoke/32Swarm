#include <unity.h>

#include <cstring>

#include "A2uiMicro.h"

using namespace core;

void setUp() {}
void tearDown() {}

void test_parse_full_a2ui_face_sync_json() {
    const char* json =
        "{"
        "\"ok\":true,\"rev\":14,\"surfaceId\":\"swarm_face\",\"layout\":\"face\","
        "\"title\":\"32SWARM COMMANDER\",\"badge\":\"6 ONLINE\","
        "\"mood\":\"coding\",\"accent\":\"emerald\","
        "\"headline\":\"CC:Aloysius Coding\",\"subtext\":\"Editing src/auth.ts\","
        "\"body\":\"4 faces active, 0 alerts. Tap Overview.\","
        "\"progress\":-1,"
        "\"tiles\":["
        "  {\"slot\":1,\"label\":\"AGY:32Sw\",\"mood\":\"thinking\"},"
        "  {\"slot\":2,\"label\":\"CC:Auth\",\"mood\":\"coding\"}"
        "],"
        "\"buttons\":["
        "  {\"id\":\"overview\",\"label\":\"Overview\",\"style\":\"secondary\"},"
        "  {\"id\":\"speak\",\"label\":\"Brief Me\",\"style\":\"primary\"},"
        "  {\"id\":\"mute\",\"label\":\"Mute\",\"style\":\"ghost\"}"
        "],"
        "\"chimeId\":5,\"chime\":\"done\","
        "\"audioId\":3,\"audioLen\":24000,\"muted\":false"
        "}";

    A2uiSurfaceState st;
    TEST_ASSERT_TRUE(parseA2uiSyncJson(json, st));
    TEST_ASSERT_TRUE(st.ok);
    TEST_ASSERT_EQUAL_UINT32(14u, st.rev);
    TEST_ASSERT_EQUAL_STRING("swarm_face", st.surfaceId);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiLayout::Face), static_cast<uint8_t>(st.layout));
    TEST_ASSERT_EQUAL_STRING("32SWARM COMMANDER", st.title);
    TEST_ASSERT_EQUAL_STRING("6 ONLINE", st.badge);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(SwarmMood::Coding), static_cast<uint8_t>(st.mood));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiAccent::Emerald), static_cast<uint8_t>(st.accent));
    TEST_ASSERT_EQUAL_STRING("CC:Aloysius Coding", st.headline);
    TEST_ASSERT_EQUAL_STRING("Editing src/auth.ts", st.subtext);
    TEST_ASSERT_EQUAL_STRING("4 faces active, 0 alerts. Tap Overview.", st.body);
    TEST_ASSERT_EQUAL_INT16(-1, st.progress);

    TEST_ASSERT_EQUAL_UINT8(2u, st.tileCount);
    TEST_ASSERT_EQUAL_UINT8(1u, st.tiles[0].slot);
    TEST_ASSERT_EQUAL_STRING("AGY:32Sw", st.tiles[0].label);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(SwarmMood::Thinking), static_cast<uint8_t>(st.tiles[0].mood));
    TEST_ASSERT_EQUAL_UINT8(2u, st.tiles[1].slot);
    TEST_ASSERT_EQUAL_STRING("CC:Auth", st.tiles[1].label);

    TEST_ASSERT_EQUAL_UINT8(3u, st.buttonCount);
    TEST_ASSERT_EQUAL_STRING("overview", st.buttons[0].id);
    TEST_ASSERT_EQUAL_STRING("Overview", st.buttons[0].label);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiButtonStyle::Secondary), static_cast<uint8_t>(st.buttons[0].style));
    TEST_ASSERT_EQUAL_STRING("speak", st.buttons[1].id);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiButtonStyle::Primary), static_cast<uint8_t>(st.buttons[1].style));
    TEST_ASSERT_EQUAL_STRING("mute", st.buttons[2].id);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiButtonStyle::Ghost), static_cast<uint8_t>(st.buttons[2].style));

    TEST_ASSERT_EQUAL_UINT32(5u, st.chimeId);
    TEST_ASSERT_EQUAL_STRING("done", st.chime);
    TEST_ASSERT_EQUAL_UINT32(3u, st.audioId);
    TEST_ASSERT_EQUAL_UINT32(24000u, st.audioLen);
    TEST_ASSERT_FALSE(st.muted);
}

void test_parse_card_overview_clamping_escapes_and_malformed() {
    const char* cardJson =
        "{\"ok\":true,\"rev\":21,\"surfaceId\":\"swarm_question\",\"layout\":\"card\","
        "\"accent\":\"amber\",\"mood\":\"needs_input\",\"headline\":\"Deploy \\\"v2.5\\\"?\","
        "\"body\":\"Tests 100% green\\\\ready\",\"progress\":75,\"muted\":true,"
        "\"buttons\":["
        "{\"id\":\"opt:0\",\"label\":\"Yes\",\"style\":\"success\"},"
        "{\"id\":\"opt:1\",\"label\":\"No\",\"style\":\"danger\"},"
        "{\"id\":\"opt:2\",\"label\":\"Skip\",\"style\":\"secondary\"},"
        "{\"id\":\"opt:3\",\"label\":\"Stop\",\"style\":\"ghost\"},"
        "{\"id\":\"opt:4\",\"label\":\"Overflow\",\"style\":\"primary\"}"
        "]}";

    A2uiSurfaceState st;
    TEST_ASSERT_TRUE(parseA2uiSyncJson(cardJson, st));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiLayout::Card), static_cast<uint8_t>(st.layout));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiAccent::Amber), static_cast<uint8_t>(st.accent));
    TEST_ASSERT_EQUAL_STRING("Deploy \"v2.5\"?", st.headline);
    TEST_ASSERT_EQUAL_STRING("Tests 100% green\\ready", st.body);
    TEST_ASSERT_EQUAL_INT16(75, st.progress);
    TEST_ASSERT_TRUE(st.muted);
    // Clamped cleanly to MAX_A2UI_BUTTONS (4)
    TEST_ASSERT_EQUAL_UINT8(4u, st.buttonCount);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiButtonStyle::Success), static_cast<uint8_t>(st.buttons[0].style));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiButtonStyle::Danger), static_cast<uint8_t>(st.buttons[1].style));

    TEST_ASSERT_TRUE(parseA2uiSyncJson("{\"ok\":true,\"layout\":\"overview\",\"accent\":\"rose\"}", st));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiLayout::Overview), static_cast<uint8_t>(st.layout));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiAccent::Rose), static_cast<uint8_t>(st.accent));

    // Malformed / null / truncated inputs must fail safely without crashing
    TEST_ASSERT_FALSE(parseA2uiSyncJson(nullptr, st));
    TEST_ASSERT_FALSE(st.ok);
    TEST_ASSERT_FALSE(parseA2uiSyncJson("", st));
    TEST_ASSERT_FALSE(parseA2uiSyncJson("{bad", st));
    TEST_ASSERT_FALSE(parseA2uiSyncJson("{\"ok\":true,\"buttons\":[{\"id\":\"x\"", st));
}

void test_button_rects_and_hit_testing() {
    TouchRect rects[MAX_A2UI_BUTTONS];

    // 0 buttons -> 0 rects
    TEST_ASSERT_EQUAL_UINT32(0u, static_cast<uint32_t>(computeA2uiButtonRects(0, 184, 50, rects)));

    // 1 button -> single wide tactile bar inside 320x240
    TEST_ASSERT_EQUAL_UINT32(1u, static_cast<uint32_t>(computeA2uiButtonRects(1, 184, 50, rects)));
    TEST_ASSERT_TRUE(rects[0].x >= 0 && rects[0].x + rects[0].w <= CYD_SCREEN_W);
    TEST_ASSERT_TRUE(rects[0].w >= 260);
    TEST_ASSERT_EQUAL_INT(0, hitTestA2uiButtons(160, 205, rects, 1));
    TEST_ASSERT_EQUAL_INT(-1, hitTestA2uiButtons(160, 100, rects, 1));

    // 2 buttons -> side-by-side, non-overlapping
    TEST_ASSERT_EQUAL_UINT32(2u, static_cast<uint32_t>(computeA2uiButtonRects(2, 184, 50, rects)));
    TEST_ASSERT_TRUE(rects[0].x + rects[0].w < rects[1].x);
    TEST_ASSERT_TRUE(rects[1].x + rects[1].w <= CYD_SCREEN_W);
    TEST_ASSERT_EQUAL_INT(0, hitTestA2uiButtons(rects[0].x + 10, rects[0].y + 10, rects, 2));
    TEST_ASSERT_EQUAL_INT(1, hitTestA2uiButtons(rects[1].x + 10, rects[1].y + 10, rects, 2));

    // 3 buttons -> 3 across, non-overlapping
    TEST_ASSERT_EQUAL_UINT32(3u, static_cast<uint32_t>(computeA2uiButtonRects(3, 184, 50, rects)));
    TEST_ASSERT_TRUE(rects[0].x + rects[0].w < rects[1].x);
    TEST_ASSERT_TRUE(rects[1].x + rects[1].w < rects[2].x);
    TEST_ASSERT_TRUE(rects[2].x + rects[2].w <= CYD_SCREEN_W);
    TEST_ASSERT_EQUAL_INT(2, hitTestA2uiButtons(rects[2].x + 5, rects[2].y + 5, rects, 3));

    // 4 buttons -> crisp 2x2 grid, non-overlapping inside areaY..areaY+areaH
    TEST_ASSERT_EQUAL_UINT32(4u, static_cast<uint32_t>(computeA2uiButtonRects(4, 152, 82, rects)));
    TEST_ASSERT_TRUE(rects[0].x + rects[0].w < rects[1].x);
    TEST_ASSERT_TRUE(rects[0].y + rects[0].h < rects[2].y);
    TEST_ASSERT_TRUE(rects[3].x + rects[3].w <= CYD_SCREEN_W);
    TEST_ASSERT_TRUE(rects[3].y + rects[3].h <= 152 + 82);
    TEST_ASSERT_EQUAL_INT(3, hitTestA2uiButtons(rects[3].x + 10, rects[3].y + 10, rects, 4));
}

void test_format_cyd_action_json() {
    const uint8_t mac[6] = {0xB8, 0xBB, 0x11, 0x83, 0xF4, 0xEC};
    char buf[224];
    formatCydActionJson(buf, sizeof(buf), mac, "swarm_question", "opt:0", "Yes");
    TEST_ASSERT_EQUAL_STRING(
        "{\"mac\":\"B8:BB:11:83:F4:EC\",\"surfaceId\":\"swarm_question\",\"actionId\":\"opt:0\",\"payload\":\"Yes\"}",
        buf);
}

void test_cyd_visible_change_diff_ignores_beacons() {
    CydEspNowSnapshot a;
    a.mood = SwarmMood::Coding;
    copyCString("CC:Auth", a.label, sizeof(a.label));
    copyCString("Edit auth.ts", a.subtext, sizeof(a.subtext));
    a.hasTraffic = true;

    CydEspNowSnapshot b = a;
    // Routine beacon / RSSI jitter leaves all visible fields identical -> NO redraw!
    TEST_ASSERT_FALSE(hasCydVisibleChange(a, b));

    // Mood change -> redraw
    b.mood = SwarmMood::Done;
    TEST_ASSERT_TRUE(hasCydVisibleChange(a, b));

    // Label change -> redraw
    b = a;
    copyCString("AGY:32Sw", b.label, sizeof(b.label));
    TEST_ASSERT_TRUE(hasCydVisibleChange(a, b));

    // Identify transition -> redraw
    b = a;
    b.identifyActive = true;
    TEST_ASSERT_TRUE(hasCydVisibleChange(a, b));

    // Micro-message & question countdown transitions -> redraw
    b = a;
    b.msgActive = true;
    TEST_ASSERT_TRUE(hasCydVisibleChange(a, b));

    b = a;
    b.questionActive = true;
    b.questionRemSec = 59;
    TEST_ASSERT_TRUE(hasCydVisibleChange(a, b));
}

void test_cyd_redraw_kind_and_identify_surface() {
    // Same rev/layout/badge + only flash changed -> ButtonsOnly (ZERO fillScreen!)
    TEST_ASSERT_EQUAL_UINT8(
        static_cast<uint8_t>(CydRedrawKind::ButtonsOnly),
        static_cast<uint8_t>(computeCydRedrawKind(
            false, 10, 10, A2uiLayout::Face, A2uiLayout::Face,
            "ESP-NOW CH1", "ESP-NOW CH1", 1, -1, false)));

    // Same everything + animDue -> FaceOnly
    TEST_ASSERT_EQUAL_UINT8(
        static_cast<uint8_t>(CydRedrawKind::FaceOnly),
        static_cast<uint8_t>(computeCydRedrawKind(
            false, 10, 10, A2uiLayout::Face, A2uiLayout::Face,
            "ESP-NOW CH1", "ESP-NOW CH1", -1, -1, true)));

    // Rev changed on SAME layout & SAME button grid -> InPlace (ZERO fillScreen!)
    TEST_ASSERT_EQUAL_UINT8(
        static_cast<uint8_t>(CydRedrawKind::InPlace),
        static_cast<uint8_t>(computeCydRedrawKind(
            false, 11, 10, A2uiLayout::Face, A2uiLayout::Face,
            "ESP-NOW CH1", "ESP-NOW CH1", -1, -1, false, 3, 3)));

    // Badge changed on SAME layout -> InPlace
    TEST_ASSERT_EQUAL_UINT8(
        static_cast<uint8_t>(CydRedrawKind::InPlace),
        static_cast<uint8_t>(computeCydRedrawKind(
            false, 10, 10, A2uiLayout::Face, A2uiLayout::Face,
            "WIFI LIVE", "ESP-NOW CH1", -1, -1, false, 3, 2)));

    // Initial render (lastRev == 0xFFFFFFFFu) -> Full
    TEST_ASSERT_EQUAL_UINT8(
        static_cast<uint8_t>(CydRedrawKind::Full),
        static_cast<uint8_t>(computeCydRedrawKind(
            false, 1, 0xFFFFFFFFu, A2uiLayout::Face, A2uiLayout::Face,
            "WIFI LIVE", "WIFI LIVE", -1, -1, false, 3, 3)));

    // Layout changed -> Full
    TEST_ASSERT_EQUAL_UINT8(
        static_cast<uint8_t>(CydRedrawKind::Full),
        static_cast<uint8_t>(computeCydRedrawKind(
            false, 11, 10, A2uiLayout::Overview, A2uiLayout::Face,
            "WIFI LIVE", "WIFI LIVE", -1, -1, false, 3, 3)));

    // 4-button 2x2 grid geometry changed -> Full
    TEST_ASSERT_EQUAL_UINT8(
        static_cast<uint8_t>(CydRedrawKind::Full),
        static_cast<uint8_t>(computeCydRedrawKind(
            false, 11, 10, A2uiLayout::Card, A2uiLayout::Card,
            "WIFI LIVE", "WIFI LIVE", -1, -1, false, 4, 2)));

    // forceFull -> Full
    TEST_ASSERT_EQUAL_UINT8(
        static_cast<uint8_t>(CydRedrawKind::Full),
        static_cast<uint8_t>(computeCydRedrawKind(
            true, 10, 10, A2uiLayout::Face, A2uiLayout::Face,
            "WIFI LIVE", "WIFI LIVE", -1, -1, false, 3, 3)));

    // Idle -> None
    TEST_ASSERT_EQUAL_UINT8(
        static_cast<uint8_t>(CydRedrawKind::None),
        static_cast<uint8_t>(computeCydRedrawKind(
            false, 10, 10, A2uiLayout::Face, A2uiLayout::Face,
            "ESP-NOW CH1", "ESP-NOW CH1", -1, -1, false)));

    // Identify surface detection
    A2uiSurfaceState st;
    TEST_ASSERT_FALSE(isIdentifySurface(st));
    copyCString("swarm_identify", st.surfaceId, sizeof(st.surfaceId));
    TEST_ASSERT_TRUE(isIdentifySurface(st));
}

void test_cyd_persisted_snapshot_detects_expiry_countdown_and_mute() {
    CydEspNowSnapshot lastSnap;
    lastSnap.mood = SwarmMood::Coding;
    copyCString("CC:Auth", lastSnap.label, sizeof(lastSnap.label));
    copyCString("Run tests", lastSnap.subtext, sizeof(lastSnap.subtext));
    lastSnap.msgActive = true;
    copyCString("Deploy", lastSnap.msgTitle, sizeof(lastSnap.msgTitle));
    copyCString("v2.5 live!", lastSnap.msgText, sizeof(lastSnap.msgText));
    lastSnap.hasTraffic = true;

    // Micro-message expires naturally between ticks (msgActive: true -> false)
    CydEspNowSnapshot after = lastSnap;
    after.msgActive = false;
    after.msgTitle[0] = '\0';
    after.msgText[0] = '\0';
    TEST_ASSERT_TRUE(hasCydVisibleChange(lastSnap, after));

    // Question countdown tick (60 -> 59) detected
    lastSnap = after;
    lastSnap.questionActive = true;
    lastSnap.questionRemSec = 60;
    after = lastSnap;
    after.questionRemSec = 59;
    TEST_ASSERT_TRUE(hasCydVisibleChange(lastSnap, after));

    // Mute toggle detected
    lastSnap = after;
    after = lastSnap;
    after.muted = true;
    TEST_ASSERT_TRUE(hasCydVisibleChange(lastSnap, after));

    // Identical persisted snapshot across beacon tick -> no redraw
    lastSnap = after;
    TEST_ASSERT_FALSE(hasCydVisibleChange(lastSnap, after));
}

void test_format_cyd_wifi_diag_all_states_and_diff() {
    char buf[80];

    formatCydWifiDiag(false, false, false, 0, 0, buf, sizeof(buf));
    TEST_ASSERT_EQUAL_STRING("Provision Wi-Fi + URL in HUD for A2UI + TTS.", buf);

    formatCydWifiDiag(true, false, false, 0, 0, buf, sizeof(buf));
    TEST_ASSERT_EQUAL_STRING("Wi-Fi saved, but Companion URL is blank in HUD!", buf);

    formatCydWifiDiag(false, true, false, 0, 0, buf, sizeof(buf));
    TEST_ASSERT_EQUAL_STRING("URL saved, but Wi-Fi SSID is blank in HUD!", buf);

    formatCydWifiDiag(true, true, false, 0, 1, buf, sizeof(buf));
    TEST_ASSERT_EQUAL_STRING("Wi-Fi SSID not found (needs 2.4GHz). Retrying...", buf);

    formatCydWifiDiag(true, true, false, 0, 2, buf, sizeof(buf));
    TEST_ASSERT_EQUAL_STRING("Wi-Fi auth failed (check password). Retrying...", buf);

    formatCydWifiDiag(true, true, false, 0, 3, buf, sizeof(buf));
    TEST_ASSERT_EQUAL_STRING("Wi-Fi timed out. Retrying...", buf);

    formatCydWifiDiag(true, true, false, 0, 0, buf, sizeof(buf));
    TEST_ASSERT_EQUAL_STRING("Connecting Wi-Fi... ESP-NOW Ch 1 active.", buf);

    formatCydWifiDiag(true, true, true, 200, 0, buf, sizeof(buf));
    TEST_ASSERT_EQUAL_STRING("Wi-Fi live!", buf);

    formatCydWifiDiag(true, true, true, 401, 0, buf, sizeof(buf));
    TEST_ASSERT_EQUAL_STRING("Wi-Fi OK. Auth 401: re-push USB config.", buf);

    formatCydWifiDiag(true, true, true, 404, 0, buf, sizeof(buf));
    TEST_ASSERT_EQUAL_STRING("Wi-Fi OK. HTTP 404: check URL / Funnel.", buf);

    formatCydWifiDiag(true, true, true, -1, 0, buf, sizeof(buf));
    TEST_ASSERT_EQUAL_STRING("Wi-Fi OK. Mac unreachable: check --lan / Funnel.", buf);

    formatCydWifiDiag(true, true, true, 502, 0, buf, sizeof(buf));
    TEST_ASSERT_EQUAL_STRING("Wi-Fi OK. HTTP 502 (retrying...)", buf);

    // Changing wifiDiag triggers a visible update; unchanged wifiDiag does not
    CydEspNowSnapshot a;
    copyCString("Provision Wi-Fi + URL in HUD for A2UI + TTS.", a.wifiDiag, sizeof(a.wifiDiag));
    CydEspNowSnapshot b = a;
    TEST_ASSERT_FALSE(hasCydVisibleChange(a, b));
    copyCString("Wi-Fi saved, but Companion URL is blank in HUD!", b.wifiDiag, sizeof(b.wifiDiag));
    TEST_ASSERT_TRUE(hasCydVisibleChange(a, b));
}

void test_parse_button_disabled_and_calibrate_seq() {
    const char* json =
        "{\"ok\":true,\"rev\":30,\"calibrateSeq\":3,"
        "\"buttons\":["
        "{\"id\":\"overview\",\"label\":\"Overview\",\"style\":\"secondary\",\"disabled\":true},"
        "{\"id\":\"speak\",\"label\":\"Brief Me\",\"style\":\"primary\"}"
        "]}";

    A2uiSurfaceState st;
    TEST_ASSERT_TRUE(parseA2uiSyncJson(json, st));
    TEST_ASSERT_EQUAL_UINT32(3u, st.calibrateSeq);
    TEST_ASSERT_EQUAL_UINT8(2u, st.buttonCount);
    TEST_ASSERT_TRUE(st.buttons[0].disabled);
    TEST_ASSERT_FALSE(st.buttons[1].disabled);

    // Defaults when omitted
    A2uiSurfaceState defSt;
    TEST_ASSERT_TRUE(parseA2uiSyncJson("{\"ok\":true,\"rev\":31}", defSt));
    TEST_ASSERT_EQUAL_UINT32(0u, defSt.calibrateSeq);
}

void test_scale_pcm_sample() {
    // Mid-rail DC zero (128) is always preserved
    TEST_ASSERT_EQUAL_UINT8(128u, scalePcmSample(128u, 55u));
    TEST_ASSERT_EQUAL_UINT8(128u, scalePcmSample(128u, 0u));
    TEST_ASSERT_EQUAL_UINT8(128u, scalePcmSample(128u, 100u));

    // 55% voltage gain -> 128 + (127 * 55) / 100 = 197, 128 + (-128 * 55) / 100 = 58
    TEST_ASSERT_EQUAL_UINT8(197u, scalePcmSample(255u, 55u));
    TEST_ASSERT_EQUAL_UINT8(58u, scalePcmSample(0u, 55u));

    // gainPct == 0 -> pure mid-rail silence (128)
    TEST_ASSERT_EQUAL_UINT8(128u, scalePcmSample(255u, 0u));
    TEST_ASSERT_EQUAL_UINT8(128u, scalePcmSample(0u, 0u));

    // gainPct >= 100 -> clamped safely to [0, 255]
    TEST_ASSERT_EQUAL_UINT8(255u, scalePcmSample(255u, 100u));
    TEST_ASSERT_EQUAL_UINT8(0u, scalePcmSample(0u, 100u));
    TEST_ASSERT_EQUAL_UINT8(255u, scalePcmSample(255u, 150u));
    TEST_ASSERT_EQUAL_UINT8(0u, scalePcmSample(0u, 150u));
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_parse_full_a2ui_face_sync_json);
    RUN_TEST(test_parse_card_overview_clamping_escapes_and_malformed);
    RUN_TEST(test_button_rects_and_hit_testing);
    RUN_TEST(test_format_cyd_action_json);
    RUN_TEST(test_cyd_visible_change_diff_ignores_beacons);
    RUN_TEST(test_cyd_redraw_kind_and_identify_surface);
    RUN_TEST(test_cyd_persisted_snapshot_detects_expiry_countdown_and_mute);
    RUN_TEST(test_format_cyd_wifi_diag_all_states_and_diff);
    RUN_TEST(test_parse_button_disabled_and_calibrate_seq);
    RUN_TEST(test_scale_pcm_sample);
    return UNITY_END();
}
