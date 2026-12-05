/**
 * Local-only Wi-Fi & Tailscale Admin panel controller.
 * All dynamic content rendered strictly via .textContent / DOM APIs (zero innerHTML).
 */

export function initNetworkPanel() {
  const refreshBtn = document.getElementById("net-refresh-btn");
  const lanBadgeEl = document.getElementById("net-lan-badge");
  const lanIpEl = document.getElementById("net-lan-ip");
  const useLanBtn = document.getElementById("net-use-lan");
  const tsBadgeEl = document.getElementById("net-ts-badge");
  const tsDnsEl = document.getElementById("net-ts-dns");
  const useTsBtn = document.getElementById("net-use-ts");
  const copyFunnelBtn = document.getElementById("net-copy-funnel");
  const funnelCmdEl = document.getElementById("net-funnel-cmd");

  const ssidInput = document.getElementById("net-ssid");
  const passInput = document.getElementById("net-pass");
  const urlInput = document.getElementById("net-url");
  const tokenInput = document.getElementById("net-token");
  const genTokenBtn = document.getElementById("net-gen-token");
  const usbListEl = document.getElementById("net-usb-list");

  const saveBtn = document.getElementById("net-save-btn");
  const pushBtn = document.getElementById("net-push-btn");
  const clearBtn = document.getElementById("net-clear-btn");
  const feedbackEl = document.getElementById("net-feedback");

  if (!refreshBtn || !usbListEl) return;

  let latestStatus = null;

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

  function generateHexToken() {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }

  function renderUsbList(usbBoards) {
    if (!Array.isArray(usbBoards) || usbBoards.length === 0) {
      const span = document.createElement("span");
      span.className = "mono-meta";
      span.textContent = "No Espressif USB boards detected (plug in via USB-C and click Refresh Ports).";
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

      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.value = board.path;
      cb.checked = hadPrevious ? prevChecked.has(board.path) : true;

      const shortPort = board.path.replace(/^\/dev\/cu\./, "");
      const text = document.createElement("span");
      text.textContent = shortPort;

      label.append(cb, text);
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

    lanBadgeEl.textContent = data.allowLan ? "LAN ON (0.0.0.0)" : "LOCAL (127.0.0.1)";
    lanBadgeEl.classList.toggle("conductor", Boolean(data.allowLan));
    lanIpEl.textContent = lanIp ? `http://${lanIp}:${port}` : "No LAN IPv4 detected";
    useLanBtn.disabled = !lanIp;

    const ts = data.tailscale || {};
    const tsRunning = Boolean(ts.running && ts.dnsName);
    tsBadgeEl.textContent = tsRunning
      ? ts.funnelActive
        ? "Connected · Funnel ON"
        : "Connected"
      : "Offline";
    tsBadgeEl.classList.toggle("conductor", tsRunning);
    tsDnsEl.textContent = tsRunning ? `https://${ts.dnsName}` : "Tailscale not running";
    useTsBtn.disabled = !tsRunning;
    funnelCmdEl.textContent = `tailscale funnel --bg ${port}`;

    const cfg = data.config || {};
    if (document.activeElement !== ssidInput && !ssidInput.value) {
      ssidInput.value = cfg.ssid || "";
    }
    if (document.activeElement !== urlInput && !urlInput.value) {
      urlInput.value = cfg.url || "";
    }
    passInput.placeholder = cfg.hasPassword ? "Saved (leave blank to keep)" : "Wi-Fi password";
    tokenInput.placeholder = cfg.hasToken ? "Saved (leave blank to keep)" : "Optional Bearer token";

    renderUsbList(data.usbBoards || []);
  }

  async function refreshStatus() {
    try {
      const res = await fetch("/api/network/status");
      if (!res.ok) {
        showFeedback([`Network admin unavailable (HTTP ${res.status})`], true);
        return;
      }
      const data = await res.json();
      applyNetworkStatus(data);
    } catch {
      showFeedback(["Failed to query /api/network/status"], true);
    }
  }

  function getSelectedPorts() {
    return Array.from(usbListEl.querySelectorAll('input[type="checkbox"]:checked')).map(
      (el) => el.value,
    );
  }

  async function saveConfig() {
    const payload = {
      ssid: ssidInput.value.trim(),
      url: urlInput.value.trim(),
    };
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
    passInput.placeholder = data.config?.hasPassword ? "Saved (leave blank to keep)" : "Wi-Fi password";
    tokenInput.placeholder = data.config?.hasToken ? "Saved (leave blank to keep)" : "Optional Bearer token";
    return data.config;
  }

  async function pushToUsb(clear = false) {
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
    const lines = (data.results || []).map((r) => {
      const shortName = r.port.replace(/^\/dev\/cu\.usbmodem/, "").replace(/^\/dev\/cu\./, "");
      return `${shortName} ${r.ok ? "✓" : "✗"} ${r.message}`;
    });
    showFeedback(lines.length ? lines : ["Done"], !data.ok);
  }

  refreshBtn.addEventListener("click", () => void refreshStatus());

  useLanBtn.addEventListener("click", () => {
    const ip = latestStatus?.lanIps?.[0];
    const port = latestStatus?.port || 4242;
    if (ip) urlInput.value = `http://${ip}:${port}`;
  });

  useTsBtn.addEventListener("click", () => {
    const dns = latestStatus?.tailscale?.dnsName;
    if (dns) urlInput.value = `https://${dns}`;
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

  genTokenBtn.addEventListener("click", () => {
    tokenInput.value = generateHexToken();
    tokenInput.type = "text";
    showFeedback(["Generated 32-char Bearer token — click Save Config to activate immediately."]);
  });

  saveBtn.addEventListener("click", async () => {
    try {
      const cfg = await saveConfig();
      tokenInput.type = "password";
      showFeedback([`Config saved (SSID: ${cfg.ssid || "-"}, Token: ${cfg.hasToken ? "active" : "off"})`]);
    } catch (err) {
      showFeedback([err instanceof Error ? err.message : "Save failed"], true);
    }
  });

  pushBtn.addEventListener("click", async () => {
    try {
      await saveConfig();
      tokenInput.type = "password";
      await pushToUsb(false);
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
