/**
 * Tailscale status detection and one-click Funnel ON/OFF controller.
 * Strictly uses execFile arg arrays (zero shell interpolation).
 */

export interface TailscaleStatus {
  installed: boolean;
  running: boolean;
  dnsName: string;
  tailnetIp: string;
  funnelActive: boolean;
}

export interface TailscaleFunnelResult {
  ok: boolean;
  tailscale: TailscaleStatus;
  message: string;
  command: string;
}

export type ExecCmdFn = (cmd: string, args: string[], timeoutMs: number) => Promise<string>;

export function mockTailscaleStatus(funnelActive: boolean): TailscaleStatus {
  return { installed: true, running: true, dnsName: "mock-mac.tailnet.ts.net", tailnetIp: "100.64.0.1", funnelActive };
}

function extractExecError(err: unknown): string {
  const stderr =
    err && typeof err === "object" && "stderr" in err && typeof (err as { stderr?: unknown }).stderr === "string"
      ? (err as { stderr: string }).stderr.trim()
      : "";
  const raw = stderr || (err instanceof Error ? err.message : String(err || "Tailscale CLI error"));
  return raw.replace(/\s+/g, " ").trim().slice(0, 240) || "Tailscale CLI error";
}

export async function detectTailscaleStatus(execCmd: ExecCmdFn): Promise<TailscaleStatus> {
  try {
    const raw = await execCmd("tailscale", ["status", "--json"], 1500);
    const parsed = JSON.parse(raw) as {
      BackendState?: string;
      Self?: { DNSName?: string; TailscaleIPs?: string[] };
    };
    const running = parsed.BackendState === "Running";
    const dnsName = (parsed.Self?.DNSName ?? "").replace(/\.$/, "");
    const tailnetIp = (parsed.Self?.TailscaleIPs ?? []).find((ip) => !ip.includes(":")) ?? "";
    let funnelActive = false;
    if (running) {
      try {
        const funnelOut = await execCmd("tailscale", ["funnel", "status"], 1500);
        funnelActive =
          funnelOut.includes("Funnel on") ||
          (funnelOut.includes("https://") && !funnelOut.includes("No serve config"));
      } catch {
        funnelActive = false;
      }
    }
    return { installed: true, running, dnsName, tailnetIp, funnelActive };
  } catch {
    return { installed: false, running: false, dnsName: "", tailnetIp: "", funnelActive: false };
  }
}

export async function setTailscaleFunnel(
  execCmd: ExecCmdFn,
  enable: boolean,
  port: number,
): Promise<TailscaleFunnelResult> {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    const tailscale = await detectTailscaleStatus(execCmd);
    return {
      ok: false,
      tailscale,
      command: "",
      message: "Invalid port number (expected 1-65535).",
    };
  }

  if (enable) {
    const command = `tailscale funnel --bg ${port}`;
    try {
      await execCmd("tailscale", ["funnel", "--bg", "--yes", String(port)], 8000);
      const status = await detectTailscaleStatus(execCmd);
      return {
        ok: status.funnelActive,
        tailscale: status,
        command,
        message: status.funnelActive
          ? `Tailscale Funnel ON (https://${status.dnsName || "tailnet"})`
          : "Tailscale Funnel command finished, but Funnel is still inactive.",
      };
    } catch (err) {
      return {
        ok: false,
        tailscale: await detectTailscaleStatus(execCmd),
        command,
        message: extractExecError(err),
      };
    }
  }

  const command = "tailscale funnel --https=443 off";
  let lastErr: unknown = null;
  let needsReset = false;
  try {
    await execCmd("tailscale", ["funnel", "--https=443", "off"], 8000);
    const mid = await detectTailscaleStatus(execCmd);
    if (!mid.funnelActive) {
      return { ok: true, tailscale: mid, command, message: "Tailscale Funnel OFF" };
    }
    needsReset = true;
  } catch (err) {
    lastErr = err;
    needsReset = true;
  }

  if (needsReset) {
    try {
      await execCmd("tailscale", ["funnel", "reset"], 8000);
    } catch (err) {
      lastErr = err;
    }
  }

  const status = await detectTailscaleStatus(execCmd);
  if (!status.funnelActive) {
    return { ok: true, tailscale: status, command, message: "Tailscale Funnel OFF" };
  }
  return {
    ok: false,
    tailscale: status,
    command,
    message: lastErr ? extractExecError(lastErr) : "Tailscale Funnel is still active.",
  };
}
