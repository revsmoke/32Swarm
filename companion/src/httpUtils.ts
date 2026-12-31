import { type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import type { ActivityEvent } from "./protocol.js";

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

const MAX_BODY_BYTES = 64 * 1024;
const LOCALHOST_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

export function corsHeaders(req: IncomingMessage): Record<string, string> {
  const origin = req.headers.origin;
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    Vary: "Origin",
  };
  if (typeof origin === "string" && LOCALHOST_ORIGIN_RE.test(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

export function sendJson(
  req: IncomingMessage,
  res: ServerResponse,
  statusCode: number,
  body: unknown,
): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    ...corsHeaders(req),
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

export async function readJsonBody(
  req: IncomingMessage,
): Promise<Record<string, unknown> | null> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    total += buf.length;
    if (total > MAX_BODY_BYTES) return null;
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

export async function serveStatic(
  publicDir: string,
  pathname: string,
  res: ServerResponse,
): Promise<void> {
  const relPath =
    pathname === "/"
      ? "index.html"
      : pathname === "/studio" || pathname === "/studio/"
        ? "studio.html"
        : pathname.replace(/^\/+/, "");
  const filePath = resolve(publicDir, relPath);
  if (filePath !== publicDir && !filePath.startsWith(publicDir + sep)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  try {
    const data = await readFile(filePath);
    const mime = MIME_TYPES[extname(filePath)] ?? "application/octet-stream";
    res.writeHead(200, { "Content-Type": mime, "Cache-Control": "no-cache" });
    res.end(data);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
  }
}

export function formatActivityLog(ev: ActivityEvent): string {
  const slotTag = ev.slot > 0 ? `#${ev.slot}` : ev.mac === "VIRTUAL" ? "VIRT" : "#*";
  if (ev.kind === "hook") {
    const sub = ev.subtext ? ` (${ev.subtext})` : "";
    const ses = ev.sessionId ? ` ses=${ev.sessionId.slice(-10)}` : "";
    return `[32swarm] [hook] ${slotTag} ${ev.label} ${ev.hookEvent} -> ${ev.mood}${sub}${ses}`;
  }
  if (ev.kind === "agent") {
    const sub = ev.subtext ? ` (${ev.subtext})` : "";
    const ses = ev.sessionId ? ` ses=${ev.sessionId.slice(-10)}` : "";
    return `[32swarm] [agent] ${slotTag} ${ev.label} -> ${ev.mood}${sub}${ses}`;
  }
  if (ev.kind === "lora") {
    return `[32swarm] [lora] ${ev.mac} ${ev.action} -> ${ev.label} (rssi=${ev.rssi}, snr=${ev.snr})`;
  }
  if (ev.kind === "message") {
    return `[32swarm] [msg] ${ev.target} ${ev.title}: ${ev.text} (${ev.durationMs}ms)`;
  }
  if (ev.kind === "question") {
    return `[32swarm] [qa] #${ev.qid} "${ev.prompt}" -> ${ev.detail}`;
  }
  const detail =
    ev.gesture === "double"
      ? ev.acked
        ? " (ACK)"
        : ""
      : ev.gesture === "hold"
        ? ev.sleeping
          ? " (sleep)"
          : " (wake)"
        : ev.showingLabel
          ? " (label)"
          : " (face)";
  return `[32swarm] [button] ${slotTag} ${ev.label} ${ev.gesture}${detail}`;
}
