#include <unity.h>

#include <cstring>

#include "A2uiMicro.h"
#include "A2uiTelemetry.h"
#include "A2uiWidgets.h"

using namespace core;

void setUp() {}
void tearDown() {}

void test_parse_a2ui_feed_widgets_metrics_and_speaker_gain() {
    const char* json =
        "{"
        "\"ok\":true,\"rev\":40,\"surfaceId\":\"swarm_widgets\",\"layout\":\"widgets\","
        "\"activeTab\":\"widgets\",\"speakerGain\":65,"
        "\"metrics\":["
        "  {\"label\":\"FACES\",\"value\":\"6/6\",\"accent\":\"emerald\"},"
        "  {\"label\":\"ALERTS\",\"value\":\"0\",\"accent\":\"cyan\"},"
        "  {\"label\":\"LORA\",\"value\":\"-48dB\",\"accent\":\"amber\"}"
        "],"
        "\"widgets\":["
        "  {\"id\":\"voice\",\"kind\":\"toggle\",\"label\":\"Voice TTS\",\"value\":1,\"accent\":\"emerald\"},"
        "  {\"id\":\"chimes\",\"kind\":\"check\",\"label\":\"Chimes\",\"value\":1,\"disabled\":false,\"accent\":\"cyan\"},"
        "  {\"id\":\"gain\",\"kind\":\"slider\",\"label\":\"Speaker\",\"value\":65,\"disabled\":true,\"accent\":\"amber\"}"
        "],"
        "\"feedItems\":["
        "  {\"tag\":\"CC:\",\"text\":\"Edited src/auth.ts\",\"accent\":\"emerald\"},"
        "  {\"tag\":\"Q&A\",\"text\":\"Deploy approved\",\"accent\":\"lime\"}"
        "]"
        "}";

    A2uiSurfaceState st;
    TEST_ASSERT_TRUE(parseA2uiSyncJson(json, st));
    TEST_ASSERT_TRUE(st.ok);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiLayout::Widgets), static_cast<uint8_t>(st.layout));
    TEST_ASSERT_EQUAL_STRING("widgets", st.activeTab);
    TEST_ASSERT_EQUAL_UINT8(65u, st.speakerGain);

    TEST_ASSERT_EQUAL_UINT8(3u, st.metricCount);
    TEST_ASSERT_EQUAL_STRING("FACES", st.metrics[0].label);
    TEST_ASSERT_EQUAL_STRING("6/6", st.metrics[0].value);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiAccent::Emerald), static_cast<uint8_t>(st.metrics[0].accent));
    TEST_ASSERT_EQUAL_STRING("LORA", st.metrics[2].label);

    TEST_ASSERT_EQUAL_UINT8(3u, st.widgetCount);
    TEST_ASSERT_EQUAL_STRING("voice", st.widgets[0].id);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiWidgetKind::Toggle), static_cast<uint8_t>(st.widgets[0].kind));
    TEST_ASSERT_EQUAL_UINT8(1u, st.widgets[0].value);
    TEST_ASSERT_FALSE(st.widgets[0].disabled);

    TEST_ASSERT_EQUAL_STRING("chimes", st.widgets[1].id);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiWidgetKind::Check), static_cast<uint8_t>(st.widgets[1].kind));

    TEST_ASSERT_EQUAL_STRING("gain", st.widgets[2].id);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiWidgetKind::Slider), static_cast<uint8_t>(st.widgets[2].kind));
    TEST_ASSERT_EQUAL_UINT8(65u, st.widgets[2].value);
    TEST_ASSERT_TRUE(st.widgets[2].disabled);

    TEST_ASSERT_EQUAL_UINT8(2u, st.feedCount);
    TEST_ASSERT_EQUAL_STRING("CC:", st.feedItems[0].tag);
    TEST_ASSERT_EQUAL_STRING("Edited src/auth.ts", st.feedItems[0].text);
    TEST_ASSERT_EQUAL_STRING("Q&A", st.feedItems[1].tag);

    // Feed layout parsing
    A2uiSurfaceState feedSt;
    TEST_ASSERT_TRUE(parseA2uiSyncJson("{\"ok\":true,\"layout\":\"feed\",\"activeTab\":\"feed\"}", feedSt));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiLayout::Feed), static_cast<uint8_t>(feedSt.layout));
    TEST_ASSERT_EQUAL_STRING("feed", feedSt.activeTab);
    TEST_ASSERT_EQUAL_UINT8(55u, feedSt.speakerGain); // default
}

