import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { musicGain, sceneDurations, softCues } from "../src/v96-audio-plan.ts";

// Audio-only check with the same cue timing and music envelope as the composition.
const withVoice = process.argv.includes("--voice");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const total = sceneDurations.reduce((sum, frames) => sum + frames, 0) / 30;
const fadeOut = 25 / 30;
const executable = process.env.FFMPEG;
if (!executable) throw new Error("Set FFMPEG to a trusted ffmpeg binary");
mkdirSync(resolve(root, "out"), { recursive: true });
const args = ["-hide_banner", "-loglevel", "error", "-y", "-i", resolve(root, "public/music.m4a")];
for (const cue of softCues) args.push("-i", resolve(root, "public/v96-sfx", cue.name));
if (withVoice) args.push("-i", resolve(root, "public/v96-sfx/voiceover.wav"));
const filters = [`[0:a]aformat=sample_rates=48000:channel_layouts=stereo,atrim=duration=${total},volume='${musicGain}*max(0,min(1,min(t/0.5,(${total}-t)/${fadeOut})))':eval=frame[a0]`];
softCues.forEach((cue, index) => {
  const delay = Math.round(cue.at * 1000 / 30);
  filters.push(`[${index + 1}:a]volume=${cue.gain},adelay=${delay}|${delay}[a${index + 1}]`);
});
const count = softCues.length + 1 + Number(withVoice);
if (withVoice) filters.push(`[${count - 1}:a]volume=1[a${count - 1}]`);
const inputLabels = Array.from({ length: count }, (_, index) => `[a${index}]`).join("");
filters.push(`${inputLabels}amix=inputs=${count}:duration=longest:normalize=0,atrim=duration=${total},asetpts=PTS-STARTPTS[out]`);
args.push("-filter_complex", filters.join(";"), "-map", "[out]", "-c:a", "pcm_s16le", resolve(root, `out/audio-preview-${withVoice ? "with" : "without"}-voice.wav`));
const result = spawnSync(executable, args, { stdio: "inherit", cwd: root });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
