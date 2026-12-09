'use client';
// Manutenção · Indicadores: página de um equipamento (seção 7.4 do desenho). Usa os mesmos cartões, textos de leitura e
// regras de amostra pequena da frota (maintenance-kpis-parts.tsx); aqui ficam só o carregamento e a montagem da página.
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {AlertTriangle,ArrowLeft} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Skeleton} from '@/components/ui/skeleton';
import {load} from './kit';
import {MacroArt,Bars,type BarItem} from './kpi-visuals';
import {Count,Var,reading,utilSub,int,pct1,money,reais,hoursText,plural,dmy,macroName} from './maintenance-kpis-parts';
import {fmtHours} from '@/lib/maintenance-macro';
import {sumBlocks,kpisOf,smallSampleOf,variation} from '@/lib/maintenance-kpis-calc';
import {saoPauloDate} from '@/lib/sp-date';
import type {maintenanceKpisEquipment} from '@/lib/maintenance-kpis';

type EqPage=Awaited<ReturnType<typeof maintenanceKpisEquipment>>;
type Problem=EqPage['problems'][number];
type Maint=EqPage['maintenance'][number];

const STATUS:Record<EqPage['equipment']['status'],string>={operando:'Operando',corretiva:'Parado por corretiva',impedido:'Impedido',preventiva:'Em preventiva'};
const MONTHS=['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'];
const UNIT_TEXT={dia:'por dia',semana:'por semana',mes:'por mês'};
const dm=(d:string)=>`${d.slice(8,10)}/${d.slice(5,7)}`;
const dayOf=(iso:string)=>saoPauloDate(new Date(iso));
const amount=(n:number,unit:string)=>`${int(Math.round(n*10)/10)} ${unit==='dias'&&Math.abs(n)===1?'dia':unit}`;

/** Próxima preventiva: texto curto e quanto do caminho até o marco já foi andado (0 a 100; sem leitura: sem barra). */
function nextOf(n:NonNullable<EqPage['nextPreventive']>):{big:string,pct:number|null}{
 if(n.remaining==null)return {big:'sem leitura',pct:null};
 if(n.remaining>0)return {big:`em ${amount(n.remaining,n.unit)}`,pct:n.interval>0?Math.max(3,Math.min(100,(1-n.remaining/n.interval)*100)):null};
 if(n.remaining===0)return {big:n.unit==='dias'?'vence hoje':'no marco',pct:100};
 return {big:`vencida há ${amount(-n.remaining,n.unit)}`,pct:100};
}

/** Horas de operação (verde) e de parada (laranja) por intervalo, empilhadas. Operação sem leitura mostra "sem leitura", nunca 0 h. */
function HoursBars({hours,peak,label}:{hours:EqPage['hours'],peak:number,label:string}){
 const tot=hours.labels.map((_,i)=>(hours.op[i]??0)+hours.down[i]),max=Math.max(0,...tot);
 const summary=hours.labels.map((l,i)=>`${l}: ${hours.op[i]==null?'operação sem leitura':`${hoursText(hours.op[i] as number)} de operação`}, ${hoursText(hours.down[i])} paradas`).join('; ');
 return <div className={`kpi-bars${hours.labels.length>8?' is-many':''}`} role="img" aria-label={`${label}. ${summary}`} style={{['--h' as string]:'160px'}}>
  {hours.labels.map((l,i)=>{
   const op=hours.op[i],down=hours.down[i],hi=i===peak;
   return <div key={i} className={`kpi-bar${hi?' is-hi':''}`} style={{['--i' as string]:i}}>
    <span className="kpi-bar-top">{hi?`${fmtHours(down)} h parado`:op==null?'':fmtHours(op)}</span>
    <span className="kpi-bar-col is-stack">
     {op==null&&<span className="kpi-bar-none">sem leitura</span>}
     {max>0&&down>0&&<span className="kpi-seg-down" style={{height:`${Math.max(2,down/max*100)}%`}}/>}
     {max>0&&op!=null&&op>0&&<span className="kpi-seg-op" style={{height:`${Math.max(2,op/max*100)}%`}}/>}
    </span>
    <span className="kpi-bar-lab">{l}</span>
   </div>;
  })}
 </div>;
}

