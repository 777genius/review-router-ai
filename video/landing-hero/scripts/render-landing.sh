#!/usr/bin/env bash
# Renders the landing hero video (composition ReviewRouterV94, 1410 frames, 30 fps, 1080p) to out/landing-hero.mp4.
set -euo pipefail
cd "$(dirname "$0")/.."
./scripts/prepare-audio.sh
mkdir -p out
npx remotion render src/index.ts ReviewRouterV94 out/landing-hero.mp4 \
  --codec h264 --crf 18 --audio-bitrate 320k --concurrency "${CONCURRENCY:-4}" --gl=swangle
