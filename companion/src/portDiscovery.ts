import { SerialPort } from "serialport";

export interface SerialPortInfoLike {
  path: string;
  vendorId?: string;
  productId?: string;
  serialNumber?: string;
}

export type UsbChipKind = "espressif" | "ch340" | "cp2102";

export type ResolvePortReason = "explicit" | "preferred_mac" | "super_fallback" | "auto_first";

export interface ResolvedConductorPort {
  path: string;
  reason: ResolvePortReason;
  serialNumber?: string;
}

export interface ResolveConductorPortOptions {
  explicitPort?: string;
  preferredMac?: string;
  fallbackSuperMacs?: string[];
  excludedMacs?: readonly string[];
  listPorts?: () => Promise<SerialPortInfoLike[]>;
}

const ESPRESSIF_VID = "303a";
const CH340_VID = "1a86";
const CH340_PIDS = new Set(["7523", "55d4"]);
const CP2102_VID = "10c4";
const CP2102_PIDS = new Set(["ea60"]);

function classifyUsbChip(p: SerialPortInfoLike): UsbChipKind | null {
  const vid = (p.vendorId ?? "").toLowerCase();
  const pid = (p.productId ?? "").toLowerCase();
  if (vid === ESPRESSIF_VID) return "espressif";
  if (vid === CH340_VID && (!pid || CH340_PIDS.has(pid))) return "ch340";
  if (vid === CP2102_VID && (!pid || CP2102_PIDS.has(pid))) return "cp2102";
  return null;
}

export function normalizeMacSerialPath(portPath: string): string {
  return portPath.replace(/^\/dev\/tty\./, "/dev/cu.");
}

function stripMacHex(value: string): string {
  return value.replace(/[^0-9a-f]/gi, "").toUpperCase();
}

function matchesMacSerial(serialNumber: string, targetMac: string): boolean {
  const sn = serialNumber.trim();
  const target = targetMac.trim();
  if (!sn || !target) return false;
  if (sn.toUpperCase() === target.toUpperCase()) return true;
  const targetHex = stripMacHex(target);
  return targetHex.length === 12 && stripMacHex(sn) === targetHex;
}

export async function listEspressifUsbPorts(
  listPorts: () => Promise<SerialPortInfoLike[]> = () => SerialPort.list(),
): Promise<Array<{ path: string; serialNumber: string }>> {
  try {
    const raw = await listPorts();
    const seen = new Set<string>();
    const boards: Array<{ path: string; serialNumber: string }> = [];

    for (const p of raw) {
      if ((p.vendorId ?? "").toLowerCase() !== ESPRESSIF_VID) continue;
      const path = normalizeMacSerialPath(p.path);
      if (seen.has(path)) continue;
      seen.add(path);
      boards.push({
        path,
        serialNumber: p.serialNumber ?? "",
      });
    }

    return boards.sort((a, b) => a.path.localeCompare(b.path));
  } catch {
    return [];
  }
}

export async function listFlashableUsbPorts(
  listPorts: () => Promise<SerialPortInfoLike[]> = () => SerialPort.list(),
): Promise<Array<{ path: string; serialNumber: string; usbChip: UsbChipKind }>> {
  try {
    const raw = await listPorts();
    const seen = new Set<string>();
    const boards: Array<{ path: string; serialNumber: string; usbChip: UsbChipKind }> = [];
    for (const p of raw) {
      const usbChip = classifyUsbChip(p);
      if (!usbChip) continue;
      const path = normalizeMacSerialPath(p.path);
      if (seen.has(path)) continue;
      seen.add(path);
      boards.push({ path, serialNumber: p.serialNumber ?? "", usbChip });
    }
    return boards.sort((a, b) => a.path.localeCompare(b.path));
  } catch {
    return [];
  }
}

export async function resolveConductorPort(
  options: ResolveConductorPortOptions = {},
): Promise<ResolvedConductorPort | null> {
  const explicit = options.explicitPort?.trim() ?? "";
  if (explicit && explicit.toLowerCase() !== "auto") {
    return {
      path: normalizeMacSerialPath(explicit),
      reason: "explicit",
    };
  }

  const rawBoards = await listEspressifUsbPorts(options.listPorts);
  const excluded = (options.excludedMacs ?? []).map((m) => m.trim()).filter(Boolean);
  const boards =
    excluded.length > 0
      ? rawBoards.filter((b) => !excluded.some((m) => matchesMacSerial(b.serialNumber, m)))
      : rawBoards;
  if (boards.length === 0) return null;

  const prefRaw = options.preferredMac?.trim() ?? "";
  if (prefRaw) {
    const match = boards.find((b) => matchesMacSerial(b.serialNumber, prefRaw));
    if (match) {
      return {
        path: match.path,
        reason: "preferred_mac",
        serialNumber: match.serialNumber,
      };
    }
  }

  const fallbackMacs = (options.fallbackSuperMacs ?? []).map((m) => m.trim()).filter(Boolean);
  for (const mac of fallbackMacs) {
    const match = boards.find((b) => matchesMacSerial(b.serialNumber, mac));
    if (match) {
      return {
        path: match.path,
        reason: "super_fallback",
        serialNumber: match.serialNumber,
      };
    }
  }

  const first = boards[0]!;
  return {
    path: first.path,
    reason: "auto_first",
    serialNumber: first.serialNumber,
  };
}
