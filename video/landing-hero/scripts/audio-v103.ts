import {spawnSync} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';
import {sceneDurations,softCues,musicGain} from '../src/v103-audio-plan.ts';
import {sceneDurations as oldDurations,softCues as oldCues} from '../src/v100-audio-plan.ts';
const ext='/Volumes/Transcend/tmp/reviewrouter-v103';mkdirSync('public/v103-audio',{recursive:true});
function run(args:string[]){const p=spawnSync('ffmpeg',['-v','error','-y',...args],{maxBuffer:30*1024*1024});if(p.status!==0)throw Error(p.stderr.toString());return p.stdout;}
run(['-i','public/v101-audio/voiceover.wav','-i','../../v103-voice/intro-compact-fit.wav','-filter_complex','[0:a]atrim=start_sample=537600,asetpts=PTS-STARTPTS,adelay=408000S|408000S[a];[1:a]adelay=4800S|4800S[b];[a][b]amix=inputs=2:normalize=0,apad,atrim=end_sample=2614400[out]','-map','[out]','-c:a','pcm_s16le','public/v103-audio/voiceover.wav']);
function mix(durations:readonly number[],cues:ReadonlyArray<{at:number;name:string;gain:number}>,voice:string,output:string){
 const frames=durations.reduce((a,b)=>a+b,0);const args=['-i','public/v98-audio/music-extended.wav'];for(const cue of cues)args.push('-i',`public/v96-sfx/${cue.name}`);args.push('-i',voice);
 const filters=[`[0:a]aformat=sample_rates=48000:channel_layouts=stereo,asetnsamples=n=1600:p=0,volume='${musicGain}*max(0,min(1,min(n/15,(${frames}-n)/25)))':eval=frame[m]`];
 cues.forEach((cue,index)=>filters.push(`[${index+1}:a]aformat=sample_rates=48000:channel_layouts=stereo,volume=${cue.gain},adelay=${cue.at*1600}S|${cue.at*1600}S[c${index}]`));
 filters.push(`[${cues.length+1}:a]anull[v]`);filters.push(`[m]${cues.map((_,i)=>`[c${i}]`).join('')}[v]amix=inputs=${cues.length+2}:normalize=0,apad,atrim=end_sample=${frames*1600}[out]`);
 run([...args,'-filter_complex',filters.join(';'),'-map','[out]','-c:a','pcm_s16le',output]);
}
mix(oldDurations,oldCues,'public/v101-audio/voiceover.wav',`${ext}/baseline-direct.wav`);
mix(sceneDurations,softCues,'public/v103-audio/voiceover.wav',`${ext}/full-mix.wav`);
const pcm=(path:string)=>run(['-i',path,'-f','s16le','-c:a','pcm_s16le','-']);const oldVoice=pcm('public/v101-audio/voiceover.wav'),newVoice=pcm('public/v103-audio/voiceover.wav');
const preserved=oldVoice.subarray(537600*4).equals(newVoice.subarray(408000*4));if(!preserved)throw Error('post-intro narration changed');
writeFileSync('../qa/narration-preservation.json',JSON.stringify({oldIntroSamples:537600,newIntroSamples:408000,totalSamples:newVoice.length/4,postIntroSamplesIdentical:preserved,compactPlacement:[.1,8.434145833],compactAudibleEnd:8.237914,nextAudible:8.657021,speechGap:.419107,tempo:1},null,2)+'\n');
console.log('DIRECT_MIX_READY');
