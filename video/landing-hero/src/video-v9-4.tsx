import React from 'react';
import {AbsoluteFill, Img, Sequence, Easing, interpolate, spring, staticFile, useCurrentFrame} from 'remotion';
import {Audio} from '@remotion/media';
import {musicGain, sceneDurations, sceneStarts, signInClickFrame, soundCues, memoryTypingDuration, memoryCutStartFrame, memoryCutEndFrame, introCutStartFrame, introCutEndFrame} from './v105-audio-plan';
import {ArrowRight, Check, CheckCircle2, GitBranch, GitPullRequest, MousePointer2, ShieldCheck, CircleDollarSign, Zap, FileCode2, Layers3, Cloud, Server, LockKeyhole, AlertTriangle, PlugZap, Sparkles, Bug, BookOpen, Plus, ListChecks, FileCheck2, ChevronRight, BrainCircuit, Pencil, Trash2, SlidersHorizontal, MessageSquare} from 'lucide-react';
import {ProviderMark} from './provider-logo';
import {Lottie} from '@remotion/lottie';
import {RobotLogo3D} from './robot-logo-3d';
import memoryCheck from './memory-check.json';
import {MagneticCursor} from './video-v8-4/magnetic-cursor';
import './video-v7.css';
import './video-v8.css';
import './video-v8-1.css';
import './video-v8-2.css';
import './video-v8-3.css';
import './video-v8-4.css';
import './video-v8-5.css';
import './video-v8-6.css';
import './video-v8-7.css';
import './video-v8-8.css';
import './video-v8-9.css';
import './video-v9-0.css';
import './video-v9-2.css';
import './video-v9-3.css';
import './video-v9-4.css';
import {TransitionSeries,linearTiming,type TransitionPresentation,type TransitionPresentationComponentProps} from '@remotion/transitions';
import {crossZoom} from '@remotion/transitions/cross-zoom';
import {bookFlip} from '@remotion/transitions/book-flip';
import {ripple} from '@remotion/transitions/ripple';
import {swap} from '@remotion/transitions/swap';
import {zoomBlur} from '@remotion/transitions/zoom-blur';
import {linearBlur} from '@remotion/transitions/linear-blur';
import {zoomInOut} from '@remotion/transitions/zoom-in-out';
import {siSentry,siLinear,siJira,siNotion} from 'simple-icons';


const CLAMP = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;
const EASE = Easing.bezier(0.08, 0.62, 0.2, 1);
const p = (f: number, start: number, end: number) => interpolate(f, [start, end], [0, 1], {...CLAMP, easing: EASE});
const move = (f: number, start: number, end: number, delta = 40): React.CSSProperties =>
  ({opacity:p(f,start,end),transform:'translateY(' + ((1 - p(f,start,end)) * delta).toFixed(1) + 'px)'});
const C = {
  bg:'#050914',surface:'#101d2d',text:'#f1f8ff',
  soft:'#b0c6d2',muted:'#85a1b0',cyan:'#76eef1',
  lime:'#a6ff9a',amber:'#ffc36a',violet:'#b0a0ff',
} as const;
const fMono: React.CSSProperties={fontFamily:'"RR Mono", monospace'};
const fMain: React.CSSProperties={fontFamily:'"RR Space", sans-serif'};
const RR:React.FC<{size?:number}> = ({size=60})=><Img src={staticFile('logo.png')} style={{width:size,height:size,objectFit:'contain'}}/>;
const ClaudeMark:React.FC<{size?:number}>=({size=36})=><Img src={staticFile('claude.svg')} style={{width:size,height:size,objectFit:'contain'}}/>;
const SCENE_COUNT=10;
const Navi:React.FC<{label:string;scene:number}> = ({label,scene})=>
  <div className="v8-nav"><div className="v8-brand"><RobotLogo3D size={46}/><span>ReviewRouter</span></div>
    <div className="v8-step">{String(scene).padStart(2,'0')} / {String(SCENE_COUNT).padStart(2,'0')} <span> {label}</span></div>
    <div className="v93-url">reviewrouter.org</div>
  </div>;
/** Deterministic layered starfield. Everything derives from the frame number (no Math.random,
 * timers or canvas/WebGL), so frames rendered in parallel tabs always match. */
/** Integer-mixing hash (Mulberry32 finaliser): uncorrelated for consecutive inputs. */
const starUnit=(n:number):number=>{
  let x=(n+0x6D2B79F5)|0;
  x=Math.imul(x^(x>>>15),x|1);
  x^=x+Math.imul(x^(x>>>7),x|61);
  return ((x^(x>>>14))>>>0)/4294967296;
};
const STAR_W=1920,STAR_H=1080;
type Star={x:number;y:number;r:number;a:number;speed:number;phase:number;tint:string;glint:boolean};
const STAR_TINTS=['#dff3ff','#cfe6ff','#e9e4ff','#d8fbff'] as const;
const makeLayer=(count:number,seed:number,rMin:number,rMax:number,aMin:number,aMax:number,speed:number):Star[]=>
  Array.from({length:count},(_,i)=>{
    const k=seed*1000+i*16;
    return {
      x:starUnit(k+1)*STAR_W,
      y:starUnit(k+2)*STAR_H,
      r:rMin+starUnit(k+3)*(rMax-rMin),
      a:aMin+starUnit(k+4)*(aMax-aMin),
      speed:speed*(.75+starUnit(k+5)*.5),
      phase:starUnit(k+6)*Math.PI*2,
      tint:STAR_TINTS[Math.floor(starUnit(k+7)*STAR_TINTS.length)],
      glint:false,
    };
  });
const STAR_LAYERS:Star[][]=[
  makeLayer(170,1,.6,1.05,.30,.60,.020),  // far: many faint dots
  makeLayer(70,2,1,1.6,.45,.78,.045),  // mid
  makeLayer(14,3,1.6,2.4,.7,.95,.085).map((s,i)=>({...s,glint:i%2===0})), // near: few bright stars
];
const wrap=(v:number,size:number)=>((v%size)+size)%size;
/** Timeline frame at which the current scene starts, so every scene's own backdrop stays in sync. */
const SceneOffset=React.createContext(0);
const SpaceBackdrop:React.FC=()=>{
  const localFrame=useCurrentFrame();
  const offset=React.useContext(SceneOffset);
  const frame=localFrame+offset;
  return <AbsoluteFill className="v89-space-layer" style={{pointerEvents:'none'}}>
    <div className="v89-nebula v89-nebula-a" style={{transform:'translate('+(Math.sin(frame/420)*28).toFixed(1)+'px,'+(Math.cos(frame/510)*18).toFixed(1)+'px)'}}/>
    <div className="v89-nebula v89-nebula-b" style={{transform:'translate('+(Math.cos(frame/460)*30).toFixed(1)+'px,'+(Math.sin(frame/390)*20).toFixed(1)+'px)'}}/>
    <svg width={STAR_W} height={STAR_H} viewBox={`0 0 ${STAR_W} ${STAR_H}`} style={{position:'absolute',inset:0}}>
      {STAR_LAYERS.map((layer,li)=><g key={li}>
        {layer.map((st,i)=>{
          const cx=wrap(st.x-frame*st.speed*6,STAR_W);       // slow drift to the left
          const cy=wrap(st.y-frame*st.speed*1.6,STAR_H);     // and slightly upwards
          const tw=li===0?1:.82+.18*Math.sin(frame/(46+li*17)+st.phase);
          const o=st.a*tw;
          return <g key={i} opacity={o}>
            {st.glint&&<circle cx={cx} cy={cy} r={st.r*4.2} fill={st.tint} opacity={.12}/>}
            <circle cx={cx} cy={cy} r={st.r} fill={st.tint}/>
            {st.glint&&<>
              <line x1={cx-st.r*5} y1={cy} x2={cx+st.r*5} y2={cy} stroke={st.tint} strokeWidth={.8} opacity={.5}/>
              <line x1={cx} y1={cy-st.r*5} x2={cx} y2={cy+st.r*5} stroke={st.tint} strokeWidth={.8} opacity={.5}/>
            </>}
          </g>;
        })}
      </g>)}
    </svg>
  </AbsoluteFill>;
};
const Bg:React.FC =()=> <AbsoluteFill className="v8-root">
  <div className="v8-ambient"/><SpaceBackdrop/><div className="v8-hairline"/>
