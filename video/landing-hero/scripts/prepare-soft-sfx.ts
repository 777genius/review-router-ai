import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Derivatives of the owner's original UAP film sounds. Keep the source files
// and this deterministic transform beside the results for reproducibility.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const directory = resolve(root, "public/v96-sfx");
type Wav = { rate: number; channels: number; samples: number[] };

function readPcm16(path: string): Wav {
  const input = readFileSync(path);
  if (input.toString("ascii", 0, 4) !== "RIFF" || input.toString("ascii", 8, 12) !== "WAVE") throw new Error("invalid_wav");
  let offset = 12, rate = 0, channels = 0, data: Buffer | undefined;
  while (offset + 8 <= input.length) {
    const kind = input.toString("ascii", offset, offset + 4);
    const size = input.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (start + size > input.length) throw new Error("truncated_wav");
    if (kind === "fmt ") {
      if (input.readUInt16LE(start) !== 1 || input.readUInt16LE(start + 14) !== 16) throw new Error("unsupported_wav");
      channels = input.readUInt16LE(start + 2);
      rate = input.readUInt32LE(start + 4);
    } else if (kind === "data") data = input.subarray(start, start + size);
    offset = start + size + (size % 2);
  }
  if (!rate || !channels || !data || data.length % (2 * channels)) throw new Error("incomplete_wav");
  const bytes = data;
  return { rate, channels, samples: Array.from({length: bytes.length / 2}, (_, i) => bytes.readInt16LE(i * 2) / 32768) };
}

function soften(source: Wav, cutoff: number, attackMs: number, releaseMs: number): Wav {
  const {rate, channels, samples} = source;
  const frames = samples.length / channels;
  const attack = Math.max(1, Math.round(rate * attackMs / 1000));
  const release = Math.max(1, Math.round(rate * releaseMs / 1000));
  const alpha = 1 - Math.exp(-2 * Math.PI * cutoff / rate);
  const state = Array<number>(channels).fill(0);
  const filtered = samples.map((sample, index) => {
    const channel = index % channels, frame = Math.floor(index / channels);
    state[channel] += alpha * (sample - state[channel]);
    const fadeIn = Math.min(1, frame / attack);
    const fadeOut = Math.min(1, (frames - 1 - frame) / release);
    const envelope = (0.5 - 0.5 * Math.cos(Math.PI * fadeIn)) * (0.5 - 0.5 * Math.cos(Math.PI * fadeOut));
    return state[channel] * envelope;
  });
  const peak = filtered.reduce((maximum, sample) => Math.max(maximum, Math.abs(sample)), 0);
  if (!peak) throw new Error("silent_sfx");
  return {rate, channels, samples: filtered.map((sample) => sample * 0.08 / peak)};
}

function writePcm16(path: string, audio: Wav): void {
  const dataLength = audio.samples.length * 2;
  const out = Buffer.alloc(44 + dataLength);
  out.write("RIFF", 0); out.writeUInt32LE(36 + dataLength, 4); out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(audio.channels, 22);
  out.writeUInt32LE(audio.rate, 24); out.writeUInt32LE(audio.rate * audio.channels * 2, 28);
  out.writeUInt16LE(audio.channels * 2, 32); out.writeUInt16LE(16, 34); out.write("data", 36);
  out.writeUInt32LE(dataLength, 40);
  audio.samples.forEach((sample, index) => out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sample)) * 32767), 44 + index * 2));
  writeFileSync(path, out);
}

mkdirSync(directory, {recursive: true});
const click = readPcm16(resolve(directory, "original/click.wav"));
const confirm = readPcm16(resolve(directory, "original/confirm.wav"));
writePcm16(resolve(directory, "tick.wav"), soften(click, 1200, 12, 30));
writePcm16(resolve(directory, "confirm.wav"), soften(confirm, 1400, 35, 150));
writePcm16(resolve(directory, "transition.wav"), soften(confirm, 900, 120, 250));
console.log("Generated 3 enveloped UAP sound derivatives.");
