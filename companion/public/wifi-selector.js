/**
 * Smart 2.4 GHz Wi-Fi <select> & ESP32 compatibility banner renderer.
 * All dynamic content rendered strictly via .textContent / DOM APIs (zero innerHTML).
 */

export const CUSTOM_SSID_VALUE = "__custom__";

function compatIcon(level) {
  if (level === "ok") return "✓";
  if (level === "incompatible") return "⛔";
  return "⚠";
}

function shortAuth(auth) {
  if (!auth) return "";
  return auth
    .replace(/^WPA2_WPA3_PSK$/i, "WPA2/3")
    .replace(/^WPA2_PSK$/i, "WPA2")
    .replace(/^WPA3_PSK$/i, "WPA3")
    .replace(/^WPA2_ENTERPRISE$/i, "802.1X")
    .replace(/^WPA_WPA2_PSK$/i, "WPA/2");
}

export function formatWifiOptionLabel(net) {
  const icon = compatIcon(net.compat?.level);
  if (net.seenByEsp32) {
    const parts = [net.ssid];
    if (net.isCurrentMac) parts.push("(Mac)");
    if (net.channel) parts.push(`Ch ${net.channel}`);
    if (typeof net.rssi === "number") parts.push(`${net.rssi} dBm`);
    const sec = shortAuth(net.auth);
    if (sec) parts.push(sec);
    return `${parts.join(" · ")} ${icon}`;
  }

  const tags = [];
  if (net.isCurrentMac) tags.push(net.isCurrentInferred ? "Mac Current*" : "Mac Current");
  else if (net.source === "mac") tags.push("Mac Saved");
  else if (net.isSaved) tags.push("Saved");
  if (net.band) tags.push(net.band);
  else if (net.channel) tags.push(`Ch ${net.channel}`);

  const suffix = tags.length > 0 ? ` (${tags.join(" · ")})` : "";
  return `${net.ssid}${suffix} ${icon}`;
}

export function evaluateCustomSsidClient(ssid, espScanCount) {
  const clean = ssid.trim();
  if (!clean) return null;
  const inc = [];
  const warn = [];

  if (/(?:^|[-_\s.])(5g|5ghz|6g|6ghz|6e|mlo)$/i.test(clean)) {
    inc.push(
      "ESP32 only supports 2.4 GHz Wi-Fi (802.11 b/g/n) — 5 GHz / 6 GHz / MLO networks will not connect.",
    );
  }
  if (/^eduroam$/i.test(clean)) {
    inc.push("Enterprise (802.1X) networks are not supported by ESP32 SSID/password provisioning.");
  }
  if (new TextEncoder().encode(clean).length > 32) {
    inc.push("SSID exceeds the 32-byte Wi-Fi maximum length.");
  }
  if (/xfinitywifi|guest|hotel|airport/i.test(clean)) {
    warn.push("Open or captive-portal networks cannot complete browser login prompts on an ESP32.");
  }
  if (/[^\x20-\x7E]/.test(clean)) {
    warn.push(
      "SSID contains non-ASCII characters (like curly apostrophes), which can mismatch typed credentials.",
    );
  }
  if (espScanCount > 0 && inc.length === 0) {
    warn.push(
      "Not heard by the ESP32's 2.4 GHz radio nearby (may be 5/6 GHz-only or out of range).",
    );
  }

  if (inc.length > 0) return { level: "incompatible", reasons: [...inc, ...warn] };
  if (warn.length > 0) return { level: "warn", reasons: warn };
  return { level: "ok", reasons: ["Looks compatible (run 2.4 GHz scan to verify signal)"] };
}

