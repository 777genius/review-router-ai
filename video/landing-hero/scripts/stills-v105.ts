import {createRequire} from 'node:module';
import {dirname,join} from 'node:path';
const require=createRequire(import.meta.url);
const launcher=require(join(dirname(require.resolve('@remotion/renderer')),'browser/Launcher.js')) as {launchChrome:(options:Record<string,unknown>)=>unknown};
const originalLaunch=launcher.launchChrome;
launcher.launchChrome=options=>originalLaunch({...options,timeout:120000});
const {openBrowser,selectComposition,renderStill}=require('@remotion/renderer') as typeof import('@remotion/renderer');
import {mkdirSync,writeFileSync} from 'node:fs';
const serveUrl='/Volumes/Transcend/tmp/reviewrouter-v105/bundle';
const qa='/Users/belief/dev/projects/review-router/tmp/video-v96-audio-20261121/v105/qa';mkdirSync(qa,{recursive:true});
const browserExecutable='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const chromiumOptions={gl:'swangle'} as const;
const browser=await openBrowser('chrome',{browserExecutable,chromiumOptions});
const frames=process.argv.length>2?process.argv.slice(2).map(Number):[45,100,145,164,179,204,228,260,354,395,471,510,582,620,694,776,791,806,836,1008,1039,1130,1165,1205,1265,1390];
if(frames.some(f=>!Number.isInteger(f)||f<0||f>=1446))throw Error('invalid still frame');
try{const composition=await selectComposition({serveUrl,id:'ReviewRouterV94',puppeteerInstance:browser,browserExecutable,chromiumOptions});
for(const frame of frames){await renderStill({serveUrl,composition,puppeteerInstance:browser,browserExecutable,chromiumOptions,frame,output:`${qa}/source-${frame}.png`,imageFormat:'png'});console.log(`source-${frame}.png`);}}
finally{await browser.close({silent:true});}
writeFileSync(`${qa}/${process.argv.length>2?'source-extra-stills':'source-stills'}.json`,JSON.stringify(frames.map(frame=>({frame,seconds:frame/30})),null,2));
