#include "CydAudio.h"

#include <Arduino.h>
#include <cstring>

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

} // namespace

void CydAudio::begin() {
    dacWrite(cyd::PIN_DAC_SPEAKER, 0);
}

void CydAudio::rampToRest(uint8_t fromLevel) {
    int level = static_cast<int>(fromLevel);
    while (level > 0) {
        level -= 4;
        if (level < 0) level = 0;
        dacWrite(cyd::PIN_DAC_SPEAKER, static_cast<uint8_t>(level));
        delayMicroseconds(125);
    }
}

void CydAudio::playTone(uint16_t freqHz, uint16_t durationMs, uint8_t peakAmp) {
    if (muted_ || freqHz == 0u || durationMs == 0u) return;

    const uint32_t totalSamples = (static_cast<uint32_t>(durationMs) * 8000u) / 1000u;
    const uint32_t attackSamples = (totalSamples > 80u) ? 64u : (totalSamples / 4u);
    const uint32_t releaseSamples = (totalSamples > 160u) ? 160u : (totalSamples / 2u);

    // 16.16 fixed-point phase step across 64-entry LUT at 8 kHz
    const uint32_t phaseStep = static_cast<uint32_t>((static_cast<uint64_t>(freqHz) * 64ULL << 16) / 8000ULL);
    uint32_t phase = 0;

    // Gentle ramp up from 0 -> 128 to prevent amp click
    for (int r = 0; r <= 128; r += 8) {
        dacWrite(cyd::PIN_DAC_SPEAKER, static_cast<uint8_t>(r));
        delayMicroseconds(SAMPLE_PERIOD_US);
    }

    uint32_t nextUs = micros();
    for (uint32_t i = 0; i < totalSamples; ++i) {
        uint32_t env = peakAmp;
        if (attackSamples > 0u && i < attackSamples) {
            env = (peakAmp * i) / attackSamples;
        } else if (releaseSamples > 0u && i > (totalSamples - releaseSamples)) {
            env = (peakAmp * (totalSamples - i)) / releaseSamples;
        }
        const int8_t wave = kSin64[(phase >> 16) & 63u];
        phase += phaseStep;
        int sample = 128 + ((static_cast<int>(wave) * static_cast<int>(env)) / 127);
        if (sample < 0) sample = 0;
        if (sample > 255) sample = 255;

        while (static_cast<int32_t>(micros() - nextUs) < 0) {}
        dacWrite(cyd::PIN_DAC_SPEAKER, static_cast<uint8_t>(sample));
        nextUs += SAMPLE_PERIOD_US;
        if ((i & 127u) == 0u) yield();
    }

    rampToRest(128);
}

void CydAudio::playTap() {
    playTone(1320, 18, 36);
}

void CydAudio::playBoot() {
    if (muted_) return;
    playTone(523, 75, 48);  // C5
    delay(15);
    playTone(659, 75, 50);  // E5
    delay(15);
    playTone(784, 85, 52);  // G5
    delay(15);
    playTone(1046, 140, 56); // C6
}

void CydAudio::playChimeByName(const char* name) {
    if (muted_ || !name || name[0] == '\0') return;
    if (std::strcmp(name, "boot") == 0) {
        playBoot();
    } else if (std::strcmp(name, "tap") == 0) {
        playTap();
    } else if (std::strcmp(name, "thinking") == 0) {
        playTone(440, 65, 38);
        delay(25);
        playTone(554, 70, 40);
    } else if (std::strcmp(name, "done") == 0) {
        playTone(784, 85, 52);
        delay(20);
        playTone(1046, 150, 56);
    } else if (std::strcmp(name, "alert") == 0) {
        playTone(880, 95, 60);
        delay(35);
        playTone(659, 120, 56);
    } else if (std::strcmp(name, "question") == 0) {
        playTone(659, 75, 50);
        delay(20);
        playTone(831, 75, 52);
        delay(20);
        playTone(988, 125, 56);
    } else if (std::strcmp(name, "error") == 0) {
        playTone(466, 110, 58);
        delay(25);
        playTone(349, 160, 56);
    } else if (std::strcmp(name, "ack") == 0) {
        playTone(659, 65, 48);  // E5
        delay(18);
        playTone(988, 110, 54); // B5
    } else if (std::strcmp(name, "chime") == 0) {
        playTone(880, 75, 46);  // A5
        delay(18);
        playTone(1319, 130, 50); // E6
    }
}

void CydAudio::playPcm8k(const uint8_t* data, size_t len) {
    if (muted_ || !data || len == 0u) return;

    // Gentle ramp 0 -> first sample to avoid pop
    const uint8_t first = data[0];
    for (int r = 0; r <= static_cast<int>(first); r += 8) {
        dacWrite(cyd::PIN_DAC_SPEAKER, static_cast<uint8_t>(r));
        delayMicroseconds(SAMPLE_PERIOD_US);
    }

    uint32_t nextUs = micros();
    for (size_t i = 0; i < len; ++i) {
        while (static_cast<int32_t>(micros() - nextUs) < 0) {}
        dacWrite(cyd::PIN_DAC_SPEAKER, data[i]);
        nextUs += SAMPLE_PERIOD_US;
        if ((i & 63u) == 0u) yield();
    }

    rampToRest(data[len - 1u]);
}
