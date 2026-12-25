import {spawnSync} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';
import {sceneDurations,sceneStarts,softCues,musicGain} from '../src/v105-audio-plan.ts';
const ext='/Volumes/Transcend/tmp/reviewrouter-v105';mkdirSync('public/v105-audio',{recursive:true});
function run(args:string[]){const p=spawnSync('ffmpeg',['-v','error','-y',...args],{maxBuffer:30*1024*1024});if(p.status!==0)throw Error(p.stderr.toString());return p.stdout;}
run(['-i','public/v104-audio/voiceover.wav','-i','../../v105-voice/intro-fit.wav','-filter_complex','[0:a]atrim=start_sample=240000,asetpts=PTS-STARTPTS,adelay=288000S|288000S[a];[1:a]adelay=4800S|4800S[b];[a][b]amix=inputs=2:normalize=0,apad,atrim=end_sample=2313600[out]','-map','[out]','-c:a','pcm_s16le','public/v105-audio/voiceover.wav']);
function mix(durations:readonly number[],cues:ReadonlyArray<{at:number;name:string;gain:number}>,voice:string,output:string){
 const frames=durations.reduce((a,b)=>a+b,0);const args=['-i','public/v98-audio/music-extended.wav'];for(const cue of cues)args.push('-i',`public/v96-sfx/${cue.name}`);args.push('-i',voice);
 const filters=[`[0:a]aformat=sample_rates=48000:channel_layouts=stereo,asetnsamples=n=1600:p=0,volume='${musicGain}*max(0,min(1,min(n/15,(${frames}-n)/25)))':eval=frame[m]`];
 cues.forEach((cue,index)=>filters.push(`[${index+1}:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=${cue.gain},adelay=${cue.at*1600}S|${cue.at*1600}S[c${index}]`));
 filters.push(`[${cues.length+1}:a]anull[v]`);filters.push(`[m]${cues.map((_,i)=>`[c${i}]`).join('')}[v]amix=inputs=${cues.length+2}:normalize=0,apad,atrim=end_sample=${frames*1600}[out]`);
 run([...args,'-filter_complex',filters.join(';'),'-map','[out]','-c:a','pcm_s16le',output]);
}
mix(sceneDurations,softCues,'public/v105-audio/voiceover.wav',`${ext}/full-mix.wav`);
const pcm=(path:string)=>run(['-i',path,'-f','s16le','-c:a','pcm_s16le','-']);
const before=pcm('public/v104-audio/voiceover.wav'),after=pcm('public/v105-audio/voiceover.wav');
const preserved=before.subarray(240000*4).equals(after.subarray(288000*4));
if(!preserved||after.length/4!==2313600)throw Error('voice preservation failed');
writeFileSync('../qa/narration-preservation.json',JSON.stringify({totalFrames:1446,totalSamples:after.length/4,retainedVoiceIdentical:preserved,retainedVoiceShiftSeconds:1,introPlacement:[.1,4.829229167],introAudibleEnd:4.662,introSceneEnd:6,sceneStarts,tempo:1},null,2)+'\n');
console.log('AUDIO_READY');
