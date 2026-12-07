import { execFile } from "node:child_process";

export type WifiBand = "2.4GHz" | "5GHz" | "6GHz" | null;
export type WifiCompatLevel = "ok" | "warn" | "incompatible";

export interface WifiCompatResult {
  level: WifiCompatLevel;
  reasons: string[];
}

export interface Esp32WifiAp {
  ssid: string;
  rssi: number;
  ch: number;
  auth: string;
}

export interface MacWifiInfo {
  currentSsid: string | null;
  currentInferred: boolean;
  currentBand: WifiBand;
  currentChannel: number | null;
  currentSecurity: string | null;
  preferredSsids: string[];
}

export interface WifiCompatInput {
  ssid: string;
  source: "esp32" | "mac" | "saved" | "custom";
  isCurrentMac?: boolean;
  band?: WifiBand;
  channel?: number | null;
  rssi?: number;
  auth?: string | null;
  seenByEsp32?: boolean;
  esp32ScanAvailable?: boolean;
}

export interface WifiCandidate {
  ssid: string;
  source: "esp32" | "mac" | "saved";
  isCurrentMac: boolean;
  isCurrentInferred: boolean;
  isSaved: boolean;
  seenByEsp32: boolean;
  band: WifiBand;
  channel: number | null;
  rssi: number | null;
  auth: string | null;
  compat: WifiCompatResult;
}

export interface WifiSummaryPayload {
  macCurrent: MacWifiInfo;
  networks: WifiCandidate[];
  defaultSsid: string;
  recommendedAlternative: string | null;
  espScanCount: number;
  lastScanMs: number;
}

export type ExecCmdFn = (cmd: string, args: string[], timeoutMs: number) => Promise<string>;

const defaultExecCmd: ExecCmdFn = (cmd, args, timeoutMs) =>
  new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, encoding: "utf8" }, (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout);
    });
  });

function parsePreferredNetworks(raw: string, maxCount = 12): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length && out.length < maxCount; i++) {
    const trimmed = (lines[i] ?? "").trim();
    if (!trimmed || (i === 0 && /^preferred networks on/i.test(trimmed)) || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function parseIpconfigSummary(raw: string): {
  linkActive: boolean;
  ssid: string | null;
  security: string | null;
} {
  let linkActive = false;
  let ssid: string | null = null;
  let security: string | null = null;
  for (const line of raw.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z0-9_]+)\s*:\s*(.+?)\s*$/.exec(line);
    if (!m) continue;
    const val = m[2]!.trim();
    if (m[1] === "LinkStatusActive") linkActive = /^true$|^1$|^yes$/i.test(val);
    else if (m[1] === "SSID" && val && !/^<redacted>$/i.test(val)) ssid = val;
    else if (m[1] === "Security" && val && !/^<redacted>$/i.test(val)) security = val;
  }
  return { linkActive, ssid, security };
}

function parseAirportProfiler(raw: string): {
  ssid: string | null;
  band: WifiBand;
  channel: number | null;
  security: string | null;
} {
  const idx = raw.indexOf("Current Network Information:");
  if (idx === -1) return { ssid: null, band: null, channel: null, security: null };

  let ssid: string | null = null;
  let band: WifiBand = null;
  let channel: number | null = null;
  let security: string | null = null;

  for (const line of raw.slice(idx).split(/\r?\n/).slice(1, 25)) {
    if (/^\s*Other Local Wi-Fi Networks:/i.test(line)) break;
    if (!ssid) {
      const nm = /^\s+([^:]+):\s*$/.exec(line);
      if (nm) {
        const name = nm[1]!.trim();
        if (name && !/^<redacted>$/i.test(name)) ssid = name;
        continue;
      }
    }
    const chm = /^\s*Channel:\s*(\d+)(?:\s*\(([^)]+)\))?/i.exec(line);
    if (chm) {
      channel = Number.parseInt(chm[1]!, 10);
      const p = chm[2] ?? "";
      if (/6\s*ghz/i.test(p)) band = "6GHz";
      else if (/5\s*ghz/i.test(p)) band = "5GHz";
      else if (/2(?:\.4)?\s*ghz/i.test(p) || (channel >= 1 && channel <= 14)) band = "2.4GHz";
      else if (channel > 14) band = "5GHz";
      continue;
    }
    const secm = /^\s*Security:\s*(.+?)\s*$/i.exec(line);
    if (secm && !security) security = secm[1]!.trim();
  }
  return { ssid, band, channel, security };
}

