'use client';
// Manutenção · Indicadores: peças visuais da tela (ilustração por tipo macro, anel, barras, contagem).
// Tudo em SVG e CSS, sem biblioteca. Estilos em kpis.css (escopo .kpi); a tela importa o CSS.
import {useEffect,useState,useSyncExternalStore} from 'react';
import type {MacroType} from '@/lib/maintenance-macro';

/* ───────────── movimento ───────────── */

const RM='(prefers-reduced-motion: reduce)';
const subRM=(cb:()=>void)=>{const m=window.matchMedia(RM);m.addEventListener('change',cb);return()=>m.removeEventListener('change',cb);};

/** true quando o aparelho pede para reduzir movimento. No servidor devolve false (a CSS cobre o primeiro desenho). */
export function useReducedMotion():boolean{
 return useSyncExternalStore(subRM,()=>window.matchMedia(RM).matches,()=>false);
}

/** Conta de 0 ao alvo em `ms` (padrão 1,1 s). Recomeça quando `runKey` muda; com "reduzir movimento" devolve o alvo direto. */
export function useCountUp(target:number,runKey:string,ms=1100):number{
 const reduced=useReducedMotion();
 const id=`${runKey}|${target}`;
 const [st,setSt]=useState<{id:string,v:number}>({id,v:0});
 useEffect(()=>{
  if(reduced||!Number.isFinite(target))return;
  let raf=0;const t0=performance.now();
  const tick=(now:number)=>{
   const p=Math.min(1,(now-t0)/ms);
   setSt({id,v:target*(1-Math.pow(1-p,3))});
   if(p<1)raf=requestAnimationFrame(tick);
  };
  raf=requestAnimationFrame(tick);
  return()=>cancelAnimationFrame(raf);
 },[target,id,ms,reduced]);
 if(reduced||!Number.isFinite(target))return target;
 return st.id===id?st.v:0;
}

/* ───────────── ilustrações ───────────── */

type ArtProps={macro:MacroType|null,size:number,ink:string,body:string,accent:string};

/** Desenho do tipo macro (viewBox 160×110, do mockup) ou o genérico de "Outros" quando `macro` é null. Decorativo. */
export function MacroArt({macro,size,ink,body,accent}:ArtProps){
 const w=size,h=Math.round(size*110/160),sw=w<60?7:3;
 const ground=<path d="M6 101 H154"/>;
 let g:React.ReactNode;
 switch(macro){
  case 'empilhadeira':g=<>
   {ground}
   <rect x="20" y="56" width="10" height="38" rx="2" fill={body}/>
   <path d="M26 20 V94"/><path d="M8 94 H30"/>
   <path d="M36 88 V60 H100 L114 70 V88 Z" fill={body}/>
   <path d="M52 60 V30 H88 L96 60"/>
   <rect x="110" y="54" width="18" height="34" rx="4" fill={accent}/>
   <circle cx="52" cy="90" r="10" fill={body}/>
   <circle cx="104" cy="88" r="12" fill={body}/></>;break;
  case 'guindaste_trelicado':g=<>
   {ground}
   <path d="M54 61 L139 9"/>
   <polyline points="66,64 88,55 94,42 116,34 122,19 144,12"/>
   <path d="M66 64 L136 8 M74 66 L144 12"/>
   <path d="M141 10 V68"/><path d="M141 68 v6 a5 5 0 1 1 -6 4"/>
   <rect x="18" y="82" width="82" height="18" rx="9" fill={body}/>
   <rect x="34" y="58" width="50" height="24" rx="3" fill={accent}/>
   <rect x="39" y="63" width="13" height="10" rx="1" fill={body}/></>;break;
  case 'guindaste_apoio':g=<>
   {ground}
   <polygon points="46,62 55,69 98,39 91,32" fill={accent}/>
   <polygon points="91,32 98,39 125,20 120,14" fill={body}/>
   <path d="M122 17 V50"/><path d="M122 50 v5 a5 5 0 1 1 -6 4"/>
   <rect x="38" y="62" width="28" height="12" rx="2" fill={accent}/>
   <rect x="12" y="74" width="120" height="13" rx="3" fill={body}/>
   <path d="M112 74 V50 H128 L138 63 V74 Z" fill={body}/>
   <path d="M18 87 V97 H10 M126 87 V97 H134"/>
   <circle cx="34" cy="91" r="8" fill={body}/>
   <circle cx="56" cy="91" r="8" fill={body}/>
   <circle cx="116" cy="91" r="8" fill={body}/></>;break;
  case 'ponte_rolante':g=<>
   {ground}
   <rect x="14" y="26" width="10" height="75" fill={body}/>
   <rect x="136" y="26" width="10" height="75" fill={body}/>
   <rect x="8" y="16" width="144" height="12" rx="2" fill={accent}/>
   <rect x="64" y="28" width="32" height="10" rx="2" fill={body}/>
   <path d="M74 38 L77 66 M86 38 L83 66"/>
   <rect x="72" y="66" width="16" height="8" rx="2" fill={body}/>
   <path d="M80 74 v6 a5 5 0 1 1 -6 4"/></>;break;
  case 'pemt':g=<>
   {ground}
   <path d="M46 82 L114 62 M46 62 L114 82 M46 62 L114 44 M46 44 L114 62"/>
   <rect x="34" y="82" width="92" height="11" rx="3" fill={body}/>
   <rect x="32" y="36" width="96" height="8" rx="2" fill={accent}/>
   <path d="M36 36 V18 H124 V36 M36 26 H124"/>
   <circle cx="48" cy="97" r="5" fill={body}/>
   <circle cx="112" cy="97" r="5" fill={body}/></>;break;
  case 'pta':g=<>
   {ground}
   <polygon points="47,66 55,71 99,44 94,37" fill={body}/>
   <polygon points="94,37 99,44 132,22 127,15" fill={accent}/>
   <rect x="124" y="6" width="28" height="14" rx="2" fill={body}/>
   <rect x="32" y="64" width="32" height="14" rx="2" fill={accent}/>
   <rect x="18" y="78" width="64" height="12" rx="3" fill={body}/>
   <circle cx="31" cy="94" r="7" fill={body}/>
   <circle cx="69" cy="94" r="7" fill={body}/></>;break;
  default:g=<>{/* Outros: caixa de carga sobre paletes, genérica */}
   {ground}
   <rect x="40" y="38" width="80" height="50" rx="3" fill={body}/>
   <path d="M40 56 H120 M80 38 V56"/>
   <rect x="68" y="38" width="24" height="18" fill={accent}/>
   <path d="M34 88 H126 V98 H34 Z" fill={body}/>
   <path d="M52 88 V98 M80 88 V98 M108 88 V98"/></>;
 }
 return <svg viewBox="0 0 160 110" width={w} height={h} aria-hidden="true" focusable="false" fill="none" stroke={ink} style={{strokeWidth:sw,strokeLinecap:'round',strokeLinejoin:'round'}}>{g}</svg>;
}

