'use client';
// Manutenção · Indicadores: visão da frota (seção 7.3 do desenho). O estado da tela (período, filtro, chave do ranking, lista
// completa, equipamento aberto) fica aqui e sobrevive à ida e volta da página do equipamento. Peças em maintenance-kpis-parts.tsx.
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {AlertTriangle,ArrowLeft,LayoutGrid,Settings2} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Skeleton} from '@/components/ui/skeleton';
import {load} from './kit';
import {MacroArt,Ring,Bars,useReducedMotion,type BarItem} from './kpi-visuals';
import {Count,Var,JornadaDialog,Ranking,AllTable,NcList,NowList,rowsOf,ncTop,int,pct1,money,reais,hoursText,plural,dmy,hh,macroName,type Data,type Rank,type Sort,type SortKey} from './maintenance-kpis-parts';
import {MACRO_TYPES,MACRO_LABEL,fmtHours,type MacroType} from '@/lib/maintenance-macro';
import {sumBlocks,kpisOf,smallSampleOf,variation,MAX_DAYS,type Totals} from '@/lib/maintenance-kpis-calc';
import {saoPauloDate} from '@/lib/sp-date';
import './kpis.css';

export type MacroFilter=MacroType|'todos'|'outros';
export type KpiState={days:7|30|90|180|null,from:string,to:string,macro:MacroFilter,rank:Rank,showAll:boolean,equipmentId:string|null};

const DAY=86400000,PRESETS:[7|30|90|180,string][]=[[7,'7 dias'],[30,'30 dias'],[90,'90 dias'],[180,'180 dias']];
const addDays=(d:string,n:number)=>new Date(Date.parse(`${d}T00:00:00Z`)+n*DAY).toISOString().slice(0,10);
const spanDays=(from:string,to:string)=>Math.round((Date.parse(`${to}T00:00:00Z`)-Date.parse(`${from}T00:00:00Z`))/DAY)+1;
const rangeOf=(days:number)=>{const to=saoPauloDate();return {from:addDays(to,-(days-1)),to};};
/** Problema de um intervalo de datas escolhido à mão ('' quando vale ou ainda está incompleto). */
function rangeIssue(from:string,to:string):string{
 if(!from||!to)return '';
 if(to<from)return 'O fim é antes do início.';
 if(from>saoPauloDate())return 'O início é depois de hoje.';
 const d=spanDays(from,to);
 return d>MAX_DAYS?`Escolha no máximo ${MAX_DAYS} dias (você pediu ${int(d)}).`:'';
}

/** Sem leitura confiável de MTBF: o motivo no lugar do número (sem falhas, sem horímetro, leitura inconsistente) ou o texto bruto da amostra pequena. */
function reading(t:Totals,small:boolean):{kind:'none'|'raw'|'ok',big:string,why:string}{
 if(t.failures===0)return {kind:'none',big:'sem falhas',why:t.validOpH>0?`mais de ${hoursText(t.validOpH)} de operação`:'nenhuma falha com parada no período'};
 if(t.validFailures===0)return t.noMeter>0?{kind:'none',big:'sem horímetro',why:'há falha, mas nenhuma leitura de horímetro no período'}:{kind:'none',big:'leitura inconsistente',why:'confira as leituras do horímetro'};
 if(small)return {kind:'raw',big:`${plural(t.validFailures,'falha','falhas')} em ${hoursText(t.validOpH)} de operação`,why:'amostra pequena: sem comparação'};
 return {kind:'ok',big:'',why:''};
}

/** Apresentação provisória da página do equipamento: a Tarefa 8 troca este componente pela página de verdade, com a mesma assinatura. */
export function EquipmentKpis({id,from,to,onBack}:{id:string,from:string,to:string,onBack:()=>void}){
 const [tag,setTag]=useState('');
 useEffect(()=>{let alive=true;load<{equipment:{tag:string}}>(`maint/kpis/equipment?id=${encodeURIComponent(id)}&from=${from}&to=${to}`).then(d=>{if(alive)setTag(d.equipment.tag)}).catch(()=>{});return()=>{alive=false}},[id,from,to]);
 return <div className="kpi"><div className="kpi-bar-row"><button type="button" className="kpi-btn" onClick={onBack}><ArrowLeft size={16} aria-hidden="true"/> Indicadores</button></div>
  <h2 className="kpi-h1">{tag||'Equipamento'}</h2></div>;
}

