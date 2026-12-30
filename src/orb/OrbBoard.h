#pragma once

#include <Arduino.h>
#include <Wire.h>
#include <cstdint>

#define XPOWERS_CHIP_AXP2101
#include <XPowersLib.h>

namespace orb {

// Shared I2C Bus (initialized ONCE in main_orb.cpp)
constexpr int PIN_I2C_SDA = 15;
constexpr int PIN_I2C_SCL = 14;
constexpr uint32_t I2C_FREQ_HZ = 400000;

// I2C Peripheral Addresses
constexpr uint8_t ADDR_AXP2101  = 0x34;
constexpr uint8_t ADDR_CST9217  = 0x5A;
constexpr uint8_t ADDR_PCF85063 = 0x51;
constexpr uint8_t ADDR_TCA9554  = 0x20;
constexpr uint8_t ADDR_ES8311   = 0x18;

// CO5300 QSPI Round AMOLED (466x466, col_offset1 = 6)
constexpr int PIN_DISP_CS  = 12;
constexpr int PIN_DISP_SCK = 38;
constexpr int PIN_DISP_D0  = 4;
constexpr int PIN_DISP_D1  = 5;
constexpr int PIN_DISP_D2  = 6;
constexpr int PIN_DISP_D3  = 7;
constexpr int PIN_DISP_RST = 39;

// CST9217 Capacitive Touch
constexpr int PIN_TOUCH_INT = 11;
constexpr int PIN_TOUCH_RST = 40;

// ES8311 + NS4150B Audio
constexpr int PIN_I2S_MCLK = 42;
constexpr int PIN_I2S_BCLK = 9;
constexpr int PIN_I2S_WS   = 45;
constexpr int PIN_I2S_DOUT = 8;
constexpr int PIN_PA_CTRL  = 46;

// Buttons & Radio
constexpr int PIN_BOOT_BTN = 0;
constexpr uint8_t SWARM_WIFI_CHANNEL = 1;
constexpr uint32_t SERIAL_BAUD = 115200;

inline void initBootButton() {
    pinMode(PIN_BOOT_BTN, INPUT_PULLUP);
}

inline bool isBootButtonHigh() {
    return digitalRead(PIN_BOOT_BTN) == HIGH;
}

struct OrbPmicStatus {
    bool ok = false;
    bool usbPresent = true;
    bool charging = false;
    uint8_t battPct = 100;
    uint16_t battMv = 0;
    bool pwrShort = false;
    bool pwrLong = false;
};

class OrbPmic {
public:
    bool begin() {
        // Use already-initialized Wire bus without re-calling Wire.begin
        if (!pmu_.begin(Wire, ADDR_AXP2101, -1, -1)) {
            ready_ = false;
            return false;
        }
        // Preserve Waveshare OTP defaults on DC1..DC4!
        pmu_.disableTSPinMeasure(); // Prevent false battery NTC temp fault
        pmu_.enableBattVoltageMeasure();
        pmu_.enableBattDetection();
        pmu_.enableVbusVoltageMeasure();
        pmu_.enableSystemVoltageMeasure();

        // Only enable LDO rails if currently off (keep OTP voltages untouched)
        if (!pmu_.isEnableALDO1()) pmu_.enableALDO1();
        if (!pmu_.isEnableALDO2()) pmu_.enableALDO2();
        if (!pmu_.isEnableALDO3()) pmu_.enableALDO3();
        if (!pmu_.isEnableBLDO1()) pmu_.enableBLDO1();

        pmu_.disableIRQ(XPOWERS_AXP2101_ALL_IRQ);
        pmu_.clearIrqStatus();
        pmu_.enableIRQ(XPOWERS_AXP2101_PKEY_SHORT_IRQ | XPOWERS_AXP2101_PKEY_LONG_IRQ);

        Serial.printf("# ORB AXP2101 OK ALDO1=%umV ALDO2=%umV ALDO3=%umV BLDO1=%umV\n",
                      static_cast<unsigned>(pmu_.getALDO1Voltage()),
                      static_cast<unsigned>(pmu_.getALDO2Voltage()),
                      static_cast<unsigned>(pmu_.getALDO3Voltage()),
                      static_cast<unsigned>(pmu_.getBLDO1Voltage()));
        ready_ = true;
        return true;
    }

    bool isReady() const { return ready_; }

    OrbPmicStatus poll() {
        OrbPmicStatus st{};
        st.ok = ready_;
        if (!ready_) return st;

        st.usbPresent = pmu_.isVbusIn();
        st.charging = pmu_.isCharging();
        st.battMv = static_cast<uint16_t>(pmu_.getBattVoltage());
        const int pct = pmu_.getBatteryPercent();
        if (pct >= 0 && pct <= 100) {
            st.battPct = static_cast<uint8_t>(pct);
        } else if (st.battMv >= 3300u) {
            const int est = (static_cast<int>(st.battMv) - 3300) * 100 / 900;
            st.battPct = static_cast<uint8_t>(est < 0 ? 0 : (est > 100 ? 100 : est));
        } else {
            st.battPct = st.usbPresent ? 100u : 0u;
        }

        const uint32_t irq = pmu_.getIrqStatus();
        if (irq != 0u) {
            st.pwrShort = pmu_.isPekeyShortPressIrq();
            st.pwrLong = pmu_.isPekeyLongPressIrq();
            pmu_.clearIrqStatus();
        }
        return st;
    }

private:
    XPowersAXP2101 pmu_;
    bool ready_ = false;
};

struct OrbDateTime {
    uint16_t year = 2026;
    uint8_t month = 1;
    uint8_t day = 1;
    uint8_t hour = 0;
    uint8_t minute = 0;
    uint8_t second = 0;
    bool valid = false;
};

class OrbRtc {
public:
    bool begin() {
        Wire.beginTransmission(ADDR_PCF85063);
        ready_ = (Wire.endTransmission() == 0);
        return ready_;
    }

