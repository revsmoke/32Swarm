#pragma once

#include <cstddef>
#include <cstdint>

#include "A2uiMicro.h"
#include "OrbAudio.h"
#include "OrbGeometry.h"
#include "OrbStudioTypes.h"

struct OrbSyncTelemetry {
    uint8_t battPct = 100;
    uint16_t battMv = 0;
    bool charging = false;
    bool usbPresent = true;
    const char* pwrState = "ACTIVE";
    uint8_t brightness = 85;
    const char* resetReason = "UNKNOWN";
    uint32_t bootCount = 1;
    uint32_t uptimeSec = 0;
    uint32_t freeHeap = 0;
    uint32_t minFreeHeap = 0;
    uint32_t freePsram = 0;
    uint32_t stackFree = 0;
};

class OrbWifiSync {
public:
    enum class PollStatus : uint8_t {
        Idle = 0,
        Ok = 1,
        Failed = 2
    };

    void begin();
    void saveConfig(const char* ssid, const char* pass, const char* url, const char* token);
    void disconnect();

    bool isConfigured() const { return configured_; }
    bool hasSsid() const { return ssid_[0] != '\0'; }
    bool hasUrl() const { return url_[0] != '\0'; }
    bool isConnected() const { return connected_; }
    bool isStaActive() const { return staStarted_ || connected_; }
    int rssi() const;
    void formatDiag(char* out, size_t outSize) const;
    void setModemSleep(bool enable);

    PollStatus pollSync(const uint8_t selfMac[6],
                        const char* viewStr,
                        bool muted,
                        uint32_t nowMs,
                        uint32_t pollIntervalMs,
                        const OrbSyncTelemetry& tel,
                        core::A2uiSurfaceState& outSurface,
                        core::OrbSyncExtras& outExtras,
                        bool forceImmediate = false);

    bool fetchAndPlayAudio(uint32_t audioId, uint32_t expectedLen, OrbAudio& audio);

    bool fetchStudioScreen(core::OrbStudioScreen& out, uint32_t* outRev = nullptr);

    bool postAction(const uint8_t selfMac[6],
                    const char* surfaceId,
                    const char* actionId,
                    const char* payload);

    void runWifiScanAndEmit();

private:
    bool configured_ = false;
    bool connected_ = false;
    bool staStarted_ = false;
    bool hadWifiConnectBeforeFail_ = false;
    bool modemSleep_ = false;
    int lastHttpCode_ = 0;
    uint8_t wifiFailReason_ = 0;
    uint32_t lastPollMs_ = 0;
    uint32_t lastConnectCheckMs_ = 0;
    uint32_t lastConnectTryMs_ = 0;

    char ssid_[33] = "";
    char pass_[65] = "";
    char url_[96] = "";
    char token_[65] = "";
};