export async function inspectMacWifi(
  execCmd: ExecCmdFn = defaultExecCmd,
  platform: NodeJS.Platform = process.platform,
): Promise<MacWifiInfo> {
  if (platform !== "darwin") {
    return {
      currentSsid: null,
      currentInferred: false,
      currentBand: null,
      currentChannel: null,
      currentSecurity: null,
      preferredSsids: [],
    };
  }

  const [prefRaw, ipRaw, profRaw] = await Promise.all([
    execCmd("networksetup", ["-listpreferredwirelessnetworks", "en0"], 1500).catch(() => ""),
    execCmd("ipconfig", ["getsummary", "en0"], 1500).catch(() => ""),
    execCmd("system_profiler", ["SPAirPortDataType"], 2500).catch(() => ""),
  ]);

  const preferredSsids = parsePreferredNetworks(prefRaw);
  const ip = parseIpconfigSummary(ipRaw);
  const prof = parseAirportProfiler(profRaw);
  const explicitSsid = ip.ssid ?? prof.ssid;
  let currentSsid: string | null = explicitSsid;
  let currentInferred = false;

  if (!currentSsid && (ip.linkActive || prof.channel !== null) && preferredSsids.length > 0) {
    currentSsid = preferredSsids[0]!;
    currentInferred = true;
  }

  return {
    currentSsid,
    currentInferred,
    currentBand: prof.band,
    currentChannel: prof.channel,
    currentSecurity: prof.security ?? ip.security,
    preferredSsids,
  };
}

export function evaluateEsp32WifiCompatibility(input: WifiCompatInput): WifiCompatResult {
  const ssid = input.ssid.trim();
  const auth = (input.auth ?? "").trim();
  const inc: string[] = [];
  const warn: string[] = [];

  const isBand5Or6 =
    input.band === "5GHz" ||
    input.band === "6GHz" ||
    (typeof input.channel === "number" && input.channel > 14) ||
    (!input.seenByEsp32 && /(?:^|[-_\s.])(5g|5ghz|6g|6ghz|6e|mlo)$/i.test(ssid));

  if (isBand5Or6) inc.push("ESP32 only supports 2.4 GHz Wi-Fi (802.11 b/g/n) — 5 GHz / 6 GHz / MLO networks will not connect.");
  if ((auth && /enterprise|802\.1x|eap/i.test(auth)) || /^eduroam$/i.test(ssid)) {
    inc.push("Enterprise (802.1X) networks are not supported by ESP32 SSID/password provisioning.");
  }
  if (Buffer.byteLength(ssid, "utf8") > 32) inc.push("SSID exceeds the 32-byte Wi-Fi maximum length.");

  if (auth && /wpa3_sae|wpa3_psk|^wpa3 personal$/i.test(auth) && !/wpa2/i.test(auth)) {
    warn.push("WPA3-only security can fail on some ESP32 configs; prefer a 2.4 GHz WPA2 or WPA2/WPA3 transitional network.");
  }
  if (auth && /^wep$/i.test(auth)) warn.push("WEP is deprecated and unsupported on modern ESP32 firmware.");
  if ((auth && /^open$|^none$/i.test(auth)) || /xfinitywifi|guest|hotel|airport/i.test(ssid)) {
    warn.push("Open or captive-portal networks cannot complete browser login prompts on an ESP32.");
  }
  if (typeof input.channel === "number" && input.channel >= 12 && input.channel <= 14) {
    warn.push(`Channel ${input.channel} may be blocked in US/FCC ESP32 firmware (Channels 1–11 recommended).`);
  }
  if (/[^\x20-\x7E]/.test(ssid)) {
    warn.push("SSID contains non-ASCII characters (like curly apostrophes), which can mismatch typed credentials.");
  }
  if (typeof input.rssi === "number" && Number.isFinite(input.rssi) && input.rssi < -82) {
    warn.push(`Weak 2.4 GHz signal (${input.rssi} dBm) at the board — connection may be unstable.`);
  }
  if (input.esp32ScanAvailable && !input.seenByEsp32 && !isBand5Or6) {
    warn.push("Not heard by the ESP32's 2.4 GHz radio nearby (may be 5/6 GHz-only or out of range).");
  }

  if (inc.length > 0) return { level: "incompatible", reasons: [...inc, ...warn] };
  if (warn.length > 0) return { level: "warn", reasons: warn };
  return {
    level: "ok",
    reasons: [input.seenByEsp32 ? "Verified 2.4 GHz ESP32-compatible" : "Looks compatible (run 2.4 GHz scan to verify signal)"],
  };
}

