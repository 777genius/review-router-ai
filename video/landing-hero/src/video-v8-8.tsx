import React from 'react';
import {AbsoluteFill, Img, Sequence, Easing, interpolate, spring, staticFile, useCurrentFrame} from 'remotion';
import {Audio} from '@remotion/media';
import {ArrowRight, Check, CheckCircle2, GitBranch, GitPullRequest, MousePointer2, ShieldCheck, CircleDollarSign, Zap, FileCode2, Layers3, Cloud, Server, LockKeyhole, AlertTriangle, PlugZap, Sparkles, Bug, BookOpen, Plus, ListChecks, FileCheck2} from 'lucide-react';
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

export const V88_FRAMES = 1243; // 41.43s at 30fps, independent of previous cuts.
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
const Navi:React.FC<{label:string;scene:number}> = ({label,scene})=>
  <div className="v8-nav"><div className="v8-brand"><RR size={46}/><span>ReviewRouter</span></div>
    <div className="v8-step">{String(scene).padStart(2,'0')} / 11 <span> {label}</span></div>
  </div>;
/** Bounded deterministic star positions. No runtime random, timers or canvas/GPU. */
const starUnit=(n:number):number=>(((Math.imul(n,1664525)+1013904223)>>>0)/4294967296);
const V86_STARS=Array.from({length:68},(_,i)=>({
  x:25+starUnit(i*17+5)*1870,
  y:20+starUnit(i*37+19)*1035,
  size:0.9+starUnit(i*113+6)*1.9,
  brightness:0.25+starUnit(i*61+11)*0.47,
  depth:0.25+starUnit(i*29+8)*0.75,
  phase:starUnit(i*97+7)*Math.PI*2,
}));
const SpaceBackdrop:React.FC=()=>{
  const frame=useCurrentFrame();
  return <AbsoluteFill className="v86-space-layer" style={{pointerEvents:'none'}}>
    <div className="v86-space-glow v86-space-glow-left" style={{
      transform:'translate('+(Math.sin(frame/270)*35).toFixed(1)+'px,'+(Math.cos(frame/290)*25).toFixed(1)+'px)',
    }}/>
    <div className="v86-space-glow v86-space-glow-right" style={{
      transform:'translate('+(Math.cos(frame/340)*38).toFixed(1)+'px,'+(Math.sin(frame/310)*22).toFixed(1)+'px)',
    }}/>
    {V86_STARS.map((s,i)=>{
      const dx=Math.sin(frame/350+s.phase)*s.depth*9;
      const dy=(frame/1243)*s.depth*27;
      const flicker=0.78+0.12*Math.sin(frame/87+s.phase);
      return <span key={i} className="v86-star" style={{
        position:'absolute',left:s.x+dx,top:s.y+dy,
        width:s.size,height:s.size,
        borderRadius:'50%',background:'#c5edff',
        opacity:s.brightness*flicker,
      }}/>;
    })}
  </AbsoluteFill>;
};
const Bg:React.FC =()=> <AbsoluteFill className="v8-root">
  <div className="v8-ambient"/><SpaceBackdrop/><div className="v8-hairline"/>
