#include "OrbAudio.h"

#include <Arduino.h>
#include <Wire.h>
#include <cstring>
#include <driver/gpio.h>

#include "OrbBoard.h"

namespace {

constexpr uint32_t SAMPLE_RATE_HZ = 16000u;
constexpr size_t CHUNK_FRAMES = 128u;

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

int16_t clampS16(int32_t v) {
    if (v > 32767) return 32767;
    if (v < -32768) return -32768;
    return static_cast<int16_t>(v);
}

} // namespace

bool OrbAudio::writeReg(uint8_t reg, uint8_t val) {
    Wire.beginTransmission(orb::ADDR_ES8311);
    Wire.write(reg);
    Wire.write(val);
    return Wire.endTransmission() == 0;
}

bool OrbAudio::initI2s() {
    i2s_chan_config_t chanCfg = I2S_CHANNEL_DEFAULT_CONFIG(I2S_NUM_0, I2S_ROLE_MASTER);
    chanCfg.auto_clear = true;
    if (i2s_new_channel(&chanCfg, &txChan_, nullptr) != ESP_OK) return false;

    i2s_std_config_t stdCfg{};
    stdCfg.clk_cfg = I2S_STD_CLK_DEFAULT_CONFIG(SAMPLE_RATE_HZ);
    stdCfg.clk_cfg.mclk_multiple = I2S_MCLK_MULTIPLE_256;
    stdCfg.slot_cfg = I2S_STD_PHILIPS_SLOT_DEFAULT_CONFIG(
        I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO);
    stdCfg.gpio_cfg.mclk = static_cast<gpio_num_t>(orb::PIN_I2S_MCLK);
    stdCfg.gpio_cfg.bclk = static_cast<gpio_num_t>(orb::PIN_I2S_BCLK);
    stdCfg.gpio_cfg.ws   = static_cast<gpio_num_t>(orb::PIN_I2S_WS);
    stdCfg.gpio_cfg.dout = static_cast<gpio_num_t>(orb::PIN_I2S_DOUT);
    stdCfg.gpio_cfg.din  = I2S_GPIO_UNUSED;

    if (i2s_channel_init_std_mode(txChan_, &stdCfg) != ESP_OK) return false;
    if (i2s_channel_enable(txChan_) != ESP_OK) return false;

    // Reduce EMI / ringing on I2S clock pins per hardware best practice
    gpio_set_drive_capability(static_cast<gpio_num_t>(orb::PIN_I2S_MCLK), GPIO_DRIVE_CAP_0);
    gpio_set_drive_capability(static_cast<gpio_num_t>(orb::PIN_I2S_BCLK), GPIO_DRIVE_CAP_0);
    gpio_set_drive_capability(static_cast<gpio_num_t>(orb::PIN_I2S_WS), GPIO_DRIVE_CAP_0);
    return true;
}

bool OrbAudio::initEs8311() {
    if (!writeReg(0x00, 0x1F)) return false; // Soft reset
    delay(10);
    if (!writeReg(0x00, 0x80)) return false; // Chip power up, slave mode
    writeReg(0x01, 0x3F); // Clocks enabled, MCLK from pin
    writeReg(0x02, 0x00); // pre_div=1, pre_mult=1
    writeReg(0x03, 0x10); // adc_osr
    writeReg(0x04, 0x10); // dac_osr
    writeReg(0x05, 0x00); // adc_div=1, dac_div=1
    writeReg(0x06, 0x03); // bclk_div=4 (256x MCLK -> 64x BCLK)
    writeReg(0x07, 0x00); // lrck_h
    writeReg(0x08, 0xFF); // lrck_l (256)
    writeReg(0x09, 0x0C); // SDP IN: 16-bit I2S Philips
    writeReg(0x0A, 0x0C); // SDP OUT: 16-bit I2S Philips
    writeReg(0x0D, 0x01); // System power up
    writeReg(0x0E, 0x02); // Analog bias
    writeReg(0x12, 0x00); // Power up DAC
    writeReg(0x13, 0x10); // Enable output drive
    writeReg(0x1C, 0x6A); // Bypass ADC EQ
    writeReg(0x31, 0x00); // Unmute DAC
    writeReg(0x32, 0xBF); // DAC volume ~0dB
    writeReg(0x37, 0x08); // DAC ramp / EQ bypass
    return true;
}

