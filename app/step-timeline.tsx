'use client';
// Operação › OS: linha do tempo de marcadores. Um ponto por etapa, na ordem do fluxo (na OS sem fluxo, os três
// pontos Início, Execução e Fim da etapa única); a cor diz o prazo, o ícone o estado e o texto e o contador o
// tempo (regra em lib/step-marker). Clicar escolhe a etapa que está sendo apontada; clicar de novo limpa. Setas
// movem a seleção. Vertical no celular (abaixo de 760 px) e quando a coluna não comporta duas etapas de MIN_STEP
// px; senão horizontal, quebrando em fileiras iguais, sem rolagem lateral.
import {useEffect,useRef,useState,type KeyboardEvent} from 'react';
import {Check,Clock,Lock,Minus,Pause,Play} from 'lucide-react';
import type {Marker,MarkerIcon} from '@/lib/step-marker';

/** `key` é único na lista; `id` é a etapa (os três pontos da OS sem fluxo têm o mesmo id). */
export type TimelineStep={key:string,id:string,name:string,done:boolean,marker:Marker};
/** Ícone do marcador por estado (também no mini marcador da barra fixa do celular). */
export const ICONS:Record<MarkerIcon,typeof Check>={check:Check,clock:Clock,lock:Lock,dash:Minus,pause:Pause,play:Play};
const MIN_STEP=130;
const PHONE='(max-width:759px)';
const LEGEND:[string,string][]=[['gray','Não iniciada'],['yellow','Em andamento'],['green','Concluída'],['red','Concluída com atraso']];

/** Colunas da linha do tempo horizontal, ou null para vertical. Fileiras com a mesma quantidade (8 em 2 × 4). */
function columns(width:number,phone:boolean,n:number):number|null{
 if(phone)return null;
 const perRow=Math.floor((width-48)/MIN_STEP);
 if(perRow<2)return null;
 return Math.ceil(n/Math.ceil(n/perRow));
}

export default function StepTimeline({steps,selected,onSelect}:{steps:TimelineStep[],selected:string|null,onSelect:(id:string|null)=>void}){
 const refs=useRef<(HTMLButtonElement|null)[]>([]),box=useRef<HTMLElement>(null);
 const n=steps.length,[cols,setCols]=useState<number|null>(n);
 useEffect(()=>{
  const el=box.current;if(!el)return;
  const phone=window.matchMedia(PHONE);
  const fit=()=>setCols(columns(el.clientWidth,phone.matches,n));
  fit();
  const ro=typeof ResizeObserver==='undefined'?null:new ResizeObserver(fit);ro?.observe(el);
  phone.addEventListener('change',fit);
  return()=>{ro?.disconnect();phone.removeEventListener('change',fit)};
 },[n]);
 // A linha fica preenchida até o último ponto concluído na sequência.
 let leading=0;while(leading<n&&steps[leading].done)leading++;
 function key(e:KeyboardEvent,i:number){
  const d=e.key==='ArrowRight'||e.key==='ArrowDown'?1:e.key==='ArrowLeft'||e.key==='ArrowUp'?-1:0;
  if(!d)return;e.preventDefault();
  const j=Math.max(0,Math.min(n-1,i+d));refs.current[j]?.focus();onSelect(steps[j].id);
 }
 if(!n)return null;
 const vertical=cols==null,shared=(id:string)=>steps.filter(s=>s.id===id).length>1;
 return <section ref={box} className={`stl${vertical?' v':''}`} style={{['--cols' as string]:cols??1}} aria-label="Linha do tempo das etapas">
  <ol className="stl-track">
   {steps.map((s,i)=>{const I=ICONS[s.marker.icon],on=selected===s.id;
    // Quebra de fileira: o último da fileira leva a linha pela borda até o primeiro da fileira seguinte.
    const rowEnd=cols!=null&&i<n-1&&(i+1)%cols===0,rowStart=cols!=null&&i>0&&i%cols===0;
    const cls=['stl-item',i+1<leading&&'fill',rowEnd&&'wrap',rowStart&&'wrap-in',rowStart&&i<leading&&'fill-in'].filter(Boolean).join(' ');
    return <li key={s.key} className={cls}>
     <button ref={el=>{refs.current[i]=el}} type="button" className={`stl-btn tone-${s.marker.tone}`} aria-pressed={on}
      aria-label={`${shared(s.id)?'':`Etapa ${i+1}: `}${s.name}. ${s.marker.state}. ${s.marker.text}.`} onClick={()=>onSelect(on?null:s.id)} onKeyDown={e=>key(e,i)}>
      <span className="stl-mark" aria-hidden>
       <span className="stl-dot"><I size={18} strokeWidth={2.6}/></span>
       {s.marker.counter&&<span className={`stl-count c-${s.marker.counter.tone}`}>{s.marker.counter.text}</span>}
      </span>
      <span className="stl-copy">
       <span className="stl-name">{s.name}</span>
       <span className={`stl-text t-${s.marker.textTone}`}>{s.marker.text}</span>
      </span>
     </button>
    </li>;})}
  </ol>
  <div className="stl-legend" aria-hidden>{LEGEND.map(([t,l])=><span key={t}><i className={`tone-${t}`}/>{l}</span>)}<span><Pause size={12}/>Pausada</span><span><Lock size={12}/>Bloqueada</span><span><b className="t-late">Texto vermelho</b> = atrasada</span></div>
 </section>;
}
