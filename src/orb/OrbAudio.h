#pragma once

#include <cstddef>
#include <cstdint>
#include <driver/i2s_std.h>

class OrbAudio {
public:
    struct ToneStep {
        uint16_t freqHz;
        uint16_t durationMs;
        uint16_t gapMs;
        uint8_t peakAmp; // 0..100
    };

    bool begin();
    bool isReady() const { return ready_; }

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
    bool initI2s();
    bool initEs8311();
    bool writeReg(uint8_t reg, uint8_t val);
    void enableAmp(bool on);
    void writeSilence(size_t frames);

    i2s_chan_handle_t txChan_ = nullptr;
    bool ready_ = false;
    bool muted_ = false;
    uint8_t speakerGainPct_ = 75;
};
