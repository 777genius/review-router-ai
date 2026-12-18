// Scene-local offsets keep unchanged speech and approved subtle SFX aligned.
export const signInClickFrame = 32;
// Intro is 5s; late benchmark chapter is removed; the memory chapter owns 11.5s; the outro owns 6.033s.
export const sceneDurations = [150, signInClickFrame + 16, 126, 117, 111, 112, 345, 126, 100, 181] as const;
export const sceneStarts = sceneDurations.reduce<number[]>((acc, duration, index) => {
  acc.push(index === 0 ? 0 : acc[index - 1] + sceneDurations[index - 1]);
  return acc;
}, []);
export const musicGain = 0.16;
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