/** Atalho para a tela de leituras. Link comum de propósito: a tela lê o módulo da URL ao abrir, então precisa carregar a página. */
function ReadingsLink({children}:{children:string}){
 // eslint-disable-next-line @next/next/no-html-link-for-pages -- a área de trabalho escolhe a tela pela URL ao carregar
 return <a className="kpi-link" href="/?modulo=man-leituras">{children}</a>;
}

function ProblemRow({p,i}:{p:Problem,i:number}){
 const share=p.answered?p.nc/p.answered:0,corr=p.failures>0?`${plural(p.failures,'falha','falhas')} · ${hoursText(p.downH)} parada${p.downH===1?'':'s'}`:p.valueCents>0?'reparo sem parada':'sem corretiva';
 return <li className="kpi-pr" style={{['--i' as string]:i}}>
  <span className="kpi-pr-item"><b>{p.itemText}</b><small className={p.critical?'is-crit':''}>{p.critical?'Item crítico':'Item comum'}</small></span>
  <span className="kpi-pr-nc"><span className="kpi-rk-track" aria-hidden="true"><span className="kpi-rk-fill is-teal" style={{width:`${Math.max(3,Math.round(share*100))}%`,['--i' as string]:i}}/></span><small>{int(p.nc)} NC · {pct1(share*100)}</small></span>
  <span className="kpi-pr-corr">{corr}</span>
  <b className="kpi-pr-val">{p.valueCents>0?money(p.valueCents):'—'}</b>
 </li>;
}

function MaintRow({m}:{m:Maint}){
 const d=dayOf(m.at),corr=m.kind==='corretiva';
 // Preventiva sempre pára o equipamento (decisão do usuário): mostra as horas dela, sem "parou"/"sem parada".
 const kind=corr?(m.stopped?`Corretiva · ${hoursText(m.downH)} parada${m.downH===1?'':'s'}`:'Corretiva sem parada'):`Preventiva · ${hoursText(m.downH)} parada${m.downH===1?'':'s'}`;
 const out=corr&&m.startedBefore&&m.valueCents!=null;
 return <li className="kpi-mt">
  <span className="kpi-mt-day"><small>{MONTHS[Number(d.slice(5,7))-1]}</small><b>{d.slice(8,10)}</b></span>
  <span className="kpi-mt-what"><b>{m.title}</b><small className={corr?'':'is-prev'}>{kind}{m.status==='em_andamento'?' · em curso':''}</small>
   {m.startedBefore&&<small className="kpi-mt-before">começou antes do período{out?' · valor fora do total do período':''}</small>}</span>
  <span className={`kpi-mt-val${out?' is-out':''}`}>{m.valueCents?money(m.valueCents):'—'}</span>
 </li>;
}

