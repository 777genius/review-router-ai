import {bundle} from '@remotion/bundler';
import {resolve} from 'node:path';
await bundle({entryPoint:resolve('src/index.ts'),outDir:'/Volumes/Transcend/tmp/reviewrouter-v105/bundle',publicDir:resolve('public')});
console.log('BUNDLE_READY');