bool OrbAudio::begin() {
    pinMode(orb::PIN_PA_CTRL, OUTPUT);
    digitalWrite(orb::PIN_PA_CTRL, LOW);

    if (!initI2s()) {
        Serial.println("# ORB WARN: I2S TX init failed");
        ready_ = false;
        return false;
    }
    if (!initEs8311()) {
        Serial.println("# ORB WARN: ES8311 (0x18) init failed");
        ready_ = false;
        return false;
    }
    ready_ = true;
    return true;
}

void OrbAudio::setSpeakerGain(uint8_t gainPct) {
    if (gainPct > 100u) gainPct = 100u;
    speakerGainPct_ = gainPct;
}

void OrbAudio::enableAmp(bool on) {
    digitalWrite(orb::PIN_PA_CTRL, on ? HIGH : LOW);
}

void OrbAudio::writeSilence(size_t frames) {
    if (!txChan_ || frames == 0u) return;
    int16_t zeros[CHUNK_FRAMES * 2u] = {0};
    while (frames > 0u) {
        const size_t n = (frames > CHUNK_FRAMES) ? CHUNK_FRAMES : frames;
        size_t written = 0;
        (void)i2s_channel_write(txChan_, zeros, n * 4u, &written, 100);
        frames -= n;
    }
}

void OrbAudio::playSequence(const ToneStep* steps, size_t count) {
    if (!ready_ || muted_ || !steps || count == 0u || speakerGainPct_ == 0u) return;

    enableAmp(true);
    writeSilence(160); // 10 ms clean startup before first note

    int16_t buf[CHUNK_FRAMES * 2u];
    for (size_t s = 0; s < count; ++s) {
        const auto& st = steps[s];
        if (st.freqHz > 0u && st.durationMs > 0u) {
            const uint32_t totalFrames = (static_cast<uint32_t>(st.durationMs) * SAMPLE_RATE_HZ) / 1000u;
            const uint32_t attack = (totalFrames > 192u) ? 128u : (totalFrames / 4u);
            const uint32_t release = (totalFrames > 480u) ? 400u : (totalFrames / 2u);
            const uint32_t phaseStep = static_cast<uint32_t>(
                (static_cast<uint64_t>(st.freqHz) * 64ULL << 16) / SAMPLE_RATE_HZ);
            uint32_t phase = 0;

            uint32_t i = 0;
            while (i < totalFrames) {
                const size_t n = ((totalFrames - i) > CHUNK_FRAMES) ? CHUNK_FRAMES : (totalFrames - i);
                for (size_t k = 0; k < n; ++k, ++i) {
                    uint32_t env = st.peakAmp;
                    if (attack > 0u && i < attack) env = (static_cast<uint32_t>(st.peakAmp) * i) / attack;
                    else if (release > 0u && i > (totalFrames - release)) {
                        env = (static_cast<uint32_t>(st.peakAmp) * (totalFrames - i)) / release;
                    }
                    const int32_t wave = kSin64[(phase >> 16) & 63u];
                    phase += phaseStep;
                    const int32_t scaled = (wave * static_cast<int32_t>(env) * static_cast<int32_t>(speakerGainPct_) * 2) / 100;
                    const int16_t sample = clampS16(scaled);
                    buf[k * 2u] = sample;
                    buf[k * 2u + 1u] = sample;
                }
                size_t written = 0;
                (void)i2s_channel_write(txChan_, buf, n * 4u, &written, 200);
                yield();
            }
        }
        if (st.gapMs > 0u) {
            writeSilence((static_cast<uint32_t>(st.gapMs) * SAMPLE_RATE_HZ) / 1000u);
        }
    }

    writeSilence(480); // 30 ms tail silence before shutting down NS4150B amp
    enableAmp(false);
}

