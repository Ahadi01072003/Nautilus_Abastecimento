'use client';
// Agenda visual do portal, como a agenda de convidados do Outlook: linhas são as horas (00h a 23h de São Paulo),
// colunas são os dias. Verde = hora que aceita pedido, cinza = hora passada, em andamento ou além do horizonte, azul = o período escolhido.
// A agenda não mostra ocupação: o Comercial confere a disponibilidade e responde com a proposta.
// Seleção em dois cliques: o 1º marca a hora de início (já vale como período de 1 hora), o 2º a última hora (inclusive).
// Um 3º clique recomeça. Teclado: setas mexem o foco (nas bordas troca o bloco de dias), Enter ou espaço seleciona.
import {useEffect,useRef,useState,useSyncExternalStore,type CSSProperties,type KeyboardEvent} from 'react';
import {saoPauloDate} from '@/lib/sp-date';
import {type Cell,type DayFree,type Period,addDays,cellMs,cellStart,clampFrom,dayLabel,hourLabel,inPeriod,periodHours,periodLabel,periodOf,periodStatus,shortDate,weekday,HORIZON_DAYS} from '@/lib/agenda-time';

const HOURS=Array.from({length:24},(_,h)=>h);
const WIDE='(min-width: 900px)';

/** 14 dias por tela com 900 px ou mais de largura; 3 abaixo disso. */
export function useAgendaColumns():number{
 return useSyncExternalStore(
  cb=>{const m=window.matchMedia(WIDE);m.addEventListener('change',cb);return()=>m.removeEventListener('change',cb);},
  ()=>window.matchMedia(WIDE).matches?14:3,
  ()=>14,
 );
}
/** Agora (ms), atualizado a cada minuto: a hora que começa vira passado. */
export function useNow():number{
 const [now,setNow]=useState(()=>Date.now());
 useEffect(()=>{const t=setInterval(()=>setNow(Date.now()),60_000);return()=>clearInterval(t);},[]);
 return now;
}

type Props={
 /** Primeiro dia do bloco (AAAA-MM-DD, São Paulo). */
 from:string;
 /** Quantos dias mostrar (colunas). */
 days:number;
 /** Disponibilidade conhecida (pode ter mais dias que o bloco; dia ausente aparece carregando). */
 free:readonly DayFree[];
 selection:Period|null;
 onSelect:(startsAt:string,endsAt:string)=>void;
 /** Troca o bloco de dias (setas ◀ ▶). */
 onNavigate:(from:string)=>void;
};

