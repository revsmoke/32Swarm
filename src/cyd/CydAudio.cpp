#include "CydAudio.h"

#include <Arduino.h>
#include <cstring>
#include <esp_task_wdt.h>

#include "A2uiMicro.h"
#include "CydBoard.h"

namespace {

// 64-step signed sine lookup table scaled to [-127, 127]
constexpr int8_t kSin64[64] = {
      0,  12,  25,  37,  49,  60,  71,  81,
     90,  98, 106, 112, 117, 122, 125, 126,
    127, 126, 125, 122, 117, 112, 106,  98,
     90,  81,  71,  60,  49,  37,  25,  12,
      0, -12, -25, -37, -49, -60, -71, -81,
    -90, -98,-106,-112,-117,-122,-125,-126,
   -127,-126,-125,-122,-117,-112,-106, -98,
    -90, -81, -71, -60, -49, -37, -25, -12
};

constexpr uint32_t SAMPLE_PERIOD_US = 125u; // 8,000 Hz
constexpr uint8_t DAC_MID = 128u;
constexpr uint8_t MIN_SPEAKER_GAIN_PCT = 25u;
constexpr uint8_t MAX_SPEAKER_GAIN_PCT = 70u;

} // namespace

void CydAudio::begin() {
    dacWrite(cyd::PIN_DAC_SPEAKER, 0);
    wdtSubscribed_ = (esp_task_wdt_status(nullptr) == ESP_OK);
}

void CydAudio::setSpeakerGain(uint8_t gainPct) {
    if (gainPct < MIN_SPEAKER_GAIN_PCT) gainPct = MIN_SPEAKER_GAIN_PCT;
    if (gainPct > MAX_SPEAKER_GAIN_PCT) gainPct = MAX_SPEAKER_GAIN_PCT;
    speakerGainPct_ = gainPct;
}

void CydAudio::rampDac(uint8_t fromLevel, uint8_t toLevel) {
    int cur = static_cast<int>(fromLevel);
    const int target = static_cast<int>(toLevel);
    const int step = (target >= cur) ? 2 : -2;
    while (cur != target) {
        cur += step;
        if ((step > 0 && cur > target) || (step < 0 && cur < target)) cur = target;
        dacWrite(cyd::PIN_DAC_SPEAKER, static_cast<uint8_t>(cur));
        delayMicroseconds(SAMPLE_PERIOD_US);
    }
}

void CydAudio::playSequence(const ToneStep* steps, size_t count) {
    if (muted_ || !steps || count == 0u) return;

    // Single pop-free ramp up 0 -> 128 for the entire sequence
    rampDac(0, DAC_MID);

    uint32_t nextUs = micros();
    for (size_t s = 0; s < count; ++s) {
        const auto& st = steps[s];
        if (st.freqHz > 0u && st.durationMs > 0u) {
            const uint32_t totalSamples = (static_cast<uint32_t>(st.durationMs) * 8000u) / 1000u;
            const uint32_t attackSamples = (totalSamples > 96u) ? 64u : (totalSamples / 4u);
            const uint32_t releaseSamples = (totalSamples > 240u) ? 200u : (totalSamples / 2u);
            const uint32_t phaseStep = static_cast<uint32_t>(
                (static_cast<uint64_t>(st.freqHz) * 64ULL << 16) / 8000ULL);
            uint32_t phase = 0;

            for (uint32_t i = 0; i < totalSamples; ++i) {
                uint32_t env = st.peakAmp;
                if (attackSamples > 0u && i < attackSamples) {
                    env = (static_cast<uint32_t>(st.peakAmp) * i) / attackSamples;
                } else if (releaseSamples > 0u && i > (totalSamples - releaseSamples)) {
                    env = (static_cast<uint32_t>(st.peakAmp) * (totalSamples - i)) / releaseSamples;
                }
                const int8_t wave = kSin64[(phase >> 16) & 63u];
                phase += phaseStep;
                int sample = static_cast<int>(DAC_MID) +
                             ((static_cast<int>(wave) * static_cast<int>(env)) / 127);
                if (sample < 0) sample = 0;
                if (sample > 255) sample = 255;

                while (static_cast<int32_t>(micros() - nextUs) < 0) {}
                dacWrite(cyd::PIN_DAC_SPEAKER, static_cast<uint8_t>(sample));
                nextUs += SAMPLE_PERIOD_US;
                if ((i & 127u) == 0u) yield();
                if (wdtSubscribed_ && (i & 255u) == 0u) (void)esp_task_wdt_reset();
            }
        }

        // Hold steadily at DAC_MID during inter-note gap -> ZERO DC pop!
        if (st.gapMs > 0u) {
            dacWrite(cyd::PIN_DAC_SPEAKER, DAC_MID);
            const uint32_t gapSamples = (static_cast<uint32_t>(st.gapMs) * 8000u) / 1000u;
            for (uint32_t g = 0; g < gapSamples; ++g) {
                while (static_cast<int32_t>(micros() - nextUs) < 0) {}
                nextUs += SAMPLE_PERIOD_US;
                if ((g & 127u) == 0u) yield();
                if (wdtSubscribed_ && (g & 255u) == 0u) (void)esp_task_wdt_reset();
            }
        }
    }

    // Single pop-free ramp down 128 -> 0 at end of sequence
    rampDac(DAC_MID, 0);
}