</AbsoluteFill>;
const Scene:React.FC<{scene:number;name:string;children:React.ReactNode}>=({scene,name,children})=>{
  // Opaque per-scene background: wipes (clock, iris) and 3D faces must hide the other scene.
  return <AbsoluteFill style={{...fMain,color:C.text}}>
    <Bg/>
    {scene!==SCENE_COUNT&&<Navi scene={scene} label={name}/>}
    {children}
  </AbsoluteFill>;
};
const Tag:React.FC<{children:React.ReactNode;accent?:string}>=({children,accent=C.cyan})=>
  <div className="v8-tag" style={{color:accent,borderColor:accent+'55'}}>{children}</div>;
const ChapterTitle:React.FC<{eyebrow:string;title:string;sub?:string}>=({eyebrow,title,sub})=><>
  <div className="v8-title-eyebrow">{eyebrow}</div>
  <div className="v8-title">{title}</div>
  {sub&&<div className="v8-title-sub">{sub}</div>}
</>;


/** Pure frame-driven count-up. Final value is exact, reached in 30 frames. */
const AnimatedMultiplier:React.FC<{target:number;start:number;duration?:number}>=({target,start,duration=30})=>{
  const f=useCurrentFrame();
  const t=Math.max(0,Math.min(1,(f-start)/duration));
  const eased=1-Math.pow(1-t,4);
  return <span className="v84-count" style={{display:'inline-block',width:'4.5ch',textAlign:'center',fontVariantNumeric:'tabular-nums'}}>{(target*eased).toFixed(1)}×</span>;
};

const CAPABILITIES=[
  {Icon:Layers3,label:'Accounts',detail:'Your subscriptions',scene:2},
  {Icon:PlugZap,label:'MCP',detail:'Connect context',scene:4},
  {Icon:FileCheck2,label:'Skills',detail:'Set your rules',scene:5},
  {Icon:BrainCircuit,label:'Memory',detail:'Keep team context',scene:6},
  {Icon:Zap,label:'Optimization',detail:'Less repeat work',scene:7},
  {Icon:ListChecks,label:'Statistics',detail:'See the impact',scene:8},
  {Icon:SlidersHorizontal,label:'Control',detail:'Cloud or self-hosted',scene:9},
] as const;
// Hold the current marker, then advance during the last 0.8s of the prior scene.
// Repository is a neutral halfway point between Accounts and MCP.
const PROGRESS_FRAMES=[sceneStarts[2],sceneStarts[3],...CAPABILITIES.slice(1).map(item=>sceneStarts[item.scene])];
const PROGRESS_POINTS=[0,.5,1,2,3,4,5,6];
export const capabilityProgress=(frame:number)=>{
  const next=PROGRESS_FRAMES.findIndex(at=>at>frame);
  if(next===0)return PROGRESS_POINTS[0];
  if(next===-1)return PROGRESS_POINTS[PROGRESS_POINTS.length-1];
  return interpolate(frame,[PROGRESS_FRAMES[next]-24,PROGRESS_FRAMES[next]],[PROGRESS_POINTS[next-1],PROGRESS_POINTS[next]],{...CLAMP,easing:Easing.inOut(Easing.cubic)});
};
/** One persistent layer: it never remounts at chapter transitions. */
const CapabilityTimeline:React.FC=()=>{
  const f=useCurrentFrame();
  const dock=interpolate(f,[150,162],[0,1],{...CLAMP,easing:Easing.inOut(Easing.cubic)});
  const iconSize=34-10*dock;
  const neutral=[143,169,184],active=[166,255,154];
  const progress=capabilityProgress(f)/(CAPABILITIES.length-1);
  return <div className="v104-timeline v105-timeline" style={{...fMain,left:100+130*dock,right:100+130*dock,top:780-668*dock,opacity:p(f,58,78)}}>
    <div className="v104-timeline-track" style={{top:iconSize/2,opacity:dock*.72}}><i style={{transform:`scaleX(${progress})`}}/></div>
    {CAPABILITIES.map(({Icon,label,detail,scene})=>{
      const start=sceneStarts[scene],end=start+sceneDurations[scene];
      const strength=f<start||f>=end?0:p(f,start+6,start+20)*(1-p(f,end-12,end));
      const color=`rgb(${neutral.map((v,i)=>Math.round(v+(active[i]-v)*strength)).join(',')})`;
      return <div className="v104-timeline-item" key={label}>
        <span className="v104-timeline-icon" style={{width:iconSize,height:iconSize,color,boxShadow:`0 0 ${strength*18}px #a6ff9a33`}}><Icon size={iconSize} strokeWidth={1.7}/></span>
        <strong style={{fontSize:30-12*dock,marginTop:8-4*dock,color:dock>0?color:C.text,opacity:1-dock*.23+strength*dock*.23}}>{label}</strong>
        <small style={{height:27*(1-dock),marginTop:7*(1-dock),opacity:Math.max(0,1-dock*3)}}>{detail}</small>
      </div>;
    })}
  </div>;
};
const Hero:React.FC=()=>{
  const f=useCurrentFrame();
  const fade=1-p(f,145,154);
  return <Scene scene={1} name="WHY REVIEWROUTER">
    <div className="v104-hero-evidence" style={{opacity:fade}}>
      <div className="v104-hero-title" style={move(f,0,15,18)}>Powerful review, under your control</div>
      <div className="v8-open-source v104-fair-use" style={{opacity:p(f,0,9)}}><span className="v8-open-dot"/>OPEN SOURCE <span className="v8-open-sep">/</span> HOSTED FREE UNDER FAIR USE</div>
      <div className="v104-evidence-grid">
        {[{target:9.5,label:'FASTER',ours:'1:23',baseline:'13:06',share:10.56,color:C.cyan},
          {target:14.7,label:'FEWER TOKENS',ours:'385K',baseline:'5,664K',share:6.8,color:C.lime}].map((item,index)=><div className="v104-evidence-column" key={item.label}>
          <div className="v104-evidence-number" style={{color:item.color}}><AnimatedMultiplier target={item.target} start={6+index*6}/></div>
          <strong className="v104-evidence-label">{item.label}</strong>
          <div className="v104-evidence-comparisons">
            <div className="v104-evidence-row"><span>OpenCodeReview</span><b>{item.ours}</b></div>
            <div className="v104-evidence-track"><i style={{width:`${p(f,10+index*4,40+index*4)*item.share}%`,background:item.color}}/></div>
            <div className="v104-evidence-row v104-evidence-baseline"><span><ClaudeMark size={26}/> Claude Code</span><b>{item.baseline}</b></div>
            <div className="v104-evidence-track"><i style={{width:`${p(f,10+index*4,40+index*4)*100}%`,background:'#74899d'}}/></div>
          </div>
        </div>)}
      </div>
      <div className="v84-source-in-hero v104-upstream" style={{opacity:p(f,0,9)}}>* Upstream AACR-Bench · same model · Claude Opus 4.6</div>
    </div>
  </Scene>;
};

