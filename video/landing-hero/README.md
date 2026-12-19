# Landing hero video (Remotion source)

Source of the ReviewRouter landing hero video. Composition: `ReviewRouterV94` in `src/video-v9-4.tsx` (1410 frames, 30 fps, 1920x1080, about 47 s). The sign-in scene shows both "Continue with GitHub" and "Continue with GitLab"; its voice-over sentence is muted.

**Source of truth for the published video is Mux, not this directory.** Current video (GitHub and GitLab sign-in): asset id `BN9LW502sAYA01WdK7XbT02RaWnFCwJh001ZckgRg02tGEX00`, playback ID `9Qpn9EszeGs6100pvUAMBVrdl9wOAwuqe00q3lvh5nJpI` (`https://stream.mux.com/<playbackId>.m3u8`).

Previous video (GitHub only), kept until the rollout is done and then to be deleted: asset id `9gf93658n00MQga7jbw9of4XJOcgQxGjvsOjq64Ymt4M`, playback ID `tOiEMS00iLuVtkCfCSgmtjYw00NCQYXh3QmdHJdnVuV3w`.

## Render

Requirements: Node 24, ffmpeg, Chromium dependencies (Remotion downloads its own headless browser).

```bash
cd video/landing-hero
npm ci
./scripts/render-landing.sh   # writes out/landing-hero.mp4 (ignored by git)
```

`npx remotion studio src/index.ts` opens the studio.

## Assets that are not in git

- `public/v105-audio/voiceover.flac` is committed (lossless); `scripts/prepare-audio.sh` rebuilds the `.wav` files that the composition reads.
- `public/v98-audio/music-extended.wav` (background music, generated with `scripts/generate-music.py`) and `public/mixkit-local/*` (sound effects under the Mixkit licence, fetched by `scripts/prepare-mixkit.mjs`, see `SOUND-SOURCES.md`) are local-only and must be restored before rendering. Without them the render fails on missing audio files.
- Older `scripts/*` from earlier versions of the project reference machine-specific paths and are kept only as history; use `render-landing.sh`.
