import React from 'react';
import {AbsoluteFill, Img, Sequence, Easing, interpolate, spring, staticFile, useCurrentFrame} from 'remotion';
import {Audio} from '@remotion/media';
import {ArrowRight, Check, CheckCircle2, GitBranch, GitPullRequest, MousePointer2, ShieldCheck, CircleDollarSign, Zap, FileCode2, Layers3, Cloud, Server, LockKeyhole, AlertTriangle, PlugZap, Sparkles, Bug, BookOpen, Plus, ListChecks, FileCheck2, ChevronRight} from 'lucide-react';
import {ProviderMark} from './provider-logo';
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
  <div className="v8-nav"><div className="v8-brand"><RR size={46}/><span>ReviewRouter</span></div>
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
  const frame=useCurrentFrame()+React.useContext(SceneOffset);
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
  return <span className="v84-count" style={{display:'inline-block',
    fontVariantNumeric:'tabular-nums',
    transform:'translateY('+((1-eased)*14).toFixed(1)+'px)',
    filter:'blur('+((1-eased)*1.8).toFixed(1)+'px)',
  }}>{(target*eased).toFixed(1).replace('.',',')}×</span>;
};

const Hero:React.FC=()=>{
  const f=useCurrentFrame();
  return <Scene scene={1} name="WHY REVIEWROUTER">
    <div className="v8-center-hero">
      <div className="v8-open-source" style={{opacity:p(f,0,9)}}><span className="v8-open-dot"/>100% OPEN SOURCE <span className="v8-open-sep">/</span> FREE CONTROL PLANE</div>
      <div className="v8-dual">
        <div style={move(f,2,13,18)}><div className="v8-hero-number"><AnimatedMultiplier target={9.5} start={6}/></div><div className="v8-hero-label">FASTER</div></div>
        <div className="v8-dual-divider" style={{opacity:p(f,22,36)}}/>
        <div style={move(f,8,19,18)}><div className="v8-hero-number" style={{color:C.lime}}><AnimatedMultiplier target={14.7} start={12}/></div><div className="v8-hero-label">FEWER TOKENS</div></div>
      </div>
      <div className="v8-vs" style={{opacity:p(f,49,67)}}>REVIEWROUTER ENGINE <span className="v82-vs-brand"><ClaudeMark size={36}/> VS CLAUDE CODE*</span></div>
      <div className="v84-source-in-hero" style={{opacity:p(f,56,67)}}>OpenCodeReview AACR-Bench · Claude 4.6 Opus</div>
    </div>
  </Scene>;
};

const SIGNIN_CLICK=32;
const SignIn:React.FC=()=>{
  const f=useCurrentFrame();
  return <Scene scene={2} name="SIGN IN">
    <div className="v8-single-title" style={move(f,0,11,18)}>Connect GitHub.</div>
    <div className="v8-signin-button" style={{opacity:p(f,2,13),transform:'scale('+(0.95+.05*p(f,3,16)+.016*p(f,23,29)-.045*Math.max(0,1-Math.abs(f-SIGNIN_CLICK)/3)).toFixed(3)+')',
      boxShadow:'0 25px 80px #0008, 0 0 '+(30+50*p(f,24,30)).toFixed(0)+'px #57e6ef44'}}>
      <svg width="51" height="51" viewBox="0 0 24 24" fill="#081a23"><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg>
      Continue with GitHub <ArrowRight size={38}/>
    </div>
    <MagneticCursor from={{x:1340,y:860}} to={{x:1014,y:576}} startAt={8} arriveAt={SIGNIN_CLICK-2} clickAt={SIGNIN_CLICK} accent={C.cyan}/>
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
  {name:'Codex',id:'openai',tags:['SUBSCRIPTION','API KEY']},
  {name:'Claude Code',id:'anthropic',tags:['SUBSCRIPTION','API KEY']},
  {name:'OpenRouter',id:'openrouter',tags:['API KEY']},
  {name:'NVIDIA Build',id:'nvidia',tags:['API KEY']},
  {name:'Kimi Code',id:'kimi',tags:['SUBSCRIPTION','API KEY']},
  {name:'MiMo',id:'mimo',tags:['TOKEN PLAN']},
  {name:'Custom endpoint',id:'custom',tags:[]},
] as const;
const ProviderGlyph:React.FC<{id:typeof PROVIDERS[number]['id']}>=({id})=>
  id==='custom'?null:id==='nvidia'?<svg viewBox="0 0 24 24" width="92" height="92" fill="#76B900"><path d={NVIDIA_LOGO}/></svg>
    :<div className={'v8-agent-mark '+(id==='mimo'?'v8-mimo':'')}><ProviderMark providerId={id}/></div>;