const SIGNIN_CLICK=signInClickFrame;
const SignIn:React.FC=()=>{
  const f=useCurrentFrame();
  const buttonStyle=(left:number,clicked:boolean):React.CSSProperties=>({left,width:640,opacity:p(f,2,13),
    transform:'scale('+(0.95+.05*p(f,3,16)+.016*p(f,23,29)-(clicked?.045*Math.max(0,1-Math.abs(f-SIGNIN_CLICK)/3):0)).toFixed(3)+')',
    boxShadow:'0 25px 80px #0008, 0 0 '+(30+50*p(f,24,30)).toFixed(0)+'px #57e6ef44'});
  return <Scene scene={2} name="SIGN IN">
    <div className="v8-single-title" style={move(f,0,11,18)}>Connect GitHub or GitLab</div>
    <div className="v8-signin-button" style={buttonStyle(280,true)}>
      <svg width="51" height="51" viewBox="0 0 24 24" fill="#081a23"><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg>
      Continue with GitHub <ArrowRight size={38}/>
    </div>
    <div className="v8-signin-button" style={buttonStyle(1000,false)}>
      <Img src={staticFile('gitlab.svg')} style={{width:51,height:51,objectFit:'contain'}}/>
      Continue with GitLab <ArrowRight size={38}/>
    </div>
    <MagneticCursor from={{x:1340,y:860}} to={{x:600,y:576}} startAt={8} arriveAt={SIGNIN_CLICK-2} clickAt={SIGNIN_CLICK} accent={C.cyan}/>
  </Scene>;
};

/** Selection effects. Everything is a pure function of the frame, so parallel render tabs agree. */
const alpha=(hex:string,a:number)=>hex+Math.round(Math.max(0,Math.min(1,a))*255).toString(16).padStart(2,'0');
const sinPulse=(age:number,len:number)=>age<0||age>len?0:Math.sin(Math.PI*age/len);

/** Tick that draws itself with an overshooting pop. */
const DrawnCheck:React.FC<{at:number;size?:number;stroke?:number}>=({at,size=26,stroke=3.4})=>{
  const f=useCurrentFrame();
  const draw=interpolate(f,[at+1,at+10],[0,1],{...CLAMP,easing:Easing.out(Easing.cubic)});
  const pop=spring({frame:Math.max(0,f-at),fps:30,config:{damping:8,stiffness:230,mass:.55},durationInFrames:22});
  return <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true"
    style={{overflow:'visible',transform:'scale('+(0.35+0.65*pop).toFixed(3)+')'}}>
    <path d="M4.6 12.8 9.8 18 19.6 6.6" pathLength={1} fill="none" stroke="currentColor" strokeWidth={stroke}
      strokeLinecap="round" strokeLinejoin="round" strokeDasharray={1} strokeDashoffset={(1-draw).toFixed(3)}/>
  </svg>;
};

/** Radial burst: flash disc, two staggered rings, long/short rays and flying sparks. */
const SelectionBurst:React.FC<{at:number;size?:number;color?:string}>=({at,size=64,color=C.lime})=>{
  const f=useCurrentFrame();
  const age=f-at;
  const LIFE=27;
  if(age<0||age>=LIFE)return null;
  const q=age/(LIFE-1);
  const out=1-Math.pow(1-q,3);
  const q2=Math.max(0,Math.min(1,(age-4)/(LIFE-5)));
  const out2=1-Math.pow(1-q2,3);
  const box=size*4;
  const c=box/2;
  const flash=Math.max(0,1-age/8);
  return <svg aria-hidden="true" width={box} height={box} viewBox={`0 0 ${box} ${box}`}
    style={{position:'absolute',left:'50%',top:'50%',transform:'translate(-50%,-50%)',overflow:'visible',pointerEvents:'none',zIndex:9}}>
    <circle cx={c} cy={c} r={size*(.55+.35*out)} fill={alpha(color,.5*flash)}/>
    <circle cx={c} cy={c} r={size*(.35+1.15*out)} fill="none" stroke={color} strokeOpacity={Math.pow(1-q,1.15)} strokeWidth={Math.max(.5,5*(1-q))}/>
    <circle cx={c} cy={c} r={size*(.35+1.5*out2)} fill="none" stroke={C.cyan} strokeOpacity={.75*Math.pow(1-q2,1.2)} strokeWidth={Math.max(.4,3*(1-q2))}/>
    {Array.from({length:12},(_,i)=>{
      const th=i*Math.PI/6+(starUnit(900+i)-.5)*.14;
      const long=i%2===0;
      const a=size*(.62+.5*out),b=size*((long?1.18:.98)+.72*out);
      return <line key={i} x1={c+Math.cos(th)*a} y1={c+Math.sin(th)*a} x2={c+Math.cos(th)*b} y2={c+Math.sin(th)*b}
        stroke={color} strokeOpacity={Math.pow(1-q,1.1)} strokeWidth={Math.max(.5,(long?4.4:3)*(1-q))} strokeLinecap="round"/>;
    })}
    {Array.from({length:12},(_,i)=>{
      const th=(i+.5)*Math.PI/6+(starUnit(950+i)-.5)*.55;
      const dist=size*(1.15+1.35*out*(.65+.7*starUnit(970+i)));
      return <circle key={i} cx={c+Math.cos(th)*dist} cy={c+Math.sin(th)*dist}
        r={Math.max(.3,(3.4+3*starUnit(990+i))*(1-q))} fill={i%3===0?C.cyan:color} fillOpacity={Math.pow(1-q,.9)}/>;
    })}
  </svg>;
};

/** Row/card feedback: light sweep, edge glow and a soft halo; sits inside the element. */
const SelectFx:React.FC<{at:number;color?:string}>=({at,color=C.lime})=>{
  const f=useCurrentFrame();
  const age=f-at;
  if(age<0||age>=30)return null;
  const sweep=interpolate(age,[0,19],[-34,128],{...CLAMP,easing:Easing.out(Easing.cubic)});
  const glow=Math.pow(Math.max(0,1-age/28),1.15);
  return <span aria-hidden="true" className="v93-fx" style={{
    borderColor:alpha(color,.9*glow),
    boxShadow:`0 0 ${52*glow}px ${alpha(color,.55*glow)}, inset 0 0 ${34*glow}px ${alpha(color,.3*glow)}`,
  }}>
    <i style={{left:sweep+'%',background:`linear-gradient(90deg,transparent,${alpha(color,.46)},transparent)`}}/>
  </span>;
};

