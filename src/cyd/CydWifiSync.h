#pragma once

#include <cstdint>

#include "A2uiMicro.h"
#include "CydAudio.h"

struct CydHealthInfo {
    uint32_t bootCount = 0;
    const char* resetReason = "UNKNOWN";
    uint32_t uptimeSec = 0;
    uint32_t freeHeap = 0;
    uint32_t minFreeHeap = 0;
    uint32_t stackFree = 0;
};

class CydWifiSync {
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

    PollStatus pollSync(const uint8_t selfMac[6],
                        const char* viewStr,
                        bool muted,
                        uint32_t nowMs,
                        const CydHealthInfo& health,
                        core::A2uiSurfaceState& out,
                        bool forceImmediate = false);

    bool fetchAndPlayAudio(uint32_t audioId, uint32_t expectedLen, CydAudio& audio);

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