void test_tab_tile_widget_geometry_and_slider_snapping() {
    // 4 tabs across y=25, h=21, non-overlapping inside 320px
    TouchRect tabs[A2UI_TAB_COUNT];
    computeA2uiTabRects(tabs);
    TEST_ASSERT_EQUAL_STRING("face", a2uiTabId(0));
    TEST_ASSERT_EQUAL_STRING("overview", a2uiTabId(1));
    TEST_ASSERT_EQUAL_STRING("feed", a2uiTabId(2));
    TEST_ASSERT_EQUAL_STRING("widgets", a2uiTabId(3));
    TEST_ASSERT_EQUAL_STRING("Face", a2uiTabLabel(0));
    TEST_ASSERT_EQUAL_STRING("Deck", a2uiTabLabel(3));
    for (size_t i = 0; i < A2UI_TAB_COUNT; ++i) {
        TEST_ASSERT_EQUAL_INT16(25, tabs[i].y);
        TEST_ASSERT_EQUAL_INT16(21, tabs[i].h);
        TEST_ASSERT_TRUE(tabs[i].x >= 0 && tabs[i].x + tabs[i].w <= CYD_SCREEN_W);
        if (i > 0) TEST_ASSERT_TRUE(tabs[i - 1].x + tabs[i - 1].w < tabs[i].x);
    }

    // 4x2 tile grid with tabs
    TouchRect tiles[MAX_A2UI_TILES];
    TEST_ASSERT_EQUAL_UINT32(6u, static_cast<uint32_t>(computeA2uiTileRects(6, true, tiles)));
    TEST_ASSERT_EQUAL_INT16(50, tiles[0].y);
    TEST_ASSERT_EQUAL_INT16(104, tiles[4].y);
    TEST_ASSERT_TRUE(tiles[3].x + tiles[3].w <= CYD_SCREEN_W);

    // Widget rows
    TouchRect wRects[MAX_A2UI_WIDGETS];
    TEST_ASSERT_EQUAL_UINT32(3u, static_cast<uint32_t>(computeA2uiWidgetRects(3, 50, 29, 4, wRects)));
    TEST_ASSERT_EQUAL_INT16(8, wRects[0].x);
    TEST_ASSERT_EQUAL_INT16(304, wRects[0].w);
    TEST_ASSERT_EQUAL_INT16(50, wRects[0].y);
    TEST_ASSERT_EQUAL_INT16(83, wRects[1].y);

    // Slider snapping to 5% increments in [0, 100]
    TEST_ASSERT_EQUAL_UINT8(0u, computeSliderValueFromX(100, 136, 132));
    TEST_ASSERT_EQUAL_UINT8(0u, computeSliderValueFromX(136, 136, 132));
    TEST_ASSERT_EQUAL_UINT8(50u, computeSliderValueFromX(202, 136, 132));
    TEST_ASSERT_EQUAL_UINT8(100u, computeSliderValueFromX(268, 136, 132));
    TEST_ASSERT_EQUAL_UINT8(100u, computeSliderValueFromX(310, 136, 132));
    // Always a multiple of 5
    for (int16_t x = 136; x <= 268; x += 7) {
        const uint8_t v = computeSliderValueFromX(x, 136, 132);
        TEST_ASSERT_EQUAL_UINT8(0u, v % 5u);
        TEST_ASSERT_TRUE(v <= 100u);
    }
}

void test_single_row_four_buttons_and_tab_bar_redraw_transition() {
    TouchRect btns[MAX_A2UI_BUTTONS];
    // allowTwoRow = false -> 4 buttons in ONE horizontal row inside y=186..234
    TEST_ASSERT_EQUAL_UINT32(4u, static_cast<uint32_t>(computeA2uiButtonRects(4, 186, 48, btns, false)));
    for (size_t i = 0; i < 4u; ++i) {
        TEST_ASSERT_EQUAL_INT16(btns[0].y, btns[i].y);
        TEST_ASSERT_TRUE(btns[i].x >= 0 && btns[i].x + btns[i].w <= CYD_SCREEN_W);
        if (i > 0) TEST_ASSERT_TRUE(btns[i - 1].x + btns[i - 1].w < btns[i].x);
    }

    // Tab bar appearing or disappearing MUST force Full redraw
    TEST_ASSERT_EQUAL_UINT8(
        static_cast<uint8_t>(CydRedrawKind::Full),
        static_cast<uint8_t>(computeCydRedrawKind(
            false, 11, 10, A2uiLayout::Face, A2uiLayout::Face,
            "WIFI LIVE", "WIFI LIVE", -1, -1, false, 3, 3, true, false)));
    // Tabbed single-row 4 buttons <-> 3 buttons stays InPlace (no Full wipe!)
    TEST_ASSERT_EQUAL_UINT8(
        static_cast<uint8_t>(CydRedrawKind::InPlace),
        static_cast<uint8_t>(computeCydRedrawKind(
            false, 12, 11, A2uiLayout::Overview, A2uiLayout::Overview,
            "WIFI LIVE", "WIFI LIVE", -1, -1, false, 4, 3, true, true)));
}

