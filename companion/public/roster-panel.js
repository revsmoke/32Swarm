/**
 * Dynamic Swarm Roster HUD controls tucked inside the Add & Flash Swarm Face bay.
 * Strictly uses .textContent / DOM APIs (zero innerHTML).
 */

export function initRosterPanel() {
  const removedWrapEl = document.getElementById("roster-removed-wrap");
  const removedListEl = document.getElementById("roster-removed-list");
  const addFormEl = document.getElementById("roster-add-form");
  const macInputEl = document.getElementById("roster-add-mac");
  const kindSelectEl = document.getElementById("roster-add-kind");
  const addBtnEl = document.getElementById("roster-add-btn");
  const feedbackEl = document.getElementById("roster-feedback");

  if (!removedWrapEl || !removedListEl || !addFormEl || !macInputEl || !kindSelectEl || !addBtnEl) {
    return { sync() {} };
  }

  let busy = false;

  function showFeedback(text, kind = "info") {
    if (!feedbackEl) return;
    if (!text) {
      feedbackEl.hidden = true;
      feedbackEl.textContent = "";
      return;
    }
    feedbackEl.hidden = false;
    feedbackEl.classList.toggle("err", kind === "err");
    feedbackEl.classList.toggle("ok", kind === "ok");
    feedbackEl.textContent = text;
  }

  async function addNode(mac, kind) {
    if (busy) return;
    busy = true;
    addBtnEl.disabled = true;
    showFeedback("");
    try {
      const res = await fetch("/api/swarm/nodes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mac, kind }),
      });
      const data = await res.json();
      if (!res.ok) {
        showFeedback(data.error || `Add failed (HTTP ${res.status})`, "err");
        return;
      }
      macInputEl.value = "";
      showFeedback(`Added ${kind === "super" ? "SUPER-SAT" : "Swarm Face"} (${mac.toUpperCase()})`, "ok");
    } catch (err) {
      showFeedback(err instanceof Error ? err.message : "Failed to add node", "err");
    } finally {
      busy = false;
      addBtnEl.disabled = false;
    }
  }

  function sync(removedNodes) {
    const list = Array.isArray(removedNodes) ? removedNodes : [];
    if (list.length === 0) {
      removedWrapEl.hidden = true;
      removedListEl.replaceChildren();
      return;
    }

    const nowMs = Date.now();
    const frag = document.createDocumentFragment();
    for (const item of list) {
      const row = document.createElement("div");
      row.className = "roster-removed-row";
      row.dataset.mac = item.mac;

      const info = document.createElement("div");
      info.className = "flash-new-info";

      const kindBadge = document.createElement("span");
      kindBadge.className = item.kind === "super" ? "super-badge" : "role-badge";
      kindBadge.textContent = item.kind === "super" ? "SUPER-SAT" : "SWARM FACE";

      const labelEl = document.createElement("span");
      labelEl.className = "flash-new-title";
      const slotPrefix = item.lastSlot > 0 ? `#${item.lastSlot} ` : "";
      labelEl.textContent = item.lastLabel ? `${slotPrefix}${item.lastLabel}` : `${slotPrefix}${item.mac.slice(-5)}`;

      const macEl = document.createElement("span");
      macEl.className = "mono-meta";
      macEl.textContent = item.mac;

      info.append(kindBadge, labelEl, macEl);

      const isNearby = typeof item.lastHeardMs === "number" && nowMs - item.lastHeardMs <= 20000;
      if (isNearby) {
        const nearbyBadge = document.createElement("span");
        nearbyBadge.className = "wifi-badge";
        nearbyBadge.textContent =
          typeof item.lastRssi === "number" ? `NEARBY ${item.lastRssi} dBm` : "NEARBY";
        info.appendChild(nearbyBadge);
      }

      const restoreBtn = document.createElement("button");
      restoreBtn.type = "button";
      restoreBtn.className = "btn btn-primary btn-sm";
      restoreBtn.dataset.action = "restore-node";
      restoreBtn.textContent = "Add to Swarm";
      restoreBtn.addEventListener("click", () => void addNode(item.mac, item.kind));

      row.append(info, restoreBtn);
      frag.appendChild(row);
    }

    removedWrapEl.hidden = false;
    removedListEl.replaceChildren(frag);
  }

  addFormEl.addEventListener("submit", (e) => {
    e.preventDefault();
    const mac = (macInputEl.value || "").trim();
    if (!mac) {
      showFeedback("Enter a MAC address (AA:BB:CC:DD:EE:FF).", "err");
      return;
    }
    void addNode(mac, kindSelectEl.value === "super" ? "super" : "face");
  });

  return { sync };
}
