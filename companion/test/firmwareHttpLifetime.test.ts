import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(__dirname, "../../src");

function collectCppFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectCppFiles(full));
    else if (entry.name.endsWith(".cpp") || entry.name.endsWith(".h")) out.push(full);
  }
  return out.sort();
}

function lineNumberAt(src: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (src.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

/** Extract the enclosing `{ ... }` scope containing `pos` (handles strings/comments). */
function extractEnclosingBlock(src: string, pos: number): { start: number; end: number } | null {
  let depth = 0;
  let openIdx = -1;
  for (let i = pos; i >= 0; i -= 1) {
    const ch = src[i];
    if (ch === "}") depth += 1;
    else if (ch === "{") {
      if (depth === 0) { openIdx = i; break; }
      depth -= 1;
    }
  }
  if (openIdx < 0) return null;

  depth = 0;
  for (let i = openIdx; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return { start: openIdx, end: i + 1 };
    }
  }
  return null;
}

describe("Firmware HTTPClient / WiFiClient C++ destruction-order safety", () => {
  it("declares every WiFiClient/WiFiClientSecure BEFORE HTTPClient and calls setReuse(false)", () => {
    const files = collectCppFiles(SRC_ROOT);
    const violations: string[] = [];
    let checkedSites = 0;

    for (const file of files) {
      const rel = path.relative(path.resolve(SRC_ROOT, ".."), file);
      const src = fs.readFileSync(file, "utf8");
      const httpRe = /\bHTTPClient\s+([A-Za-z_]\w*)\s*;/g;

      for (let m = httpRe.exec(src); m !== null; m = httpRe.exec(src)) {
        checkedSites += 1;
        const varName = m[1]!;
        const httpLine = lineNumberAt(src, m.index);
        const block = extractEnclosingBlock(src, m.index);
        if (!block) {
          violations.push(`${rel}:${httpLine}: could not locate enclosing block for HTTPClient ${varName}`);
          continue;
        }

        const blockText = src.slice(block.start, block.end);
        const httpOffset = m.index - block.start;

        // 1) Every local WiFiClient / WiFiClientSecure object in this scope MUST be
        // declared BEFORE `HTTPClient` so C++ destroys `HTTPClient` first while the
        // underlying client (and lwIP pbufs) are still alive.
        const clientRe = /\b(WiFiClient(?:Secure)?)\s+([A-Za-z_]\w*)\s*(?:;|\()/g;
        for (let cm = clientRe.exec(blockText); cm !== null; cm = clientRe.exec(blockText)) {
          if (cm.index > httpOffset) {
            const clientLine = lineNumberAt(src, block.start + cm.index);
            violations.push(
              `${rel}:${clientLine}: ${cm[1]} ${cm[2]} declared AFTER HTTPClient ${varName} (line ${httpLine}) — causes use-after-free in ~HTTPClient() / lwIP pbuf_free panic`,
            );
          }
        }

        // 2) Short-lived local HTTPClient MUST disable keep-alive reuse so ~HTTPClient()
        // never retains a dangling `_client` pointer or leaks sockets.
        const reuseRe = new RegExp(`\\b${varName}\\.setReuse\\(\\s*false\\s*\\)`);
        if (!reuseRe.test(blockText)) {
          violations.push(
            `${rel}:${httpLine}: local HTTPClient ${varName} is missing ${varName}.setReuse(false)`,
          );
        }
      }
    }

    expect(checkedSites).toBeGreaterThanOrEqual(3);
    expect(violations, violations.join("\n")).toEqual([]);
  });
});
