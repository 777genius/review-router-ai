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
const ext='/Volumes/Transcend/tmp/reviewrouter-v105',delivery=resolve(process.cwd(),'..'),qa=`${delivery}/qa`;
const serveUrl=`${ext}/bundle`,browserExecutable='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',chromiumOptions={gl:'swangle'} as const;
function run(cmd:string,args:string[]){const p=spawnSync(cmd,args,{encoding:'utf8',maxBuffer:40*1024*1024});if(p.status!==0)throw Error(`${cmd} exit${p.status}: ${p.stderr}`);return p.stdout;}
console.log('PHASE one full safe render 1446frames');
const browser=await openBrowser('chrome',{browserExecutable,chromiumOptions});
try{
 const composition=await selectComposition({serveUrl,id:'ReviewRouterV94',puppeteerInstance:browser,browserExecutable,chromiumOptions});
 if(composition.durationInFrames!==1446||composition.fps!==30)throw Error('timeline mismatch');
 let last=-1;
 await renderMedia({serveUrl,composition,puppeteerInstance:browser,browserExecutable,chromiumOptions,codec:'h264',crf:18,muted:true,concurrency:1,timeoutInMilliseconds:120000,outputLocation:`${ext}/video.mp4`,onProgress:p=>{
  const step=Math.floor(p.renderedFrames/60);if(step!==last||p.renderedFrames===1446){last=step;console.log(JSON.stringify({at:new Date().toISOString(),rendered:p.renderedFrames,encoded:p.encodedFrames,total:1446,etaMs:Math.round(p.renderEstimatedTime),stage:p.stitchStage}));}
 }});
}finally{await browser.close({silent:true});}
console.log('PHASE mux continuous qualified PCM audio');
const video=`${ext}/reviewrouter-v105-preview.mp4`;
run('ffmpeg',['-v','error','-y','-i',`${ext}/video.mp4`,'-i',`${ext}/full-mix.wav`,'-map','0:v:0','-map','1:a:0','-c:v','copy','-c:a','aac','-b:a','320k','-ar','48000','-video_track_timescale','90000','-movflags','+faststart',video]);
console.log('PHASE full decode / PTS / tiles / audio QA');
run('ffmpeg',['-v','error','-i',video,'-f','null','-']);
const packets=JSON.parse(run('ffprobe',['-v','error','-select_streams','v:0','-show_packets','-show_entries','packet=pts_time','-of','json',video])).packets as Array<{pts_time:string}>;
const pts=packets.map(p=>Number(p.pts_time)).sort((a,b)=>a-b);
if(pts.length!==1446||pts.some((p,i)=>Math.abs(p-i/30)>.00001))throw Error('video PTS gap');
writeFileSync(`${qa}/timing.json`,JSON.stringify({frames:1446,fps:30,seconds:48.2,allVideoPtsExact:true,videoStitching:false},null,2));
const tiles=run('python3',['/Users/belief/dev/projects/review-router/tmp/video-motion-audit-20261122/detect_tiled_frames.py',video]);writeFileSync(`${qa}/all-frame-tiles.json`,tiles);
const tileResult=JSON.parse(tiles) as {frames_decoded:number;hits:unknown[]};
if(tileResult.hits.length||tileResult.frames_decoded!==1446)throw Error('tiled capture or incomplete decode');
const levels=spawnSync('ffmpeg',['-hide_banner','-i',video,'-af','ebur128=peak=true','-f','null','-'],{encoding:'utf8',maxBuffer:30*1024*1024});if(levels.status!==0)throw Error('audio scan');writeFileSync(`${qa}/audio-levels.txt`,levels.stderr);
writeFileSync(`${qa}/media.json`,run('ffprobe',['-v','error','-show_streams','-show_format','-of','json',video]));
const media=JSON.parse(readFileSync(`${qa}/media.json`,'utf8')) as {streams:Array<{codec_type:string;duration:string;start_time:string;width?:number;height?:number}>};
for(const kind of ['video','audio']){const stream=media.streams.find(s=>s.codec_type===kind);if(!stream||Math.abs(Number(stream.duration)-48.2)>.001||Number(stream.start_time)!==0)throw Error(`${kind} duration/start mismatch`);}
if(!media.streams.some(s=>s.codec_type==='video'&&s.width===1920&&s.height===1080))throw Error('resolution mismatch');
const frames=[45,100,145,150,154,159,164,169,174,179,180,204,228,260,354,395,471,510,582,620,694,776,791,806,836,854,1039,1130,1153,1165,1205,1253,1265,1390,1445];
run('ffmpeg',['-v','error','-y','-i',video,'-vf',`select='${frames.map(n=>`eq(n,${n})`).join('+')}'`,'-fps_mode','passthrough',`${qa}/encoded-%02d.png`]);writeFileSync(`${qa}/encoded-frames.json`,JSON.stringify(frames));
copyFileSync(video,`${delivery}/reviewrouter-v105-preview.mp4`);
const bytes=readFileSync(video);writeFileSync(`${delivery}/artifact.json`,JSON.stringify({path:`${delivery}/reviewrouter-v105-preview.mp4`,sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length,frames:1446,seconds:48.2,tiledHits:0},null,2));
console.log(`COMPLETE ${delivery}/reviewrouter-v105-preview.mp4`);
