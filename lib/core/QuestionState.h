#pragma once

#include <cstddef>
#include <cstdint>

#include "ButtonDetector.h"
#include "SwarmProtocol.h"

namespace core {

constexpr size_t MAX_QUESTION_OPTIONS = 4;
constexpr size_t QUESTION_OPTION_SIZE = 16;
constexpr uint32_t QUESTION_MIN_TIMEOUT_MS = 5000;
constexpr uint32_t QUESTION_MAX_TIMEOUT_MS = 300000;
constexpr uint32_t QUESTION_DEFAULT_TIMEOUT_MS = 60000;
constexpr uint32_t QUESTION_SUBMIT_TOAST_MS = 1800;
constexpr uint32_t QUESTION_CANCEL_TOAST_MS = 1200;
constexpr uint8_t QUESTION_CANCEL_INDEX = 255;

struct QuestionResult {
    bool fired = false;
    bool cancelled = false;
    uint32_t qid = 0;
    uint8_t answerIndex = QUESTION_CANCEL_INDEX;
    char optionText[QUESTION_OPTION_SIZE] = "";
};

class QuestionState {
public:
    QuestionState() = default;

    bool ask(uint32_t qid, const char* prompt, const char* pipeOptions,
             uint32_t timeoutMs, uint32_t nowMs);
    void clear(uint32_t qid);
    QuestionResult onButton(ButtonEvent ev, uint32_t nowMs);
    bool checkExpiry(uint32_t nowMs);

    bool isActive(uint32_t nowMs) const;
    bool isToastActive(uint32_t nowMs) const;
    bool wasLastToastCancelled() const { return lastToastCancelled_; }
    const char* toastText() const { return toastText_; }
    uint32_t toastStartMs() const { return toastStartMs_; }

    uint32_t qid() const { return qid_; }
    const char* prompt() const { return prompt_; }
    uint8_t optionCount() const { return optionCount_; }
    uint8_t selectedIndex() const { return selectedIndex_; }
    const char* optionAt(uint8_t index) const;
    const char* selectedOption() const;
    uint32_t remainingSeconds(uint32_t nowMs) const;

    static uint8_t parsePipeOptions(const char* pipeOptions,
                                    char outOpts[MAX_QUESTION_OPTIONS][QUESTION_OPTION_SIZE]);

private:
    bool active_ = false;
    uint32_t qid_ = 0;
    uint32_t lastResolvedQid_ = 0;
    uint32_t startMs_ = 0;
    uint32_t timeoutMs_ = QUESTION_DEFAULT_TIMEOUT_MS;
    char prompt_[SWARM_LABEL_SIZE] = "";
    char options_[MAX_QUESTION_OPTIONS][QUESTION_OPTION_SIZE] = {"Yes", "No", "", ""};
    uint8_t optionCount_ = 2;
    uint8_t selectedIndex_ = 0;

    bool toastActive_ = false;
    bool lastToastCancelled_ = false;
    uint32_t toastStartMs_ = 0;
    uint32_t toastDurationMs_ = QUESTION_SUBMIT_TOAST_MS;
    char toastText_[24] = "";
};

SwarmPacket buildQuestionAskPacket(const uint8_t srcMac[6], const uint8_t targetMac[6],
                                   uint32_t qid, const char* prompt,
                                   const char* pipeOptions, uint8_t optionCount,
                                   uint32_t timeoutMs);
SwarmPacket buildQuestionClearPacket(const uint8_t srcMac[6], uint32_t qid);
SwarmPacket buildQuestionAnswerPacket(const uint8_t srcMac[6], uint32_t qid,
                                      uint8_t answerIndex, const char* optionText);

} // namespace core
