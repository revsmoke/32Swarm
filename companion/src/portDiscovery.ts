import { SerialPort } from "serialport";

export interface SerialPortInfoLike {
  path: string;
  vendorId?: string;
  serialNumber?: string;
}

export interface ResolvedConductorPort {
  path: string;
  reason: "explicit" | "preferred_mac" | "auto_first";
  serialNumber?: string;
}

export interface ResolveConductorPortOptions {
  explicitPort?: string;
  preferredMac?: string;
  listPorts?: () => Promise<SerialPortInfoLike[]>;
}

const ESPRESSIF_VID = "303a";

export function normalizeMacSerialPath(portPath: string): string {
  return portPath.replace(/^\/dev\/tty\./, "/dev/cu.");
}

function stripMacHex(value: string): string {
  return value.replace(/[^0-9a-f]/gi, "").toUpperCase();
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

  const boards = await listEspressifUsbPorts(options.listPorts);
  if (boards.length === 0) return null;

  const prefRaw = options.preferredMac?.trim() ?? "";
  if (prefRaw) {
    const prefHex = stripMacHex(prefRaw);
    const prefUpper = prefRaw.toUpperCase();
    const match = boards.find((b) => {
      const sn = b.serialNumber.trim();
      if (!sn) return false;
      if (sn.toUpperCase() === prefUpper) return true;
      return prefHex.length === 12 && stripMacHex(sn) === prefHex;
    });
    if (match) {
      return {
        path: match.path,
        reason: "preferred_mac",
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
