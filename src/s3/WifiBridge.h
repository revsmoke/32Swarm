#pragma once

#include <cstdint>

#include "SuperSessionTable.h"

struct WifiSyncOutcome {
    bool httpOk = false;
    bool promotedConductor = false;
    uint8_t changedCount = 0;
    uint8_t changedIndices[core::MAX_SUPER_SESSIONS] = {0};
};

class WifiBridge {
public:
    void begin();
    void saveConfig(const char* ssid, const char* pass, const char* url, const char* token);
    void disconnectAndRestoreChannel(uint8_t espNowChannel);

    bool isConfigured() const { return configured_; }
    bool isConnected() const { return connected_; }
    bool isStaActive() const { return staStarted_ || connected_; }
    int rssi() const;

    // Polls /api/remote/sync every 2s when configured and USB daemon is inactive
    bool pollSync(bool usbDaemonActive,
                  const uint8_t selfMac[6], uint8_t battPct, uint16_t battMv,
                  core::SuperSessionTable& sessions, uint32_t nowMs,
                  WifiSyncOutcome& out,
                  void (*onCommand)(const char* cmdJson, uint32_t nowMs));
    bool postEvent(const char* jsonBody);

private:
    void parseSyncResponse(const char* body, core::SuperSessionTable& sessions,
                           uint32_t nowMs, WifiSyncOutcome& out,
                           void (*onCommand)(const char* cmdJson, uint32_t nowMs));

    bool configured_ = false;
    bool connected_ = false;
    bool staStarted_ = false;
    uint32_t lastPollMs_ = 0;
    uint32_t lastConnectTryMs_ = 0;

    char ssid_[33] = "";
    char pass_[65] = "";
    char url_[96] = "";
    char token_[65] = "";
};
