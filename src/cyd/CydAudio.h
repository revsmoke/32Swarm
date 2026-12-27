#pragma once

#include <cstddef>
#include <cstdint>

class CydAudio {
public:
    struct ToneStep {
        uint16_t freqHz;
        uint16_t durationMs;
        uint16_t gapMs;
        uint8_t peakAmp;
    };

    void begin();
    void setMuted(bool muted) { muted_ = muted; }
    bool isMuted() const { return muted_; }
    void setSpeakerGain(uint8_t gainPct);
    uint8_t speakerGain() const { return speakerGainPct_; }

    void playSequence(const ToneStep* steps, size_t count);
    void playChimeByName(const char* name);
    void playTap();
    void playBoot();
    void playPcm8k(const uint8_t* data, size_t len);

private:
    void rampDac(uint8_t fromLevel, uint8_t toLevel);

    bool muted_ = false;
    bool wdtSubscribed_ = false;
    uint8_t speakerGainPct_ = 55;
};