export function populateWifiSelect({
  ssidSelect,
  ssidCustomInput,
  wifi,
  savedSsid,
  userSelectedSsid,
}) {
  const prevValue = userSelectedSsid ? ssidSelect.value : "";
  const prevCustom = ssidCustomInput ? ssidCustomInput.value : "";
  const networks = Array.isArray(wifi?.networks) ? wifi.networks : [];

  const espNets = networks.filter((n) => n.seenByEsp32);
  const macNets = networks.filter((n) => !n.seenByEsp32 && n.source === "mac");
  const otherSaved = networks.filter((n) => !n.seenByEsp32 && n.source !== "mac");

  const frag = document.createDocumentFragment();
  const availableValues = new Set();

  const appendGroup = (label, list) => {
    if (list.length === 0) return;
    const grp = document.createElement("optgroup");
    grp.label = label;
    for (const net of list) {
      const opt = document.createElement("option");
      opt.value = net.ssid;
      opt.textContent = formatWifiOptionLabel(net);
      grp.appendChild(opt);
      availableValues.add(net.ssid);
    }
    frag.appendChild(grp);
  };

  appendGroup("Live 2.4 GHz (ESP32 Verified)", espNets);
  appendGroup("This Mac's Wi-Fi", macNets);

  const otherGrp = document.createElement("optgroup");
  otherGrp.label = "Other";
  for (const net of otherSaved) {
    const opt = document.createElement("option");
    opt.value = net.ssid;
    opt.textContent = formatWifiOptionLabel(net);
    otherGrp.appendChild(opt);
    availableValues.add(net.ssid);
  }
  const customOpt = document.createElement("option");
  customOpt.value = CUSTOM_SSID_VALUE;
  customOpt.textContent = "Custom SSID…";
  otherGrp.appendChild(customOpt);
  frag.appendChild(otherGrp);

  ssidSelect.replaceChildren(frag);

  const desired =
    prevValue === CUSTOM_SSID_VALUE
      ? CUSTOM_SSID_VALUE
      : prevValue && availableValues.has(prevValue)
        ? prevValue
        : wifi?.defaultSsid && availableValues.has(wifi.defaultSsid)
          ? wifi.defaultSsid
          : savedSsid && availableValues.has(savedSsid)
            ? savedSsid
            : availableValues.size > 0
              ? Array.from(availableValues)[0]
              : CUSTOM_SSID_VALUE;

  ssidSelect.value = desired;
  if (ssidCustomInput) {
    ssidCustomInput.hidden = desired !== CUSTOM_SSID_VALUE;
    if (desired === CUSTOM_SSID_VALUE && !prevCustom && savedSsid) {
      ssidCustomInput.value = savedSsid;
    }
  }
}

export function renderWifiCompatBanner({ wifiCompatEl, ssid, wifi, onSwitchRecommended }) {
  if (!wifiCompatEl) return;
  if (!ssid) {
    wifiCompatEl.hidden = true;
    wifiCompatEl.replaceChildren();
    return;
  }

  const networks = wifi?.networks || [];
  const match = networks.find((n) => n.ssid === ssid);
  const compat = match?.compat || evaluateCustomSsidClient(ssid, wifi?.espScanCount || 0);
  if (!compat) {
    wifiCompatEl.hidden = true;
    return;
  }

  wifiCompatEl.hidden = false;
  wifiCompatEl.classList.remove("ok", "warn", "incompatible");
  wifiCompatEl.classList.add(compat.level);

  const frag = document.createDocumentFragment();
  const head = document.createElement("div");
  head.className = "wifi-compat-head";
  head.textContent =
    compat.level === "ok"
      ? `✓ ESP32 Compatible — ${ssid}`
      : compat.level === "incompatible"
        ? `⛔ Incompatible with ESP32 — ${ssid}`
        : `⚠ Heads Up for ESP32 — ${ssid}`;
  frag.appendChild(head);

  const ul = document.createElement("ul");
  ul.className = "wifi-compat-list";
  for (const reason of compat.reasons || []) {
    const li = document.createElement("li");
    li.textContent = reason;
    ul.appendChild(li);
  }
  frag.appendChild(ul);

  const rec = wifi?.recommendedAlternative;
  if (compat.level !== "ok" && rec && rec !== ssid) {
    const actions = document.createElement("div");
    actions.className = "wifi-compat-actions";
    const switchBtn = document.createElement("button");
    switchBtn.type = "button";
    switchBtn.className = "btn btn-primary btn-sm";
    switchBtn.dataset.action = "switch-wifi-rec";
    switchBtn.textContent = `Switch to ${rec} (2.4 GHz)`;
    switchBtn.addEventListener("click", () => onSwitchRecommended(rec));
    actions.appendChild(switchBtn);
    frag.appendChild(actions);
  }

  wifiCompatEl.replaceChildren(frag);
}