/** Ring that leaves the edge of a selected card. */
const CardRing:React.FC<{at:number;color?:string}>=({at,color=C.cyan})=>{
  const f=useCurrentFrame();
  const age=f-at;
  if(age<0||age>=24)return null;
  const q=age/23;
  const out=1-Math.pow(1-q,3);
  return <span aria-hidden="true" className="v93-ring" style={{
    transform:'scale('+(1+.26*out).toFixed(3)+')',
    opacity:Math.pow(1-q,1.2)*.9,borderColor:color,borderWidth:Math.max(.6,4.5*(1-q)),
  }}/>;
};

const NVIDIA_LOGO='M8.948 8.798v-1.43a6.7 6.7 0 0 1 .424-.018c3.922-.124 6.493 3.374 6.493 3.374s-2.774 3.851-5.75 3.851c-.398 0-.787-.062-1.158-.185v-4.346c1.528.185 1.837.857 2.747 2.385l2.04-1.714s-1.492-1.952-4-1.952a6.016 6.016 0 0 0-.796.035m0-4.735v2.138l.424-.027c5.45-.185 9.01 4.47 9.01 4.47s-4.08 4.964-8.33 4.964c-.37 0-.733-.035-1.095-.097v1.325c.3.035.61.062.91.062 3.957 0 6.82-2.023 9.593-4.408.459.371 2.34 1.263 2.73 1.652-2.633 2.208-8.772 3.984-12.253 3.984-.335 0-.653-.018-.971-.053v1.864H24V4.063zm0 10.326v1.131c-3.657-.654-4.673-4.46-4.673-4.46s1.758-1.944 4.673-2.262v1.237H8.94c-1.528-.186-2.73 1.245-2.73 1.245s.68 2.412 2.739 3.11M2.456 10.9s2.164-3.197 6.5-3.533V6.201C4.153 6.59 0 10.653 0 10.653s2.35 6.802 8.948 7.42v-1.237c-4.84-.6-6.492-5.936-6.492-5.936z';
const PROVIDERS = [
  {name:'Codex',id:'codex',tags:['SUBSCRIPTION','SIGN IN']},
  {name:'Claude Code',id:'claude',tags:['SUBSCRIPTION','API KEY']},
  {name:'Gemini',id:'gemini',tags:['SIGN IN','API KEY']},
  {name:'OpenAI API',id:'openai',tags:['API KEY']},
  {name:'Grok',id:'grok',tags:['SUBSCRIPTION','API KEY']},
  {name:'Antigravity',id:'antigravity',tags:['SIGN IN','API KEY*']},
  {name:'Kimi',id:'kimi',tags:['SUBSCRIPTION','API KEY']},
  {name:'GLM',id:'glm',tags:['SUBSCRIPTION','API KEY']},
  {name:'MiniMax',id:'minimax',tags:['SUBSCRIPTION','API KEY']},
  {name:'MiMo',id:'mimo',tags:['TOKEN PLAN']},
  {name:'DeepSeek',id:'deepseek',tags:['API KEY']},
  {name:'OpenCode Go / Zen',id:'opencode',tags:['API KEY']},
  {name:'Command Code',id:'commandcode',tags:['API KEY']},
  {name:'Cline',id:'cline',tags:['API KEY']},
  {name:'OpenRouter',id:'openrouter',tags:['API KEY']},
  {name:'NVIDIA Build',id:'nvidia',tags:['API KEY']},
  {name:'Claude on Bedrock',id:'bedrock',tags:['AWS','API KEY']},
  {name:'Claude on Vertex',id:'vertexai',tags:['GOOGLE CLOUD']},
  {name:'Gemini on Vertex',id:'vertexai',tags:['GOOGLE CLOUD','API KEY']},
] as const;
const ProviderGlyph:React.FC<{id:typeof PROVIDERS[number]['id']}>=({id})=>
  <span className={['openai','grok','kimi','mimo','opencode','commandcode','cline','nvidia','bedrock','vertexai'].includes(id)?'v105-logo-light':'v105-logo-plain'}><Img src={staticFile('provider-logos/'+id+'.svg')} style={{width:32,height:32,objectFit:'contain'}}/></span>;
const Providers:React.FC=()=>{
  const f=useCurrentFrame();
  const codexAt=36;
  const claudeAt=70;
  return <Scene scene={3} name="YOUR AI">
    <ChapterTitle eyebrow="BRING YOUR OWN AI" title="Connect your AI" sub="Subscriptions, API keys and cloud accounts"/>
    <div className="v8-provider-row">
      {PROVIDERS.map((item,i)=>{
        const selectedAt=i===0?codexAt:i===1?claudeAt:null;
        const selected=selectedAt!==null&&f>=selectedAt;
        const age=selectedAt===null?-1:f-selectedAt;
        const entry=p(f,Math.floor(i*.8),Math.floor(i*.8)+10);
        const sheen=age<0?0:Math.max(0,1-age/20);
        const emblemPop=1;
        const badgeScale=selectedAt===null||age<0?0:.12+.88*spring({frame:age,fps:30,config:{damping:8,stiffness:230,mass:.55},durationInFrames:22});
        return <div key={item.name}
          className={'v8-provider-card'+(selected?' v8-selected':'')}
          style={{'--provider-entry':entry,transform:`translateY(${(1-entry)*10}px) scale(${.975+.025*entry})`,zIndex:age>=0&&age<20?5:undefined} as React.CSSProperties}>
          {age>=0&&age<20&&<span aria-hidden="true" className="provider-selection-sheen" style={{opacity:sheen,transform:`translateX(${(-130+age*14)}%)`}}/>}
          <div className="v8-provider-emblem" style={{transform:emblemPop>1?'scale('+emblemPop.toFixed(3)+')':undefined}}><ProviderGlyph id={item.id}/></div>
          <strong>{item.name}</strong>
          <span className="v89-access-tags">{item.tags.map(t=><small key={t} data-subscription={t==='SUBSCRIPTION'?'true':undefined}>{t}</small>)}</span>
          {selected&&selectedAt!==null&&<span className="v8-selection-check" style={{transform:'scale('+badgeScale.toFixed(3)+')'}}>
            <DrawnCheck at={selectedAt} size={15} stroke={3.3}/>
          </span>}
        </div>;
      })}
    </div>
    <div className="v8-provider-bottom">
      <span style={move(f,10,25)}>*Antigravity API requires an approved endpoint · Availability varies by deployment</span>
    </div>
  </Scene>;
};