    bool isReady() const { return ready_; }

    OrbDateTime read() const {
        OrbDateTime dt{};
        if (!ready_) return dt;
        Wire.beginTransmission(ADDR_PCF85063);
        Wire.write(0x04); // Seconds register
        if (Wire.endTransmission(false) != 0) return dt;
        if (Wire.requestFrom(ADDR_PCF85063, static_cast<uint8_t>(7)) != 7) return dt;
        uint8_t b[7];
        for (int i = 0; i < 7; ++i) b[i] = Wire.read();
        if (b[0] & 0x80u) return dt; // Oscillator stop flag -> time unset
        dt.second = bcdToDec(b[0] & 0x7Fu);
        dt.minute = bcdToDec(b[1] & 0x7Fu);
        dt.hour   = bcdToDec(b[2] & 0x3Fu);
        dt.day    = bcdToDec(b[3] & 0x3Fu);
        dt.month  = bcdToDec(b[5] & 0x1Fu);
        dt.year   = static_cast<uint16_t>(2000u + bcdToDec(b[6]));
        dt.valid  = (dt.year >= 2024u && dt.month >= 1u && dt.month <= 12u && dt.day >= 1u && dt.day <= 31u);
        return dt;
    }

    uint32_t readEpoch() const {
        const OrbDateTime dt = read();
        if (!dt.valid) return 0u;
        const int64_t days = daysFromCivil(dt.year, dt.month, dt.day);
        if (days < 0) return 0u;
        return static_cast<uint32_t>(days * 86400LL +
                                     static_cast<int64_t>(dt.hour) * 3600LL +
                                     static_cast<int64_t>(dt.minute) * 60LL +
                                     static_cast<int64_t>(dt.second));
    }

    bool writeEpoch(uint32_t epoch) {
        if (!ready_ || epoch < 1700000000u) return false;
        const uint32_t secOfDay = epoch % 86400u;
        const int64_t days = static_cast<int64_t>(epoch / 86400u);
        int32_t y = 2026;
        uint8_t m = 1, d = 1;
        civilFromDays(days, y, m, d);
        if (y < 2000 || y > 2099) return false;
        const uint8_t dow = static_cast<uint8_t>((days + 4) % 7);

        Wire.beginTransmission(ADDR_PCF85063);
        Wire.write(0x04);
        Wire.write(decToBcd(static_cast<uint8_t>(secOfDay % 60u)) & 0x7Fu);
        Wire.write(decToBcd(static_cast<uint8_t>((secOfDay / 60u) % 60u)));
        Wire.write(decToBcd(static_cast<uint8_t>(secOfDay / 3600u)));
        Wire.write(decToBcd(d));
        Wire.write(dow);
        Wire.write(decToBcd(m));
        Wire.write(decToBcd(static_cast<uint8_t>(y - 2000)));
        return Wire.endTransmission() == 0;
    }

private:
    static uint8_t bcdToDec(uint8_t v) { return static_cast<uint8_t>((v >> 4) * 10u + (v & 0x0Fu)); }
    static uint8_t decToBcd(uint8_t v) { return static_cast<uint8_t>(((v / 10u) << 4) | (v % 10u)); }

    static int64_t daysFromCivil(int32_t y, uint8_t m, uint8_t d) {
        y -= (m <= 2) ? 1 : 0;
        const int32_t era = (y >= 0 ? y : y - 399) / 400;
        const uint32_t yoe = static_cast<uint32_t>(y - era * 400);
        const uint32_t doy = (153u * (m + (m > 2 ? -3 : 9)) + 2u) / 5u + d - 1u;
        const uint32_t doe = yoe * 365u + yoe / 4u - yoe / 100u + doy;
        return static_cast<int64_t>(era) * 146097LL + static_cast<int64_t>(doe) - 719468LL;
    }

    static void civilFromDays(int64_t z, int32_t& y, uint8_t& m, uint8_t& d) {
        z += 719468LL;
        const int64_t era = (z >= 0 ? z : z - 146096LL) / 146097LL;
        const uint32_t doe = static_cast<uint32_t>(z - era * 146097LL);
        const uint32_t yoe = (doe - doe / 1460u + doe / 36524u - doe / 146096u) / 365u;
        y = static_cast<int32_t>(yoe) + static_cast<int32_t>(era) * 400;
        const uint32_t doy = doe - (365u * yoe + yoe / 4u - yoe / 100u);
        const uint32_t mp = (5u * doy + 2u) / 153u;
        d = static_cast<uint8_t>(doy - (153u * mp + 2u) / 5u + 1u);
        m = static_cast<uint8_t>(mp + (mp < 10u ? 3u : -9u));
        y += (m <= 2u) ? 1 : 0;
    }

    bool ready_ = false;
};

class OrbIoExpander {
public:
    bool begin() {
        Wire.beginTransmission(ADDR_TCA9554);
        ready_ = (Wire.endTransmission() == 0);
        return ready_;
    }
    bool isReady() const { return ready_; }

private:
    bool ready_ = false;
};

} // namespace orb
