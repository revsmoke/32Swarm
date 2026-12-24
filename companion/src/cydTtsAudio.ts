import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { sanitizeAscii } from "./protocol.js";

const execFileAsync = promisify(execFile);

export const CYD_AUDIO_SAMPLE_RATE = 8000;
export const CYD_AUDIO_MAX_BYTES = 45056; // ~5.6s of 8 kHz 8-bit unsigned mono PCM
const MAX_TTS_TEXT_LEN = 140;
const MAX_CLIPS = 8;

export interface CydAudioClip {
  id: number;
  text: string;
  pcm: Buffer;
  createdMs: number;
}

export interface CydTtsOptions {
  voice?: string;
  rateWpm?: number;
  synthesizeFn?: (text: string) => Promise<Buffer>;
}

/**
 * Strips RIFF/WAVE headers (if present) and caps the buffer at CYD_AUDIO_MAX_BYTES
 * so the served payload is pure raw 8 kHz 8-bit unsigned mono PCM for dacWrite(26, byte).
 */
export function stripWavHeaderToPcm(buf: Buffer): Buffer {
  let pcm = buf;
  if (
    buf.length >= 44 &&
    buf.toString("ascii", 0, 4) === "RIFF" &&
    buf.toString("ascii", 8, 12) === "WAVE"
  ) {
    let offset = 12;
    while (offset + 8 <= buf.length) {
      const chunkId = buf.toString("ascii", offset, offset + 4);
      const chunkSize = buf.readUInt32LE(offset + 4);
      const dataStart = offset + 8;
      if (chunkId === "data") {
        pcm = buf.subarray(dataStart, Math.min(buf.length, dataStart + chunkSize));
        break;
      }
      offset = dataStart + chunkSize + (chunkSize % 2);
    }
  }
  if (pcm.length > CYD_AUDIO_MAX_BYTES) {
    pcm = pcm.subarray(0, CYD_AUDIO_MAX_BYTES);
  }
  return Buffer.from(pcm);
}

async function synthesizeMacNativePcm(text: string, voice: string, rateWpm: number): Promise<Buffer> {
  const dir = mkdtempSync(join(tmpdir(), "32swarm-tts-"));
  const aiffPath = join(dir, "speech.aiff");
  const wavPath = join(dir, "speech.wav");
  try {
    const sayArgs = ["-r", String(rateWpm), "-o", aiffPath];
    if (voice) sayArgs.unshift("-v", voice);
    sayArgs.push("--", text);
    await execFileAsync("/usr/bin/say", sayArgs, { timeout: 8000 });
    await execFileAsync(
      "/usr/bin/afconvert",
      ["-f", "WAVE", "-d", "UI8@8000", "-c", "1", aiffPath, wavPath],
      { timeout: 8000 },
    );
    const wav = readFileSync(wavPath);
    return stripWavHeaderToPcm(wav);
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors
    }
  }
}

export class CydTtsAudioEngine {
  private readonly voice: string;
  private readonly rateWpm: number;
  private readonly synthesizeFn?: (text: string) => Promise<Buffer>;
  private readonly clips = new Map<number, CydAudioClip>();
  private readonly order: number[] = [];
  private nextId = 1;

  constructor(options: CydTtsOptions = {}) {
    this.voice = options.voice ?? "";
    this.rateWpm = options.rateWpm ?? 195;
    if (options.synthesizeFn) this.synthesizeFn = options.synthesizeFn;
  }

  async synthesize(rawText: string): Promise<CydAudioClip> {
    const clean = sanitizeAscii(rawText.replace(/\s+/g, " ").trim(), MAX_TTS_TEXT_LEN);
    if (!clean) throw new Error("Required: non-empty speech text");

    const rawBuf = this.synthesizeFn
      ? await this.synthesizeFn(clean)
      : await synthesizeMacNativePcm(clean, this.voice, this.rateWpm);
    const pcm = stripWavHeaderToPcm(rawBuf);
    const id = this.nextId++;
    const clip: CydAudioClip = { id, text: clean, pcm, createdMs: Date.now() };

    this.clips.set(id, clip);
    this.order.push(id);
    while (this.order.length > MAX_CLIPS) {
      const oldest = this.order.shift();
      if (oldest !== undefined) this.clips.delete(oldest);
    }
    return clip;
  }

  getClip(id: number): CydAudioClip | undefined {
    return this.clips.get(id);
  }

  getLatestClip(): CydAudioClip | undefined {
    const lastId = this.order[this.order.length - 1];
    return lastId !== undefined ? this.clips.get(lastId) : undefined;
  }
}
