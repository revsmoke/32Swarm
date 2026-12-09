/**
 * Command Deck bar controller: Note (Micro-Message) and Ask (Interactive Hardware Questions).
 * Strictly uses .textContent / DOM APIs (zero innerHTML).
 */

export function initMicroMessageBar() {
  const form = document.getElementById("msg-form");
  const modeNoteBtn = document.getElementById("cmd-mode-note");
  const modeAskBtn = document.getElementById("cmd-mode-ask");
  const targetEl = document.getElementById("msg-target");
  const titleEl = document.getElementById("msg-title");
  const textEl = document.getElementById("msg-text");
  const durEl = document.getElementById("msg-duration");
  const sendBtn = document.getElementById("msg-send-btn");
  const askPromptEl = document.getElementById("ask-prompt");
  const askOptionsEl = document.getElementById("ask-options");
  const askTimeoutEl = document.getElementById("ask-timeout");
  const askSendBtn = document.getElementById("ask-send-btn");
  const statusEl = document.getElementById("msg-status");

  if (!form || !targetEl || !textEl || !sendBtn) return { syncBoards() {} };

  let mode = "note";
  const noteControls = Array.from(form.querySelectorAll('[data-mode-group="note"]'));
  const askControls = Array.from(form.querySelectorAll('[data-mode-group="ask"]'));

  function setMode(next) {
    mode = next === "ask" ? "ask" : "note";
    modeNoteBtn?.setAttribute("aria-pressed", String(mode === "note"));
    modeAskBtn?.setAttribute("aria-pressed", String(mode === "ask"));
    for (const el of noteControls) el.hidden = mode !== "note";
    for (const el of askControls) el.hidden = mode !== "ask";
    if (statusEl) statusEl.textContent = "";
  }

  modeNoteBtn?.addEventListener("click", () => setMode("note"));
  modeAskBtn?.addEventListener("click", () => setMode("ask"));

  function syncBoards(boards) {
    if (document.activeElement === targetEl) return;
    const prev = targetEl.value || "all";
    const frag = document.createDocumentFragment();

    const addOpt = (val, label) => {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = label;
      frag.appendChild(opt);
    };

    addOpt("all", "All Boards");
    addOpt("super", "Super-Nodes Only");
    for (const b of boards || []) {
      const tag = b.label ? ` (${b.label})` : "";
      addOpt(String(b.slot), `Board #${b.slot}${tag}`);
    }

    targetEl.replaceChildren(frag);
    const hasPrev = Array.from(targetEl.options).some((o) => o.value === prev);
    targetEl.value = hasPrev ? prev : "all";
  }

  async function submitNote() {
    const text = (textEl.value || "").trim();
    if (!text) {
      if (statusEl) statusEl.textContent = "Enter a message first.";
      return;
    }

    sendBtn.disabled = true;
    const rawTarget = targetEl.value || "all";
    const target = /^\d+$/.test(rawTarget) ? Number.parseInt(rawTarget, 10) : rawTarget;
    const durationMs = Number.parseInt(durEl?.value || "8000", 10) || 8000;
    const title = (titleEl?.value || "").trim();

    try {
      const res = await fetch("/api/boards/message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target, ...(title ? { title } : {}), text, durationMs }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      textEl.value = "";
      if (statusEl) {
        statusEl.textContent = `Sent "${data.title}" -> ${data.target} (${Math.round((data.durationMs || 8000) / 1000)}s)`;
      }
    } catch (err) {
      if (statusEl) {
        statusEl.textContent = err instanceof Error ? `Send failed: ${err.message}` : "Send failed";
      }
    } finally {
      sendBtn.disabled = false;
    }
  }

  async function submitQuestion() {
    const prompt = (askPromptEl?.value || "").trim();
    if (!prompt) {
      if (statusEl) statusEl.textContent = "Enter a question first.";
      return;
    }
    const rawOpts = (askOptionsEl?.value || "Yes, No")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 4);
    if (rawOpts.length < 2) {
      if (statusEl) statusEl.textContent = "Enter 2-4 comma-separated options.";
      return;
    }

    if (askSendBtn) askSendBtn.disabled = true;
    const rawTarget = targetEl.value || "all";
    const target = /^\d+$/.test(rawTarget) ? Number.parseInt(rawTarget, 10) : rawTarget;
    const timeoutMs = Number.parseInt(askTimeoutEl?.value || "60000", 10) || 60000;

    try {
      const res = await fetch("/api/questions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target, prompt, options: rawOpts, timeoutMs }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (askPromptEl) askPromptEl.value = "";
      if (statusEl) {
        statusEl.textContent = `Asked #${data.question.id} -> ${data.question.target} (${Math.round(timeoutMs / 1000)}s)`;
      }
    } catch (err) {
      if (statusEl) {
        statusEl.textContent = err instanceof Error ? `Ask failed: ${err.message}` : "Ask failed";
      }
    } finally {
      if (askSendBtn) askSendBtn.disabled = false;
    }
  }

  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    void (mode === "ask" ? submitQuestion() : submitNote());
  });
  return { syncBoards };
}