</AbsoluteFill>;
const Scene:React.FC<{scene:number;name:string;children:React.ReactNode;first?:boolean}>=({scene,name,children,first})=>{
  const f=useCurrentFrame();
  return <AbsoluteFill style={{...fMain,color:C.text,opacity:first?1:p(f,0,9)}}>
    {scene!==11&&<Navi scene={scene} label={name}/>}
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
  return <Scene first scene={1} name="WHY REVIEWROUTER">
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

const SignIn:React.FC=()=>{
  const f=useCurrentFrame();
  return <Scene scene={2} name="SIGN IN">
    <div className="v8-single-title" style={move(f,0,11,18)}>Connect GitHub.</div>
    <div className="v8-signin-button" style={{opacity:p(f,2,13),transform:'scale('+(0.95+.05*p(f,3,16)+.016*p(f,13,19)-.045*Math.max(0,1-Math.abs(f-22)/3)).toFixed(3)+')',
      boxShadow:'0 25px 80px #0008, 0 0 '+(30+50*p(f,14,20)).toFixed(0)+'px #57e6ef44'}}>
      <svg width="51" height="51" viewBox="0 0 24 24" fill="#081a23"><path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"/></svg>
      Continue with GitHub <ArrowRight size={38}/>
    </div>
    <MagneticCursor from={{x:1340,y:860}} to={{x:1014,y:576}} startAt={0} arriveAt={20} clickAt={22} accent={C.cyan}/>
  </Scene>;
};

/** Small localized confirmation, deterministic at any independently rendered frame. */
const SelectionBurst:React.FC<{at:number;size?:number;color?:string}>=({at,size=64,color=C.lime})=>{
  const f=useCurrentFrame();
  const age=f-at;
  if(age<0||age>=19)return null;
  const q=Math.max(0,Math.min(1,age/18));
  const pop=1-Math.pow(1-q,3);
  const opacity=Math.pow(1-q,1.25)*0.86;
  const radius=size*(0.24+0.72*pop);
  return <svg aria-hidden="true" width={size*2} height={size*2}
    viewBox={`0 0 ${size*2} ${size*2}`}
    style={{position:'absolute',left:'50%',top:'50%',
      transform:'translate(-50%,-50%)',overflow:'visible',pointerEvents:'none',zIndex:8,opacity}}>
    <circle cx={size} cy={size} r={radius*.70} fill="none" stroke={color} strokeWidth={2.4*(1-q)} />
    {Array.from({length:8},(_,i)=>{
      const theta=i*Math.PI/4;
      const a=radius*.76,b=radius*(.93+.13*pop);
      return <line key={i}
        x1={size+Math.cos(theta)*a} y1={size+Math.sin(theta)*a}
        x2={size+Math.cos(theta)*b} y2={size+Math.sin(theta)*b}
        stroke={color} strokeWidth={Math.max(.4,3*(1-q))}
        strokeLinecap="round"/>;
    })}
  </svg>;
};

const NVIDIA_LOGO='M8.948 8.798v-1.43a6.7 6.7 0 0 1 .424-.018c3.922-.124 6.493 3.374 6.493 3.374s-2.774 3.851-5.75 3.851c-.398 0-.787-.062-1.158-.185v-4.346c1.528.185 1.837.857 2.747 2.385l2.04-1.714s-1.492-1.952-4-1.952a6.016 6.016 0 0 0-.796.035m0-4.735v2.138l.424-.027c5.45-.185 9.01 4.47 9.01 4.47s-4.08 4.964-8.33 4.964c-.37 0-.733-.035-1.095-.097v1.325c.3.035.61.062.91.062 3.957 0 6.82-2.023 9.593-4.408.459.371 2.34 1.263 2.73 1.652-2.633 2.208-8.772 3.984-12.253 3.984-.335 0-.653-.018-.971-.053v1.864H24V4.063zm0 10.326v1.131c-3.657-.654-4.673-4.46-4.673-4.46s1.758-1.944 4.673-2.262v1.237H8.94c-1.528-.186-2.73 1.245-2.73 1.245s.68 2.412 2.739 3.11M2.456 10.9s2.164-3.197 6.5-3.533V6.201C4.153 6.59 0 10.653 0 10.653s2.35 6.802 8.948 7.42v-1.237c-4.84-.6-6.492-5.936-6.492-5.936z';
const PROVIDERS = [
  {name:'Codex',id:'openai',tag:'SUBSCRIPTION'},
  {name:'Claude Code',id:'anthropic',tag:'SUBSCRIPTION'},
  {name:'MiMo',id:'mimo',tag:'TOKEN PLAN'},
  {name:'OpenRouter',id:'openrouter',tag:'API KEY'},
  {name:'Kimi Code',id:'kimi',tag:'API KEY'},
  {name:'NVIDIA Build',id:'nvidia',tag:'API KEY'},
  {name:'Custom endpoint',id:'custom',tag:''},
] as const;
const ProviderGlyph:React.FC<{id:typeof PROVIDERS[number]['id']}>=({id})=>
  id==='custom'?null:id==='nvidia'?<svg viewBox="0 0 24 24" width="92" height="92" fill="#76B900"><path d={NVIDIA_LOGO}/></svg>
    :<div className={'v8-agent-mark '+(id==='mimo'?'v8-mimo':'')}><ProviderMark providerId={id}/></div>;
const Providers:React.FC=()=>{
  const f=useCurrentFrame();
  const codexAt=36;
  const claudeAt=70;
  const selectionLabel=f>=claudeAt?'Codex + Claude Code selected':f>=codexAt?'Codex selected':'';
  return <Scene scene={3} name="YOUR AI">
    <ChapterTitle eyebrow="BRING YOUR OWN AI" title="subscription / API" sub="Use the AI you already have."/>
    <div className="v8-provider-row">
      {PROVIDERS.map((item,i)=>{
        const selectedAt=i===0?codexAt:i===1?claudeAt:null;
        const selected=selectedAt!==null&&f>=selectedAt;
        const custom=item.id==='custom';
        return <div key={item.name}
          className={'v8-provider-card'+(selected?' v8-selected':'')+(custom?' v86-custom-card v87-custom-text-only':'')}
          style={{opacity:1}}>
          {(item.id==='nvidia'||item.id==='openrouter')&&
            <span className="v81-free-ribbon">FREE MODELS</span>}
          {!custom&&<div className="v8-provider-emblem"><ProviderGlyph id={item.id}/></div>}
          <strong>{item.name}</strong>
          {!custom&&<small>{item.tag}</small>}
          {selected&&selectedAt!==null&&<span className="v8-selection-check">
            <Check size={24}/><SelectionBurst at={selectedAt} size={35}/>
          </span>}
        </div>;
      })}
    </div>
    <div className="v8-provider-bottom">
      <span style={move(f,10,25)}>Connect an existing plan or key</span>
      <span style={{...move(f,36,48),color:C.cyan}}>{selectionLabel}{selectionLabel&&<Check size={24}/>}</span>
    </div>
  </Scene>;
};

const STEPS=['Choose repository','Create setup PR','Merge setup PR','Enable review','Reviews are on'];
const Repository:React.FC=()=>{
  const f=useCurrentFrame();
  const selected=[{name:'storefront',kind:'TypeScript'}, {name:'gateway',kind:'Go'},
                  {name:'agent-runtime',kind:'TypeScript'}, {name:'docs-site',kind:'Docs'}];
  const active=Math.min(4,Math.max(0,Math.floor((f-49)/12)));
  return <Scene scene={4} name="SET UP">
    <div style={{opacity:p(f,17,30)}}><ChapterTitle eyebrow="CHOOSE REPOSITORIES" title="Enable reviews in a few clicks."/></div>
    <div className="v81-repo-grid">
      {selected.map((item,i)=>{
        const checked=i<3&&f>=17+i*7;
        const visible=p(f,4+i*3,15+i*3);
        return <div key={item.name} className={'v81-repo-item'+(checked?' chosen':'')}
          style={{opacity:visible,transform:'translateY('+((1-visible)*17)+'px)'}}>
          <Img src={staticFile('github.svg')} className="v81-github-mark"/>
          <div className="v81-repo-text"><strong>{item.name}</strong><small>{item.kind}</small></div>
          <span className={'v81-checkbox'+(checked?' checked':'')}>
            {checked&&<><Check size={26}/><SelectionBurst at={17+i*7} size={34}/></>}
          </span>
        </div>;
      })}
    </div>
    <div className="v81-setup-caption" style={{opacity:p(f,32,45)}}>Enable review</div>
    <div className="v81-step-flow" style={{opacity:p(f,39,50)}}>
      {STEPS.map((label,i)=><React.Fragment key={label}>
        {i>0&&<div className={'v81-connector'+(active>=i?' done':'')}><ArrowRight size={30}/></div>}
        <div className={'v81-step'+(f>=49&&i===active?' active':f>=49&&i<active?' done':'')}>
          <div className="v81-step-circle">{f>=49&&i<active?
            <><Check size={27}/><SelectionBurst at={61+i*12} size={36}/></>:(i+1)}
          </div>
          <div className="v81-step-label">{label}</div>
        </div>
      </React.Fragment>)}
    </div>
  </Scene>;
};

const LINES=[
  {line:48,code:'async function getUser(request) {'},
  {line:49,code:'  const session = await readSession(request);'},
  {line:50,code:'  if (!session) return next();'},
  {line:51,code:'  return users.get(session.userId);'},
  {line:52,code:'}'},
];
const SECOND_COMMENT_AT=86;
const Finding:React.FC=()=>{
  const f=useCurrentFrame();
  const comments=[
    {severity:'CRITICAL',title:'Missing authorization guard',at:52},
    {severity:'MEDIUM',title:'Unsafe fallback',at:SECOND_COMMENT_AT},
    {severity:'MEDIUM',title:'Unhandled error path',at:120},
  ] as const;
  const stackShift=108*p(f,SECOND_COMMENT_AT,SECOND_COMMENT_AT+15)+108*p(f,120,135);
  const codeEnter=p(f,3,17);
  // The source stays on screen until the second comment arrives, then fades while the thread moves up.
  const codeExit=p(f,SECOND_COMMENT_AT,SECOND_COMMENT_AT+15);
  return <Scene scene={5} name="REVIEW COMMENTS">
    <ChapterTitle eyebrow="GITHUB CODE REVIEW" title="Findings. With full context."/>
    {/* Hard unmount once the fade-out has finished: source code cannot reappear at the end. */}
    {f<SECOND_COMMENT_AT+16&&<div className="v82-code" style={{
      opacity:codeEnter*(1-codeExit),
      transform:'translateY('+(((1-codeEnter)*24)-codeExit*22).toFixed(1)+'px) scale('+(1-.04*codeExit).toFixed(3)+')',
      filter:'blur('+(9*codeExit).toFixed(1)+'px)',
    }}>
      <div className="v8-filehead"><FileCode2 size={24}/> src/server/auth.ts
        <span>PR #42 · +84 / −21</span>
      </div>
      <div className="v82-code-lines">{LINES.map((row,i)=>
        <div key={row.line} className={'v8-codeline'+(i===2&&f>23?' v8-codeline-focus':'')}
          style={{opacity:i===2?1:1-.28*p(f,25,40)}}>
          <span>{row.line}</span>{row.code}
        </div>)}</div>
    </div>}
    <div className="v82-comment-list v83-reflow-stack v86-review-thread" style={{top:770-stackShift}}>
      {comments.map((item,i)=>{
        const entering=p(f,item.at,item.at+16);
        return <div className="v82-comment v86-review-comment" key={item.title} style={{
          opacity:entering,
          transform:'translateY('+((1-entering)*24).toFixed(1)+'px)',
        }}>
          <div className="v82-comment-head v86-comment-head">
            <span className="v82-avatar v86-bot-avatar"><RR size={29}/></span>
            <strong>reviewrouter</strong><span className="v82-bot">bot</span>
            
            <span className={'v82-severity '+(i===0?'critical':'medium')}>{item.severity}</span>
          </div>
          <div className="v82-comment-body v86-comment-body">
            <strong>{item.title}</strong>
            <span className="v82-comment-tags"><span>Full context</span><span>Suggested fix</span></span>
          </div>
        </div>;
      })}
    </div>
  </Scene>;
};

const enteredShadow=(t:number)=>`0 ${Math.round(25-15*t)}px ${Math.round(55-17*t)}px rgba(0,0,0,${(0.65-0.13*t).toFixed(3)})`;

/** Approved HTTPS MCP tools are optional and profile-bound, not automatic. */
const MCPTools:React.FC=()=>{
  const f=useCurrentFrame();
  const examples=[
    {name:'Sentry',detail:'Production errors',icon:Bug,at:15,checked:33},
    {name:'Context7',detail:'API & library docs',icon:BookOpen,at:38,checked:55},
  ] as const;
  return <Scene scene={6} name="MCP TOOLS">
    <div style={{opacity:p(f,18,31)}}><ChapterTitle eyebrow="OPTIONAL REVIEW CONTEXT" title="Bring your MCP tools." sub="Connect what your reviewer needs."/></div>
    <div className="v82-mcp-list">
      {examples.map((item)=>{
        const Icon=item.icon,selected=f>=item.checked;
        return <div key={item.name} className={'v82-mcp-row'+(selected?' selected':'')}
          style={move(f,item.at,item.at+14,23)}>
          <span className="v82-mcp-icon"><Icon size={37}/></span>
          <div><strong>{item.name}</strong><small>{item.detail}</small></div>
          <span className={'v82-mcp-check'+(selected?' selected':'')}>
            {selected&&<><Check size={27}/><SelectionBurst at={item.checked} size={36}/></>}
          </span>
        </div>;
      })}
      <div className="v82-mcp-row v82-custom" style={move(f,66,83,20)}>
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
  return <Scene scene={7} name="REVIEW SKILLS">
    <ChapterTitle eyebrow="YOUR REVIEW RULES" title="Choose review skills." sub="Practical instructions for your repositories."/>
    <div className="v82-skill-list">
      {choices.map(row=>{
        const checked=f>=row.check;
        return <div key={row.name} className={'v82-skill-row'+(checked?' active':'')}
          style={move(f,row.at,row.at+14,20)}>
          <span className="v82-skill-mark"><FileCheck2 size={36}/></span>
          <strong>{row.name}</strong>
          <span className={'v82-skill-check'+(checked?' checked':'')}>
            {checked&&<><Check size={27}/><SelectionBurst at={row.check} size={36}/></>}
          </span>
        </div>;
      })}
    </div>
    <div className="v82-skill-caption" style={{opacity:p(f,85,101)}}><ListChecks size={23}/> Versioned SKILL.md · assigned to your repo</div>
  </Scene>;
};

/** Illustrative per-commit review split (files). Index 0 is the state before any commit lands. */
const COMMIT_STATS=[
  {unchanged:0,changed:0},
  {unchanged:0,changed:18},
  {unchanged:14,changed:4},
  {unchanged:16,changed:2},
] as const;
const COUNTER_LAG=5;       // frames after a commit arrives before its numbers start moving
const COUNTER_DURATION=16; // count-up/down duration
const Incremental:React.FC=()=>{
  const f=useCurrentFrame();
  const commits=[
    {hash:'a1b2c3',label:'Initial review',at:10},
    {hash:'8f2a19',label:'Fix authorization',at:39},
    {hash:'d031ac',label:'Add regression tests',at:68},
  ] as const;
  const count=f>=68?3:f>=39?2:f>=10?1:0;
  /** Counter value tweened from the previous commit's number to the current one. */
  const stat=(key:'unchanged'|'changed'):number=>{
    let value:number=COMMIT_STATS[0][key];
    commits.forEach((commit,i)=>{
      const from=COMMIT_STATS[i][key],to=COMMIT_STATS[i+1][key];
      const t=p(f,commit.at+COUNTER_LAG,commit.at+COUNTER_LAG+COUNTER_DURATION);
      if(f>=commit.at+COUNTER_LAG)value=Math.round(from+(to-from)*t);
    });
    return value;
  };
  return <Scene scene={8} name="NEW COMMITS">
    <ChapterTitle eyebrow="REVISION-AWARE OPTIMIZATION" title="New commit. Less repeat work."/>
    <div className="v83-commit-layout">
      <div className="v83-commit-history">
        <div className="v83-history-title v86-history-title"><GitBranch size={25}/> PR #42
          <span className="v86-commit-count">
            <strong className="v87-live-count" style={{
              transform:'scale('+(1+.1*(count>0?Math.max(0,1-Math.abs(f-(count===1?10:count===2?39:68))/9):0)).toFixed(3)+')'
            }}>{count} {count===1?'commit':'commits'}</strong>
            <small style={{opacity:p(f,75,89)}}>{count===3?'2 files changed':' '}</small>
          </span>
        </div>
        {commits.map((item,i)=>{
          const arrived=p(f,item.at,item.at+17);
          const pulse=(f-item.at>=0&&f-item.at<10)?Math.sin(Math.PI*(f-item.at)/10)*6:0;
          return <div className="v83-commit-row" key={item.hash} style={{
            opacity:arrived,
            transform:`translateY(${((1-arrived)*75+pulse).toFixed(1)}px) scale(${(.96+.04*arrived).toFixed(3)})`,
          }}>
            <span className="v83-commit-node"><Check size={23}/><SelectionBurst at={item.at+8} size={32}/></span>
            <div className="v83-commit-name"><strong>{item.label}</strong><small>{item.hash}</small></div>
            {i===2&&f>=86&&<span className="v83-commit-new">NEW</span>}
          </div>;
        })}
      </div>
      <div className="v83-review-reuse">
        <div className="v83-reuse-panel" style={move(f,2,14,20)}>
          <span className="v83-reuse-number v88-counter">{stat('unchanged')}</span><div><strong>UNCHANGED</strong><small>Retain reviewed findings</small></div><CheckCircle2 size={34} color={C.lime}/>
        </div>
        <div className="v83-reuse-panel current" style={move(f,4,16,20)}>
          <span className="v83-reuse-number v88-counter">{stat('changed')}</span><div><strong>CHANGED</strong><small>Review the delta</small></div><FileCode2 size={34} color={C.cyan}/>
        </div>
      </div>
    </div>
  </Scene>;
};

const BARS=[21,31,25,43,40,55,48,69,58,83,72,91];
const Insights:React.FC=()=>{
  const f=useCurrentFrame();
  return <Scene scene={9} name="INSIGHTS">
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
  return <Scene scene={10} name="AACR-BENCH">
    <div style={{opacity:p(f,17,30)}}><ChapterTitle eyebrow="UPSTREAM RESEARCH / SAME MODEL" title="More speed. Fewer tokens."/></div>
    <div className="v8-benchmark-grid">
      <div className="v8-benchmark-card" style={move(f,4,18)}>
        <div className="v8-bench-large"><AnimatedMultiplier target={9.5} start={8}/></div><strong>FASTER</strong>
        <div className="v8-bench-compare"><span>OpenCodeReview</span><b>1:23</b></div>
        <div className="v8-meter"><span style={{width:(p(f,8,38)*10.56)+'%'}}/></div>
        <div className="v8-bench-compare"><span className="v82-benchmark-claude"><ClaudeMark size={27}/> Claude Code</span><b>13:06</b></div>
        <div className="v8-meter"><span className="v8-baseline" style={{width:(p(f,8,38)*100)+'%'}}/></div>
      </div>
      <div className="v8-benchmark-card" style={move(f,19,34)}>
        <div className="v8-bench-large" style={{color:C.lime}}><AnimatedMultiplier target={14.7} start={22}/></div><strong>FEWER TOKENS</strong>
        <div className="v8-bench-compare"><span>OpenCodeReview</span><b>385K</b></div>
        <div className="v8-meter"><span style={{width:(p(f,22,52)*6.8)+'%',background:C.lime}}/></div>
        <div className="v8-bench-compare"><span className="v82-benchmark-claude"><ClaudeMark size={27}/> Claude Code</span><b>5,664K</b></div>
        <div className="v8-meter"><span className="v8-baseline" style={{width:(p(f,22,52)*100)+'%'}}/></div>
      </div>
    </div>
    <div className="v8-cost-note" style={{opacity:p(f,75,92)}}><CircleDollarSign size={27} color={C.lime}/> Fewer tokens can lower model charges at comparable pricing.</div>
    <div className="v84-source-in-benchmark" style={{opacity:p(f,65,85)}}>Source: upstream AACR-Bench · Claude 4.6 Opus · not a separate SaaS benchmark</div>
  </Scene>;
};

const Outro:React.FC=()=>{
  const f=useCurrentFrame();
  return <Scene scene={11} name="START FREE">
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
  </Scene>;
};

/** Keep chapter intervals disjoint: crossfading fully composed scenes produced
 * overlapping headlines and navigation labels during the 7–9-frame transitions.
 * Each new scene now eases in over the ambient background, never above old text. */
const PARTS=[
  {from:0,dur:120},     // 0..119 hero
  {from:120,dur:38},    // 120..157 GitHub
  {from:158,dur:126},   // 158..283 providers
  {from:284,dur:117},   // 284..400 repositories
  {from:401,dur:163},   // 401..563 findings
  {from:564,dur:111},   // 564..674 MCP examples
  {from:675,dur:112},   // 675..786 review skills
  {from:787,dur:126},   // 787..912 incremental
  {from:913,dur:100},   // 913..1012 insight
  {from:1013,dur:113},  // 1013..1125 benchmark
  {from:1126,dur:117},  // 1126..1242 CTA
] as const;
type RevealOrigin='provider-card'|'full-context'|'tokens-kpi';
/** A grounded match-cut: new UI grows out of a real object in the preceding scene. */
/** Outgoing content settles away before the next title becomes readable. */
const ExitSettle:React.FC<{after:number;children:React.ReactNode}>=({after,children})=>{
  const f=useCurrentFrame();
  const q=p(f,after+5,after+18); // Keep the outgoing UI visible until incoming content has settled.
  return <AbsoluteFill className={f>=after?"v83-exit-hide-copy":undefined} style={{opacity:1-q,transform:`scale(${(1+.014*q).toFixed(3)})`,filter:`brightness(${(1-.3*q).toFixed(3)})`}}>{children}</AbsoluteFill>;
};
const SemanticReveal:React.FC<{origin:RevealOrigin;children:React.ReactNode}>=({origin,children})=>{
  const f=useCurrentFrame();
  const frames=origin==='full-context'?21:origin==='tokens-kpi'?20:18;
  const q=0.10*p(f,0,frames*0.55)+0.90*p(f,frames*0.55,frames); // Hold a small focal mask, then open.
  // Inset origins correspond to the actual source card/KPI coordinates at 1920x1080.
  let mask:string;
  if(origin==='provider-card'){
    mask=`inset(${(1-q)*44}% ${(1-q)*72}% ${(1-q)*32}% ${(1-q)*9}% round ${Math.round((1-q)*16)}px)`;
  }else if(origin==='full-context'){
    mask=`circle(${(2700*q).toFixed(1)}px at 72% 77%)`;
  }else{
    mask=`inset(${(1-q)*44}% ${(1-q)*10}% ${(1-q)*28}% ${(1-q)*70}% round ${Math.round((1-q)*22)}px)`;
  }
  const accent=origin==='tokens-kpi'?'#a6ff9a':'#76eef1';
  const pulseTime=Math.min(1,q/.38);
  const source=origin==='provider-card'?{x:18,y:60}:origin==='full-context'?{x:72,y:77}:{x:81,y:55};
  const pulse= q>0&&q<.38 ? <div style={{
    position:'absolute',left:`calc(${source.x}% - ${12+64*pulseTime}px)`,
    top:`calc(${source.y}% - ${12+64*pulseTime}px)`,
    width:2*(12+64*pulseTime),height:2*(12+64*pulseTime),
    borderRadius:'50%',border:`2px solid ${accent}`,
    opacity:.42*Math.sin(Math.PI*pulseTime),pointerEvents:'none'
  }}/> : null;
  return <><AbsoluteFill style={{clipPath:mask}}>{children}</AbsoluteFill>{pulse}</>;
};
const Sfx:React.FC<{at:number;name:'click.wav';gain?:number}> =({at,name,gain=.35})=>
  <Sequence from={at}><Audio src={staticFile('v7-sfx/'+name)} volume={gain}/></Sequence>;
export const ReviewRouterV88Video:React.FC=()=> <AbsoluteFill className="v8-root v81-root v82-root v83-root v84-root v85-root v86-root v87-root v88-root">
  <Bg/>
  <Audio src={staticFile('music.m4a')} volume={f=>.26*Math.max(0,Math.min(1,f/15,(V88_FRAMES-f)/25))}/>
  <Sfx at={144} name="click.wav" gain={.39}/>
  <Sfx at={224} name="click.wav" gain={.24}/>
  <Sfx at={586} name="click.wav" gain={.18}/>
  <Sfx at={710} name="click.wav" gain={.18}/>
  <Sequence from={PARTS[0].from} durationInFrames={PARTS[0].dur}><Hero/></Sequence>
  <Sequence from={PARTS[1].from} durationInFrames={PARTS[1].dur}><SignIn/></Sequence>
  <Sequence from={PARTS[2].from} durationInFrames={PARTS[2].dur+18}><ExitSettle after={PARTS[2].dur}><Providers/></ExitSettle></Sequence>
  <Sequence from={PARTS[3].from} durationInFrames={PARTS[3].dur}><SemanticReveal origin="provider-card"><Repository/></SemanticReveal></Sequence>
  <Sequence from={PARTS[4].from} durationInFrames={PARTS[4].dur+21}><ExitSettle after={PARTS[4].dur}><Finding/></ExitSettle></Sequence>
  <Sequence from={PARTS[5].from} durationInFrames={PARTS[5].dur}><SemanticReveal origin="full-context"><MCPTools/></SemanticReveal></Sequence>
  <Sequence from={PARTS[6].from} durationInFrames={PARTS[6].dur}><ReviewSkills/></Sequence>
  <Sequence from={PARTS[7].from} durationInFrames={PARTS[7].dur}><Incremental/></Sequence>
  <Sequence from={PARTS[8].from} durationInFrames={PARTS[8].dur+20}><ExitSettle after={PARTS[8].dur}><Insights/></ExitSettle></Sequence>
  <Sequence from={PARTS[9].from} durationInFrames={PARTS[9].dur}><SemanticReveal origin="tokens-kpi"><Benchmark/></SemanticReveal></Sequence>
  <Sequence from={PARTS[10].from} durationInFrames={PARTS[10].dur}><Outro/></Sequence>
</AbsoluteFill>;
