// Operação › linha do tempo da OS: o marcador de cada etapa. O ícone diz o estado, a cor do marcador diz o prazo
// (cinza ainda não começou ou dispensada, amarelo em andamento, verde concluída sem atraso, vermelho só a concluída
// com atraso, tracejado dispensada/cancelada) e o texto e o contador dizem o tempo. Atraso antes de concluir fica
// no texto e no contador vermelhos, nunca no marcador.
export type MarkerTone='gray'|'yellow'|'red'|'green'|'void';
export type MarkerIcon='clock'|'play'|'pause'|'lock'|'check'|'dash';
export type CounterTone='gray'|'yellow'|'red'|'green';
export type Marker={tone:MarkerTone,icon:MarkerIcon,state:string,text:string,textTone:'muted'|'ok'|'late'|'run',counter:{text:string,tone:CounterTone}|null};
export type MarkerStep={status:string,planned_start?:string|null,planned_end?:string|null,actual_end?:string|null,openSince?:string|null,blocked?:boolean};
export type FreeStep=MarkerStep&{actual_start?:string|null,effective_ms:number};

const MIN=60_000;

/** Duração legível: menos de 1 min, 40 min, 2h10, 1d 3h. */
export function span(ms:number):string{
 const m=Math.floor(Math.abs(ms)/MIN);
 if(m<1)return 'menos de 1 min';
 if(m<60)return `${m} min`;
 if(m<24*60)return `${Math.floor(m/60)}h${String(m%60).padStart(2,'0')}`;
 return `${Math.floor(m/1440)}d ${Math.floor(m%1440/60)}h`;
}

const time=(v?:string|null)=>{if(!v)return null;const t=Date.parse(v);return Number.isFinite(t)?t:null;};

export function markerOf(s:MarkerStep,now:number):Marker{
 const ps=time(s.planned_start),pe=time(s.planned_end);
 if(s.status==='dispensada'||s.status==='cancelada'){
  const state=s.status==='dispensada'?'Dispensada':'Cancelada';
  return {tone:'void',icon:'dash',state,text:state,textTone:'muted',counter:{text:'\u2014',tone:'gray'}};
 }
 if(s.status==='concluida'){
  const ae=time(s.actual_end);
  if(ae==null||pe==null)return {tone:'green',icon:'check',state:'Concluída',text:'Concluída',textTone:'ok',counter:null};
  const d=ae-pe;
  if(Math.abs(d)<MIN)return {tone:'green',icon:'check',state:'Concluída',text:'Concluída no prazo',textTone:'ok',counter:{text:'no prazo',tone:'green'}};
  return d>0
   ?{tone:'red',icon:'check',state:'Concluída',text:`Concluída com ${span(d)} de atraso`,textTone:'late',counter:{text:`+${span(d)}`,tone:'red'}}
   :{tone:'green',icon:'check',state:'Concluída',text:`Concluída ${span(d)} adiantada`,textTone:'ok',counter:{text:`${span(d)} \u2191`,tone:'green'}};
 }
 if(s.status==='nao_iniciada'){
  const m:Marker=ps==null?{tone:'gray',icon:'clock',state:'Não iniciada',text:'Sem horário planejado',textTone:'muted',counter:null}
   :now<=ps?{tone:'gray',icon:'clock',state:'Não iniciada',text:`Começa em ${span(ps-now)}`,textTone:'muted',counter:{text:`em ${span(ps-now)}`,tone:'gray'}}
   :{tone:'gray',icon:'clock',state:'Não iniciada',text:`Deveria ter começado há ${span(now-ps)}`,textTone:'late',counter:{text:`+${span(now-ps)}`,tone:'red'}};
  // Bloqueio (ou impacto que bloqueia) aberto antes de começar: cadeado; texto e contador seguem o início planejado.
  return s.blocked?{...m,icon:'lock',state:'Bloqueada',text:`Bloqueada · ${m.text.charAt(0).toLowerCase()}${m.text.slice(1)}`}:m;
 }
 // Em execução, pausada ou bloqueada: o marcador fica amarelo; o prazo aparece no texto e no contador.
 const icon:MarkerIcon=s.status==='pausada'?'pause':s.status==='bloqueada'?'lock':'play';
 const state=s.status==='pausada'?'Pausada':s.status==='bloqueada'?'Bloqueada':'Em andamento';
 const since=time(s.openSince);
 const head=icon==='play'?state:since!=null?`${state} há ${span(now-since)}`:state;
 if(pe==null)return {tone:'yellow',icon,state,text:head,textTone:'run',counter:null};
 return now<=pe
  ?{tone:'yellow',icon,state,text:`${head} · faltam ${span(pe-now)} para atrasar`,textTone:'run',counter:{text:`\u2212${span(pe-now)}`,tone:'yellow'}}
  :{tone:'yellow',icon,state,text:`${head} · atrasada há ${span(now-pe)}`,textTone:'late',counter:{text:`+${span(now-pe)}`,tone:'red'}};
}

const fmt=(opts:Intl.DateTimeFormatOptions)=>new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',hourCycle:'h23',...opts});
const hhmm=fmt({hour:'2-digit',minute:'2-digit'});
const ddmmhhmm=fmt({day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
const pad=(f:Intl.DateTimeFormat,t:number)=>Object.fromEntries(f.formatToParts(t).map(p=>[p.type,p.value]));

/**
 * OS sem fluxo: uma etapa única vira três pontos (início, execução, fim). O fim é medido contra o prazo da OS.
 */
export function freeMarkers(s:FreeStep,deadline:string|null,now:number):{inicio:Marker,execucao:Marker,fim:Marker}{
 const idle=(state:string,text:string):Marker=>({tone:'gray',icon:'clock',state,text,textTone:'muted',counter:null});
 if(s.status==='cancelada'||s.status==='dispensada'){
  const m=markerOf(s,now);
  return {inicio:m,execucao:m,fim:m};
 }
 const notStarted=s.status==='nao_iniciada';
 const done=s.status==='concluida';
 const st=time(s.actual_start);
 let inicio:Marker;
 if(notStarted)inicio=markerOf(s,now);
 else{
  const p=st==null?null:pad(hhmm,st);
  inicio={tone:'green',icon:'check',state:'Iniciada',text:p?`Iniciada ${p.hour}:${p.minute}`:'Iniciada',textTone:'ok',counter:null};
 }
 const execucao:Marker=notStarted?idle('Aguardando início','Aguardando início')
  :done?{tone:'green',icon:'check',state:'Executada',text:`Executada em ${span(s.effective_ms)}`,textTone:'ok',counter:null}
  :markerOf({...s,planned_end:deadline},now);
 const dl=time(deadline);
 const fim:Marker=done?markerOf({status:'concluida',planned_end:deadline,actual_end:s.actual_end},now)
  :dl==null?idle('Prazo','Sem prazo')
  :(()=>{const p=pad(ddmmhhmm,dl);return idle('Prazo',`Prazo ${p.day}/${p.month} ${p.hour}:${p.minute}`);})();
 return {inicio,execucao,fim};
}
