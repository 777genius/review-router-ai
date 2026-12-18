// Scene-local offsets keep unchanged speech and approved subtle SFX aligned.
export const signInClickFrame = 32;
// The intro ends 15 frames sooner; the memory chapter remains 10.8s.
export const sceneDurations = [165, signInClickFrame + 16, 126, 117, 111, 112, 324, 126, 100, 181] as const;
export const sceneStarts = sceneDurations.reduce<number[]>((acc, duration, index) => {
  acc.push(index === 0 ? 0 : acc[index - 1] + sceneDurations[index - 1]);
  return acc;
}, []);
// Cut 21 frames of silence from the tail of the memory-management scene.
// The source voiceover keeps its original clock. Remove silent tail intervals
// 165..180 and 1018..1039, without trimming either spoken phrase.
export const introCutStartFrame = 165;
export const introCutEndFrame = 180;
export const memoryCutStartFrame = 1018;
export const memoryCutEndFrame = 1039;
export const musicGain = 0.16;
// The first character appears one frame after typing begins at local frame 82.
export const memoryTypingFrame = 83;
export const memoryTypingDuration = 30;
// Mixkit source files are private local assets; see SOUND-SOURCES.md.
export const soundCues: ReadonlyArray<{at: number; name: 'cursor.wav' | 'select.wav' | 'memory.wav' | 'transition.wav' | 'typing-original.wav'; gain: number}> = [
  {at:sceneStarts[1]+signInClickFrame,name:'cursor.wav',gain:.13},
  {at:sceneStarts[2]+36,name:'select.wav',gain:.12},
  {at:sceneStarts[2]+70,name:'select.wav',gain:.12},
  {at:sceneStarts[3]+17,name:'select.wav',gain:.12},
  {at:sceneStarts[3]+24,name:'select.wav',gain:.12},
  {at:sceneStarts[3]+103,name:'select.wav',gain:.10},
  {at:sceneStarts[4]+42,name:'select.wav',gain:.12},
  {at:sceneStarts[4]+56,name:'select.wav',gain:.12},
  {at:sceneStarts[5]+33,name:'select.wav',gain:.12},
  {at:sceneStarts[5]+56,name:'select.wav',gain:.12},
  {at:sceneStarts[5]+79,name:'select.wav',gain:.12},
  {at:sceneStarts[6]+memoryTypingFrame,name:'typing-original.wav',gain:.30},
  {at:sceneStarts[6]+147,name:'memory.wav',gain:.10},
  {at:sceneStarts[6]+269,name:'cursor.wav',gain:.13},
  ...sceneStarts.slice(1).map(at=>({at,name:'transition.wav' as const,gain:.045})),
];

// Original cues retained for the archival v105 audio reconstruction script.
export const softCues: ReadonlyArray<{at: number; name: 'tick.wav' | 'confirm.wav' | 'transition.wav'; gain: number}> = [
  {at:sceneStarts[1]+signInClickFrame,name:'tick.wav',gain:.12},
  {at:sceneStarts[2]+36,name:'tick.wav',gain:.12},
  {at:sceneStarts[2]+70,name:'tick.wav',gain:.12},
  {at:sceneStarts[3]+17,name:'tick.wav',gain:.12},
  {at:sceneStarts[3]+24,name:'tick.wav',gain:.12},
  {at:sceneStarts[3]+103,name:'confirm.wav',gain:.12},
  {at:sceneStarts[4]+42,name:'tick.wav',gain:.12},
  {at:sceneStarts[4]+56,name:'tick.wav',gain:.12},
  {at:sceneStarts[5]+33,name:'tick.wav',gain:.12},
  {at:sceneStarts[5]+56,name:'tick.wav',gain:.12},
  {at:sceneStarts[5]+79,name:'tick.wav',gain:.12},
  {at:sceneStarts[6]+150,name:'confirm.wav',gain:.10},
  {at:sceneStarts[6]+269,name:'tick.wav',gain:.10},
  {at:sceneStarts[7],name:'transition.wav',gain:.08},
  {at:sceneStarts[9],name:'transition.wav',gain:.08},
];