void test_parse_a2ui_widgets_edge_cases() {
    // Clamping speakerGain > 100 and capping overflow arrays
    const char* overflowJson =
        "{"
        "\"ok\":true,\"speakerGain\":250,"
        "\"metrics\":["
        " {\"label\":\"A\",\"value\":\"1\"},{\"label\":\"B\",\"value\":\"2\"},"
        " {\"label\":\"C\",\"value\":\"3\"},{\"label\":\"D\",\"value\":\"4\"}"
        "],"
        "\"widgets\":["
        " {\"id\":\"w1\",\"kind\":\"toggle\",\"value\":1},"
        " {\"id\":\"w2\",\"kind\":\"slider\",\"value\":250}"
        "],"
        "\"feedItems\":["
        " {\"tag\":\"1\",\"text\":\"a\"},{\"tag\":\"2\",\"text\":\"b\"},"
        " {\"tag\":\"3\",\"text\":\"c\"},{\"tag\":\"4\",\"text\":\"d\"},"
        " {\"tag\":\"5\",\"text\":\"e\"},{\"tag\":\"6\",\"text\":\"f\"}"
        "]"
        "}";
    A2uiSurfaceState st;
    TEST_ASSERT_TRUE(parseA2uiSyncJson(overflowJson, st));
    TEST_ASSERT_EQUAL_UINT8(100u, st.speakerGain);
    TEST_ASSERT_EQUAL_UINT8(MAX_A2UI_METRICS, st.metricCount);
    TEST_ASSERT_EQUAL_UINT8(100u, st.widgets[1].value);
    TEST_ASSERT_EQUAL_UINT8(MAX_A2UI_FEED, st.feedCount);

    // Malformed nested array fails cleanly
    A2uiSurfaceState bad;
    TEST_ASSERT_FALSE(parseA2uiSyncJson("{\"ok\":true,\"widgets\":[{\"id\":\"broken\"}", bad));
}

void test_parse_telemetry_gauge_sparkline_theme_stack_and_segmented() {
    const char* json =
        "{"
        "\"ok\":true,\"rev\":55,\"surfaceId\":\"swarm_telemetry\",\"layout\":\"telemetry\","
        "\"theme\":\"phosphor\",\"stackIndex\":1,\"stackCount\":3,"
        "\"gauge\":{\"label\":\"LOAD\",\"valueText\":\"72%\",\"pct\":72,\"accent\":\"emerald\"},"
        "\"sparkline\":{\"label\":\"RSSI\",\"unit\":\"dB\",\"accent\":\"amber\",\"points\":[42,48,55,61,58,64,70]},"
        "\"widgets\":["
        "  {\"id\":\"theme\",\"kind\":\"segmented\",\"label\":\"Theme\",\"options\":\"Con|Amb|Grn|Day\",\"value\":2,\"accent\":\"cyan\"}"
        "]"
        "}";

    A2uiSurfaceState st;
    TEST_ASSERT_TRUE(parseA2uiSyncJson(json, st));
    TEST_ASSERT_TRUE(st.ok);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiLayout::Telemetry), static_cast<uint8_t>(st.layout));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiTheme::Phosphor), static_cast<uint8_t>(st.theme));
    TEST_ASSERT_EQUAL_UINT8(1u, st.stackIndex);
    TEST_ASSERT_EQUAL_UINT8(3u, st.stackCount);

    TEST_ASSERT_TRUE(st.gauge.present);
    TEST_ASSERT_EQUAL_STRING("LOAD", st.gauge.label);
    TEST_ASSERT_EQUAL_STRING("72%", st.gauge.valueText);
    TEST_ASSERT_EQUAL_UINT8(72u, st.gauge.pct);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiAccent::Emerald), static_cast<uint8_t>(st.gauge.accent));

    TEST_ASSERT_EQUAL_UINT8(7u, st.sparkline.count);
    TEST_ASSERT_EQUAL_STRING("RSSI", st.sparkline.label);
    TEST_ASSERT_EQUAL_STRING("dB", st.sparkline.unit);
    TEST_ASSERT_EQUAL_UINT8(42u, st.sparkline.points[0]);
    TEST_ASSERT_EQUAL_UINT8(70u, st.sparkline.points[6]);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiAccent::Amber), static_cast<uint8_t>(st.sparkline.accent));

    TEST_ASSERT_EQUAL_UINT8(1u, st.widgetCount);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiWidgetKind::Segmented), static_cast<uint8_t>(st.widgets[0].kind));
    TEST_ASSERT_EQUAL_STRING("Con|Amb|Grn|Day", st.widgets[0].options);
    TEST_ASSERT_EQUAL_UINT8(2u, st.widgets[0].value);
}