void CydAudio::playTap() {
    static constexpr ToneStep kTap[] = {
        {880, 32, 0, 58}
    };
    playSequence(kTap, 1);
}

void CydAudio::playBoot() {
    static constexpr ToneStep kBoot[] = {
        {523, 80, 16, 70},   // C5
        {659, 80, 16, 74},   // E5
        {784, 90, 16, 78},   // G5
        {1046, 150, 0, 82}   // C6
    };
    playSequence(kBoot, 4);
}

void CydAudio::playChimeByName(const char* name) {
    if (muted_ || !name || name[0] == '\0') return;

    if (std::strcmp(name, "boot") == 0) {
        playBoot();
    } else if (std::strcmp(name, "tap") == 0) {
        playTap();
    } else if (std::strcmp(name, "chime") == 0) {
        static constexpr ToneStep kChime[] = {
            {659, 85, 18, 72},   // E5
            {880, 85, 18, 78},   // A5
            {1175, 155, 0, 82}   // D6
        };
        playSequence(kChime, 3);
    } else if (std::strcmp(name, "done") == 0) {
        static constexpr ToneStep kDone[] = {
            {784, 95, 20, 76},   // G5
            {1046, 165, 0, 82}   // C6
        };
        playSequence(kDone, 2);
    } else if (std::strcmp(name, "thinking") == 0) {
        static constexpr ToneStep kThink[] = {
            {440, 75, 22, 68},   // A4
            {554, 85, 0, 72}     // C#5
        };
        playSequence(kThink, 2);
    } else if (std::strcmp(name, "alert") == 0) {
        static constexpr ToneStep kAlert[] = {
            {880, 105, 30, 84},  // A5
            {659, 130, 0, 80}    // E5
        };
        playSequence(kAlert, 2);
    } else if (std::strcmp(name, "question") == 0) {
        static constexpr ToneStep kQ[] = {
            {659, 80, 18, 74},   // E5
            {831, 80, 18, 78},   // G#5
            {988, 140, 0, 82}    // B5
        };
        playSequence(kQ, 3);
    } else if (std::strcmp(name, "error") == 0) {
        static constexpr ToneStep kErr[] = {
            {466, 120, 24, 82},  // Bb4
            {349, 175, 0, 78}    // F4
        };
        playSequence(kErr, 2);
    } else if (std::strcmp(name, "ack") == 0) {
        static constexpr ToneStep kAck[] = {
            {659, 75, 18, 74},   // E5
            {988, 125, 0, 80}    // B5
        };
        playSequence(kAck, 2);
    } else if (std::strcmp(name, "identify") == 0) {
        static constexpr ToneStep kId[] = {
            {880, 85, 22, 82},   // A5
            {1175, 95, 22, 84},  // D6
            {880, 120, 0, 80}    // A5
        };
        playSequence(kId, 3);
    }
}

void CydAudio::playPcm8k(const uint8_t* data, size_t len) {
    if (muted_ || !data || len == 0u) return;

    const uint8_t gain = speakerGainPct_;
    const uint8_t firstScaled = core::scalePcmSample(data[0], gain);
    const uint8_t lastScaled = core::scalePcmSample(data[len - 1u], gain);
    rampDac(0, firstScaled);

    uint32_t nextUs = micros();
    for (size_t i = 0; i < len; ++i) {
        const uint8_t s = core::scalePcmSample(data[i], gain);
        while (static_cast<int32_t>(micros() - nextUs) < 0) {}
        dacWrite(cyd::PIN_DAC_SPEAKER, s);
        nextUs += SAMPLE_PERIOD_US;
        if ((i & 63u) == 0u) yield();
        if (wdtSubscribed_ && (i & 255u) == 0u) (void)esp_task_wdt_reset();
    }

    rampDac(lastScaled, 0);
}
