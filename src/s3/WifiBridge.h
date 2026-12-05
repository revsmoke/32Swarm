#pragma once

#include <cstdint>

#include "SuperSessionTable.h"

class WifiBridge {
public:
    void begin();
    void saveConfig(const char* ssid, const char* pass, const char* url, const char* token);

    bool isConfigured() const { return configured_; }
    bool isConnected() const { return connected_; }

    // Polls /api/remote/sync every 2.5s when configured and USB daemon is inactive
    bool pollSync(bool usbDaemonActive, core::SuperSessionTable& sessions, uint32_t nowMs);
    bool postEvent(const char* jsonBody);

private:
    void parseSyncResponse(const char* body, core::SuperSessionTable& sessions, uint32_t nowMs);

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
