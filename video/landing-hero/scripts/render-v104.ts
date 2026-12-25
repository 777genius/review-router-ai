import {createRequire} from 'node:module';
import {dirname,join,resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {copyFileSync,readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const require=createRequire(import.meta.url);
// Per-process override: installed Remotion fixes browser startup to 25s.
const launcher=require(join(dirname(require.resolve('@remotion/renderer')),'browser/Launcher.js')) as {launchChrome:(options:Record<string,unknown>)=>unknown};
const originalLaunch=launcher.launchChrome;
launcher.launchChrome=options=>originalLaunch({...options,timeout:120000});
const {openBrowser,selectComposition,renderMedia}=require('@remotion/renderer') as typeof import('@remotion/renderer');
const ext='/Volumes/Transcend/tmp/reviewrouter-v104',delivery=resolve(process.cwd(),'..'),qa=`${delivery}/qa`;
const serveUrl=`${ext}/bundle`,browserExecutable='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',chromiumOptions={gl:'swangle'} as const;
function run(cmd:string,args:string[]){const p=spawnSync(cmd,args,{encoding:'utf8',maxBuffer:40*1024*1024});if(p.status!==0)throw Error(`${cmd} exit${p.status}: ${p.stderr}`);return p.stdout;}
console.log('PHASE one full safe render 1416frames');
const browser=await openBrowser('chrome',{browserExecutable,chromiumOptions});
try{
 const composition=await selectComposition({serveUrl,id:'ReviewRouterV94',puppeteerInstance:browser,browserExecutable,chromiumOptions});
 if(composition.durationInFrames!==1416||composition.fps!==30)throw Error('timeline mismatch');
 let last=-1;
 await renderMedia({serveUrl,composition,puppeteerInstance:browser,browserExecutable,chromiumOptions,codec:'h264',crf:18,muted:true,concurrency:1,timeoutInMilliseconds:120000,outputLocation:`${ext}/video.mp4`,onProgress:p=>{
  const step=Math.floor(p.renderedFrames/60);if(step!==last||p.renderedFrames===1416){last=step;console.log(JSON.stringify({at:new Date().toISOString(),rendered:p.renderedFrames,encoded:p.encodedFrames,total:1416,etaMs:Math.round(p.renderEstimatedTime),stage:p.stitchStage}));}
 }});
}finally{await browser.close({silent:true});}
console.log('PHASE mux continuous qualified PCM audio');
const video=`${ext}/reviewrouter-v104-preview.mp4`;
run('ffmpeg',['-v','error','-y','-i',`${ext}/video.mp4`,'-i',`${ext}/full-mix.wav`,'-map','0:v:0','-map','1:a:0','-c:v','copy','-c:a','aac','-b:a','320k','-ar','48000','-video_track_timescale','90000','-movflags','+faststart',video]);
console.log('PHASE full decode / PTS / tiles / audio QA');
run('ffmpeg',['-v','error','-i',video,'-f','null','-']);
const packets=JSON.parse(run('ffprobe',['-v','error','-select_streams','v:0','-show_packets','-show_entries','packet=pts_time','-of','json',video])).packets as Array<{pts_time:string}>;
const pts=packets.map(p=>Number(p.pts_time)).sort((a,b)=>a-b);
if(pts.length!==1416||pts.some((p,i)=>Math.abs(p-i/30)>.00001))throw Error('video PTS gap');
writeFileSync(`${qa}/timing.json`,JSON.stringify({frames:1416,fps:30,seconds:47.2,allVideoPtsExact:true,videoStitching:false},null,2));
const tiles=run('python3',['/Users/belief/dev/projects/review-router/tmp/video-motion-audit-20261122/detect_tiled_frames.py',video]);writeFileSync(`${qa}/all-frame-tiles.json`,tiles);if(JSON.parse(tiles).hits.length)throw Error('tiled capture found');
const levels=spawnSync('ffmpeg',['-hide_banner','-i',video,'-af','ebur128=peak=true','-f','null','-'],{encoding:'utf8',maxBuffer:30*1024*1024});if(levels.status!==0)throw Error('audio scan');writeFileSync(`${qa}/audio-levels.txt`,levels.stderr);
writeFileSync(`${qa}/media.json`,run('ffprobe',['-v','error','-show_streams','-show_format','-of','json',video]));
const frames=[45,100,115,120,124,129,134,139,144,149,150,174,198,230,324,365,441,480,552,590,664,725,1009,1100,1135,1175,1235,1360,1415];
run('ffmpeg',['-v','error','-y','-i',video,'-vf',`select='${frames.map(n=>`eq(n,${n})`).join('+')}'`,'-fps_mode','passthrough',`${qa}/encoded-%02d.png`]);writeFileSync(`${qa}/encoded-frames.json`,JSON.stringify(frames));
copyFileSync(video,`${delivery}/reviewrouter-v104-preview.mp4`);
const bytes=readFileSync(video);writeFileSync(`${delivery}/artifact.json`,JSON.stringify({path:`${delivery}/reviewrouter-v104-preview.mp4`,sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,frames:1416,seconds:47.2,tiledHits:0},null,2));
console.log(`COMPLETE ${delivery}/reviewrouter-v104-preview.mp4`);
