import {openBrowser,selectComposition,renderStill} from '@remotion/renderer';
import {mkdirSync,writeFileSync} from 'node:fs';
const serveUrl='/Volumes/Transcend/tmp/reviewrouter-v100/bundle';
const qa='/Users/belief/dev/projects/review-router/tmp/video-v96-audio-20261121/v100/qa';mkdirSync(qa,{recursive:true});
const browserExecutable='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const chromiumOptions={gl:'swangle'} as const;
const browser=await openBrowser('chrome',{browserExecutable,chromiumOptions});
const frames=[986,1002,1011,1091,1119,1127,1137,1160];
try{const composition=await selectComposition({serveUrl,id:'ReviewRouterV94',puppeteerInstance:browser,browserExecutable,chromiumOptions});
for(const frame of frames){await renderStill({serveUrl,composition,puppeteerInstance:browser,browserExecutable,chromiumOptions,frame,output:`${qa}/source-${frame}.png`,imageFormat:'png'});console.log(`source-${frame}.png`);}}
finally{await browser.close({silent:true});}
writeFileSync(`${qa}/source-stills.json`,JSON.stringify(frames.map(frame=>({frame,seconds:frame/30})),null,2));