void test_theme_strings_stack_nav_rects_pipe_options_and_segmented_hit() {
    A2uiTheme th = A2uiTheme::Console;
    TEST_ASSERT_TRUE(parseA2uiThemeString("console", th));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiTheme::Console), static_cast<uint8_t>(th));
    TEST_ASSERT_TRUE(parseA2uiThemeString("amber", th));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiTheme::Amber), static_cast<uint8_t>(th));
    TEST_ASSERT_TRUE(parseA2uiThemeString("phosphor", th));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiTheme::Phosphor), static_cast<uint8_t>(th));
    TEST_ASSERT_TRUE(parseA2uiThemeString("daylight", th));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(A2uiTheme::Daylight), static_cast<uint8_t>(th));
    TEST_ASSERT_FALSE(parseA2uiThemeString("unknown", th));

    TouchRect prev, next;
    computeA2uiStackNavRects(prev, next);
    TEST_ASSERT_EQUAL_INT16(6, prev.x);
    TEST_ASSERT_EQUAL_INT16(25, prev.y);
    TEST_ASSERT_EQUAL_INT16(68, prev.w);
    TEST_ASSERT_EQUAL_INT16(21, prev.h);
    TEST_ASSERT_EQUAL_INT16(246, next.x);
    TEST_ASSERT_EQUAL_INT16(25, next.y);
    TEST_ASSERT_EQUAL_INT16(68, next.w);
    TEST_ASSERT_EQUAL_INT16(21, next.h);

    char opts[4][10] = {};
    TEST_ASSERT_EQUAL_UINT8(4u, splitPipeOptions("Con|Amb|Grn|Day", opts));
    TEST_ASSERT_EQUAL_STRING("Con", opts[0]);
    TEST_ASSERT_EQUAL_STRING("Amb", opts[1]);
    TEST_ASSERT_EQUAL_STRING("Grn", opts[2]);
    TEST_ASSERT_EQUAL_STRING("Day", opts[3]);

    // Segmented hit mapping across trackX=122, trackW=182, 4 options (~45.5px each)
    TEST_ASSERT_EQUAL_UINT8(0u, computeSegmentedOptionIndex(100, 122, 182, 4));
    TEST_ASSERT_EQUAL_UINT8(0u, computeSegmentedOptionIndex(130, 122, 182, 4));
    TEST_ASSERT_EQUAL_UINT8(1u, computeSegmentedOptionIndex(175, 122, 182, 4));
    TEST_ASSERT_EQUAL_UINT8(2u, computeSegmentedOptionIndex(225, 122, 182, 4));
    TEST_ASSERT_EQUAL_UINT8(3u, computeSegmentedOptionIndex(290, 122, 182, 4));
    TEST_ASSERT_EQUAL_UINT8(3u, computeSegmentedOptionIndex(318, 122, 182, 4));
}

int main() {
    UNITY_BEGIN();
    RUN_TEST(test_parse_a2ui_feed_widgets_metrics_and_speaker_gain);
    RUN_TEST(test_tab_tile_widget_geometry_and_slider_snapping);
    RUN_TEST(test_single_row_four_buttons_and_tab_bar_redraw_transition);
    RUN_TEST(test_parse_a2ui_widgets_edge_cases);
    RUN_TEST(test_parse_telemetry_gauge_sparkline_theme_stack_and_segmented);
    RUN_TEST(test_theme_strings_stack_nav_rects_pipe_options_and_segmented_hit);
    return UNITY_END();
}
