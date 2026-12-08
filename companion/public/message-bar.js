/**
 * Micro-Message bar controller for beaming timed popups onto physical OLEDs + Super-Nodes.
 * Strictly uses .textContent / DOM APIs (zero innerHTML).
 */

export function initMicroMessageBar() {
  const form = document.getElementById("msg-form");
  const targetEl = document.getElementById("msg-target");
  const titleEl = document.getElementById("msg-title");
  const textEl = document.getElementById("msg-text");
  const durEl = document.getElementById("msg-duration");
  const sendBtn = document.getElementById("msg-send-btn");
  const statusEl = document.getElementById("msg-status");

  if (!form || !targetEl || !textEl || !sendBtn) return { syncBoards() {} };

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

  async function submitMessage(ev) {
    ev.preventDefault();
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
        body: JSON.stringify({
          target,
          ...(title ? { title } : {}),
          text,
          durationMs,
        }),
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

  form.addEventListener("submit", (ev) => void submitMessage(ev));
  return { syncBoards };
}
