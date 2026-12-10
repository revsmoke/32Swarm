#include "QuestionState.h"

#include <cstdio>
#include <cstring>

namespace core {
namespace {

uint32_t clampQuestionTimeoutMs(uint32_t timeoutMs) {
    if (timeoutMs == 0u) return QUESTION_DEFAULT_TIMEOUT_MS;
    if (timeoutMs < QUESTION_MIN_TIMEOUT_MS) return QUESTION_MIN_TIMEOUT_MS;
    if (timeoutMs > QUESTION_MAX_TIMEOUT_MS) return QUESTION_MAX_TIMEOUT_MS;
    return timeoutMs;
}

} // namespace

uint8_t QuestionState::parsePipeOptions(const char* pipeOptions,
                                        char outOpts[MAX_QUESTION_OPTIONS][QUESTION_OPTION_SIZE]) {
    for (size_t i = 0; i < MAX_QUESTION_OPTIONS; ++i) {
        outOpts[i][0] = '\0';
    }

    uint8_t count = 0;
    if (pipeOptions && pipeOptions[0] != '\0') {
        const char* p = pipeOptions;
        while (*p != '\0' && count < MAX_QUESTION_OPTIONS) {
            const char* sep = std::strchr(p, '|');
            const char* end = sep ? sep : (p + std::strlen(p));

            const char* s = p;
            while (s < end && (*s == ' ' || *s == '\t')) ++s;
            const char* e = end;
            while (e > s && (*(e - 1) == ' ' || *(e - 1) == '\t')) --e;

            const size_t len = static_cast<size_t>(e - s);
            if (len > 0u) {
                const size_t n = (len < QUESTION_OPTION_SIZE - 1u) ? len : (QUESTION_OPTION_SIZE - 1u);
                std::memcpy(outOpts[count], s, n);
                outOpts[count][n] = '\0';
                ++count;
            }
            if (!sep) break;
            p = sep + 1;
        }
    }

    if (count < 2u) {
        copyCString("Yes", outOpts[0], QUESTION_OPTION_SIZE);
        copyCString("No", outOpts[1], QUESTION_OPTION_SIZE);
        for (size_t i = 2; i < MAX_QUESTION_OPTIONS; ++i) {
            outOpts[i][0] = '\0';
        }
        return 2u;
    }
    return count;
}

bool QuestionState::ask(uint32_t qid, const char* prompt, const char* pipeOptions,
                        uint32_t timeoutMs, uint32_t nowMs) {
    if (qid == 0u) return false;
    if ((isActive(nowMs) && qid_ == qid) || qid == lastResolvedQid_) {
        return false;
    }
    qid_ = qid;
    copyCString((prompt && prompt[0] != '\0') ? prompt : "Confirm?", prompt_, sizeof(prompt_));
    optionCount_ = parsePipeOptions(pipeOptions, options_);
    selectedIndex_ = 0u;
    startMs_ = nowMs;
    timeoutMs_ = clampQuestionTimeoutMs(timeoutMs);
    active_ = true;
    toastActive_ = false;
    return true;
}

void QuestionState::clear(uint32_t qid) {
    if (qid != 0u) {
        lastResolvedQid_ = qid;
    }
    if (qid == 0u || qid == qid_) {
        active_ = false;
    }
}

QuestionResult QuestionState::onButton(ButtonEvent ev, uint32_t nowMs) {
    QuestionResult res{};
    if (!isActive(nowMs) || ev == ButtonEvent::None) {
        return res;
    }

    if (ev == ButtonEvent::SingleClick) {
        if (optionCount_ > 0u) {
            selectedIndex_ = static_cast<uint8_t>((selectedIndex_ + 1u) % optionCount_);
        }
        return res;
    }

    if (ev == ButtonEvent::LongPress) {
        active_ = false;
        lastResolvedQid_ = qid_;
        res.fired = true;
        res.cancelled = false;
        res.qid = qid_;
        res.answerIndex = selectedIndex_;
        copyCString(selectedOption(), res.optionText, sizeof(res.optionText));

        toastActive_ = true;
        lastToastCancelled_ = false;
        toastStartMs_ = nowMs;
        toastDurationMs_ = QUESTION_SUBMIT_TOAST_MS;
        std::snprintf(toastText_, sizeof(toastText_), "SENT: %s", res.optionText);
        return res;
    }

    if (ev == ButtonEvent::DoubleClick) {
        active_ = false;
        lastResolvedQid_ = qid_;
        res.fired = true;
        res.cancelled = true;
        res.qid = qid_;
        res.answerIndex = QUESTION_CANCEL_INDEX;
        res.optionText[0] = '\0';

        toastActive_ = true;
        lastToastCancelled_ = true;
        toastStartMs_ = nowMs;
        toastDurationMs_ = QUESTION_CANCEL_TOAST_MS;
        copyCString("DISMISSED", toastText_, sizeof(toastText_));
        return res;
    }

    return res;
}

bool QuestionState::checkExpiry(uint32_t nowMs) {
    if (toastActive_ && (nowMs - toastStartMs_) >= toastDurationMs_) {
        toastActive_ = false;
    }
    if (active_ && (nowMs - startMs_) >= timeoutMs_) {
        active_ = false;
        return true;
    }
    return false;
}

bool QuestionState::isActive(uint32_t nowMs) const {
    return active_ && (nowMs - startMs_) < timeoutMs_;
}

bool QuestionState::isToastActive(uint32_t nowMs) const {
    return toastActive_ && (nowMs - toastStartMs_) < toastDurationMs_;
}

const char* QuestionState::optionAt(uint8_t index) const {
    if (index >= optionCount_) return "";
    return options_[index];
}

const char* QuestionState::selectedOption() const {
    return optionAt(selectedIndex_);
}

uint32_t QuestionState::remainingSeconds(uint32_t nowMs) const {
    if (!isActive(nowMs)) return 0u;
    const uint32_t elapsed = nowMs - startMs_;
    const uint32_t rem = (elapsed < timeoutMs_) ? (timeoutMs_ - elapsed) : 0u;
    return (rem + 999u) / 1000u;
}

SwarmPacket buildQuestionAskPacket(const uint8_t srcMac[6], const uint8_t targetMac[6],
                                   uint32_t qid, const char* prompt,
                                   const char* pipeOptions, uint8_t optionCount,
                                   uint32_t timeoutMs) {
    SwarmPacket pkt{};
    pkt.type = static_cast<uint8_t>(SwarmMsgType::QuestionAsk);
    if (srcMac) std::memcpy(pkt.srcMac, srcMac, 6);
    std::memcpy(pkt.targetMac, targetMac ? targetMac : BROADCAST_MAC, 6);
    pkt.swarmTick = qid;
    pkt.uptimeMs = clampQuestionTimeoutMs(timeoutMs);
    pkt.slot = (optionCount >= 2u && optionCount <= MAX_QUESTION_OPTIONS) ? optionCount : 2u;
    pkt.mood = static_cast<uint8_t>(SwarmMood::NeedsInput);
    pkt.gesture = static_cast<uint8_t>(SwarmGesture::None);
    pkt.flags = 0u;
    copyCString((prompt && prompt[0] != '\0') ? prompt : "Confirm?", pkt.label, sizeof(pkt.label));
    copyCString((pipeOptions && pipeOptions[0] != '\0') ? pipeOptions : "Yes|No", pkt.subtext, sizeof(pkt.subtext));
    finalizePacket(pkt);
    return pkt;
}

SwarmPacket buildQuestionClearPacket(const uint8_t srcMac[6], uint32_t qid) {
    SwarmPacket pkt{};
    pkt.type = static_cast<uint8_t>(SwarmMsgType::QuestionClear);
    if (srcMac) std::memcpy(pkt.srcMac, srcMac, 6);
    std::memcpy(pkt.targetMac, BROADCAST_MAC, 6);
    pkt.swarmTick = qid;
    pkt.mood = static_cast<uint8_t>(SwarmMood::Idle);
    pkt.gesture = static_cast<uint8_t>(SwarmGesture::None);
    finalizePacket(pkt);
    return pkt;
}

SwarmPacket buildQuestionAnswerPacket(const uint8_t srcMac[6], uint32_t qid,
                                      uint8_t answerIndex, const char* optionText) {
    SwarmPacket pkt{};
    pkt.type = static_cast<uint8_t>(SwarmMsgType::QuestionAnswer);
    if (srcMac) std::memcpy(pkt.srcMac, srcMac, 6);
    std::memcpy(pkt.targetMac, BROADCAST_MAC, 6);
    pkt.swarmTick = qid;
    pkt.slot = answerIndex;
    pkt.mood = static_cast<uint8_t>(SwarmMood::Done);
    const bool cancelled = (answerIndex == QUESTION_CANCEL_INDEX);
    pkt.gesture = static_cast<uint8_t>(cancelled ? SwarmGesture::Double : SwarmGesture::Hold);
    copyCString((!cancelled && optionText) ? optionText : "", pkt.label, sizeof(pkt.label));
    finalizePacket(pkt);
    return pkt;
}

} // namespace core
