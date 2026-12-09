/**
 * Active Hardware Question Banner controller.
 * Renders pending interactive questions with tactile option keycaps and live countdown.
 * Strictly uses .textContent / DOM APIs (zero innerHTML).
 */

export function initQuestionBanner() {
  const bannerEl = document.getElementById("question-banner");
  const promptEl = document.getElementById("question-banner-prompt");
  const targetEl = document.getElementById("question-banner-target");
  const countdownEl = document.getElementById("question-banner-countdown");
  const actionsEl = document.getElementById("question-banner-actions");

  if (!bannerEl || !promptEl || !targetEl || !countdownEl || !actionsEl) {
    return { sync() {}, tick() {} };
  }

  let currentQ = null;
  let renderedKey = "";
  let busy = false;

  async function submitAnswer(qid, payload) {
    if (busy) return;
    busy = true;
    for (const btn of actionsEl.querySelectorAll("button")) btn.disabled = true;
    try {
      await fetch(`/api/questions/${encodeURIComponent(String(qid))}/answer`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch {
      // Snapshot/WS will reconcile state
    } finally {
      busy = false;
      for (const btn of actionsEl.querySelectorAll("button")) btn.disabled = false;
    }
  }

  function updateCountdown(nowMs) {
    if (!currentQ) return;
    const remSec = Math.max(0, Math.ceil((currentQ.expiresAtMs - nowMs) / 1000));
    countdownEl.textContent = `${remSec}s`;
  }

  function sync(activeQuestion) {
    if (!activeQuestion || activeQuestion.status !== "pending") {
      currentQ = null;
      renderedKey = "";
      bannerEl.hidden = true;
      actionsEl.replaceChildren();
      return;
    }

    currentQ = activeQuestion;
    bannerEl.hidden = false;
    promptEl.textContent = activeQuestion.prompt;
    targetEl.textContent = String(activeQuestion.target || "all").toUpperCase();
    updateCountdown(Date.now());

    const key = `${activeQuestion.id}:${(activeQuestion.options || []).join("|")}`;
    if (key === renderedKey) return;
    renderedKey = key;

    const frag = document.createDocumentFragment();
    (activeQuestion.options || []).forEach((opt, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = idx === 0 ? "btn btn-primary btn-sm qa-opt-btn" : "btn btn-sm qa-opt-btn";
      btn.dataset.qaIndex = String(idx);
      btn.textContent = opt;
      btn.addEventListener("click", () => void submitAnswer(activeQuestion.id, { index: idx }));
      frag.appendChild(btn);
    });

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "btn btn-ghost btn-sm qa-cancel-btn";
    cancelBtn.dataset.qaCancel = "true";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () =>
      void submitAnswer(activeQuestion.id, { cancelled: true }),
    );
    frag.appendChild(cancelBtn);

    actionsEl.replaceChildren(frag);
  }

  return { sync, tick: updateCountdown };
}
