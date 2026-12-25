import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sceneDurations, sceneStarts } from "../src/v96-audio-plan.ts";

// Supply ten individually generated speech files in scene order. Preserve all
// audible material; only trim measured edge silence and gently time-stretch
// clips that otherwise do not fit. Refuse if more than 1.10x would be needed.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ffmpeg = process.env.FFMPEG;
if (!ffmpeg) throw new Error("Set FFMPEG to a trusted ffmpeg binary");
if (!process.env.TMPDIR) throw new Error("Set TMPDIR to an isolated working directory");
const decodeDirectory = mkdtempSync(join(process.env.TMPDIR, "v96-voice-"));
const inputs = process.argv.slice(2).map((path) => resolve(path));
if (inputs.length !== sceneDurations.length) throw new Error(`expected_${sceneDurations.length}_voice_files`);
const rate = 48_000, channels = 2, fps = 30;
const paddingSeconds = .10, trailingSeconds = .10;
const clips = inputs.map((path, index) => {
  // Pre-attenuate while decoding to avoid clipping an MP3 inter-sample peak.
  const decoded = join(decodeDirectory, `${String(index + 1).padStart(2, "0")}.wav`);
  const result = spawnSync(ffmpeg, ["-v", "error", "-i", path, "-af", "volume=0.5", "-ac", "2", "-ar", "48000", "-c:a", "pcm_s16le", "-f", "wav", decoded], {maxBuffer: 8 * 1024 * 1024});
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`voice_decode_failed_${index + 1}: ${String(result.stderr).slice(0, 300)}`);
  const wav = readFileSync(decoded);
  if (wav.toString("ascii", 0, 4) !== "RIFF" || wav.toString("ascii", 8, 12) !== "WAVE") throw new Error(`voice_wav_invalid_${index + 1}`);
  let offset = 12, formatValid = false, raw: Buffer | undefined;
  while (offset + 8 <= wav.length) {
    const kind = wav.toString("ascii", offset, offset + 4), size = wav.readUInt32LE(offset + 4), start = offset + 8;
    if (start + size > wav.length) throw new Error(`voice_wav_truncated_${index + 1}`);
    if (kind === "fmt ") formatValid = wav.readUInt16LE(start) === 1 && wav.readUInt16LE(start + 2) === channels && wav.readUInt32LE(start + 4) === rate && wav.readUInt16LE(start + 14) === 16;
    if (kind === "data") raw = wav.subarray(start, start + size);
    offset = start + size + size % 2;
  }
  if (!formatValid || !raw || raw.length === 0 || raw.length % (channels * 2)) throw new Error(`voice_wav_format_invalid_${index + 1}`);
  let samples = raw.length / 2, frames = samples / channels;
  let seconds = frames / rate;
  const available = sceneDurations[index] / fps - paddingSeconds - trailingSeconds;
  let trimStart = 0, trimEnd = seconds, tempo = 1;
  if (seconds > available) {
    // 10-ms RMS windows at -60 dBFS relative to the original. The decode was
    // pre-attenuated by 6 dB; keep 20 ms before and 60 ms after active audio.
    const windowFrames = rate / 100, threshold = 32768 * .5 * 10 ** (-60 / 20);
    let first = -1, last = -1;
    for (let startFrame = 0; startFrame < frames; startFrame += windowFrames) {
      const endFrame = Math.min(frames, startFrame + windowFrames);
      let squares = 0;
      for (let sample = startFrame * channels; sample < endFrame * channels; sample++) squares += raw.readInt16LE(sample * 2) ** 2;
      if (Math.sqrt(squares / ((endFrame - startFrame) * channels)) > threshold) {
        if (first < 0) first = startFrame;
        last = endFrame;
      }
    }
    if (first < 0) throw new Error(`voice_clip_${index + 1}_silent`);
    trimStart = Math.max(0, first / rate - .02);
    trimEnd = Math.min(seconds, last / rate + .06);
    const trimmedDuration = trimEnd - trimStart;
    // 30 ms of extra room absorbs atempo's frame rounding; never slow a clip.
    if (trimmedDuration > available) tempo = trimmedDuration / (available - .03);
    if (tempo > 1.10) throw new Error(`voice_clip_${index + 1}_too_long_${trimmedDuration.toFixed(3)}s_max_${available.toFixed(3)}s`);
    const adjusted = join(decodeDirectory, `${String(index + 1).padStart(2, "0")}-adjusted.wav`);
    const filter = `atrim=start=${trimStart}:end=${trimEnd},asetpts=PTS-STARTPTS${tempo > 1 ? `,atempo=${tempo}` : ""}`;
    const reprocess = spawnSync(ffmpeg, ["-v", "error", "-i", decoded, "-af", filter, "-ac", "2", "-ar", "48000", "-c:a", "pcm_s16le", "-f", "wav", adjusted], {maxBuffer: 1024 * 1024});
    if (reprocess.error) throw reprocess.error;
    if (reprocess.status !== 0) throw new Error(`voice_adjust_failed_${index + 1}: ${String(reprocess.stderr).slice(0, 300)}`);
    const adjustedWav = readFileSync(adjusted);
    let cursor = 12, adjustedData: Buffer | undefined;
    while (cursor + 8 <= adjustedWav.length) {
      const kind = adjustedWav.toString("ascii", cursor, cursor + 4), size = adjustedWav.readUInt32LE(cursor + 4), start = cursor + 8;
      if (start + size > adjustedWav.length) throw new Error(`voice_adjust_truncated_${index + 1}`);
      if (kind === "data") adjustedData = adjustedWav.subarray(start, start + size);
      cursor = start + size + size % 2;
    }
    if (!adjustedData || adjustedData.length === 0 || adjustedData.length % (channels * 2)) throw new Error(`voice_adjust_invalid_${index + 1}`);
    raw = adjustedData; samples = raw.length / 2; frames = samples / channels; seconds = frames / rate;
    if (seconds > available) throw new Error(`voice_clip_${index + 1}_adjusted_too_long_${seconds.toFixed(3)}s_max_${available.toFixed(3)}s`);
  }
  let peak = 0;
  for (let i = 0; i < samples; i++) peak = Math.max(peak, Math.abs(raw.readInt16LE(i * 2)));
  return {path, sha256:createHash("sha256").update(readFileSync(path)).digest("hex"), raw, frames, seconds, peak, trimStart, trimEnd, tempo};
});
const maximumPeak = Math.max(...clips.map((clip) => clip.peak));
if (!maximumPeak) throw new Error("voice_files_all_silent");
// 0.5 was applied before decoding; cap total gain to 1x original and reserve
// 4 dB sample-peak headroom for the music bed and lossy codec overshoot.
const gain = Math.min(2, (32767 * 10 ** (-4 / 20)) / maximumPeak);
const totalFrames = sceneDurations.reduce((sum, frames) => sum + frames, 0) * rate / fps;
const output = Buffer.alloc(44 + totalFrames * channels * 2);
output.write("RIFF", 0); output.writeUInt32LE(output.length - 8, 4); output.write("WAVEfmt ", 8);
output.writeUInt32LE(16, 16); output.writeUInt16LE(1, 20); output.writeUInt16LE(channels, 22);
output.writeUInt32LE(rate, 24); output.writeUInt32LE(rate * channels * 2, 28);
output.writeUInt16LE(channels * 2, 32); output.writeUInt16LE(16, 34); output.write("data", 36);
output.writeUInt32LE(output.length - 44, 40);
const attack = Math.round(rate * .01), release = Math.round(rate * .02);
for (let index = 0; index < clips.length; index++) {
  const clip = clips[index];
  const start = Math.round((sceneStarts[index] / fps + paddingSeconds) * rate);
  for (let frame = 0; frame < clip.frames; frame++) {
    const a = Math.min(1, frame / attack), b = Math.min(1, (clip.frames - 1 - frame) / release);
    const envelope = (0.5 - 0.5 * Math.cos(Math.PI * a)) * (0.5 - 0.5 * Math.cos(Math.PI * b));
    for (let channel = 0; channel < channels; channel++) {
      const raw = clip.raw.readInt16LE((frame * channels + channel) * 2);
      output.writeInt16LE(Math.round(Math.max(-32768, Math.min(32767, raw * gain * envelope))), 44 + ((start + frame) * channels + channel) * 2);
    }
  }
}
const destination = resolve(root, "public/v96-sfx/voiceover.wav");
mkdirSync(dirname(destination), {recursive:true});
const temporary = `${destination}.tmp`;
if (existsSync(destination) || existsSync(resolve(root, "public/v96-sfx/voiceover-receipt.json"))) throw new Error("voiceover_output_already_exists");
writeFileSync(temporary, output, {flag:"wx"});
renameSync(temporary, destination);
const report = {sampleRate:rate, channels, totalSeconds:totalFrames/rate, gainRelativeToOriginal:gain/2,
  clips:clips.map(({path,sha256,seconds,peak,trimStart,trimEnd,tempo}, index) => ({path,sha256,seconds,startSeconds:sceneStarts[index]/fps+paddingSeconds,decodedPeak:peak/32768,trimStart,trimEnd,tempo}))};
writeFileSync(resolve(root, "public/v96-sfx/voiceover-receipt.json"), `${JSON.stringify(report,null,2)}\n`);
console.log(JSON.stringify(report, null, 2));
