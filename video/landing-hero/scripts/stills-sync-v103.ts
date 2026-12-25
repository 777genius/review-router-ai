import {openBrowser,selectComposition,renderStill} from '@remotion/renderer';
import {mkdirSync,writeFileSync} from 'node:fs';
const serveUrl='/Volumes/Transcend/tmp/reviewrouter-v103/bundle-sync';
const qa='/Users/belief/dev/projects/review-router/tmp/video-v96-audio-20261121/v103/qa';mkdirSync(qa,{recursive:true});
const browserExecutable='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const chromiumOptions={gl:'swangle'} as const;
const browser=await openBrowser('chrome',{browserExecutable,chromiumOptions});
const frames=[60,72,78,89,98,866,1275];
try{const composition=await selectComposition({serveUrl,id:'ReviewRouterV94',puppeteerInstance:browser,browserExecutable,chromiumOptions});
for(const frame of frames){await renderStill({serveUrl,composition,puppeteerInstance:browser,browserExecutable,chromiumOptions,frame,output:`${qa}/sync-source-${frame}.png`,imageFormat:'png'});console.log(`sync-source-${frame}.png`);}}
finally{await browser.close({silent:true});}
writeFileSync(`${qa}/sync-stills.json`,JSON.stringify(frames.map(frame=>({frame,seconds:frame/30})),null,2));
