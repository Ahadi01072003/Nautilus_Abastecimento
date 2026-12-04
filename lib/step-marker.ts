// Operação › linha do tempo da OS: o marcador de cada etapa. A cor diz só o prazo (cinza ainda não começou,
// amarelo dentro do prazo, vermelho atrasada, verde concluída, tracejado dispensada/cancelada); o ícone diz o
// estado; o texto conta o resto. Concluída com atraso fica verde, mas o texto vem em vermelho.
export type MarkerTone='gray'|'yellow'|'red'|'green'|'void';
export type MarkerIcon='clock'|'play'|'pause'|'lock'|'check'|'dash';
export type Marker={tone:MarkerTone,icon:MarkerIcon,state:string,text:string,textTone:'muted'|'ok'|'late'|'run'};
export type MarkerStep={status:string,planned_start?:string|null,planned_end?:string|null,actual_end?:string|null,openSince?:string|null,blocked?:boolean};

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
  return {tone:'void',icon:'dash',state,text:state,textTone:'muted'};
 }
 if(s.status==='concluida'){
  const ae=time(s.actual_end);
  if(ae==null||pe==null)return {tone:'green',icon:'check',state:'Concluída',text:'Concluída',textTone:'ok'};
  const d=ae-pe;
  if(Math.abs(d)<MIN)return {tone:'green',icon:'check',state:'Concluída',text:'Concluída no prazo',textTone:'ok'};
  return d>0
   ?{tone:'green',icon:'check',state:'Concluída',text:`Concluída com ${span(d)} de atraso`,textTone:'late'}
   :{tone:'green',icon:'check',state:'Concluída',text:`Concluída ${span(d)} adiantada`,textTone:'ok'};
 }
 if(s.status==='nao_iniciada'){
  const m:Marker=ps==null?{tone:'gray',icon:'clock',state:'Não iniciada',text:'Sem horário planejado',textTone:'muted'}
   :now<=ps?{tone:'gray',icon:'clock',state:'Não iniciada',text:`Começa em ${span(ps-now)}`,textTone:'muted'}
   :{tone:'red',icon:'clock',state:'Não iniciada',text:`Deveria ter começado há ${span(now-ps)}`,textTone:'late'};
  // Bloqueio (ou impacto que bloqueia) aberto antes de começar: cadeado; a cor segue o início planejado.
  return s.blocked?{...m,icon:'lock',state:'Bloqueada',text:`Bloqueada · ${m.text.charAt(0).toLowerCase()}${m.text.slice(1)}`}:m;
 }
 // Em execução, pausada ou bloqueada: a cor segue o fim planejado; o ícone, o estado.
 const icon:MarkerIcon=s.status==='pausada'?'pause':s.status==='bloqueada'?'lock':'play';
 const state=s.status==='pausada'?'Pausada':s.status==='bloqueada'?'Bloqueada':'Em andamento';
 const since=time(s.openSince);
 const head=icon==='play'?state:since!=null?`${state} há ${span(now-since)}`:state;
 if(pe==null)return {tone:'yellow',icon,state,text:head,textTone:'run'};
 return now<=pe
  ?{tone:'yellow',icon,state,text:`${head} · faltam ${span(pe-now)} para atrasar`,textTone:'run'}
  :{tone:'red',icon,state,text:`${head} · atrasada há ${span(now-pe)}`,textTone:'late'};
}
