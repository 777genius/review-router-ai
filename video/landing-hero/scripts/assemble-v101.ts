import {spawnSync} from 'node:child_process';
import {mkdirSync,writeFileSync} from 'node:fs';
const output='public/v101-audio';mkdirSync(output,{recursive:true});
const inputs=['../../v100/source/public/v100-audio/voiceover.wav','../../v101-voice/changed-files-fit.wav'];
const filters='[0:a]atrim=end_sample=1912000,asetpts=PTS-STARTPTS[a];[0:a]atrim=start_sample=2113600,asetpts=PTS-STARTPTS,adelay=2113600S|2113600S[b];[1:a]adelay=1920000S|1920000S[c];[a][b][c]amix=inputs=3:normalize=0,apad,atrim=end_sample=2744000[out]';
const p=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-y',...inputs.flatMap(path=>['-i',path]),'-filter_complex',filters,'-map','[out]','-c:a','pcm_s16le',`${output}/voiceover.wav`],{stdio:'inherit'});
if(p.status!==0)throw p.error??new Error(`ffmpeg exit ${p.status}`);
writeFileSync(`${output}/receipt.json`,JSON.stringify({inputs,filters,caption:'When possible, reviews only changed files',voicePlacement:[40,43.214145833],removedNarration:[39.833333,44.033333],gainAlreadyInInput:true,totalFrames:1715,fps:30},null,2)+'\n');
