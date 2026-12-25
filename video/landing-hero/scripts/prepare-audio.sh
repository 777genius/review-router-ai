#!/usr/bin/env bash
# Rebuilds the derived voiceover WAV files from the committed FLAC.
# voiceover-no-signin.wav is the voiceover with the sign-in sentence (6.10-7.30 s of the source track) muted.
set -euo pipefail
cd "$(dirname "$0")/../public/v105-audio"
ffmpeg -v error -y -i voiceover.flac -c:a pcm_s16le voiceover.wav
ffmpeg -v error -y -i voiceover.wav -af "volume=enable='between(t,6.10,7.30)':volume=0" -c:a pcm_s16le voiceover-no-signin.wav
