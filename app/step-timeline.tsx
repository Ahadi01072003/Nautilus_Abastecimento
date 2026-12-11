'use client';
// Operação › OS: linha do tempo de marcadores. Um marcador por etapa, na ordem do fluxo; a cor diz o prazo,
// o ícone o estado e o texto o quanto falta ou atrasou (regra em lib/step-marker). Clicar escolhe a etapa
// que está sendo apontada; clicar de novo limpa. Setas movem a seleção. Vertical no celular e sempre que a
// coluna não comporta MIN_STEP px por etapa (assim nenhuma etapa fica escondida atrás de rolagem).
import {useEffect,useRef,useState,type KeyboardEvent} from 'react';
import {Check,Clock,Lock,Minus,Pause,Play} from 'lucide-react';
import type {Marker,MarkerIcon} from '@/lib/step-marker';

export type TimelineStep={id:string,name:string,status:string,marker:Marker};
const ICONS:Record<MarkerIcon,typeof Check>={check:Check,clock:Clock,lock:Lock,dash:Minus,pause:Pause,play:Play};
const MIN_STEP=130;
const LEGEND:[string,string][]=[['gray','Não iniciada'],['yellow','No prazo'],['red','Atrasada'],['green','Concluída']];

export default function StepTimeline({steps,selected,onSelect}:{steps:TimelineStep[],selected:string|null,onSelect:(id:string|null)=>void}){
 const refs=useRef<(HTMLButtonElement|null)[]>([]),box=useRef<HTMLElement>(null),[vertical,setVertical]=useState(false);
 const n=steps.length;
 useEffect(()=>{
  const el=box.current;if(!el||typeof ResizeObserver==='undefined')return;
  const fit=()=>setVertical(el.clientWidth-48<n*MIN_STEP);
  fit();const ro=new ResizeObserver(fit);ro.observe(el);return()=>ro.disconnect();
 },[n]);
 // A trilha fica preenchida até a última etapa concluída (ou dispensada) na sequência.
 let leading=0;while(leading<steps.length&&['concluida','dispensada'].includes(steps[leading].status))leading++;
 function key(e:KeyboardEvent,i:number){
  const d=e.key==='ArrowRight'||e.key==='ArrowDown'?1:e.key==='ArrowLeft'||e.key==='ArrowUp'?-1:0;
  if(!d)return;e.preventDefault();
  const j=Math.max(0,Math.min(steps.length-1,i+d));refs.current[j]?.focus();onSelect(steps[j].id);
 }
 if(!steps.length)return null;
 return <section ref={box} className={`stl${vertical?' v':''}`} aria-label="Linha do tempo das etapas">
  <div className="stl-scroll">
   <ol className="stl-track" style={{['--n' as string]:steps.length}}>
    {steps.map((s,i)=>{const I=ICONS[s.marker.icon],on=selected===s.id;
     return <li key={s.id} className={`stl-item${i+1<leading?' fill':''}`}>
      <button ref={el=>{refs.current[i]=el}} type="button" className={`stl-btn tone-${s.marker.tone}`} aria-pressed={on}
       aria-label={`Etapa ${i+1}: ${s.name}. ${s.marker.state}. ${s.marker.text}.`} onClick={()=>onSelect(on?null:s.id)} onKeyDown={e=>key(e,i)}>
       <span className="stl-dot" aria-hidden><I size={18} strokeWidth={2.6}/></span>
       <span className="stl-copy">
        <span className="stl-name">{s.name}</span>
        <span className={`stl-text t-${s.marker.textTone}`}>{s.marker.text}</span>
       </span>
      </button>
     </li>;})}
   </ol>
  </div>
  <div className="stl-legend" aria-hidden>{LEGEND.map(([t,l])=><span key={t}><i className={`tone-${t}`}/>{l}</span>)}<span><Pause size={12}/>Pausada</span><span><Lock size={12}/>Bloqueada</span></div>
 </section>;
}