const STEPS=['Choose repository','Create setup PR','Merge setup PR'];
const STEP_START=49,STEP_FRAMES=18; // the three setup steps complete one after another
const RING_R=52,RING_LEN=2*Math.PI*RING_R;
/** Step marker: progress ring fills while the step runs, then the circle fills, pops and the check is drawn. */
const StepBadge:React.FC<{index:number;startAt:number;doneAt:number}>=({index,startAt,doneAt})=>{
  const f=useCurrentFrame();
  const progress=interpolate(f,[startAt,doneAt],[0,1],CLAMP);
  const fill=p(f,doneAt-1,doneAt+5);
  const check=interpolate(f,[doneAt+1,doneAt+11],[0,1],{...CLAMP,easing:Easing.out(Easing.cubic)});
  const pop=Math.sin(Math.PI*interpolate(f,[doneAt,doneAt+16],[0,1],CLAMP))*0.17;
  const active=f>=startAt&&f<doneAt;
  return <svg width={112} height={112} viewBox="0 0 112 112" style={{overflow:'visible',
    transform:'scale('+(1+pop).toFixed(3)+')',
    filter:active?'drop-shadow(0 0 16px rgba(117,233,235,.5))':fill>.5?'drop-shadow(0 0 '+(18*Math.max(0,1-(f-doneAt)/22)).toFixed(1)+'px rgba(166,255,154,.6))':'none'}}>
    <circle cx={56} cy={56} r={RING_R} fill="#0f1f2d" stroke="#4c7383" strokeWidth={3}/>
    <circle cx={56} cy={56} r={RING_R} fill="none" stroke="#75e9eb" strokeWidth={6} strokeLinecap="round"
      strokeDasharray={RING_LEN} strokeDashoffset={RING_LEN*(1-progress)} transform="rotate(-90 56 56)"
      opacity={f>=startAt?1-fill:0}/>
    <circle cx={56} cy={56} r={RING_R} fill="#a6ff9a" opacity={fill}/>
    <text x={56} y={57} textAnchor="middle" dominantBaseline="central" fontFamily='"RR Mono", monospace'
      fontWeight={700} fontSize={48} fill={active?'#75e9eb':'#a1c5d2'} opacity={1-fill}>{index+1}</text>
    <path d="M35 58 L51 74 L79 41" fill="none" stroke="#0c2417" strokeWidth={8} strokeLinecap="round"
      strokeLinejoin="round" strokeDasharray={70} strokeDashoffset={70*(1-check)}/>
  </svg>;
};
const StepConnector:React.FC<{from:number}>=({from})=>{
  const f=useCurrentFrame();
  const q=interpolate(f,[from,from+12],[0,1],{...CLAMP,easing:EASE});
  return <div className="v90-connector">
    <span className="v90-conn-track"><span className="v90-conn-fill" style={{transform:'scaleX('+q.toFixed(3)+')'}}/></span>
    <ChevronRight size={46} strokeWidth={2.6} color={q>.95?C.lime:'#45677b'}/>
  </div>;
};
const Repository:React.FC=()=>{
  const f=useCurrentFrame();
  const selected=[{name:'storefront',kind:'TypeScript'}, {name:'gateway',kind:'Go'},
                  {name:'docs-site',kind:'Docs'}];
  const active=Math.min(3,Math.max(0,Math.floor((f-STEP_START)/STEP_FRAMES)));
  return <Scene scene={4} name="SET UP">
    <div style={{opacity:p(f,17,30)}}><ChapterTitle eyebrow="CHOOSE REPOSITORIES" title="Enable reviews in a few clicks"/></div>
    <div className="v81-repo-grid">
      {selected.map((item,i)=>{
        const checked=i<2&&f>=17+i*7;
        const visible=p(f,4+i*3,15+i*3);
        const at=17+i*7;
        const pop=1+.03*sinPulse(f-at,14);
        return <div key={item.name} className={'v81-repo-item'+(checked?' chosen':'')}
          style={{opacity:visible,transform:'translateY('+((1-visible)*17)+'px)'+(pop>1?' scale('+pop.toFixed(4)+')':'')}}>
          {i<2&&<SelectFx at={at}/>}
          <Img src={staticFile('github.svg')} className="v81-github-mark"/>
          <div className="v81-repo-text"><strong>{item.name}</strong><small>{item.kind}</small></div>
          <span className={'v81-checkbox'+(checked?' checked':'')}
            style={{transform:checked?'scale('+(1+.34*sinPulse(f-at,13)).toFixed(3)+')':undefined}}>
            {checked&&<><DrawnCheck at={at} size={28}/><SelectionBurst at={at} size={40}/></>}
          </span>
        </div>;
      })}
    </div>
    <div className="v81-setup-caption" style={{opacity:p(f,32,45)}}>Enable review</div>
    <div className="v81-step-flow" style={{opacity:p(f,39,50)}}>
      {STEPS.map((label,i)=><React.Fragment key={label}>
        {i>0&&<StepConnector from={STEP_START+STEP_FRAMES*i}/>}
        <div className={'v81-step'+(f>=STEP_START+STEP_FRAMES*i&&i===active?' active':f>=STEP_START+STEP_FRAMES*(i+1)?' done':'')}>
          <StepBadge index={i} startAt={STEP_START+STEP_FRAMES*i} doneAt={STEP_START+STEP_FRAMES*(i+1)}/>
          <div className="v81-step-label">{label}</div>
        </div>
      </React.Fragment>)}
    </div>
  </Scene>;
};

const enteredShadow=(t:number)=>`0 ${Math.round(25-15*t)}px ${Math.round(55-17*t)}px rgba(0,0,0,${(0.65-0.13*t).toFixed(3)})`;

/** Real brand marks (simple-icons, CC0 data) on a light tile. MCP examples are illustrative:
 * any HTTPS MCP server can be added, availability of one-click presets depends on the catalog. */
const MCP_EXAMPLES=[
  {name:'Sentry',detail:'Production errors',icon:siSentry,at:12,checked:42},
  {name:'Linear',detail:'Issues & tasks',icon:siLinear,at:20,checked:56},
  {name:'Jira',detail:'Tickets & specs',icon:siJira,at:28,checked:null},
  {name:'Notion',detail:'Docs & decisions',icon:siNotion,at:36,checked:null},
] as const;
const McpLogo:React.FC<{icon:{path:string;hex:string};size?:number}>=({icon,size=40})=>
  <svg viewBox="0 0 24 24" width={size} height={size} fill={'#'+icon.hex} aria-hidden="true"><path d={icon.path}/></svg>;

/** Approved HTTPS MCP tools are optional and profile-bound, not automatic. */
const MCPTools:React.FC=()=>{
  const f=useCurrentFrame();
  return <Scene scene={5} name="MCP TOOLS">
    <div style={{opacity:p(f,18,31)}}><ChapterTitle eyebrow="OPTIONAL REVIEW CONTEXT" title="Bring your MCP tools" sub="Examples · availability depends on server setup"/></div>
    <div className="v89-mcp-grid">
      {MCP_EXAMPLES.map((item)=>{
        const selected=item.checked!==null&&f>=item.checked;
        const mv=move(f,item.at,item.at+14,23);
        const pop=item.checked===null?1:1+.028*sinPulse(f-item.checked,14);
        return <div key={item.name} className={'v82-mcp-row v89-mcp-card'+(selected?' selected':'')}
          style={pop>1?{...mv,transform:(mv.transform||'')+' scale('+pop.toFixed(4)+')'}:mv}>
          {item.checked!==null&&<SelectFx at={item.checked}/>}
          <span className="v89-mcp-logo"><McpLogo icon={item.icon}/></span>
          <div><strong>{item.name}</strong><small>{item.detail}</small></div>
          <span className={'v82-mcp-check'+(selected?' selected':'')}
            style={{transform:selected&&item.checked!==null?'scale('+(1+.34*sinPulse(f-item.checked,13)).toFixed(3)+')':undefined}}>
            {selected&&item.checked!==null&&<><DrawnCheck at={item.checked} size={29}/><SelectionBurst at={item.checked} size={40}/></>}
          </span>
        </div>;
      })}
      <div className="v82-mcp-row v82-custom v89-mcp-custom" style={move(f,64,80,20)}>
        <span className="v82-mcp-icon"><Plus size={39}/></span>
        <div><strong>Your MCP server</strong><small>Custom HTTPS endpoint</small></div>
        <span className="v82-add-label">+ Add</span>
      </div>
    </div>
  </Scene>;
};