void OrbAudio::playTap() {
    static constexpr ToneStep kTap[] = {{880, 28, 0, 55}};
    playSequence(kTap, 1);
}

void OrbAudio::playBoot() {
    static constexpr ToneStep kBoot[] = {
        {523, 75, 16, 65}, {659, 75, 16, 70}, {784, 85, 16, 75}, {1046, 145, 0, 80}
    };
    playSequence(kBoot, 4);
}

void OrbAudio::playChimeByName(const char* name) {
    if (!ready_ || muted_ || !name || name[0] == '\0') return;
    if (std::strcmp(name, "boot") == 0) { playBoot(); return; }
    if (std::strcmp(name, "tap") == 0)  { playTap();  return; }
    if (std::strcmp(name, "chime") == 0) {
        static constexpr ToneStep kS[] = {{659, 80, 16, 70}, {880, 80, 16, 75}, {1175, 145, 0, 80}};
        playSequence(kS, 3);
    } else if (std::strcmp(name, "done") == 0) {
        static constexpr ToneStep kS[] = {{784, 90, 18, 72}, {1046, 155, 0, 80}};
        playSequence(kS, 2);
    } else if (std::strcmp(name, "thinking") == 0) {
        static constexpr ToneStep kS[] = {{440, 70, 20, 62}, {554, 80, 0, 68}};
        playSequence(kS, 2);
    } else if (std::strcmp(name, "alert") == 0) {
        static constexpr ToneStep kS[] = {{880, 100, 28, 82}, {659, 125, 0, 78}};
        playSequence(kS, 2);
    } else if (std::strcmp(name, "question") == 0) {
        static constexpr ToneStep kS[] = {{659, 75, 16, 72}, {831, 75, 16, 76}, {988, 135, 0, 80}};
        playSequence(kS, 3);
    } else if (std::strcmp(name, "error") == 0) {
        static constexpr ToneStep kS[] = {{466, 115, 22, 80}, {349, 165, 0, 75}};
        playSequence(kS, 2);
    } else if (std::strcmp(name, "ack") == 0) {
        static constexpr ToneStep kS[] = {{659, 70, 16, 70}, {988, 120, 0, 76}};
        playSequence(kS, 2);
    } else if (std::strcmp(name, "identify") == 0) {
        static constexpr ToneStep kS[] = {{880, 80, 20, 80}, {1175, 90, 20, 82}, {880, 115, 0, 78}};
        playSequence(kS, 3);
    }
}

void OrbAudio::playPcm8k(const uint8_t* data, size_t len) {
    if (!ready_ || muted_ || !data || len == 0u || speakerGainPct_ == 0u) return;

    enableAmp(true);
    writeSilence(160);

    int16_t buf[CHUNK_FRAMES * 2u]; // 128 16kHz stereo frames = 64 8kHz input samples
    const int32_t gain = static_cast<int32_t>(speakerGainPct_);
    size_t idx = 0;
    while (idx < len) {
        const size_t inCount = ((len - idx) > (CHUNK_FRAMES / 2u)) ? (CHUNK_FRAMES / 2u) : (len - idx);
        size_t outFrame = 0;
        for (size_t k = 0; k < inCount; ++k) {
            const int32_t s0 = ((static_cast<int32_t>(data[idx + k]) - 128) * 256 * gain) / 100;
            const int32_t s1 = (idx + k + 1u < len)
                ? (((static_cast<int32_t>(data[idx + k + 1u]) - 128) * 256 * gain) / 100)
                : s0;
            const int16_t a = clampS16(s0);
            const int16_t mid = clampS16((s0 + s1) / 2);
            buf[outFrame * 2u] = a;
            buf[outFrame * 2u + 1u] = a;
            ++outFrame;
            buf[outFrame * 2u] = mid;
            buf[outFrame * 2u + 1u] = mid;
            ++outFrame;
        }
        size_t written = 0;
        (void)i2s_channel_write(txChan_, buf, outFrame * 4u, &written, 250);
        idx += inCount;
        yield();
    }

    writeSilence(480);
    enableAmp(false);
}
