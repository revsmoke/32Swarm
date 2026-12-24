#pragma once

#include <cstddef>
#include <cstdint>

class CydAudio {
public:
    void begin();
    void setMuted(bool muted) { muted_ = muted; }
    bool isMuted() const { return muted_; }

    void playChimeByName(const char* name);
    void playTap();
    void playBoot();
    void playPcm8k(const uint8_t* data, size_t len);

private:
    void playTone(uint16_t freqHz, uint16_t durationMs, uint8_t peakAmp = 54);
    void rampToRest(uint8_t fromLevel);

    bool muted_ = false;
};