export function EquipmentKpis({id,from,to,onBack}:{id:string,from:string,to:string,onBack:()=>void}){
 const [data,setData]=useState<EqPage|null>(null),[error,setError]=useState<{text:string,missing:boolean}|null>(null);
 const seq=useRef(0);
 const refresh=useCallback(async()=>{
  const n=++seq.current;setError(null);
  try{const d=await load<EqPage>(`maint/kpis/equipment?id=${encodeURIComponent(id)}&from=${from}&to=${to}`);if(n===seq.current)setData(d);}
  catch(e){if(n===seq.current){const text=(e as Error).message;setError({text,missing:/não encontrado/i.test(text)});}}
 },[id,from,to]);
 // eslint-disable-next-line react-hooks/set-state-in-effect -- Indicadores calculados no servidor.
 useEffect(()=>{setData(null);void refresh();},[refresh]);

 const v=useMemo(()=>{
  if(!data)return null;
  const curT=sumBlocks([data.cur]),prevT=sumBlocks([data.prev]),k=kpisOf(curT),kp=kpisOf(prevT),cmp=data.comparable;
  const small=smallSampleOf(curT,cmp?prevT:null),cents=data.monthly.cents;
  let peakM=-1;cents.forEach((c,i)=>{if(c>0&&(peakM<0||c>cents[peakM]))peakM=i;});
  let peakH=-1;data.hours.down.forEach((h,i)=>{if(h>0&&(peakH<0||h>data.hours.down[peakH]))peakH=i;});
  return {curT,k,kp,cmp,small,peakM,peakH,mtbf:reading(curT,small),opSum:data.hours.op.reduce<number>((a,x)=>a+(x??0),0),opNone:data.hours.op.every(x=>x==null),downSum:data.hours.down.reduce((a,x)=>a+x,0)};
 },[data]);

 const back=<div className="kpi-bar-row"><button type="button" className="kpi-btn" onClick={onBack}><ArrowLeft size={16} aria-hidden="true"/> Indicadores</button></div>;
 if(error)return <div className="kpi">{back}<div className="error-panel"><AlertTriangle/><h2>{error.missing?'Equipamento não encontrado ou inativo':'Página do equipamento indisponível'}</h2>
  {!error.missing&&<p>{error.text}</p>}{error.missing?<Button onClick={onBack}>Voltar aos indicadores</Button>:<Button onClick={()=>void refresh()}>Tentar novamente</Button>}</div></div>;
 if(!data||!v)return <div className="kpi" aria-busy="true">{back}<Skeleton className="h-28 rounded-xl"/><div className="kpi-eq-grid">{[0,1,2].map(i=><Skeleton key={i} className="h-72 rounded-xl"/>)}</div><div className="kpi-eq-5">{[0,1,2,3,4].map(i=><Skeleton key={i} className="h-32 rounded-xl"/>)}</div></div>;

 const {curT,k,kp,cmp,small,mtbf}=v,e=data.equipment,p=data.period,b=data.cur,runKey=`${e.id}|${p.from}|${p.to}`;
 const noDelta=!cmp||small,util=k.utilization,noOp=util!=null&&curT.validOpH===0,days=int(p.days);
 const avail=Math.max(0,curT.validJornadaH-curT.validDownH);
 const readDay=b.lastReadingAt?dayOf(b.lastReadingAt):null,untilReading=readDay&&readDay<p.to&&b.opH!=null&&!b.opInconsistent;
 const utilWhy=b.opInconsistent?'leitura inconsistente':b.opH==null?'sem horímetro no período':utilSub(curT,util);
 const next=data.nextPreventive?nextOf(data.nextPreventive):null;
 const total=curT.partsCents+curT.laborCents+curT.lostCents;
 const monthBars:BarItem[]=data.monthly.labels.map((label,i)=>({label,value:data.monthly.cents[i],highlight:i===v.peakM,top:money(data.monthly.cents[i],true)}));
 const hoursCaption=v.peakH>=0?`Mais parado: ${data.hours.unit==='semana'?'semana de ':''}${data.hours.labels[v.peakH]}, ${hoursText(data.hours.down[v.peakH])}.`:'Nenhuma parada no período.';

 return <div className="kpi" aria-busy="false">
  <nav className="kpi-crumb" aria-label="Navegação">
   <button type="button" className="kpi-btn" onClick={onBack}><ArrowLeft size={16} aria-hidden="true"/> Indicadores</button>
   <span>{macroName(e.macro)}</span><span aria-hidden="true">/</span><b>{e.tag}</b>
  </nav>

  <header className="kpi-eq-top">
   <div className="kpi-eq-id">
    <span className="kpi-eyebrow">{macroName(e.macro)} · {dmy(p.from)} a {dmy(p.to)} ({days} dias)</span>
    <div className="kpi-eq-title"><h2 className="kpi-h1">{e.tag}</h2><span className={`kpi-pill is-${e.status}`}>{STATUS[e.status]}</span></div>
    <p className="kpi-sub">{e.description||e.typeName}</p>
   </div>
   <div className="kpi-eq-bars">
    <div className="kpi-eq-bar">
     <span className="kpi-eq-bar-top"><span>Utilização</span><b>{util==null||noOp?'—':<Count v={util*100} k={runKey} fmt={x=>`${int(x)}%`}/>}</b></span>
     <span className="kpi-track" aria-hidden="true">{util!=null&&!noOp&&<span key={runKey} className="kpi-rk-fill is-teal" style={{width:`${Math.min(100,util*100)}%`}}/>}</span>
     <small>{util!=null&&!noOp?`${hoursText(curT.validOpH)} de operação · ${hoursText(avail)} disponíveis`:utilWhy}</small>
     {util!=null&&!noOp&&util>1&&<small>{utilWhy}</small>}
     {untilReading&&<small>operação até a leitura de {dm(readDay)}</small>}
     {b.opInconsistent&&<small>a operação passa das horas corridas do período · <ReadingsLink>conferir as leituras</ReadingsLink></small>}
    </div>
    <div className="kpi-eq-bar">
     <span className="kpi-eq-bar-top"><span>Próxima preventiva</span><b>{next?.big??'—'}</b></span>
     <span className="kpi-track" aria-hidden="true">{next?.pct!=null&&<span key={runKey} className="kpi-rk-fill is-orange" style={{width:`${next.pct}%`}}/>}</span>
     <small>{data.nextPreventive?`${data.nextPreventive.name} · ${data.nextPreventive.label}`:'nenhum critério de preventiva ativo'}</small>
    </div>
   </div>
  </header>

  <section className="kpi-eq-grid" aria-label="Resumo do equipamento">
   <article className="kpi-card is-dark kpi-eq-first" style={{['--i' as string]:0}}>
    <div className="kpi-art"><MacroArt macro={e.macro} size={200} ink="var(--on-abyss)" body="var(--abyss-3)" accent="var(--orange)"/></div>
    <dl className="kpi-facts">
     <div><dt>Tipo</dt><dd>{e.typeName||macroName(e.macro)}</dd></div>
     <div><dt>Valor/hora</dt><dd className="is-mono">{e.hourlyCents==null?'sem valor/hora':reais(e.hourlyCents)}</dd></div>
     <div><dt>Horímetro</dt><dd className="is-mono">{e.lastReading?`${hoursText(e.lastReading.value)}`:'sem horímetro'}</dd>{e.lastReading&&<small>em {dm(dayOf(e.lastReading.readAt))}</small>}</div>
     <div><dt>Checklists</dt><dd className="is-mono">{int(e.checklists)} no período</dd></div>
    </dl>
   </article>

   <article className="kpi-card" style={{['--i' as string]:1}}>
    <div className="kpi-head"><h3 className="kpi-title">Horas de operação e de parada</h3><span className="kpi-eyebrow">{UNIT_TEXT[data.hours.unit]}</span></div>
    <p className="kpi-big">{v.opNone?'sem leitura':hoursText(v.opSum)} <span>{v.opNone?'do horímetro no período':'de operação'} · {hoursText(v.downSum)} paradas</span></p>
    <HoursBars key={runKey} hours={data.hours} peak={v.peakH} label={`Horas de operação e de parada ${UNIT_TEXT[data.hours.unit]}`}/>
    <p className="kpi-legend"><span><i className="is-op"/>Operando</span><span><i className="is-down"/>Parado</span><span>{dm(p.from)} a {dm(p.to)}</span></p>
    <p className="kpi-sub">{hoursCaption}</p>
   </article>

   <article className="kpi-card" style={{['--i' as string]:2}}>
    <div className="kpi-head"><h3 className="kpi-title">Custo por mês</h3><span className="kpi-eyebrow">corretivas</span></div>
    <p className="kpi-big">{money(total)} <span>no período</span></p>
    <Bars key={runKey} items={monthBars} height={160} label="Valor das corretivas por mês"/>
    <p className="kpi-sub">{v.peakM>=0?<><b className="kpi-hi">Pico em {data.monthly.labels[v.peakM]}: {money(data.monthly.cents[v.peakM])}</b>.</>:'Nenhuma corretiva com valor no período.'}</p>
   </article>
  </section>

  <section className="kpi-eq-5" aria-label="Indicadores do equipamento">
   <article className="kpi-card kpi-mini" style={{['--i' as string]:3}}>
    <div className="kpi-head"><h3 className="kpi-title">Disponibilidade física</h3>{cmp&&<Var v={variation(k.availability,kp.availability,'up')}/>}</div>
    <div className="kpi-num">{k.availability==null?'—':<Count v={k.availability*100} k={runKey} fmt={pct1}/>}</div>
    <p className="kpi-sub">{k.availability==null?'sem horas de jornada no período':`${hoursText(curT.downCorrH+curT.downPrevH)} paradas em ${hoursText(curT.jornadaH)} de jornada`}</p>
   </article>
   <article className="kpi-card kpi-mini" style={{['--i' as string]:4}}>
    <div className="kpi-head"><h3 className="kpi-title">MTBF</h3>{!noDelta&&<Var v={variation(k.mtbf,kp.mtbf,'up')}/>}</div>
    {mtbf.kind==='ok'?<div className="kpi-num">{k.mtbf!=null&&<Count v={k.mtbf} k={runKey} fmt={x=>hoursText(x)}/>}</div>:<div className={`kpi-raw${mtbf.kind==='none'?' is-none':''}`}>{mtbf.big}</div>}
    <p className="kpi-sub">{mtbf.kind==='ok'?`de operação entre falhas · ${plural(curT.failures,'falha','falhas')}`:mtbf.why}</p>
    {mtbf.big==='leitura inconsistente'&&<ReadingsLink>Conferir as leituras</ReadingsLink>}
    <p className="kpi-note">Mais <b>{plural(curT.noStop,'reparo sem parada','reparos sem parada')}</b>, que não contam como falha.</p>
   </article>
   <article className="kpi-card kpi-mini" style={{['--i' as string]:5}}>
    <div className="kpi-head"><h3 className="kpi-title">MTTR</h3>{!noDelta&&<Var v={variation(k.mttr,kp.mttr,'down')}/>}</div>
    {small&&k.mttr!=null&&mtbf.kind==='raw'?<div className="kpi-raw">{mtbf.big}</div>:<div className="kpi-num">{k.mttr==null?'—':<Count v={k.mttr} k={runKey} fmt={x=>hoursText(x)}/>}</div>}
    <p className="kpi-sub">{k.mttr==null?'nenhuma parada concluída no período':small&&mtbf.kind==='raw'?'amostra pequena: sem média nem comparação':'parado na jornada, em média, por falha'}</p>
    {curT.openStops>0&&<p className="kpi-note">{curT.openStops===1?'1 parada aberta, fora da média':`${int(curT.openStops)} paradas abertas, fora da média`}</p>}
   </article>
   <article className="kpi-card kpi-mini" style={{['--i' as string]:6}}>
    <div className="kpi-head"><h3 className="kpi-title">Confiabilidade · 12 h</h3>{!noDelta&&<Var v={variation(k.reliability,kp.reliability,'up')}/>}</div>
    {mtbf.kind==='ok'&&k.reliability!=null?<div className="kpi-num"><Count v={k.reliability*100} k={runKey} fmt={pct1}/></div>:<div className={`kpi-raw${mtbf.kind==='none'?' is-none':''}`}>{mtbf.big}</div>}
    <p className="kpi-sub">{mtbf.kind==='ok'?'chance de operar 12 h seguidas sem falhar':mtbf.kind==='raw'?`chance de operar 12 h seguidas sem falhar: ${mtbf.why}`:mtbf.why}</p>
   </article>
   <article className="kpi-card kpi-mini" style={{['--i' as string]:7}}>
    <div className="kpi-head"><h3 className="kpi-title">Valor das corretivas</h3>{cmp&&<Var v={variation(k.valueCents,kp.valueCents,'down')}/>}</div>
    <div className="kpi-num"><Count v={k.valueCents} k={runKey} fmt={x=>reais(x)}/></div>
    <p className="kpi-sub">inclui {reais(curT.lostCents)} de lucro cessante</p>
    {curT.noCost>0&&<p className="kpi-note">{plural(curT.noCost,'corretiva','corretivas')} sem custo lançado</p>}
    {curT.noHourly>0&&<p className="kpi-note">sem valor/hora: lucro cessante em branco</p>}
   </article>
  </section>

  <section className="kpi-eq-grid is-bottom">
   <article className="kpi-card kpi-span2" style={{['--i' as string]:8}}>
    <div className="kpi-head"><h3 className="kpi-title">Principais problemas</h3><span className="kpi-eyebrow">em {plural(e.checklists,'checklist','checklists')}</span></div>
    {data.problems.length?<ul className="kpi-list" key={runKey}>{data.problems.slice(0,6).map((x,i)=><ProblemRow key={x.itemText} p={x} i={i}/>)}</ul>
     :<p className="kpi-sub">Nenhuma não conformidade nos checklists deste período.</p>}
   </article>
   <article className="kpi-card" style={{['--i' as string]:9}}>
    <div className="kpi-head"><h3 className="kpi-title">Manutenções no período</h3></div>
    {data.maintenance.length?<ul className="kpi-list">{[...data.maintenance].reverse().map(m=><MaintRow key={m.id} m={m}/>)}</ul>:<p className="kpi-sub">Nenhuma manutenção no período.</p>}
   </article>
  </section>
 </div>;
}
