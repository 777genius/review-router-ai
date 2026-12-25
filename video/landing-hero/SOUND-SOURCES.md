# Local sound effects

Audio is excluded from Git in `public/mixkit-local/`. Download the following directly from Mixkit for local rendering. Do not distribute the audio files with source: [Mixkit Sound Effects Free License](https://mixkit.co/license/modal/sfxFree/) permits use in the finished video but prohibits redistribution with source files.

| File | Mixkit sound | Source |
| --- | --- | --- |
| typing-original.wav | Typing on a laptop keyboard | https://assets.mixkit.co/active_storage/sfx/2531/2531.wav |
| cursor.wav | Fast double click on mouse | https://assets.mixkit.co/active_storage/sfx/275/275.wav |
| select.wav | Modern technology select | https://assets.mixkit.co/active_storage/sfx/3124/3124.wav |
| memory.wav | Video game mystery alert | https://assets.mixkit.co/active_storage/sfx/234/234.wav |
| transition.wav | Fast small sweep transition | https://assets.mixkit.co/active_storage/sfx/166/166.wav |

Timing and gains live in `src/v105-audio-plan.ts`. The audio is mixed with the existing narration and music in the Remotion composition. The previous v105 audio reconstruction script retains its original `softCues` array.

Run `node scripts/prepare-mixkit.mjs` from this project to download missing files and verify their SHA-256 hashes. Existing files with different contents are never overwritten.