const Providers:React.FC=()=>{
  const f=useCurrentFrame();
  const codexAt=36;
  const claudeAt=70;
  return <Scene scene={3} name="YOUR AI">
    <ChapterTitle eyebrow="BRING YOUR OWN AI" title="subscription / API" sub="Use the AI you already have."/>
    <div className="v8-provider-row">
      {PROVIDERS.map((item,i)=>{
        const selectedAt=i===0?codexAt:i===1?claudeAt:null;
        const selected=selectedAt!==null&&f>=selectedAt;
        const custom=item.id==='custom';
        const age=selectedAt===null?-1:f-selectedAt;
        const cardPop=1+.065*sinPulse(age,17);
        const emblemPop=1+.2*sinPulse(age-1,18);
        const badgeScale=selectedAt===null||age<0?0:.12+.88*spring({frame:age,fps:30,config:{damping:8,stiffness:230,mass:.55},durationInFrames:22});
        return <div key={item.name}
          className={'v8-provider-card'+(selected?' v8-selected':'')+(custom?' v86-custom-card v87-custom-text-only':'')}
          style={{opacity:1,transform:cardPop>1?'scale('+cardPop.toFixed(4)+')':undefined,zIndex:age>=0&&age<20?5:undefined}}>
          {selectedAt!==null&&<><CardRing at={selectedAt}/><SelectFx at={selectedAt} color={C.cyan}/></>}
          {(item.id==='nvidia'||item.id==='openrouter')&&
            <span className="v81-free-ribbon">FREE MODELS</span>}
          {!custom&&<div className="v8-provider-emblem" style={{transform:emblemPop>1?'scale('+emblemPop.toFixed(3)+')':undefined}}><ProviderGlyph id={item.id}/></div>}
          <strong>{item.name}</strong>
          {!custom&&<span className="v89-access-tags">{item.tags.map(t=><small key={t}>{t}</small>)}</span>}
          {selected&&selectedAt!==null&&<span className="v8-selection-check" style={{transform:'scale('+badgeScale.toFixed(3)+')'}}>
            <DrawnCheck at={selectedAt} size={24} stroke={3.8}/><SelectionBurst at={selectedAt} size={46}/>
          </span>}
        </div>;
      })}
    </div>
    <div className="v8-provider-bottom">
      <span style={move(f,10,25)}>Connect an existing plan or key</span>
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
    <div style={{opacity:p(f,17,30)}}><ChapterTitle eyebrow="CHOOSE REPOSITORIES" title="Enable reviews in a few clicks."/></div>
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
    <div style={{opacity:p(f,18,31)}}><ChapterTitle eyebrow="OPTIONAL REVIEW CONTEXT" title="Bring your MCP tools." sub="Connect what your reviewer needs."/></div>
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
    <ChapterTitle eyebrow="YOUR REVIEW RULES" title="Choose review skills." sub="Practical instructions for your repositories."/>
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

/** Findings from the previous scene keep their identity across commits: the review is
 * incremental, earlier findings are tracked and marked resolved or still open. */
const INC_SHIFT=12; // the clock-wipe entrance needs ~24 frames before content is fully visible
const TRACKED_FINDINGS=[
  {severity:'CRITICAL',title:'Missing authorization guard',resolvedAt:49+INC_SHIFT},
  {severity:'MEDIUM',title:'Unsafe fallback',resolvedAt:null},
  {severity:'MEDIUM',title:'Unhandled error path',resolvedAt:78+INC_SHIFT},
] as const;
const Incremental:React.FC=()=>{
  const f=useCurrentFrame();
  const commits=[
    {hash:'a1b2c3',label:'Open pull request',note:'full review',at:10+INC_SHIFT},
    {hash:'8f2a19',label:'Fix authorization',note:'new changes only',at:39+INC_SHIFT},
    {hash:'d031ac',label:'Handle error path',note:'new changes only',at:68+INC_SHIFT},
  ] as const;
  const count=f>=68+INC_SHIFT?3:f>=39+INC_SHIFT?2:f>=10+INC_SHIFT?1:0;
  return <Scene scene={7} name="NEW COMMITS">
    <ChapterTitle eyebrow="REVISION-AWARE OPTIMIZATION" title="New commit. Less repeat work."/>
    <div className="v83-commit-layout">
      <div className="v83-commit-history">
        <div className="v83-history-title v86-history-title"><GitBranch size={25}/> PR #42
          <span className="v86-commit-count">
            <strong className="v87-live-count">{count} {count===1?'commit':'commits'}</strong>
          </span>
        </div>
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
      <div className="v89-findings">
        <div className="v83-history-title v89-findings-title"><ListChecks size={25}/> Tracked findings</div>
        {TRACKED_FINDINGS.map((item,i)=>{
          const shown=p(f,14+INC_SHIFT+i*5,28+INC_SHIFT+i*5);
          const resolved=item.resolvedAt===null?0:p(f,item.resolvedAt,item.resolvedAt+8);
          return <div key={item.title} className={'v89-finding-row'+(resolved>=1?' resolved':'')}
            style={{opacity:shown,transform:'translateY('+((1-shown)*18).toFixed(1)+'px)'}}>
            <span className={'v82-severity '+(item.severity==='CRITICAL'?'critical':'medium')}>{item.severity}</span>
            <strong>{item.title}</strong>
            <span className="v89-status">
              <span className="v89-status-open" style={{opacity:1-resolved}}>OPEN</span>
              <span className="v89-status-done" style={{opacity:resolved}}><Check size={20}/> RESOLVED</span>
            </span>
          </div>;
        })}
        <div className="v89-incremental-note" style={{opacity:p(f,84+INC_SHIFT,100+INC_SHIFT)}}>
          Earlier findings are kept. Only new changes are reviewed.
        </div>
      </div>
    </div>
  </Scene>;
};

const BARS=[21,31,25,43,40,55,48,69,58,83,72,91];
const Insights:React.FC=()=>{
  const f=useCurrentFrame();
  return <Scene scene={8} name="INSIGHTS">
    <ChapterTitle eyebrow="REVIEW STATISTICS" title="See the impact."/>
    <div className="v8-stat-kpis v81-stat-kpis">
      <div style={move(f,8,24)}><strong style={{color:C.lime}}>{Math.round(128*p(f,8,41))}</strong><span>Findings</span></div>
      <div style={move(f,23,40)}><strong>{Math.round(34*p(f,24,62))}</strong><span>Reviews</span></div>
      <div style={move(f,38,55)}><strong style={{color:C.cyan}}>2.84M</strong><span>Tokens used</span></div>
    </div>
    <div className="v8-chart v81-chart">{BARS.map((h,i)=><span key={i}
      style={{height:(h*p(f,42+i*2.7,72+i*2.7))+'%',background:i%3===1?C.violet:C.cyan}}/>)}</div>
  </Scene>;
};

const Benchmark:React.FC=()=>{
  const f=useCurrentFrame();
  return <Scene scene={9} name="AACR-BENCH">
    <div style={{opacity:p(f,17,30)}}><ChapterTitle eyebrow="UPSTREAM RESEARCH / SAME MODEL" title="More speed. Fewer tokens."/></div>
    <div className="v8-benchmark-grid">
      <div className="v8-benchmark-card" style={move(f,4,18)}>
        <div className="v8-bench-large"><AnimatedMultiplier target={9.5} start={8}/></div><strong>FASTER</strong>
        <div className="v8-bench-compare"><span>OpenCodeReview</span><b>1:23</b></div>
        <div className="v8-meter"><span style={{width:(p(f,8,38)*10.56)+'%'}}/></div>
        <div className="v8-bench-compare"><span className="v82-benchmark-claude"><ClaudeMark size={27}/> Claude Code</span><b className="v90-bad">13:06</b></div>
        <div className="v8-meter"><span className="v8-baseline" style={{width:(p(f,8,38)*100)+'%'}}/></div>
      </div>
      <div className="v8-benchmark-card" style={move(f,19,34)}>
        <div className="v8-bench-large" style={{color:C.lime}}><AnimatedMultiplier target={14.7} start={22}/></div><strong>FEWER TOKENS</strong>
        <div className="v8-bench-compare"><span>OpenCodeReview</span><b>385K</b></div>
        <div className="v8-meter"><span style={{width:(p(f,22,52)*6.8)+'%',background:C.lime}}/></div>
        <div className="v8-bench-compare"><span className="v82-benchmark-claude"><ClaudeMark size={27}/> Claude Code</span><b className="v90-bad">5,664K</b></div>
        <div className="v8-meter"><span className="v8-baseline" style={{width:(p(f,22,52)*100)+'%'}}/></div>
      </div>
    </div>
    <div className="v8-cost-note" style={{opacity:p(f,75,92)}}><CircleDollarSign size={27} color={C.lime}/> Fewer tokens can lower model charges at comparable pricing.</div>
    <div className="v84-source-in-benchmark" style={{opacity:p(f,65,85)}}>Source: upstream AACR-Bench · Claude 4.6 Opus · not a separate SaaS benchmark</div>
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
        <RR size={102}/>
        {f>=17&&f<35&&<span className="v87-logo-pop" style={{opacity:.33*(1-(f-17)/18),transform:'scale('+(1.0+(f-17)/18*.55).toFixed(3)+')'}}/>}
      </span>
      <span>ReviewRouter</span>
    </div>
    <div className="v8-outro-pitch" style={move(f,11,29)}>Free. Open source. Your control.</div>
    <div className="v8-deploy-choices">
      <div style={move(f,23,40)}><Cloud size={52} color={C.cyan}/><strong>Start online</strong><small>reviewrouter.org</small></div>
      <div style={move(f,40,58)}><Server size={52} color={C.lime}/><strong>Self-host</strong><small>Full control</small></div>
    </div>
    <span className="v86-choice-or" style={{opacity:p(f,37,55)}}>or</span>
    <div className="v84-price-in-cta">Provider/API/CI costs may apply</div>
    <TypedUrl text="reviewrouter.org" at={OUTRO_URL_AT}/>
  </Scene>;
};

/** Scene lengths are the time each chapter owns on the timeline (transitions overlap the following scene). */
const SCENES=[
  {Comp:Hero,dur:120},
  {Comp:SignIn,dur:SIGNIN_CLICK+16},
  {Comp:Providers,dur:126},
  {Comp:Repository,dur:117},
  {Comp:MCPTools,dur:111},
  {Comp:ReviewSkills,dur:112},
  {Comp:Incremental,dur:126},
  {Comp:Insights,dur:100},
  {Comp:Benchmark,dur:113},
  {Comp:Outro,dur:117},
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
      transformOrigin:`${cx}px ${cy}px`,
      transform:`scale(${(1+.07*t).toFixed(4)})`,
      filter:`brightness(${(1-.45*t).toFixed(3)}) blur(${(4*t).toFixed(2)}px)`,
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
const TRANSITIONS:ReadonlyArray<{frames:number;presentation:TransitionPresentation<any>}>=[
  {frames:TRANSITION_FRAMES,presentation:crossZoom({})},                           // hero -> product: «ныряем» внутрь
  {frames:TRANSITION_FRAMES,presentation:reveal(ORIGINS.githubButton,C.cyan)},     // нажатая кнопка GitHub открывает следующий экран
  {frames:TRANSITION_FRAMES,presentation:bookFlip({direction:'from-right'})},      // шаги мастера настройки: «переворот страницы»
  {frames:TRANSITION_FRAMES,presentation:ripple({})},                              // настройка завершена -> подключаем инструменты
  {frames:TRANSITION_FRAMES,presentation:swap({})},                                // инструменты <-> правила ревью: карточки меняются местами
  {frames:TRANSITION_FRAMES,presentation:zoomBlur({})},                            // новый коммит: резкий динамичный скачок во времени
  {frames:TRANSITION_FRAMES,presentation:linearBlur({})},                          // результат: спокойный размытый переход к цифрам
  {frames:TRANSITION_FRAMES,presentation:reveal(ORIGINS.tokensKpi,C.cyan)},        // KPI токенов -> бенчмарк по токенам
  {frames:TRANSITION_FRAMES,presentation:zoomInOut({})},                           // финал: наезд на логотип
];
const SCENE_STARTS=SCENES.reduce<number[]>((acc,s,i)=>{acc.push(i===0?0:acc[i-1]+SCENES[i-1].dur);return acc;},[]);
export const V93_FRAMES=SCENES.reduce((sum,s)=>sum+s.dur,0);
const EASE_TRANSITION=Easing.bezier(.6,0,.15,1);
const Sfx:React.FC<{at:number;name:'click.wav';gain?:number}> =({at,name,gain=.35})=>
  <Sequence from={at}><Audio src={staticFile('v7-sfx/'+name)} volume={gain}/></Sequence>;
export const ReviewRouterV93Video:React.FC=()=> <AbsoluteFill className="v8-root v81-root v82-root v83-root v84-root v85-root v86-root v87-root v88-root v89-root v90-root v91-root v92-root v93-root">
  <Audio src={staticFile('music.m4a')} volume={f=>.26*Math.max(0,Math.min(1,f/15,(V93_FRAMES-f)/25))}/>
  <Sfx at={SCENE_STARTS[1]+SIGNIN_CLICK+2} name="click.wav" gain={.39}/>
  <Sfx at={SCENE_STARTS[2]+66} name="click.wav" gain={.24}/>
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