/** Review skills are repository-assigned Markdown instructions, not executable scripts. */
const ReviewSkills:React.FC=()=>{
  const f=useCurrentFrame();
  const choices=[
    {name:'No breaking API changes',at:15,check:33},
    {name:'Keep changes small',at:39,check:56},
    {name:'Security & edge cases',at:63,check:79},
  ] as const;
  return <Scene scene={6} name="REVIEW SKILLS">
    <ChapterTitle eyebrow="YOUR REVIEW RULES" title="Choose review skills" sub="Practical instructions for your repositories"/>
    <div className="v82-skill-list">
      {choices.map(row=>{
        const checked=f>=row.check;
        const mv=move(f,row.at,row.at+14,20);
        const pop=1+.028*sinPulse(f-row.check,14);
        return <div key={row.name} className={'v82-skill-row'+(checked?' active':'')}
          style={pop>1?{...mv,transform:(mv.transform||'')+' scale('+pop.toFixed(4)+')'}:mv}>
          <SelectFx at={row.check}/>
          <span className="v82-skill-mark"><FileCheck2 size={36}/></span>
          <strong>{row.name}</strong>
          <span className={'v82-skill-check'+(checked?' checked':'')}
            style={{transform:checked?'scale('+(1+.34*sinPulse(f-row.check,13)).toFixed(3)+')':undefined}}>
            {checked&&<><DrawnCheck at={row.check} size={29}/><SelectionBurst at={row.check} size={40}/></>}
          </span>
        </div>;
      })}
    </div>
    <div className="v82-skill-caption" style={{opacity:p(f,85,101)}}><ListChecks size={23}/> Versioned SKILL.md · assigned to your repo</div>
  </Scene>;
};

/** One finding, followed by indented replies; then a stable list of learned memories. */
const ProjectMemory:React.FC=()=>{
  const f=useCurrentFrame();
  const managementOpacity=p(f,185,208);
  const conversationOpacity=1-managementOpacity;
  const forget=interpolate(f,[271,292],[0,1],{...CLAMP,easing:Easing.out(Easing.cubic)});
  const collapse=interpolate(f,[276,308],[0,1],{...CLAMP,easing:Easing.inOut(Easing.cubic)});
  const editHover=p(f,236,241)*(1-p(f,248,254));
  const forgetHover=p(f,263,269)*(1-forget);
  const checkReveal=p(f,147,154);
  const developerReply='We use an idempotency key for every payment';
  const typedDeveloper=developerReply.slice(0,Math.floor(developerReply.length*Math.max(0,Math.min(1,(f-82)/30))));
  const memories=[
    'Payment requests use idempotency keys',
    'Use the shared logger for service errors',
    'Keep API validation at the boundary',
  ];
  return <Scene scene={7} name="PROJECT MEMORY">
    <div style={{opacity:conversationOpacity}}>
      <ChapterTitle eyebrow="CONVERSATIONAL MEMORY" title="Feedback becomes context"/>
      <div className="v99-thread">
        <div className="v99-finding" style={move(f,15,31,12)}>
          <div className="v99-finding-head"><RR size={34}/><strong>review-router-ai[bot]</strong><span className="v100-finding-badges"><i/>Major <b>|</b> <Zap size={19} fill="currentColor" strokeWidth={1.4}/> Quick win</span></div>
          <p>Payment retries can charge twice</p>
        </div>
        <div className="v99-replies">
          <div className="v99-reply" style={move(f,65,82,12)}>
            <span className="v98-avatar v98-person">D</span>
            <div><div className="v98-message-meta"><strong>Developer</strong><span>reply</span></div>
            <p><span className="v103-typed"><span className="v103-typed-ghost">{developerReply}</span><span className="v103-typed-live">{typedDeveloper}</span></span></p></div>
          </div>
          <div className="v99-reply" style={move(f,125,142,12)}>
            <span className="v98-avatar v98-bot"><RR size={32}/></span>
            <div><div className="v98-message-meta"><strong>review-router-ai[bot]</strong><span>reply</span></div>
            <p className="v100-saved-reply">Saved to project memory. I'll remember this.<span className="v100-saved-check" style={{opacity:checkReveal}}><Sequence from={147} layout="none"><Lottie animationData={memoryCheck} style={{width:42,height:42}} /></Sequence></span></p></div>
          </div>
        </div>
      </div>
    </div>
    <div style={{opacity:managementOpacity}}>
      <ChapterTitle eyebrow="CONVERSATIONAL MEMORY" title="Keep your memory under control"/>
      <div className="v98-memory-panel v99-memory-panel">
        <div className="v98-memory-head"><BrainCircuit size={32}/><strong>Memory</strong><span>example/repository</span></div>
        {memories.map((memory,index)=><div className="v99-memory-clip" key={memory} style={index===1?{height:122*(1-collapse),opacity:1-forget,transform:`translateX(${forget*34}px) scale(${1-forget*.025})`,transformOrigin:'center left'}:{height:122}}>
          <div className="v98-memory-row v99-memory-row" style={index===1?{background:`rgba(166,255,154,${forgetHover*.07})`}:undefined}>
            <div><div className="v98-memory-kicker">LEARNED FROM REVIEW DISCUSSION</div><div className="v98-memory-rule">{memory}</div></div>
            <div className="v98-memory-actions"><span style={index===1?{color:`rgba(181,255,172,${.6+.4*editHover})`,borderColor:`rgba(149,231,173,${.2+.8*editHover})`,boxShadow:`0 0 ${editHover*14}px #a6ff9a33`}:undefined}><Pencil size={21}/></span><span style={index===1?{color:forgetHover>0?'#b5ffac':undefined,borderColor:forgetHover>0?'#95e7ad':undefined,background:`rgba(166,255,154,${forgetHover*.12})`}:undefined}><Trash2 size={21}/></span></div>
          </div>
        </div>)}
      </div>
      <div className="v99-memory-foot" style={{opacity:p(f,210,224)}}>Review, edit, or forget what is saved</div>
      <MagneticCursor from={{x:1450,y:900}} waypoint={{point:{x:1508,y:686},arriveAt:241,leaveAt:249}} to={{x:1570,y:686}} startAt={226} arriveAt={267} clickAt={269} dismissAfterClick accent={C.lime}/>
    </div>
  </Scene>;
};

