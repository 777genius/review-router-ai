import {openBrowser,selectComposition,renderStill} from '@remotion/renderer';
import {mkdirSync,writeFileSync} from 'node:fs';
const serveUrl='/Volumes/Transcend/tmp/reviewrouter-v103/bundle';
const qa='/Users/belief/dev/projects/review-router/tmp/video-v96-audio-20261121/v103/qa';mkdirSync(qa,{recursive:true});
const browserExecutable='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const chromiumOptions={gl:'swangle'} as const;
const browser=await openBrowser('chrome',{browserExecutable,chromiumOptions});
const frames=[60,108,144,851,866,881,1258,1275,1295];
try{const composition=await selectComposition({serveUrl,id:'ReviewRouterV94',puppeteerInstance:browser,browserExecutable,chromiumOptions});
for(const frame of frames){await renderStill({serveUrl,composition,puppeteerInstance:browser,browserExecutable,chromiumOptions,frame,output:`${qa}/source-${frame}.png`,imageFormat:'png'});console.log(`source-${frame}.png`);}}
finally{await browser.close({silent:true});}
writeFileSync(`${qa}/source-stills.json`,JSON.stringify(frames.map(frame=>({frame,seconds:frame/30})),null,2));
