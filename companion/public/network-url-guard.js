/**
 * Companion URL auto-fill, plain-English reachability guard, and
 * :user-invalid / ARIA form validation helpers (zero innerHTML).
 */

const supportsUserInvalid =
  typeof CSS !== "undefined" && CSS.supports("selector(:user-invalid)");

export function isValidCompanionUrl(rawUrl) {
  return /^https?:\/\/.+/i.test((rawUrl || "").trim());
}

export function isLoopbackHost(rawUrl) {
  try {
    const h = new URL(rawUrl).hostname.toLowerCase();
    return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]";
  } catch {
    return false;
  }
}

export function pickBestAutoUrl(data) {
  const port = data?.port || 4242;
  const lanIp = Array.isArray(data?.lanIps) && data.lanIps.length > 0 ? data.lanIps[0] : "";
  const ts = data?.tailscale || {};
  const tsRunning = Boolean(ts.running && ts.dnsName);
  if (tsRunning && ts.funnelActive) return `https://${ts.dnsName}`;
  if (data?.allowLan && lanIp) return `http://${lanIp}:${port}`;
  if (lanIp) return `http://${lanIp}:${port}`;
  if (tsRunning) return `https://${ts.dnsName}`;
  return "";
}

export function linkFieldError(el, shown) {
  const errorId = el?.dataset?.error;
  if (!errorId) return;
  const ids = (el.getAttribute("aria-describedby") || "")
    .split(/\s+/)
    .filter((id) => id && id !== errorId);
  if (shown) ids.push(errorId);
  if (ids.length) el.setAttribute("aria-describedby", ids.join(" "));
  else el.removeAttribute("aria-describedby");
}

export function syncCompanionUrlAria(urlInput, touched, forceInvalid = false) {
  if (!urlInput) return;
  const valid = urlInput.validity.valid && isValidCompanionUrl(urlInput.value);
  const nativeInvalid = supportsUserInvalid && urlInput.matches(":user-invalid");
  const showInvalid = !valid && (forceInvalid || nativeInvalid || (!supportsUserInvalid && touched));
  urlInput.classList.toggle(
    "user-invalid-fallback",
    !valid && (forceInvalid || (!supportsUserInvalid && touched)),
  );
  urlInput.setAttribute("aria-invalid", showInvalid ? "true" : "false");
  linkFieldError(urlInput, showInvalid);
}

export function renderUrlReachabilityGuard(urlGuardEl, rawUrl, status, options = {}) {
  if (!urlGuardEl) return;
  const raw = (rawUrl || "").trim();
  const port = status?.port || 4242;
  const allowLan = Boolean(status?.allowLan);
  const ts = status?.tailscale || {};
  let kind = "ok";
  let text = "";
  let copyCmd = "";
  let showEnableFunnel = false;

  if (!raw || !isValidCompanionUrl(raw)) {
    kind = "warn";
    text =
      "Enter or click Use Home Wi-Fi URL / Use Tailscale URL so boards know where to reach this Mac.";
  } else if (/\.ts\.net\b/i.test(raw)) {
    if (ts.funnelActive) {
      text = "Ready — Tailscale Funnel is ON. Wi-Fi boards can reach this Mac from anywhere.";
    } else {
      kind = "warn";
      copyCmd = `tailscale funnel --bg ${port}`;
      showEnableFunnel = Boolean(ts.running && typeof options.onEnableFunnel === "function");
      text = `Tailscale Funnel is OFF. Run: ${copyCmd}`;
    }
  } else if (isLoopbackHost(raw)) {
    text = "Local test URL set (note: physical ESP32 boards cannot reach 127.0.0.1).";
  } else if (/^http:\/\//i.test(raw)) {
    if (allowLan) {
      text = "Ready — Home Wi-Fi LAN is ON. Boards on your home Wi-Fi can connect right away.";
    } else {
      kind = "warn";
      copyCmd = "./hooks/swarm-daemon install --port auto --lan";
      text = `Home Wi-Fi access is OFF (daemon is localhost-only). Run: ${copyCmd}`;
    }
  } else {
    text = "Ready — Custom HTTPS Companion URL set.";
  }

  urlGuardEl.hidden = false;
  urlGuardEl.classList.toggle("ok", kind === "ok");
  urlGuardEl.classList.toggle("warn", kind === "warn");

  const frag = document.createDocumentFragment();
  const span = document.createElement("span");
  span.className = "net-url-guard-text";
  span.textContent = text;
  frag.appendChild(span);

  if (showEnableFunnel || copyCmd) {
    const actions = document.createElement("div");
    actions.className = "net-inline-actions";
    if (showEnableFunnel) {
      const enableBtn = document.createElement("button");
      enableBtn.type = "button";
      enableBtn.className = "btn btn-primary btn-sm";
      enableBtn.dataset.action = "enable-funnel-guard";
      enableBtn.textContent = "Turn On Funnel";
      enableBtn.addEventListener("click", () => options.onEnableFunnel());
      actions.appendChild(enableBtn);
    }
    if (copyCmd) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-ghost btn-sm";
      btn.dataset.action = "copy-fix-cmd";
      btn.textContent = "Copy Cmd";
      btn.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(copyCmd);
          btn.textContent = "Copied!";
          setTimeout(() => {
            btn.textContent = "Copy Cmd";
          }, 1400);
        } catch {
          btn.textContent = "Select & Copy";
        }
      });
      actions.appendChild(btn);
    }
    frag.appendChild(actions);
  }
  urlGuardEl.replaceChildren(frag);
}
