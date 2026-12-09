#pragma once

#include <cstddef>
#include <cstdint>

#include "ButtonDetector.h"
#include "LoraProtocol.h"

namespace core {

constexpr size_t MAX_SUPER_SESSIONS = 8;
constexpr uint8_t ACTION_MENU_ITEM_COUNT = 5;

enum class SuperUiMode : uint8_t {
    Focus = 0,
    Overview = 1,
    ActionMenu = 2
};

struct SuperSessionEntry {
    bool active = false;
    char sid[LORA_SID_SIZE] = "";
    uint8_t slot = 0;
    SwarmMood mood = SwarmMood::Idle;
    char label[SWARM_LABEL_SIZE] = "";
    char subtext[SWARM_SUBTEXT_SIZE] = "";
    uint32_t updatedMs = 0;
};

struct SuperButtonOutcome {
    RemoteAction action = RemoteAction::None;
    char sid[LORA_SID_SIZE] = "";
    uint8_t slot = 0;
};

struct SessionPageWindow {
    size_t pageIndex = 0;    // 0-based active page
    size_t pageCount = 1;    // >= 1
    size_t startIndex = 0;   // first entry index on this page
    size_t visibleCount = 0; // number of entries on this page (0..pageSize)
};

SessionPageWindow computeSessionPage(size_t totalCount, size_t pageSize,
                                     uint32_t nowMs, uint32_t pageIntervalMs = 3500u);

class SuperSessionTable {
public:
    SuperSessionTable() = default;

    void clear();

    bool upsertSession(const char* sid, uint8_t slot, SwarmMood mood,
                       const char* label, const char* subtext, uint32_t nowMs);
    bool removeSession(const char* sid);

    size_t count() const { return count_; }
    const SuperSessionEntry* entryAt(size_t index) const;
    const SuperSessionEntry* selectedSession() const;
    size_t selectedIndex() const { return selectedIdx_; }

    SuperUiMode uiMode() const { return uiMode_; }
    uint8_t menuIndex() const { return menuIdx_; }

    bool hasAlertSession() const;
    size_t alertCount() const;
    const SuperSessionEntry* highestPriorityAlert() const;

    SuperButtonOutcome handleButton(ButtonEvent ev);

    static bool isAlertMood(SwarmMood mood);

private:
    SuperSessionEntry entries_[MAX_SUPER_SESSIONS];
    size_t count_ = 0;
    size_t selectedIdx_ = 0;
    SuperUiMode uiMode_ = SuperUiMode::Focus;
    uint8_t menuIdx_ = 0;
};

} // namespace core