export default function MaintenanceKpis({refreshKey}:{refreshKey:number}){
 const [s,setS]=useState<KpiState>(()=>({days:30,...rangeOf(30),macro:'todos',rank:'valor',showAll:false,equipmentId:null}));
 const [draft,setDraft]=useState({from:s.from,to:s.to}),[sort,setSort]=useState<Sort>({key:'cents',dir:'desc'});
 const [data,setData]=useState<Data|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[jornadaOpen,setJornadaOpen]=useState(false);
 const seq=useRef(0),tableRef=useRef<HTMLElement>(null),reduced=useReducedMotion();
 const patch=(p:Partial<KpiState>)=>setS(x=>({...x,...p}));

 const refresh=useCallback(async()=>{
  const n=++seq.current;setBusy(true);
  try{const d=await load<Data>(`maint/kpis?from=${s.from}&to=${s.to}`);if(n===seq.current){setData(d);setError('');}}
  catch(e){if(n===seq.current)setError((e as Error).message);}
  finally{if(n===seq.current)setBusy(false);}
 },[s.from,s.to]);
 // eslint-disable-next-line react-hooks/set-state-in-effect -- Indicadores calculados no servidor.
 useEffect(()=>{void refresh();},[refresh,refreshKey]);
 // Lista completa aberta pelo botão: leva a tela até ela.
 const toggleAll=()=>{const next=!s.showAll;patch({showAll:next});if(next)setTimeout(()=>tableRef.current?.scrollIntoView({block:'start',behavior:reduced?'auto':'smooth'}),60);};

 const v=useMemo(()=>{
  if(!data)return null;
  const present=MACRO_TYPES.filter(m=>data.equipment.some(e=>e.macro===m)),hasOther=data.equipment.some(e=>e.macro==null);
  const list=data.equipment.filter(e=>s.macro==='todos'||(s.macro==='outros'?e.macro==null:e.macro===s.macro));
  const ids=new Set(list.map(e=>e.id)),curT=sumBlocks(list.map(e=>e.cur)),prevT=sumBlocks(list.map(e=>e.prev));
  const k=kpisOf(curT),kp=kpisOf(prevT),cmp=data.comparable;
  const small=smallSampleOf(curT,cmp?prevT:null);
  const rows=rowsOf(list,data.now.filter(n=>ids.has(n.equipmentId)));
  const cents=data.buckets.starts.map(()=>0),by=data.buckets.starts.map(()=>new Map<string,number>());
  for(const b of data.valueByBucket){if(!ids.has(b.equipmentId))continue;b.cents.forEach((c,i)=>{cents[i]+=c;if(c>0)by[i].set(b.equipmentId,c);});}
  let peak=-1;cents.forEach((c,i)=>{if(c>0&&(peak<0||c>cents[peak]))peak=i;});
  const tagOf=new Map(data.equipment.map(e=>[e.id,e.tag]));
  let heavy='';if(peak>=0)for(const [id,c] of by[peak])if(!heavy||c>(by[peak].get(heavy)??0))heavy=id;
  const topValue=[...rows].sort((a,b)=>b.cents-a.cents)[0];
  return {present,hasOther,list,ids,curT,prevT,k,kp,cmp,small,rows,cents,peak,heavyTag:heavy?tagOf.get(heavy)??'':'',tagOf,nc:ncTop(data.ncs,tagOf),
   now:data.now.filter(n=>ids.has(n.equipmentId)),art:topValue&&topValue.cents>0?topValue.macro:s.macro!=='todos'&&s.macro!=='outros'?s.macro:null};
 },[data,s.macro]);

 const open=(id:string)=>patch({equipmentId:id});
 if(s.equipmentId)return <EquipmentKpis id={s.equipmentId} from={s.from} to={s.to} onBack={()=>patch({equipmentId:null})}/>;
 if(error&&!data)return <div className="error-panel"><AlertTriangle/><h2>Indicadores indisponíveis</h2><p>{error}</p><Button onClick={()=>void refresh()}>Tentar novamente</Button></div>;
 if(!data||!v)return <div className="kpi" aria-busy="true"><Skeleton className="h-24 rounded-xl"/><div className="kpi-grid">{[0,1,2,3].map(i=><Skeleton key={i} className="h-72 rounded-xl"/>)}</div></div>;

 const {k,kp,curT,cmp,small}=v,p=data.period,runKey=`${s.macro}|${p.from}|${p.to}`,at=Date.parse(data.generatedAt);
 const noDelta=!cmp||small;
 const mtbf=reading(curT,small);
 const util=k.utilization,noOp=util!=null&&curT.validOpH===0,issue=s.days==null?rangeIssue(draft.from,draft.to):'';
 const total=curT.partsCents+curT.laborCents+curT.lostCents,seg=(c:number)=>total>0?c/total*100:0;
 const bars:BarItem[]=data.buckets.labels.map((label,i)=>({label,value:v.cents[i],highlight:i===v.peak,top:money(v.cents[i],true)}));
 const unitText={dia:'por dia',semana:'por semana',mes:'por mês'}[data.buckets.unit];
 const peakWhere=data.buckets.unit==='semana'?`na semana de ${data.buckets.labels[v.peak]}`:`em ${data.buckets.labels[v.peak]}`;
 const chips:{id:MacroFilter,label:string,n:number}[]=[{id:'todos',label:'Todos',n:data.equipment.length},...v.present.map(m=>({id:m as MacroFilter,label:MACRO_LABEL[m],n:data.equipment.filter(e=>e.macro===m).length})),
  ...(v.hasOther?[{id:'outros' as MacroFilter,label:'Outros',n:data.equipment.filter(e=>e.macro==null).length}]:[])];

 return <div className="kpi" aria-busy={busy}>
  <header className="kpi-top">
   <div className="kpi-top-text">
    <h2 className="kpi-h1">Como anda a frota</h2>
    <p className="kpi-sub">{dmy(p.from)} a {dmy(p.to)} · {cmp?`comparado aos ${int(p.days)} dias anteriores`:'sem dado para comparar'} · jornada das {hh(data.jornada.start)} às {hh(data.jornada.end)}
     {data.canEdit&&<> <button type="button" className="kpi-link" onClick={()=>setJornadaOpen(true)}><Settings2 size={14} aria-hidden="true"/> Jornada</button></>}</p>
   </div>
   <div className="kpi-chips kpi-periods" role="group" aria-label="Período">
    {PRESETS.map(([d,t])=><button key={d} type="button" className="kpi-chip" aria-pressed={s.days===d} onClick={()=>{patch({days:d,...rangeOf(d)});setDraft(rangeOf(d));}}>{t}</button>)}
    <button type="button" className="kpi-chip" aria-pressed={s.days==null} onClick={()=>{patch({days:null});setDraft({from:s.from,to:s.to});}}>Escolher datas</button>
   </div>
  </header>
  {s.days==null&&<div className="kpi-dates">
   <label>De<Input type="date" value={draft.from} max={saoPauloDate()} onChange={e=>{const d={...draft,from:e.target.value};setDraft(d);if(d.from&&d.to&&!rangeIssue(d.from,d.to))patch({from:d.from,to:d.to});}}/></label>
   <label>Até<Input type="date" value={draft.to} max={saoPauloDate()} onChange={e=>{const d={...draft,to:e.target.value};setDraft(d);if(d.from&&d.to&&!rangeIssue(d.from,d.to))patch({from:d.from,to:d.to});}}/></label>
   {issue&&<p className="kpi-warn" role="alert"><AlertTriangle size={14} aria-hidden="true"/> {issue}</p>}
  </div>}
  {error&&<p className="kpi-warn" role="alert"><AlertTriangle size={14} aria-hidden="true"/> {error} <button type="button" className="kpi-link" onClick={()=>void refresh()}>Tentar novamente</button></p>}

  <nav className="kpi-chips kpi-macros" aria-label="Filtrar por tipo macro">
   {chips.map(c=><button key={c.id} type="button" className="kpi-chip has-art" aria-pressed={s.macro===c.id} onClick={()=>patch({macro:c.id})}>
    {c.id==='todos'?<LayoutGrid size={18} aria-hidden="true"/>:<MacroArt macro={c.id==='outros'?null:c.id} size={30} ink="currentColor" body="none" accent="none"/>}
    <span>{c.label}</span><small>{int(c.n)}</small></button>)}
  </nav>

  <section className="kpi-grid" aria-label="Indicadores principais">
   <article className="kpi-card is-dark" style={{['--i' as string]:0}}>
    <div className="kpi-head"><h3 className="kpi-title">Valor das corretivas</h3><span className="kpi-eyebrow">{s.macro==='todos'?'Frota toda':macroName(s.macro==='outros'?null:s.macro)}</span></div>
    <div className="kpi-art"><MacroArt macro={v.art} size={168} ink="var(--on-abyss)" body="var(--abyss-3)" accent="var(--orange)"/></div>
    <div className="kpi-num"><Count v={k.valueCents} k={runKey} fmt={x=>reais(x)}/></div>
    <p className="kpi-sub">{cmp?<><Var v={variation(k.valueCents,kp.valueCents,'down')}/> {variation(k.valueCents,kp.valueCents,'down')?'em relação aos':'sem base nos'} {int(p.days)} dias anteriores</>:'sem dado para comparar'}</p>
    <div className="kpi-split" aria-hidden="true"><span style={{width:`${seg(curT.partsCents)}%`,background:'var(--signal)'}}/><span style={{width:`${seg(curT.laborCents)}%`,background:'var(--orange)'}}/><span style={{width:`${seg(curT.lostCents)}%`,background:'var(--live)'}}/></div>
    <dl className="kpi-dl">
     <dt><i style={{background:'var(--signal)'}}/>Peças</dt><dd>{reais(curT.partsCents)}</dd>
     <dt><i style={{background:'var(--orange)'}}/>Mão de obra</dt><dd>{reais(curT.laborCents)}</dd>
     <dt><i style={{background:'var(--live)'}}/>Lucro cessante</dt><dd>{reais(curT.lostCents)}</dd>
    </dl>
    {curT.noCost>0&&<p className="kpi-note">{plural(curT.noCost,'corretiva','corretivas')} sem custo lançado</p>}
    {curT.noHourly>0&&<p className="kpi-note">{plural(curT.noHourly,'equipamento','equipamentos')} sem valor/hora: lucro cessante em branco</p>}
   </article>

   <article className="kpi-card" style={{['--i' as string]:1}}>
    <div className="kpi-head"><h3 className="kpi-title">Disponibilidade física</h3>{cmp&&<Var v={variation(k.availability,kp.availability,'up')}/>}</div>
    <div className="kpi-center"><Ring key={runKey} value={k.availability==null?null:k.availability*100} size={168} label="Disponibilidade física"/></div>
    <p className="kpi-sub">{k.availability==null?'sem horas de jornada no período':'da jornada, sem parada'}</p>
    <dl className="kpi-dl">
     <dt>Horas de jornada</dt><dd>{hoursText(curT.jornadaH)}</dd>
     <dt>Paradas por corretiva</dt><dd>{hoursText(curT.downCorrH)}</dd>
     <dt>Paradas por preventiva</dt><dd>{hoursText(curT.downPrevH)}</dd>
    </dl>
   </article>

   <article className="kpi-card" style={{['--i' as string]:2}}>
    <div className="kpi-head"><h3 className="kpi-title">MTBF</h3>{!noDelta&&<Var v={variation(k.mtbf,kp.mtbf,'up')}/>}</div>
    {mtbf.kind==='ok'?<div className="kpi-num">{k.mtbf!=null&&<Count v={k.mtbf} k={runKey} fmt={x=>hoursText(x)}/>}</div>:<div className={`kpi-raw${mtbf.kind==='none'?' is-none':''}`}>{mtbf.big}</div>}
    <p className="kpi-sub">{mtbf.kind==='ok'?`de operação entre uma falha e outra · ${plural(curT.failures,'falha','falhas')}`:mtbf.why}</p>
    <hr className="kpi-hr"/>
    <div className="kpi-head"><h3 className="kpi-title">MTTR</h3>{!noDelta&&<Var v={variation(k.mttr,kp.mttr,'down')}/>}</div>
    {small&&k.mttr!=null&&mtbf.kind==='raw'?<div className="kpi-raw">{mtbf.big}</div>:<div className="kpi-num">{k.mttr==null?'—':<Count v={k.mttr} k={runKey} fmt={x=>hoursText(x)}/>}</div>}
    <p className="kpi-sub">{k.mttr==null?'nenhuma parada concluída no período':small&&mtbf.kind==='raw'?'amostra pequena: sem média nem comparação':'parado na jornada, em média, por falha'}</p>
    {curT.openStops>0&&<p className="kpi-note">{curT.openStops===1?'1 parada aberta, fora da média':`${int(curT.openStops)} paradas abertas, fora da média`}</p>}
    <p className="kpi-note">Mais <b>{plural(curT.noStop,'reparo sem parada','reparos sem parada')}</b>, que não contam como falha.</p>
   </article>

   <article className="kpi-card" style={{['--i' as string]:3}}>
    <div className="kpi-head"><h3 className="kpi-title">Confiabilidade · 12 h</h3>{!noDelta&&<Var v={variation(k.reliability,kp.reliability,'up')}/>}</div>
    {mtbf.kind==='ok'&&k.reliability!=null?<div className="kpi-num"><Count v={k.reliability*100} k={runKey} fmt={pct1}/></div>:<div className={`kpi-raw${mtbf.kind==='none'?' is-none':''}`}>{mtbf.big}</div>}
    <p className="kpi-sub">{mtbf.kind==='ok'?'chance de operar 12 h seguidas sem falhar':mtbf.kind==='raw'?`chance de operar 12 h seguidas sem falhar: ${mtbf.why}`:mtbf.why}</p>
    <hr className="kpi-hr"/>
    <div className="kpi-head"><h3 className="kpi-title">Utilização</h3><span className="kpi-eyebrow">{hoursText(curT.validOpH)} de operação</span></div>
    <div className="kpi-num">{util==null||noOp?'—':<Count v={util*100} k={runKey} fmt={x=>`${int(x)}%`}/>}</div>
    {util!=null&&!noOp&&<span className="kpi-track" aria-hidden="true"><span key={runKey} className="kpi-rk-fill is-orange" style={{width:`${Math.min(100,util*100)}%`}}/></span>}
    <p className="kpi-sub">{util==null?(curT.validJornadaH>0?'parado o período todo':'sem horímetro no período'):noOp?'sem operação no período':util>1?'operou fora da jornada: acima de 100% das horas em que estava disponível':'das horas em que estava disponível na jornada'}</p>
    {curT.inconsistent>0&&<p className="kpi-note">{plural(curT.inconsistent,'equipamento','equipamentos')} com leitura inconsistente, fora destas somas</p>}
   </article>

   <article className="kpi-card kpi-span2" style={{['--i' as string]:4}}>
    <Ranking rows={v.rows} rank={s.rank} onRank={r=>patch({rank:r})} replay={runKey} total={v.rows.length} showAll={s.showAll} onToggleAll={toggleAll} onOpen={open}/>
   </article>

   <article className="kpi-card kpi-span2" style={{['--i' as string]:5}}>
    <div className="kpi-head"><h3 className="kpi-title">Valor das corretivas ao longo do período</h3><span className="kpi-eyebrow">{unitText}</span></div>
    <Bars key={runKey} items={bars} height={160} label={`Valor das corretivas ${unitText}`}/>
    <p className="kpi-sub">{v.peak>=0?<><b className="kpi-hi">Pico {peakWhere}: {money(v.cents[v.peak])}</b>{v.heavyTag&&`, puxado por ${v.heavyTag}`}.</>:'Nenhuma corretiva com valor no período.'}</p>
   </article>

   {s.showAll&&<article className="kpi-card kpi-span4" ref={tableRef} style={{['--i' as string]:0}}>
    <div className="kpi-head"><h3 className="kpi-title">Todos os equipamentos ({int(v.rows.length)})</h3><span className="kpi-eyebrow">{s.macro==='todos'?'frota toda':macroName(s.macro==='outros'?null:s.macro)}</span></div>
    <AllTable rows={v.rows} sort={sort} onSort={(key:SortKey)=>setSort(x=>({key,dir:x.key===key?(x.dir==='asc'?'desc':'asc'):key==='tag'||key==='status'?'asc':'desc'}))} onOpen={open}/>
   </article>}

   <article className="kpi-card kpi-span2" style={{['--i' as string]:6}}>
    <div className="kpi-head"><h3 className="kpi-title">Principais não conformidades</h3><span className="kpi-eyebrow">no período</span></div>
    <NcList items={v.nc} replay={runKey}/>
   </article>

   <article className="kpi-card" style={{['--i' as string]:7}}>
    <div className="kpi-head"><h3 className="kpi-title">Situação agora <span className="kpi-sub-inline">(não segue o período)</span></h3></div>
    <NowList items={v.now} at={at} onOpen={open}/>
   </article>

   <article className="kpi-card" style={{['--i' as string]:8}}>
    <div className="kpi-head"><h3 className="kpi-title">Corretivas no período</h3></div>
    <dl className="kpi-dl is-big">
     <dt>Com parada (falhas)</dt><dd>{int(curT.failures)}</dd>
     <dt>Sem parada</dt><dd>{int(curT.noStop)}</dd>
     <dt>Em curso agora</dt><dd>{int(curT.inCourse)}</dd>
     {curT.failures+curT.noStop>0&&<><dt>Valor médio por corretiva</dt><dd>{money(total/(curT.failures+curT.noStop))}</dd></>}
     <dt>Horas paradas por falha</dt><dd>{k.mttr==null?'—':`${fmtHours(k.mttr)} h`}</dd>
    </dl>
    {curT.noCost>0&&<p className="kpi-note">{plural(curT.noCost,'corretiva','corretivas')} sem custo lançado</p>}
    {curT.openStops>0&&<p className="kpi-note">{curT.openStops===1?'1 parada aberta, fora da média':`${int(curT.openStops)} paradas abertas, fora da média`}</p>}
   </article>
  </section>
  {jornadaOpen&&<JornadaDialog jornada={data.jornada} updatedAt={data.jornadaUpdatedAt} onClose={()=>setJornadaOpen(false)} onSaved={refresh}/>}
 </div>;
}