export function mergeWifiCandidates(
  macWifi: MacWifiInfo,
  espAps: readonly Esp32WifiAp[],
  savedSsid: string,
  lastScanMs = 0,
): WifiSummaryPayload {
  const bestEspBySsid = new Map<string, Esp32WifiAp>();
  for (const ap of espAps) {
    const ssid = ap.ssid.trim();
    if (!ssid) continue;
    const prev = bestEspBySsid.get(ssid);
    if (!prev || ap.rssi > prev.rssi) bestEspBySsid.set(ssid, { ...ap, ssid });
  }

  const espScanAvailable = bestEspBySsid.size > 0 || lastScanMs > 0;
  const trimmedSaved = savedSsid.trim();
  const seen = new Set<string>();
  const networks: WifiCandidate[] = [];

  const addCandidate = (ssidRaw: string, fallbackSource: "esp32" | "mac" | "saved") => {
    const ssid = ssidRaw.trim();
    if (!ssid || seen.has(ssid)) return;
    seen.add(ssid);

    const espAp = bestEspBySsid.get(ssid);
    const isCurrentMac = macWifi.currentSsid === ssid;
    const isSaved = trimmedSaved === ssid;
    const seenByEsp32 = Boolean(espAp);

    const band: WifiBand = seenByEsp32 ? "2.4GHz" : isCurrentMac ? macWifi.currentBand : null;
    const channel: number | null = espAp ? espAp.ch : isCurrentMac ? macWifi.currentChannel : null;
    const rssi: number | null = espAp ? espAp.rssi : null;
    const auth: string | null = espAp ? espAp.auth : isCurrentMac ? macWifi.currentSecurity : null;
    const source: "esp32" | "mac" | "saved" = seenByEsp32
      ? "esp32"
      : isCurrentMac || macWifi.preferredSsids.includes(ssid)
        ? "mac"
        : fallbackSource;

    const compat = evaluateEsp32WifiCompatibility({
      ssid,
      source,
      isCurrentMac,
      band,
      channel,
      ...(rssi !== null ? { rssi } : {}),
      auth,
      seenByEsp32,
      esp32ScanAvailable: espScanAvailable,
    });

    networks.push({
      ssid,
      source,
      isCurrentMac,
      isCurrentInferred: isCurrentMac && macWifi.currentInferred,
      isSaved,
      seenByEsp32,
      band,
      channel,
      rssi,
      auth,
      compat,
    });
  };

  const sortedEsp = Array.from(bestEspBySsid.values()).sort(
    (a, b) => b.rssi - a.rssi || a.ssid.localeCompare(b.ssid),
  );
  for (const ap of sortedEsp) addCandidate(ap.ssid, "esp32");
  if (macWifi.currentSsid) addCandidate(macWifi.currentSsid, "mac");
  for (const s of macWifi.preferredSsids) addCandidate(s, "mac");
  if (trimmedSaved) addCandidate(trimmedSaved, "saved");

  const strongestOkEsp = networks.find((n) => n.seenByEsp32 && n.compat.level === "ok");
  const defaultSsid =
    trimmedSaved || macWifi.currentSsid || strongestOkEsp?.ssid || networks[0]?.ssid || "";

  return {
    macCurrent: macWifi,
    networks,
    defaultSsid,
    recommendedAlternative: strongestOkEsp?.ssid ?? null,
    espScanCount: bestEspBySsid.size,
    lastScanMs,
  };
}
