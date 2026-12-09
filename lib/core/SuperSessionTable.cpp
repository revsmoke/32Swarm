#include "SuperSessionTable.h"

#include <cstring>

namespace core {

bool SuperSessionTable::isAlertMood(SwarmMood mood) {
    return mood == SwarmMood::NeedsInput || mood == SwarmMood::Error;
}

void SuperSessionTable::clear() {
    for (size_t i = 0; i < MAX_SUPER_SESSIONS; ++i) {
        entries_[i] = SuperSessionEntry{};
    }
    count_ = 0;
    selectedIdx_ = 0;
    uiMode_ = SuperUiMode::Focus;
    menuIdx_ = 0;
}

bool SuperSessionTable::upsertSession(const char* sid, uint8_t slot, SwarmMood mood,
                                      const char* label, const char* subtext, uint32_t nowMs) {
    if (!sid || sid[0] == '\0') return false;

    char shortSid[LORA_SID_SIZE];
    shortenSessionId(sid, shortSid, sizeof(shortSid));
    if (shortSid[0] == '\0') return false;

    size_t targetIdx = MAX_SUPER_SESSIONS;
    bool wasAlert = false;

    for (size_t i = 0; i < count_; ++i) {
        if (std::strcmp(entries_[i].sid, shortSid) == 0) {
            targetIdx = i;
            wasAlert = isAlertMood(entries_[i].mood);
            break;
        }
    }

    if (targetIdx == MAX_SUPER_SESSIONS) {
        if (count_ < MAX_SUPER_SESSIONS) {
            targetIdx = count_++;
        } else {
            // Evict oldest non-alert slot; fall back to oldest overall if all are alerts
            size_t oldestNonAlert = MAX_SUPER_SESSIONS;
            size_t oldestAny = 0;
            for (size_t i = 0; i < MAX_SUPER_SESSIONS; ++i) {
                if (entries_[i].updatedMs < entries_[oldestAny].updatedMs) {
                    oldestAny = i;
                }
                if (!isAlertMood(entries_[i].mood)) {
                    if (oldestNonAlert == MAX_SUPER_SESSIONS ||
                        entries_[i].updatedMs < entries_[oldestNonAlert].updatedMs) {
                        oldestNonAlert = i;
                    }
                }
            }
            targetIdx = (oldestNonAlert != MAX_SUPER_SESSIONS) ? oldestNonAlert : oldestAny;
        }
    }

    SuperSessionEntry& e = entries_[targetIdx];
    e.active = true;
    copyCString(shortSid, e.sid, sizeof(e.sid));
    e.slot = slot;
    e.mood = mood;
    if (label && label[0] != '\0') {
        copyCString(label, e.label, sizeof(e.label));
    } else if (e.label[0] == '\0') {
        copyCString("Agent", e.label, sizeof(e.label));
    }
    copyCString(subtext ? subtext : "", e.subtext, sizeof(e.subtext));
    e.updatedMs = nowMs;

    if (count_ == 1) {
        selectedIdx_ = 0;
    }

    // Auto-focus when transitioning into alert unless user is inside ActionMenu
    if (isAlertMood(mood) && !wasAlert && uiMode_ != SuperUiMode::ActionMenu) {
        selectedIdx_ = targetIdx;
        uiMode_ = SuperUiMode::Focus;
    }

    return true;
}

bool SuperSessionTable::removeSession(const char* sid) {
    if (!sid || sid[0] == '\0' || count_ == 0) return false;

    char shortSid[LORA_SID_SIZE];
    shortenSessionId(sid, shortSid, sizeof(shortSid));

    size_t found = MAX_SUPER_SESSIONS;
    for (size_t i = 0; i < count_; ++i) {
        if (std::strcmp(entries_[i].sid, shortSid) == 0) {
            found = i;
            break;
        }
    }
    if (found == MAX_SUPER_SESSIONS) return false;

    for (size_t i = found; i + 1 < count_; ++i) {
        entries_[i] = entries_[i + 1];
    }
    --count_;
    entries_[count_] = SuperSessionEntry{};

    if (count_ == 0) {
        selectedIdx_ = 0;
        uiMode_ = SuperUiMode::Focus;
        menuIdx_ = 0;
    } else if (selectedIdx_ >= count_) {
        selectedIdx_ = count_ - 1;
    }
    return true;
}

const SuperSessionEntry* SuperSessionTable::entryAt(size_t index) const {
    if (index >= count_) return nullptr;
    return &entries_[index];
}

const SuperSessionEntry* SuperSessionTable::selectedSession() const {
    if (count_ == 0 || selectedIdx_ >= count_) return nullptr;
    return &entries_[selectedIdx_];
}

bool SuperSessionTable::hasAlertSession() const {
    return alertCount() > 0;
}

size_t SuperSessionTable::alertCount() const {
    size_t n = 0;
    for (size_t i = 0; i < count_; ++i) {
        if (isAlertMood(entries_[i].mood)) ++n;
    }
    return n;
}

const SuperSessionEntry* SuperSessionTable::highestPriorityAlert() const {
    for (size_t i = 0; i < count_; ++i) {
        if (entries_[i].mood == SwarmMood::NeedsInput) return &entries_[i];
    }
    for (size_t i = 0; i < count_; ++i) {
        if (entries_[i].mood == SwarmMood::Error) return &entries_[i];
    }
    return nullptr;
}

SuperButtonOutcome SuperSessionTable::handleButton(ButtonEvent ev) {
    SuperButtonOutcome out{};
    if (ev == ButtonEvent::None) return out;

    if (ev == ButtonEvent::SingleClick) {
        if (uiMode_ == SuperUiMode::ActionMenu) {
            menuIdx_ = static_cast<uint8_t>((menuIdx_ + 1u) % ACTION_MENU_ITEM_COUNT);
        } else if (uiMode_ == SuperUiMode::Overview) {
            uiMode_ = SuperUiMode::Focus;
            selectedIdx_ = 0;
        } else {
            if (count_ > 0) {
                if (selectedIdx_ + 1 < count_) {
                    ++selectedIdx_;
                } else {
                    uiMode_ = SuperUiMode::Overview;
                }
            }
        }
        return out;
    }

    if (ev == ButtonEvent::DoubleClick) {
        if (uiMode_ == SuperUiMode::ActionMenu) {
            uiMode_ = SuperUiMode::Focus;
            return out;
        }
        const SuperSessionEntry* target = selectedSession();
        if (!target || !isAlertMood(target->mood)) {
            const SuperSessionEntry* alert = highestPriorityAlert();
            if (alert) target = alert;
        }
        if (target) {
            out.action = RemoteAction::Ack;
            copyCString(target->sid, out.sid, sizeof(out.sid));
            out.slot = target->slot;
        }
        return out;
    }

    if (ev == ButtonEvent::LongPress) {
        if (uiMode_ == SuperUiMode::ActionMenu) {
            static const RemoteAction kMenuActions[ACTION_MENU_ITEM_COUNT] = {
                RemoteAction::Ack,
                RemoteAction::Ping,
                RemoteAction::Promote,
                RemoteAction::Sleep,
                RemoteAction::None
            };
            const RemoteAction chosen = kMenuActions[menuIdx_ % ACTION_MENU_ITEM_COUNT];
            const SuperSessionEntry* sel = selectedSession();
            if (chosen != RemoteAction::None && sel) {
                out.action = chosen;
                copyCString(sel->sid, out.sid, sizeof(out.sid));
                out.slot = sel->slot;
            }
            uiMode_ = SuperUiMode::Focus;
            return out;
        }

        if (count_ > 0) {
            uiMode_ = SuperUiMode::ActionMenu;
            menuIdx_ = 0;
        } else {
            out.action = RemoteAction::Ping;
        }
        return out;
    }

    return out;
}

SessionPageWindow computeSessionPage(size_t totalCount, size_t pageSize,
                                     uint32_t nowMs, uint32_t pageIntervalMs) {
    SessionPageWindow win{};
    if (totalCount == 0 || pageSize == 0) {
        return win;
    }
    win.pageCount = (totalCount + pageSize - 1u) / pageSize;
    if (win.pageCount > 1u && pageIntervalMs > 0u) {
        win.pageIndex = static_cast<size_t>((nowMs / pageIntervalMs) % win.pageCount);
    } else {
        win.pageIndex = 0u;
    }
    win.startIndex = win.pageIndex * pageSize;
    const size_t remaining = (win.startIndex < totalCount) ? (totalCount - win.startIndex) : 0u;
    win.visibleCount = (remaining < pageSize) ? remaining : pageSize;
    return win;
}

} // namespace core