/** Keep the successive commits as the focus of the incremental-review scene. */
const INC_SHIFT=12; // the clock-wipe entrance needs ~24 frames before content is fully visible
const Incremental:React.FC=()=>{
  const f=useCurrentFrame();
  const commits=[
    {hash:'a1b2c3',label:'Open pull request',note:'full review',at:10+INC_SHIFT},
    {hash:'8f2a19',label:'Fix authorization',note:'incremental when available',at:39+INC_SHIFT},
    {hash:'d031ac',label:'Handle error path',note:'incremental when available',at:68+INC_SHIFT},
  ] as const;
  return <Scene scene={8} name="NEW COMMITS">
    <ChapterTitle eyebrow="REVISION-AWARE OPTIMIZATION" title="New commits, less repeat work"/>
    <div className="v83-commit-layout">
      <div className="v83-commit-history">
        <div className="v83-history-title v86-history-title"><GitBranch size={30}/> PR #42</div>
        {commits.map((item)=>{
          const arrived=p(f,item.at,item.at+17);
          return <div className="v83-commit-row" key={item.hash} style={{
            opacity:arrived,
            transform:`translateY(${((1-arrived)*75).toFixed(1)}px)`,
          }}>
            <span className="v83-commit-node"><Check size={23}/></span>
            <div className="v83-commit-name"><strong>{item.label}</strong><small>{item.hash} · {item.note}</small></div>
          </div>;
        })}
      </div>
    </div>
    <div className="v101-incremental-note" style={{opacity:p(f,84+INC_SHIFT,100+INC_SHIFT)}}>
      When possible, reviews only changed files
    </div>
  </Scene>;
};

const BARS=[21,31,25,43,40,55,48,69,58,83,72,91];
const Insights:React.FC=()=>{
  const f=useCurrentFrame();
  return <Scene scene={9} name="INSIGHTS">
    <ChapterTitle eyebrow="REVIEW STATISTICS · EXAMPLE" title="See the impact"/>
    <div className="v8-stat-kpis v81-stat-kpis">
      <div style={move(f,8,24)}><strong style={{color:C.lime}}>{Math.round(128*p(f,8,41))}</strong><span>Findings</span></div>
      <div style={move(f,23,40)}><strong>{Math.round(34*p(f,24,62))}</strong><span>Reviews</span></div>
      <div style={move(f,38,55)}><strong style={{color:C.cyan}}>2.84M</strong><span>Tokens used</span></div>
    </div>
    <div className="v8-chart v81-chart v103-chart"><i className="v103-chart-baseline" style={{transform:`scaleX(${interpolate(f,[10,34],[0,1],{...CLAMP,easing:Easing.inOut(Easing.cubic)})})`}}/>{BARS.map((h,i)=><span key={i}
      style={{height:(h*p(f,42+i*2.7,72+i*2.7))+'%',background:i%3===1?C.violet:C.cyan}}/>)}</div>
  </Scene>;
};

const OUTRO_URL_AT=62;
/** Types the address key by key; per-key pace is deterministic and the whole line takes `frames`. */
const TypedUrl:React.FC<{text:string;at:number;frames?:number}>=({text,at,frames=30})=>{
  const f=useCurrentFrame();
  const weights=Array.from(text,(_,i)=>.65+.7*starUnit(4000+i));
  const total=weights.reduce((a,b)=>a+b,0);
  let acc=0;
  const ends=weights.map(w=>{acc+=w;return acc/total*frames;});
  const t=f-at;
  const typed=ends.filter(e=>e<=t+1).length;
  const done=t>=frames;
  const caretOn=t<0?false:!done||Math.floor((t-frames)/9)%2===0;
  const lastKey=typed>0?ends[typed-1]:0;
  const keyFlash=!done&&t>=0?Math.max(0,1-(t+1-lastKey)/3):0;
  // The full string is laid out invisibly, so letters appear in place from left to right.
  return <div className="v93-typed" style={{opacity:t<-4?0:1}}>
    <span className="v93-typed-line">
      <span className="v93-typed-ghost">{text}</span>
      <span className="v93-typed-live">
        <span className="v93-typed-text">{text.slice(0,typed)}</span>
        <span className="v93-caret" style={{opacity:caretOn?1:0,boxShadow:'0 0 '+(18+16*keyFlash)+'px '+alpha(C.lime,.75)}}/>
      </span>
    </span>
  </div>;
};
const Outro:React.FC=()=>{
  const f=useCurrentFrame();
  return <Scene scene={10} name="START FREE">
    <div className="v8-outro-brand" style={move(f,3,23,30)}>
      <span className="v87-bouncing-logo" style={{
        transform:'scale(' + (0.72+0.28*spring({
          frame:Math.max(0,f-7),fps:30,
          config:{damping:10,stiffness:150,mass:.68},
          durationInFrames:37,
        })).toFixed(3) + ')',
      }}>
        <RobotLogo3D/>
        {f>=17&&f<35&&<span className="v87-logo-pop" style={{opacity:.33*(1-(f-17)/18),transform:'scale('+(1.0+(f-17)/18*.55).toFixed(3)+')'}}/>}
      </span>
      <span>ReviewRouter</span>
    </div>
    <div className="v8-outro-pitch" style={move(f,11,29)}>Open source, your control</div>
    <div className="v8-deploy-choices">
      <div style={{...move(f,23,40),borderColor:alpha(C.cyan,.28+.6*sinPulse(f-63,32)),boxShadow:`0 0 ${28*sinPulse(f-63,32)}px ${alpha(C.cyan,.22)}`}}><Cloud size={52} color={C.cyan}/><strong>Start online</strong><small>reviewrouter.org</small></div>
      <div style={{...move(f,40,58),borderColor:alpha(C.lime,.28+.6*sinPulse(f-104,32)),boxShadow:`0 0 ${28*sinPulse(f-104,32)}px ${alpha(C.lime,.22)}`}}><Server size={52} color={C.lime}/><strong>Self-host</strong><small>Full control</small></div>
    </div>
    <span className="v86-choice-or" style={{opacity:p(f,37,55)}}>or</span>
    <div className="v84-price-in-cta">Hosted free under fair use · provider and CI costs may apply</div>
    <TypedUrl text="reviewrouter.org" at={OUTRO_URL_AT}/>
  </Scene>;
};

/** Scene lengths are the time each chapter owns on the timeline (transitions overlap the following scene). */
const SCENES=[
  {Comp:Hero,dur:sceneDurations[0]},
  {Comp:SignIn,dur:sceneDurations[1]},
  {Comp:Providers,dur:sceneDurations[2]},
  {Comp:Repository,dur:sceneDurations[3]},
  {Comp:MCPTools,dur:sceneDurations[4]},
  {Comp:ReviewSkills,dur:sceneDurations[5]},
  {Comp:ProjectMemory,dur:sceneDurations[6]},
  {Comp:Incremental,dur:sceneDurations[7]},
  {Comp:Insights,dur:sceneDurations[8]},
  {Comp:Outro,dur:sceneDurations[9]},
] as const;
/** Shape-driven transitions: the next scene is born out of a real element of the current one.
 *  The clip starts as that element's exact rectangle (position, size, corner radius) and grows to
 *  the full frame; the incoming content unfolds from the element, the outgoing scene recedes around it.
 *  Pure CSS (clip-path + transforms), deterministic per frame. */
