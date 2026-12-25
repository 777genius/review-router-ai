import {createRequire} from 'node:module';
import {dirname,join} from 'node:path';
const require=createRequire(import.meta.url);
const launcher=require(join(dirname(require.resolve('@remotion/renderer')),'browser/Launcher.js')) as {launchChrome:(options:Record<string,unknown>)=>unknown};
const originalLaunch=launcher.launchChrome;
launcher.launchChrome=options=>originalLaunch({...options,timeout:120000});
const {openBrowser,selectComposition,renderStill}=require('@remotion/renderer') as typeof import('@remotion/renderer');
import {mkdirSync,writeFileSync} from 'node:fs';
const serveUrl='/Volumes/Transcend/tmp/reviewrouter-v104/bundle';
const qa='/Users/belief/dev/projects/review-router/tmp/video-v96-audio-20261121/v104/qa';mkdirSync(qa,{recursive:true});
const browserExecutable='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const chromiumOptions={gl:'swangle'} as const;
const browser=await openBrowser('chrome',{browserExecutable,chromiumOptions});
const frames=[45,100,120,134,149,174,230,365,480,590,725,1100,1175,1360];
try{const composition=await selectComposition({serveUrl,id:'ReviewRouterV94',puppeteerInstance:browser,browserExecutable,chromiumOptions});
for(const frame of frames){await renderStill({serveUrl,composition,puppeteerInstance:browser,browserExecutable,chromiumOptions,frame,output:`${qa}/source-${frame}.png`,imageFormat:'png'});console.log(`source-${frame}.png`);}}
finally{await browser.close({silent:true});}
writeFileSync(`${qa}/source-stills.json`,JSON.stringify(frames.map(frame=>({frame,seconds:frame/30})),null,2));
