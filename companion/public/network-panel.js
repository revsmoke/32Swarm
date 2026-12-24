/**
 * Local-only Wi-Fi & Tailscale Admin panel controller.
 * All dynamic content rendered strictly via .textContent / DOM APIs (zero innerHTML).
 */

import {
  CUSTOM_SSID_VALUE,
  populateWifiSelect,
  renderWifiCompatBanner,
} from "./wifi-selector.js";
import {
  isValidCompanionUrl,
  pickBestAutoUrl,
  renderUrlReachabilityGuard,
  syncCompanionUrlAria,
} from "./network-url-guard.js";

export function initNetworkPanel() {
  const refreshBtn = document.getElementById("net-refresh-btn");
  const lanBadgeEl = document.getElementById("net-lan-badge");
  const lanIpEl = document.getElementById("net-lan-ip");
  const useLanBtn = document.getElementById("net-use-lan");
  const tsBadgeEl = document.getElementById("net-ts-badge");
  const tsDnsEl = document.getElementById("net-ts-dns");
  const toggleFunnelBtn = document.getElementById("net-toggle-funnel");
  const useTsBtn = document.getElementById("net-use-ts");
  const copyFunnelBtn = document.getElementById("net-copy-funnel");
  const funnelCmdEl = document.getElementById("net-funnel-cmd");

  const ssidSelect = document.getElementById("net-ssid-select");
  const scanWifiBtn = document.getElementById("net-scan-wifi");
  const ssidCustomInput = document.getElementById("net-ssid-custom");
  const wifiCompatEl = document.getElementById("net-wifi-compat");
  const passInput = document.getElementById("net-pass");
  const urlInput = document.getElementById("net-url");
  const urlGuardEl = document.getElementById("net-url-guard");
  const tokenInput = document.getElementById("net-token");
  const genTokenBtn = document.getElementById("net-gen-token");
  const usbListEl = document.getElementById("net-usb-list");

  const saveBtn = document.getElementById("net-save-btn");
  const pushBtn = document.getElementById("net-push-btn");
  const clearBtn = document.getElementById("net-clear-btn");
  const feedbackEl = document.getElementById("net-feedback");

  if (!refreshBtn || !usbListEl || !ssidSelect) return;

  let latestStatus = null;
  let latestWifi = null;
  let userSelectedSsid = false;
  let userEditedUrl = false;
  let urlTouched = false;
  let funnelBusy = false;

  const syncUrlAria = (forceInvalid = false) => syncCompanionUrlAria(urlInput, urlTouched, forceInvalid);
  const updateUrlGuard = () =>
    renderUrlReachabilityGuard(urlGuardEl, urlInput?.value, latestStatus, {
      onEnableFunnel: () => void toggleTailscaleFunnel(true),
    });

  function syncFunnelButton(ts) {
    if (!toggleFunnelBtn) return;
    const tsRunning = Boolean(ts?.running && ts?.dnsName);
    const active = Boolean(ts?.funnelActive);
    toggleFunnelBtn.disabled = !tsRunning || funnelBusy;
    toggleFunnelBtn.setAttribute("aria-pressed", String(active));
    toggleFunnelBtn.classList.toggle("btn-primary", tsRunning && !active);
    if (!funnelBusy) {
      toggleFunnelBtn.textContent = active ? "Turn Off Funnel" : "Turn On Funnel";
    }
  }

  async function toggleTailscaleFunnel(targetEnabled) {
    if (funnelBusy) return;
    funnelBusy = true;
    if (toggleFunnelBtn) {
      toggleFunnelBtn.disabled = true;
      toggleFunnelBtn.textContent = targetEnabled ? "Turning On…" : "Turning Off…";
    }
    try {
      const res = await fetch("/api/network/tailscale/funnel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: Boolean(targetEnabled) }),
      });
      const data = await res.json();
      await refreshStatus();
      if (data.ok && targetEnabled && !userEditedUrl && data.tailscale?.dnsName) {
        urlInput.value = `https://${data.tailscale.dnsName}`;
        syncUrlAria(false);
      }
      updateUrlGuard();
      showFeedback(
        [data.message || (data.ok ? "Updated Tailscale Funnel" : "Tailscale Funnel failed")],
        !data.ok,
      );
    } catch (err) {
      showFeedback([err instanceof Error ? err.message : "Tailscale Funnel request failed"], true);
    } finally {
      funnelBusy = false;
      syncFunnelButton(latestStatus?.tailscale);
    }
  }

  function showFeedback(lines, isError = false) {
    feedbackEl.hidden = false;
    feedbackEl.classList.toggle("err", isError);
    const frag = document.createDocumentFragment();
    for (const line of lines) {
      const div = document.createElement("div");
      div.textContent = line;
      frag.appendChild(div);
    }
    feedbackEl.replaceChildren(frag);
  }

  function setTokenPlaceholder(hasToken) {
    tokenInput.placeholder = hasToken
      ? "•••••••• (auto-managed)"
      : "Auto-generated on Save & Push";
  }

  function getActiveSsid() {
    if (ssidSelect.value === CUSTOM_SSID_VALUE) {
      return (ssidCustomInput?.value || "").trim();
    }
    return (ssidSelect.value || "").trim();
  }

  function updateCompatBanner() {
    renderWifiCompatBanner({
      wifiCompatEl,
      ssid: getActiveSsid(),
      wifi: latestWifi,
      onSwitchRecommended: (rec) => {
        userSelectedSsid = true;
        ssidSelect.value = rec;
        if (ssidCustomInput) ssidCustomInput.hidden = true;
        updateCompatBanner();
      },
    });
  }

  function applyWifiData(wifi, savedSsid = "") {
    latestWifi = wifi || {
      networks: [],
      defaultSsid: savedSsid || "",
      recommendedAlternative: null,
      espScanCount: 0,
      lastScanMs: 0,
    };
    populateWifiSelect({
      ssidSelect,
      ssidCustomInput,
      wifi: latestWifi,
      savedSsid,
      userSelectedSsid,
    });
    updateCompatBanner();
  }

  function renderUsbList(usbBoards) {
    if (!Array.isArray(usbBoards) || usbBoards.length === 0) {
      const span = document.createElement("span");
      span.className = "mono-meta";
      span.textContent =
        "No Espressif USB boards detected (plug in via USB-C and click Refresh USB Boards).";
      usbListEl.replaceChildren(span);
      return;
    }

    const prevChecked = new Set(
      Array.from(usbListEl.querySelectorAll('input[type="checkbox"]:checked')).map((el) => el.value),
    );
    const hadPrevious = usbListEl.querySelectorAll('input[type="checkbox"]').length > 0;

    const frag = document.createDocumentFragment();
    for (const board of usbBoards) {
      const label = document.createElement("label");
      label.className = "net-usb-item";
      label.title = board.path;

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.value = board.path;
      cb.checked = hadPrevious ? prevChecked.has(board.path) : true;

      const shortUsb = board.path.replace(/^\/dev\/(?:cu|tty)\./, "");
      const text = document.createElement("span");
      text.textContent = board.displayName || `USB Board (${shortUsb})`;

      label.append(cb, text);
      if (board.displayName && !board.displayName.includes(shortUsb)) {
        const sub = document.createElement("span");
        sub.className = "mono-meta net-usb-sub";
        sub.textContent = shortUsb;
        label.appendChild(sub);
      }
      if (board.isConductor) {
        const badge = document.createElement("span");
        badge.className = "role-badge conductor";
        badge.textContent = "CONDUCTOR";
        label.appendChild(badge);
      }
      frag.appendChild(label);
    }
    usbListEl.replaceChildren(frag);
  }

  function applyNetworkStatus(data) {
    latestStatus = data;
    const port = data.port || 4242;
    const lanIp = Array.isArray(data.lanIps) && data.lanIps.length > 0 ? data.lanIps[0] : "";

    lanBadgeEl.textContent = data.allowLan ? "LAN Ready" : "Local Only (Blocked)";
    lanBadgeEl.classList.toggle("conductor", Boolean(data.allowLan));
    lanBadgeEl.classList.toggle("warn", !data.allowLan);
    lanIpEl.textContent = lanIp ? `http://${lanIp}:${port}` : "No LAN IPv4 detected";
    useLanBtn.disabled = !lanIp;

    const ts = data.tailscale || {};
    const tsRunning = Boolean(ts.running && ts.dnsName);
    tsBadgeEl.textContent = tsRunning ? (ts.funnelActive ? "Funnel Ready" : "Funnel Off") : "Offline";
    tsBadgeEl.classList.toggle("conductor", Boolean(tsRunning && ts.funnelActive));
    tsBadgeEl.classList.toggle("warn", Boolean(tsRunning && !ts.funnelActive));
    tsDnsEl.textContent = tsRunning ? `https://${ts.dnsName}` : "Tailscale not running";
    useTsBtn.disabled = !tsRunning;
    syncFunnelButton(ts);
    funnelCmdEl.textContent = `tailscale funnel --bg ${port}`;

    const cfg = data.config || {};
    applyWifiData(data.wifi, cfg.ssid || "");

    if (!userEditedUrl && document.activeElement !== urlInput) {
      if (cfg.url) urlInput.value = cfg.url;
      else if (!urlInput.value) urlInput.value = pickBestAutoUrl(data);
    }
    syncUrlAria(false);
    updateUrlGuard();
    passInput.placeholder = cfg.hasPassword ? "Saved (leave blank to keep)" : "Wi-Fi password";
    setTokenPlaceholder(Boolean(cfg.hasToken));
    renderUsbList(data.usbBoards || []);
  }

  async function refreshStatus() {
    try {
      const res = await fetch("/api/network/status");
      if (!res.ok) {
        showFeedback([`Network admin unavailable (HTTP ${res.status})`], true);
        return;
      }
      applyNetworkStatus(await res.json());
    } catch {
      showFeedback(["Failed to query /api/network/status"], true);
    }
  }

  async function scanEspWifi() {
    if (!scanWifiBtn) return;
    scanWifiBtn.disabled = true;
    scanWifiBtn.textContent = "Scanning…";
    try {
      const res = await fetch("/api/network/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (!res.ok) throw new Error(`Scan failed (${res.status})`);
      const data = await res.json();
      applyWifiData(data.wifi, latestStatus?.config?.ssid || "");
      const count = data.wifi?.espScanCount || 0;
      showFeedback([
        count > 0
          ? `ESP32 2.4 GHz scan found ${count} network(s).`
          : "No 2.4 GHz networks returned (check Conductor USB connection).",
      ]);
    } catch (err) {
      showFeedback([err instanceof Error ? err.message : "Wi-Fi scan failed"], true);
    } finally {
      scanWifiBtn.disabled = false;
      scanWifiBtn.textContent = "Scan 2.4 GHz";
    }
  }

  function getSelectedPorts() {
    return Array.from(usbListEl.querySelectorAll('input[type="checkbox"]:checked')).map(
      (el) => el.value,
    );
  }

  async function saveConfig() {
    const payload = { ssid: getActiveSsid(), url: urlInput.value.trim() };
    if (passInput.value !== "") payload.pass = passInput.value;
    if (tokenInput.value.trim() !== "") payload.token = tokenInput.value.trim();

    const res = await fetch("/api/network/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) throw new Error(`Save failed (${res.status})`);
    const data = await res.json();
    passInput.value = "";
    tokenInput.value = "";
    passInput.placeholder = data.config?.hasPassword
      ? "Saved (leave blank to keep)"
      : "Wi-Fi password";
    setTokenPlaceholder(Boolean(data.config?.hasToken));
    return data.config;
  }

  async function pushToUsb(clear = false, extraLines = []) {
    const ports = getSelectedPorts();
    if (ports.length === 0) {
      showFeedback(["Select at least one USB board first."], true);
      return;
    }
    const res = await fetch("/api/network/push", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ports, clear }),
    });
    if (!res.ok) throw new Error(`Push failed (${res.status})`);
    const data = await res.json();
    const boardNames = new Map(
      (latestStatus?.usbBoards || []).map((b) => [b.path, b.displayName || ""]),
    );
    const lines = (data.results || []).map((r) => {
      const shortName =
        boardNames.get(r.port) || r.port.replace(/^\/dev\/(?:cu|tty)\./, "");
      return `${shortName} ${r.ok ? "✓" : "✗"} ${r.message}`;
    });
    if (Array.isArray(data.warnings)) {
      for (const w of data.warnings) lines.push(`Warning: ${w}`);
    }
    for (const tip of extraLines) lines.push(tip);
    showFeedback(lines.length ? lines : ["Done"], !data.ok);
  }

  ssidSelect.addEventListener("change", () => {
    userSelectedSsid = true;
    if (ssidCustomInput) {
      const isCustom = ssidSelect.value === CUSTOM_SSID_VALUE;
      ssidCustomInput.hidden = !isCustom;
      if (isCustom) ssidCustomInput.focus();
    }
    updateCompatBanner();
  });
  ssidCustomInput?.addEventListener("input", () => {
    userSelectedSsid = true;
    updateCompatBanner();
  });
  scanWifiBtn?.addEventListener("click", () => void scanEspWifi());
  refreshBtn.addEventListener("click", () => void refreshStatus());

  urlInput?.addEventListener("input", () => {
    userEditedUrl = true;
    urlTouched = true;
    syncUrlAria(false);
    updateUrlGuard();
  });
  urlInput?.addEventListener("blur", () => {
    urlTouched = true;
    syncUrlAria(false);
    updateUrlGuard();
  });
  urlInput?.addEventListener("invalid", () => {
    urlTouched = true;
    syncUrlAria(true);
  });

  useLanBtn.addEventListener("click", () => {
    const ip = latestStatus?.lanIps?.[0];
    if (!ip) return;
    urlInput.value = `http://${ip}:${latestStatus?.port || 4242}`;
    userEditedUrl = true;
    urlTouched = true;
    syncUrlAria(false);
    updateUrlGuard();
  });
  toggleFunnelBtn?.addEventListener("click", () => {
    void toggleTailscaleFunnel(!Boolean(latestStatus?.tailscale?.funnelActive));
  });
  useTsBtn.addEventListener("click", () => {
    const dns = latestStatus?.tailscale?.dnsName;
    if (!dns) return;
    urlInput.value = `https://${dns}`;
    userEditedUrl = true;
    urlTouched = true;
    syncUrlAria(false);
    updateUrlGuard();
  });
  copyFunnelBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(funnelCmdEl.textContent || "");
      copyFunnelBtn.textContent = "Copied!";
      setTimeout(() => {
        copyFunnelBtn.textContent = "Copy Funnel Cmd";
      }, 1400);
    } catch {
      copyFunnelBtn.textContent = "Select & Copy";
    }
  });
  genTokenBtn.addEventListener("click", async () => {
    try {
      const res = await fetch("/api/network/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rotateToken: true }),
      });
      if (!res.ok) throw new Error(`Rotate failed (${res.status})`);
      const data = await res.json();
      tokenInput.value = "";
      tokenInput.type = "password";
      setTokenPlaceholder(Boolean(data.config?.hasToken));
      showFeedback([
        "Rotated Bearer token — click Save & Push to USB Boards to sync boards.",
      ]);
    } catch (err) {
      showFeedback([err instanceof Error ? err.message : "Rotate failed"], true);
    }
  });
  saveBtn.addEventListener("click", async () => {
    try {
      const cfg = await saveConfig();
      tokenInput.type = "password";
      showFeedback([
        `Config saved (SSID: ${cfg.ssid || "-"}, Token: ${cfg.hasToken ? "active" : "off"})`,
      ]);
    } catch (err) {
      showFeedback([err instanceof Error ? err.message : "Save failed"], true);
    }
  });
  pushBtn.addEventListener("click", async () => {
    const ssid = getActiveSsid();
    if (!ssid) {
      showFeedback(["Error: Choose a 2.4 GHz Wi-Fi network first."], true);
      ssidSelect.focus();
      return;
    }
    const rawUrl = (urlInput.value || "").trim();
    if (!rawUrl || !isValidCompanionUrl(rawUrl)) {
      urlTouched = true;
      syncUrlAria(true);
      updateUrlGuard();
      showFeedback(["Error: Companion URL is required (click Use Home Wi-Fi URL or Use Tailscale URL above)."], true);
      urlInput.focus();
      return;
    }
    try {
      const enteredPass = passInput.value;
      const savedCfg = await saveConfig();
      tokenInput.type = "password";
      const netEntry = (latestWifi?.networks || []).find((n) => n.ssid === ssid);
      const isOpenNet = netEntry?.security === "OPEN";
      const tips = !savedCfg?.hasPassword && !enteredPass && !isOpenNet
        ? ["Tip: No Wi-Fi password saved yet (if your network requires one, enter it above and push again)."]
        : [];
      await pushToUsb(false, tips);
    } catch (err) {
      showFeedback([err instanceof Error ? err.message : "Push failed"], true);
    }
  });
  clearBtn.addEventListener("click", async () => {
    try {
      await pushToUsb(true);
    } catch (err) {
      showFeedback([err instanceof Error ? err.message : "Clear failed"], true);
    }
  });

  void refreshStatus();
}