export function AgendaGrid({from,days,free,selection,onSelect,onNavigate}:Props){
 const now=useNow();
 const today=saoPauloDate(new Date(now));
 const dates=Array.from({length:days},(_,i)=>addDays(from,i));
 const byDate=new Map(free.map(d=>[d.date,d.free]));
 const prev=clampFrom(addDays(from,-days),days,today),next=clampFrom(addDays(from,days),days,today);
 const canPrev=prev!==from,canNext=next!==from;
 const last=addDays(today,HORIZON_DAYS-1);

 // Início marcado, esperando a última hora: só vale enquanto a seleção é a hora dele (a tela pode limpar ou trocar).
 const [mark,setMark]=useState<Cell|null>(null);
 const anchor=mark&&selection&&selection.startsAt===cellStart(mark)&&periodHours(selection)===1?mark:null;

 // Foco móvel (roving tabindex): só uma célula entra no Tab; as setas mexem o foco.
 const [focus,setFocus]=useState<{d:number;h:number}>({d:0,h:8});
 const wantFocus=useRef(false);
 const grid=useRef<HTMLDivElement>(null);
 const fd=Math.min(focus.d,days-1);
 useEffect(()=>{
  if(!wantFocus.current)return;
  wantFocus.current=false;
  grid.current?.querySelector<HTMLElement>(`[data-d="${fd}"][data-h="${focus.h}"]`)?.focus();
 },[fd,focus.h,from]);

 const isPast=(c:Cell)=>cellMs(c.date,c.hour)<now||c.date>last;
 // Cinza também a hora que o servidor não aceita (passou, está em andamento ou fica além do horizonte).
 const isGray=(c:Cell)=>isPast(c)||byDate.get(c.date)?.[c.hour]===false;
 function pick(c:Cell){
  if(isGray(c))return;
  if(!anchor){
   const p=periodOf(c,c);
   setMark(c);onSelect(p.startsAt,p.endsAt);
  }else{
   const p=periodOf(anchor,c);
   setMark(null);onSelect(p.startsAt,p.endsAt);
  }
 }
 function move(d:number,h:number){
  h=Math.max(0,Math.min(23,h));
  if(d<0){if(!canPrev)return;onNavigate(prev);d=days-1;}
  else if(d>=days){if(!canNext)return;onNavigate(next);d=0;}
  wantFocus.current=true;setFocus({d,h});
 }
 function onKey(e:KeyboardEvent,d:number,h:number){
  const keys:Record<string,()=>void>={
   ArrowUp:()=>move(d,h-1),ArrowDown:()=>move(d,h+1),ArrowLeft:()=>move(d-1,h),ArrowRight:()=>move(d+1,h),
   Home:()=>move(d,0),End:()=>move(d,23),
  };
  if(keys[e.key]){e.preventDefault();keys[e.key]();}
 }

 const status=selection?periodStatus(selection,free):null;
 const range=`${shortDate(dates[0])} a ${shortDate(dates[dates.length-1])}`;

 return <div className="ag">
  <div className="ag-top">
   <div className="ag-nav">
    <button type="button" className="ag-arrow" onClick={()=>onNavigate(prev)} disabled={!canPrev} aria-label="Dias anteriores">◀</button>
    <span className="ag-range" aria-live="polite">{range}</span>
    <button type="button" className="ag-arrow" onClick={()=>onNavigate(next)} disabled={!canNext} aria-label="Próximos dias">▶</button>
   </div>
   <ul className="ag-legend" aria-label="Legenda">
    <li><i className="ag-key ag-livre"/>Disponível</li>
    <li><i className="ag-key ag-passado"/>Fora do prazo</li>
    <li><i className="ag-key ag-sel"/>Seu período</li>
   </ul>
  </div>

  <div className="ag-scroll">
   <div className="ag-grid" ref={grid} role="grid" aria-label={`Disponibilidade por hora, ${range}`} style={{'--ag-n':days} as CSSProperties}>
    <div className="ag-row ag-head" role="row">
     <span className="ag-corner" role="columnheader"><span className="p-sr">Hora</span></span>
     {dates.map(date=><span key={date} role="columnheader" className={`ag-day${date===today?' ag-today':''}${['Sáb','Dom'].includes(weekday(date))?' ag-weekend':''}`}>
      <b>{date===today?'Hoje':weekday(date)}</b><span>{shortDate(date)}</span>
     </span>)}
    </div>
    {HOURS.map(h=><div key={h} className="ag-row" role="row">
     <span className="ag-hour" role="rowheader">{hourLabel(h)}</span>
     {dates.map((date,d)=>{
      const c={date,hour:h},list=byDate.get(date);
      const past=isGray(c),loaded=!!list;
      const sel=inPeriod(c,selection),start=!!anchor&&anchor.date===date&&anchor.hour===h;
      const state=past?'passado':!loaded?'carregando':'livre';
      const word=past?'fora do prazo':!loaded?'carregando':'disponível';
      return <button key={date} type="button" role="gridcell" data-d={d} data-h={h}
       className={`ag-cell ag-${state}${sel?' ag-in':''}${start?' ag-start':''}`}
       tabIndex={d===fd&&h===focus.h?0:-1} aria-selected={sel} aria-disabled={past||undefined}
       aria-label={`${dayLabel(date)}, ${hourLabel(h)}, ${word}${sel?', no seu período':''}`}
       onClick={()=>{setFocus({d,h});pick(c);}} onKeyDown={e=>onKey(e,d,h)}/>;
     })}
    </div>)}
   </div>
  </div>

  <div className="ag-status" aria-live="polite">
   {status==='ocupado'
    ?<div className="p-alert p-alert-error" role="alert"><b>Esse período inclui horas fora do prazo</b><span>{periodLabel(selection!)}. Escolha um período só com horas verdes.</span></div>
    :anchor&&selection
     ?<p><b>Início: {dayLabel(anchor.date)}, {hourLabel(anchor.hour)}.</b> Agora clique na última hora do período (ou envie com 1 hora).</p>
     :selection
      ?<p><b>Seu período:</b> {periodLabel(selection)} · {periodHours(selection)} {periodHours(selection)===1?'hora':'horas'}{status==='pendente'?' · conferindo o prazo…':''}</p>
      :<p className="p-muted">Clique na hora de início e depois na última hora do período. O período pode atravessar dias.</p>}
  </div>
 </div>;
}