type Origin={x:number;y:number;w:number;h:number;r:number};
type RevealProps={origin:Origin;accent:string};
const W=1920,H=1080;
const ElementReveal:React.FC<TransitionPresentationComponentProps<RevealProps>>=({children,presentationDirection,presentationProgress:t,passedProps:{origin,accent}})=>{
  const cx=origin.x+origin.w/2,cy=origin.y+origin.h/2;
  if(presentationDirection==='exiting'){
    return <AbsoluteFill style={{
      opacity:1-t,
    }}>{children}</AbsoluteFill>;
  }
  const k=1-t;
  const top=origin.y*k,left=origin.x*k;
  const right=(W-origin.x-origin.w)*k,bottom=(H-origin.y-origin.h)*k;
  const radius=Math.max(0,origin.r*k);
  const scale=.62+.38*t;
  const fill=.55*(1-Math.min(1,t/.38));
  const ring=1-Math.min(1,Math.max(0,(t-.5)/.4));
  const clip=`inset(${top.toFixed(1)}px ${right.toFixed(1)}px ${bottom.toFixed(1)}px ${left.toFixed(1)}px round ${radius.toFixed(1)}px)`;
  return <AbsoluteFill>
    <AbsoluteFill style={{clipPath:clip}}>
      <AbsoluteFill style={{transformOrigin:`${cx}px ${cy}px`,transform:`scale(${scale.toFixed(4)})`}}>{children}</AbsoluteFill>
      <AbsoluteFill style={{background:accent,opacity:fill}}/>
    </AbsoluteFill>
    {ring>0&&<div style={{position:'absolute',left:left-3,top:top-3,
      width:W-left-right+6,height:H-top-bottom+6,
      borderRadius:radius+3,border:`3px solid ${accent}`,
      boxShadow:`0 0 ${(26*ring).toFixed(0)}px ${accent}88`,opacity:ring,pointerEvents:'none'}}/>}
  </AbsoluteFill>;
};
const reveal=(origin:Origin,accent:string)=>({component:ElementReveal,props:{origin,accent}}) as TransitionPresentation<RevealProps>;
/** Source elements, in 1920x1080 coordinates of the layouts in this file. */
const ORIGINS={
  githubButton:{x:580,y:515,w:760,h:126,r:17},
  tokensKpi:{x:1250,y:478,w:480,h:170,r:22},
} as const satisfies Record<string,Origin>;
const TRANSITION_FRAMES=28;
// Правило: «слайд рождается из элемента» (reveal) только там, где элемент реально ведёт к следующему экрану
// (кнопка GitHub -> вход, KPI токенов -> бенчмарк по токенам). Остальные переходы - шейдерные, подобраны по смыслу связки.
// Шейдерные переходы (HTML-in-canvas, WebGL2) требуют Chrome с флагом canvas-draw-element в Studio; CLI-рендер включает его сам.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
// Fade the outgoing scene before the incoming title becomes legible.
// This prevents unrelated headings from being superimposed during a transition.
const StableDissolve:React.FC<TransitionPresentationComponentProps<Record<string,never>>>=({children,presentationDirection,presentationProgress:t})=><AbsoluteFill style={{opacity:presentationDirection==='entering'?interpolate(t,[.48,1],[0,1],CLAMP):interpolate(t,[0,.48],[1,0],CLAMP)}}>{children}</AbsoluteFill>;
const dissolve=()=>({component:StableDissolve,props:{}}) as TransitionPresentation<Record<string,never>>;
// The hero content has already faded by this cut; let the GitHub scene appear immediately.
const HeroCrossfade:React.FC<TransitionPresentationComponentProps<Record<string,never>>>=({children,presentationDirection,presentationProgress:t})=><AbsoluteFill style={{opacity:presentationDirection==='entering'?t:1-t}}>{children}</AbsoluteFill>;
const heroCrossfade=()=>({component:HeroCrossfade,props:{}}) as TransitionPresentation<Record<string,never>>;
// DOM-only transitions avoid HTML-in-canvas texture/capture glitches and filter tiling.
const TRANSITIONS:ReadonlyArray<{frames:number;presentation:TransitionPresentation<any>}>=Array.from({length:9},(_,index)=>({
  frames:TRANSITION_FRAMES,
  presentation:index===0?heroCrossfade():index===1?reveal(ORIGINS.githubButton,C.cyan):dissolve(),
}));
const SCENE_STARTS=sceneStarts;
export const V94_FRAMES=SCENES.reduce((sum,s)=>sum+s.dur,0);
const EASE_TRANSITION=Easing.bezier(.6,0,.15,1);
// UAP derivatives have a -21.9 dBFS sample peak before these gains.  Their
// smooth attacks and releases keep the previous, much louder clicks out of the
// mix. The narration file is supplied separately after voice review.
export const ReviewRouterV94Video:React.FC=()=> <AbsoluteFill className="v8-root v81-root v82-root v83-root v84-root v85-root v86-root v87-root v88-root v89-root v90-root v91-root v92-root v93-root v94-root v104-root">
  <Audio src={staticFile('v98-audio/music-extended.wav')} volume={f=>musicGain*Math.max(0,Math.min(1,f/15,(V94_FRAMES-f)/25))}/>
  {soundCues.map(({at,name,gain})=><Sequence key={`${at}-${name}`} from={at} layout="none" durationInFrames={name==='typing-original.wav'?memoryTypingDuration:undefined}><Audio src={staticFile('mixkit-local/'+name)} volume={name==='typing-original.wav'?(frame)=>gain*Math.min(1,Math.max(0,(memoryTypingDuration-frame)/3)):gain}/></Sequence>)}
  <Audio src={staticFile('v105-audio/voiceover-no-signin.wav')} durationInFrames={introCutStartFrame} volume={1}/>
  <Audio src={staticFile('v105-audio/voiceover-no-signin.wav')} from={introCutStartFrame} trimBefore={introCutEndFrame} durationInFrames={memoryCutStartFrame-introCutEndFrame} volume={1}/>
  <Audio src={staticFile('v105-audio/voiceover-no-signin.wav')} from={memoryCutStartFrame-(introCutEndFrame-introCutStartFrame)} trimBefore={memoryCutEndFrame} volume={1}/>
  <CapabilityTimeline/>
  <TransitionSeries>
    {SCENES.map((scene,i)=>{
      const out=i<TRANSITIONS.length?TRANSITIONS[i]:null;
      return <React.Fragment key={i}>
        <TransitionSeries.Sequence durationInFrames={scene.dur+(out?out.frames:0)}>
          <SceneOffset.Provider value={SCENE_STARTS[i]}><scene.Comp/></SceneOffset.Provider>
        </TransitionSeries.Sequence>
        {out&&<TransitionSeries.Transition presentation={out.presentation}
          timing={linearTiming({durationInFrames:out.frames,easing:EASE_TRANSITION})}/>}
      </React.Fragment>;
    })}
  </TransitionSeries>
</AbsoluteFill>;