/* ───────────── anel ───────────── */

/** Anel de percentual (0 a 100). `null` mostra o anel vazio e "—". Completa-se com animação (desligada em reduzir movimento).
 *  Anima só ao montar: o pai reinicia a animação mudando a `key` (os cartões não devem remontar). */
export function Ring({value,size,label}:{value:number|null,size:number,label:string}){
 const sw=Math.max(6,Math.round(size*.1));
 const r=(size-sw)/2,c=2*Math.PI*r;
 const pct=value==null||!Number.isFinite(value)?null:Math.max(0,Math.min(100,value));
 const off=c*(1-(pct??0)/100);
 const txt=pct==null?'—':`${Math.round(pct).toLocaleString('pt-BR')}%`;
 return <svg className="kpi-ring" role="img" aria-label={`${label}: ${pct==null?'sem leitura':txt}`} viewBox={`0 0 ${size} ${size}`} width={size} height={size}
  style={{['--c' as string]:c,['--off' as string]:off}}>
  <circle cx={size/2} cy={size/2} r={r} fill="none" stroke="var(--sunk)" strokeWidth={sw}/>
  {pct!=null&&pct>0&&<circle className="kpi-ring-arc" cx={size/2} cy={size/2} r={r} fill="none" stroke="var(--accent-ink)" strokeWidth={sw} strokeLinecap="round"
   strokeDasharray={c} strokeDashoffset={off} transform={`rotate(-90 ${size/2} ${size/2})`}/>}
  <text x="50%" y="50%" textAnchor="middle" dominantBaseline="central" fill="var(--ink)" style={{fontFamily:'var(--f-mono)',fontWeight:700,fontSize:Math.round(size*.24)}}>{txt}</text>
 </svg>;
}

/* ───────────── barras ───────────── */

export type BarItem={label:string,value:number|null,highlight?:boolean,top?:string};

/** Barras verticais, escala pela maior. `value:null` mostra "sem leitura" (não uma barra zerada). Com mais de 8 itens, ou área
 *  estreita (< 480 px, na CSS), o valor do topo só aparece nas barras destacadas e o rótulo do eixo aparece um sim, outro não.
 *  O valor completo de todas as barras fica no aria-label. Anima só ao montar: o pai reinicia mudando a `key` (os cartões não devem remontar). */
export function Bars({items,height,label}:{items:BarItem[],height:number,label:string}){
 const max=Math.max(0,...items.map(i=>i.value??0));
 const summary=items.map(i=>`${i.label}: ${i.value==null?'sem leitura':(i.top??i.value.toLocaleString('pt-BR'))}`).join('; ');
 return <div className={`kpi-bars${items.length>8?' is-many':''}`} role="img" aria-label={`${label}. ${summary}`} style={{['--h' as string]:`${height}px`}}>
  {items.map((it,n)=>{
   const none=it.value==null;
   const pct=none||max<=0?0:Math.max(2,Math.round((it.value as number)/max*100));
   return <div key={n} className={`kpi-bar${it.highlight?' is-hi':''}`} style={{['--i' as string]:n}}>
    <span className="kpi-bar-top">{it.top??(none?'':(it.value as number).toLocaleString('pt-BR'))}</span>
    <span className="kpi-bar-col">
     {none?<span className="kpi-bar-none">sem leitura</span>
      :<span className={`kpi-bar-fill${it.highlight?' is-hi':''}`} style={{height:`${pct}%`}}/>}
    </span>
    <span className="kpi-bar-lab">{it.label}</span>
   </div>;
  })}
 </div>;
}
