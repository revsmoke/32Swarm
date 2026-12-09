#pragma once

#include <cstdint>

#include "EspNowTransport.h"
#include "RemoteBoardSync.h"
#include "SwarmNodeState.h"

class C3WifiBridge {
public:
    enum class PollStatus : uint8_t {
        Idle = 0,
        Ok = 1,
        Failed = 2
    };

    void begin();
    void saveConfig(const char* ssid, const char* pass, const char* url, const char* token);
    void disconnectAndRestoreChannel(uint8_t espNowChannel, EspNowTransport& transport);

    bool isConfigured() const { return configured_; }
    bool isConnected() const { return connected_; }
    bool isStaActive() const { return staStarted_ || connected_; }
    int rssi() const;

    PollStatus pollBoardSync(const core::SwarmNodeState& state, uint32_t nowMs,
                             core::RemoteBoardSyncData& out);
    bool postEvent(const char* jsonBody);
    void runWifiScanAndEmit(uint8_t restoreChannel, EspNowTransport& transport);

private:
    bool configured_ = false;
    bool connected_ = false;
    bool staStarted_ = false;
    uint32_t lastPollMs_ = 0;
    uint32_t lastConnectCheckMs_ = 0;
    uint32_t lastConnectTryMs_ = 0;

    char ssid_[33] = "";
    char pass_[65] = "";
    char url_[96] = "";
    char token_[65] = "";
};
