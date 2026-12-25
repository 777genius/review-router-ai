import json, subprocess
from pathlib import Path
import numpy as np
base=Path('/Users/belief/dev/projects/review-router/tmp/video-v96-audio-20261121/v105')
ext=Path('/Volumes/Transcend/tmp/reviewrouter-v105')
def pcm(path):
    raw=subprocess.check_output(['ffmpeg','-v','error','-i',str(path),'-map','0:a:0','-ar','48000','-ac','2','-f','f32le','-'])
    return np.frombuffer(raw,dtype='<f4').reshape(-1,2)
a=pcm(ext/'full-mix.wav');b=pcm(base/'reviewrouter-v105-preview.mp4')
n=min(len(a),len(b));d=b[:n]-a[:n]
corr=float(np.sum(a[:n]*b[:n])/np.sqrt(np.sum(a[:n]**2)*np.sum(b[:n]**2)))
rel=float(np.sqrt(np.mean(d*d)/np.mean(a[:n]**2)))
v=pcm(base/'source/public/v105-audio/voiceover.wav')
# Voice alone must fade/finish naturally: report tail energy and boundary slopes.
regions={'intro':(.1,4.829229167),'memory-discussion':(24.6,29.2),'memory-management':(30.2,33.499024943),'website':(46.033333333,47.668390333)}
checks={}
for name,(start,end) in regions.items():
    center=min(len(v)-1,round(end*48000));left=max(0,center-2400);right=min(len(v),center+2400)
    piece=v[left:right]
    checks[name]={'startSeconds':start,'endSeconds':end,'peakLast50ms':float(np.max(np.abs(v[left:center]))) if center>left else 0,'peakNext50ms':float(np.max(np.abs(v[center:right]))) if right>center else 0,'maxAdjacentSampleStepAroundEnd':float(np.max(np.abs(np.diff(piece,axis=0))))}
    for ms in [1,5,20]:
        checks[name][f'peakLast{ms}ms']=float(np.max(np.abs(v[center-round(ms*48):center])))
    checks[name]['sampleAtBoundaryPeak']=float(np.max(np.abs(v[center-1:center+1])))
result={'referenceSamples':len(a),'decodedSamples':len(b),'comparedSamples':n,'zeroLagCorrelation':corr,'relativeRmsError':rel,'peakDecoded':float(np.max(np.abs(b))),'noTimeShift':corr>.999,'voiceBoundaryMeasurements':checks,'method':'PCM/sample-envelope comparison; no subjective listening claim'}
result['narrationCutJoins']={str(t):{'peak20msBefore':float(np.max(np.abs(v[round(t*48000)-960:round(t*48000)]))),'peak20msAfter':float(np.max(np.abs(v[round(t*48000):round(t*48000)+960])))} for t in [6,1265/30]}
(base/'qa/audio-continuity.json').write_text(json.dumps(result,indent=2)+'\n')
if len(a)!=2313600 or abs(len(b)-len(a))>1024 or corr<.999 or rel>.02:raise RuntimeError('audio continuity failed')
print(json.dumps(result))
