'use client';
// Manutenção · Indicadores da frota: peças da tela (formatos, variação, ranking, tabela completa, não conformidades,
// situação agora e diálogo da jornada). O estado e os cartões principais ficam em maintenance-kpis.tsx.
import {useState,type FormEvent} from 'react';
import {AlertTriangle,LoaderCircle,Clock} from 'lucide-react';
import {toast} from 'sonner';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Field,post} from './kit';
import {useCountUp} from './kpi-visuals';
import {MACRO_LABEL,fmtHours,type MacroType} from '@/lib/maintenance-macro';
import {variation,type Totals} from '@/lib/maintenance-kpis-calc';
import type {maintenanceKpis} from '@/lib/maintenance-kpis';

export type Data=Awaited<ReturnType<typeof maintenanceKpis>>;
export type EqData=Data['equipment'][number];
export type NowItem=Data['now'][number];
export type Rank='valor'|'horas'|'falhas';

/* ───────────── formatos ───────────── */

const NF=new Intl.NumberFormat('pt-BR',{maximumFractionDigits:0}),NF1=new Intl.NumberFormat('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1}),NF2=new Intl.NumberFormat('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
export const int=(v:number)=>NF.format(v);
export const pct1=(v:number)=>`${NF1.format(v)}%`;
/** Reais inteiros: "R$ 12.345". */
export const reais=(cents:number)=>`R$ ${NF.format(Math.round(cents/100))}`;
/** Reais curtos para listas e barras: "R$ 850", "R$ 12,5 mil", "R$ 1,23 mi". `bare` tira o "R$ ". */
export function money(cents:number,bare=false):string{
 const v=cents/100,p=bare?'':'R$ ';
 if(v>=1e6)return `${p}${NF2.format(v/1e6)} mi`;
 if(v>=1e4)return `${p}${NF1.format(v/1e3)} mil`;
 return `${p}${NF.format(Math.round(v))}`;
}
export const hoursText=(h:number)=>`${fmtHours(h)} h`;
export const plural=(n:number,one:string,many:string)=>`${int(n)} ${n===1?one:many}`;
export const dmy=(d:string)=>`${d.slice(8,10)}/${d.slice(5,7)}/${d.slice(0,4)}`;
/** '08:00' → '08h'; '08:30' → '08h30'. */
export const hh=(t:string)=>t.endsWith(':00')?`${t.slice(0,2)}h`:`${t.slice(0,2)}h${t.slice(3)}`;
export const macroName=(m:MacroType|null)=>m?MACRO_LABEL[m]:'Outros';

/** Conta de 0 ao alvo; `k` reinicia a contagem (período e filtro), os cartões não remontam. */
export function Count({v,k,fmt}:{v:number,k:string,fmt:(x:number)=>string}){return <>{fmt(useCountUp(v,k))}</>;}

/** Variação contra o período anterior: seta, sinal, % e a palavra (nunca só cor). "igual" fica sem cor e sem seta. */
export function Var({v}:{v:ReturnType<typeof variation>}){
 if(!v)return null;
 if(v.word==='igual')return <span className="kpi-var">igual</span>;
 return <span className={`kpi-var ${v.word==='melhor'?'is-good':'is-bad'}`}><span aria-hidden="true">{v.pct>0?'▲':'▼'} </span>{v.pct>0?'+':'−'}{int(Math.abs(v.pct))}% {v.word}</span>;
}

/* ───────────── linhas por equipamento ───────────── */

export type Row={id:string,tag:string,macro:MacroType|null,typeName:string,cents:number,downH:number,failures:number,avail:number|null,status:'corretiva'|'impedimento'|'preventiva'|'operando'};
const STATUS_TEXT:Record<Row['status'],string>={corretiva:'Parado por corretiva',impedimento:'Impedido',preventiva:'Em preventiva',operando:'Operando'};
const STATUS_ORDER:Record<Row['status'],number>={corretiva:0,impedimento:1,preventiva:2,operando:3};

export function rowsOf(list:EqData[],now:NowItem[]):Row[]{
 const st=new Map<string,Row['status']>();
 for(const n of now){const old=st.get(n.equipmentId);if(!old||STATUS_ORDER[n.kind]<STATUS_ORDER[old])st.set(n.equipmentId,n.kind);}
 return list.map(e=>{const c=e.cur;return {id:e.id,tag:e.tag,macro:e.macro,typeName:e.typeName,cents:c.partsCents+c.laborCents+c.lostCents,downH:c.downCorrH,failures:c.failures,
  avail:c.jornadaH>0?(c.jornadaH-c.downCorrH-c.downPrevH)/c.jornadaH:null,status:st.get(e.id)??'operando'};});
}

/* ───────────── principais ofensores ───────────── */

const RANKS:[Rank,string][]=[['valor','R$'],['horas','Horas paradas'],['falhas','Falhas']];
const keyOf=(r:Row,k:Rank)=>k==='valor'?r.cents:k==='horas'?r.downH:r.failures;
const mainText=(r:Row,k:Rank)=>k==='valor'?money(r.cents):k==='horas'?hoursText(r.downH):plural(r.failures,'falha','falhas');
const otherText=(r:Row,k:Rank)=>(k==='valor'?[hoursText(r.downH),plural(r.failures,'falha','falhas')]:k==='horas'?[money(r.cents),plural(r.failures,'falha','falhas')]:[money(r.cents),hoursText(r.downH)]).join(' · ');

export function Ranking({rows,rank,onRank,replay,total,showAll,onToggleAll,onOpen}:{rows:Row[],rank:Rank,onRank:(r:Rank)=>void,replay:string,total:number,showAll:boolean,onToggleAll:()=>void,onOpen:(id:string)=>void}){
 const top=rows.filter(r=>keyOf(r,rank)>0).sort((a,b)=>keyOf(b,rank)-keyOf(a,rank)||b.cents-a.cents||a.tag.localeCompare(b.tag,'pt-BR')).slice(0,8);
 const max=top.length?keyOf(top[0],rank):1;
 return <>
  <div className="kpi-head">
   <h3 className="kpi-title">Principais ofensores</h3>
   <div className="kpi-seg" role="group" aria-label="Ordenar ofensores por">
    {RANKS.map(([k,t])=><button key={k} type="button" aria-pressed={rank===k} onClick={()=>onRank(k)}>{t}</button>)}
   </div>
  </div>
  {/* A chave reinicia as barras ao trocar período, filtro ou chave; o cartão em volta continua o mesmo. */}
  <div className="kpi-rks" key={`${replay}|${rank}`}>
   {top.map((r,n)=><button key={r.id} type="button" className={`kpi-rk${n===0?' is-first':''}`} style={{['--i' as string]:n}} onClick={()=>onOpen(r.id)}>
    <span className="kpi-rk-who"><b>{r.tag}</b><small>{macroName(r.macro)}</small></span>
    <span className="kpi-rk-track" aria-hidden="true"><span className="kpi-rk-fill" style={{width:`${Math.max(3,Math.round(keyOf(r,rank)/max*100))}%`}}/></span>
    <span className="kpi-rk-val"><b>{mainText(r,rank)}</b><small>{otherText(r,rank)}</small></span>
   </button>)}
   {!top.length&&<p className="kpi-sub">Nenhum equipamento com {rank==='valor'?'valor':rank==='horas'?'horas paradas':'falhas'} neste período e filtro.</p>}
  </div>
  <div className="kpi-foot">
   <p className="kpi-sub">Toque num equipamento para abrir a página dele.</p>
   {total>0&&<button type="button" className="kpi-btn" aria-expanded={showAll} onClick={onToggleAll}>{showAll?'Ocultar lista completa':`Ver todos (${total})`}</button>}
  </div>
 </>;
}

/* ───────────── lista completa ───────────── */

export type SortKey='tag'|'avail'|'failures'|'downH'|'cents'|'status';
export type Sort={key:SortKey,dir:'asc'|'desc'};
const COLS:[SortKey,string][]=[['tag','Equipamento'],['avail','Disponibilidade'],['failures','Falhas'],['downH','Horas paradas'],['cents','Valor'],['status','Situação']];

function sorted(rows:Row[],s:Sort):Row[]{
 const m=s.dir==='asc'?1:-1,num=(r:Row)=>s.key==='status'?STATUS_ORDER[r.status]:s.key==='tag'?0:(r[s.key] as number|null);
 return [...rows].sort((a,b)=>{
  if(s.key==='tag')return m*a.tag.localeCompare(b.tag,'pt-BR');
  const x=num(a),y=num(b);
  if(x==null||y==null)return x==null&&y==null?a.tag.localeCompare(b.tag,'pt-BR'):x==null?1:-1;// sem leitura sempre no fim
  return m*(x-y)||a.tag.localeCompare(b.tag,'pt-BR');
 });
}

export function AllTable({rows,sort,onSort,onOpen}:{rows:Row[],sort:Sort,onSort:(k:SortKey)=>void,onOpen:(id:string)=>void}){
 return <div className="kpi-tbl" role="table" aria-label="Todos os equipamentos do filtro">
  <div className="kpi-tbl-head" role="row">{COLS.map(([k,t])=><span key={k} role="columnheader" aria-sort={sort.key===k?(sort.dir==='asc'?'ascending':'descending'):'none'}>
   <button type="button" onClick={()=>onSort(k)}>{t}<span aria-hidden="true">{sort.key===k?(sort.dir==='asc'?' ▲':' ▼'):''}</span></button></span>)}</div>
  {sorted(rows,sort).map(r=><div key={r.id} className="kpi-tr" role="row">
   <span className="kpi-tr-who" role="cell"><button type="button" onClick={()=>onOpen(r.id)}>{r.tag}</button><small>{macroName(r.macro)}</small></span>
   <span className="kpi-tr-nums">
    <span role="cell" data-l="Disponibilidade">{r.avail==null?'—':pct1(r.avail*100)}</span>
    <span role="cell" data-l="Falhas">{int(r.failures)}</span>
    <span role="cell" data-l="Horas paradas">{hoursText(r.downH)}</span>
    <span role="cell" data-l="Valor">{money(r.cents)}</span>
   </span>
   <span role="cell" className={`kpi-tr-st is-${r.status}`}>{STATUS_TEXT[r.status]}</span>
  </div>)}
 </div>;
}

/* ───────────── não conformidades ───────────── */

export type NcView={key:string,text:string,critical:boolean,nc:number,answered:number,correctives:number,valueCents:number,tags:string[]};
/** Soma as linhas (equipamento × item) do filtro por item e devolve os 6 com mais não conformidades. */
export function ncTop(ncs:Data['ncs'],tagOf:Map<string,string>):NcView[]{
 const by=new Map<string,NcView>();
 for(const n of ncs){
  const tag=tagOf.get(n.equipmentId);if(!tag||n.nc<=0)continue;
  let v=by.get(n.itemKey);
  if(!v){v={key:n.itemKey,text:n.itemText,critical:false,nc:0,answered:0,correctives:0,valueCents:0,tags:[]};by.set(n.itemKey,v);}
  v.nc+=n.nc;v.answered+=n.answered;v.correctives+=n.correctives;v.valueCents+=n.valueCents;v.critical=v.critical||n.critical;
  if(!v.tags.includes(tag))v.tags.push(tag);
 }
 return [...by.values()].sort((a,b)=>b.nc-a.nc||b.valueCents-a.valueCents||a.text.localeCompare(b.text,'pt-BR')).slice(0,6);
}

export function NcList({items,replay}:{items:NcView[],replay:string}){
 if(!items.length)return <p className="kpi-sub">Nenhuma não conformidade nos checklists deste período e filtro.</p>;
 const max=Math.max(1,...items.map(n=>n.answered?n.nc/n.answered:0));
 return <div className="kpi-tbl kpi-nc" role="table" aria-label="Principais não conformidades" key={replay}>
  <div className="kpi-tbl-head" role="row"><span role="columnheader">Item do checklist</span><span role="columnheader">NC</span><span role="columnheader">% dos checklists</span><span role="columnheader">Corretivas</span><span role="columnheader">Valor</span></div>
  {items.map((n,i)=>{const p=n.answered?n.nc/n.answered:0;return <div key={n.key} className="kpi-tr" role="row">
   <span className="kpi-tr-who" role="cell"><b>{n.text}{n.critical&&<em className="kpi-crit">crítico</em>}</b><small>{n.tags.length===1?n.tags[0]:`${n.tags.length} equipamentos`}</small></span>
   <span className="kpi-tr-nc" role="cell"><b>{int(n.nc)}</b></span>
   <span className="kpi-tr-pct" role="cell" data-l="dos checklists"><span className="kpi-rk-track" aria-hidden="true"><span className="kpi-rk-fill is-teal" style={{width:`${Math.max(3,Math.round(p/max*100))}%`,['--i' as string]:i}}/></span><small>{pct1(p*100)}</small></span>
   <span role="cell" data-l="corretivas" className="kpi-tr-n">{int(n.correctives)}</span>
   <span role="cell" data-l="valor" className="kpi-tr-n"><b>{n.valueCents>0?money(n.valueCents):'—'}</b></span>
  </div>;})}
 </div>;
}

/* ───────────── situação agora ───────────── */

function since(iso:string,at:number):string{
 const m=Math.max(0,Math.round((at-Date.parse(iso))/60000));
 return m<60?`há ${m} min`:m<48*60?`há ${Math.round(m/60)} h`:`há ${Math.floor(m/1440)} dias`;
}
const NOW_TEXT:Record<NowItem['kind'],string>={corretiva:'Corretiva em curso',impedimento:'Impedido',preventiva:'Preventiva em andamento'};

export function NowList({items,at,onOpen}:{items:NowItem[],at:number,onOpen:(id:string)=>void}){
 if(!items.length)return <p className="kpi-sub">Nenhum equipamento parado, impedido ou em preventiva agora.</p>;
 return <div className="kpi-now">{items.map((n,i)=><button key={`${n.equipmentId}${n.kind}${i}`} type="button" className="kpi-now-row" onClick={()=>onOpen(n.equipmentId)}>
  <span className="kpi-now-top"><b>{n.tag}</b><small className={n.kind==='preventiva'?'':'is-bad'}>{since(n.since,at)}</small></span>
  <span className="kpi-sub">{NOW_TEXT[n.kind]}: {n.text}</span>
  {n.kind==='preventiva'&&n.staleDays!=null&&n.staleDays>3&&<span className="kpi-warn"><AlertTriangle size={13} aria-hidden="true"/> preventiva aberta há {n.staleDays} dias: confira se já terminou</span>}
 </button>)}</div>;
}

/* ───────────── jornada ───────────── */

export function JornadaDialog({jornada,updatedAt,onClose,onSaved}:{jornada:{start:string,end:string},updatedAt:string|null,onClose:()=>void,onSaved:()=>Promise<void>}){
 const [start,setStart]=useState(jornada.start),[end,setEnd]=useState(jornada.end),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const issue=!start||!end?'Informe o início e o fim da jornada.':end<=start?'O fim da jornada deve ser depois do início.':'';
 async function save(e:FormEvent){
  e.preventDefault();if(busy||issue)return;setBusy(true);setError('');
  try{await post('maint/jornada',{start,end,updatedAt});toast.success('Jornada da frota atualizada.');await onSaved();onClose();}
  catch(err){const m=(err as Error).message;setError(m);if(/outra pessoa/.test(m))void onSaved();}
  finally{setBusy(false);}
 }
 return <Dialog open onOpenChange={v=>{if(!v&&!busy)onClose();}}><DialogContent className="n-dialog mtc-touch">
  <DialogHeader><div className="modal-eyebrow"><Clock size={16}/> MANUTENÇÃO · INDICADORES</div><DialogTitle>Jornada da frota</DialogTitle>
   <DialogDescription>Janela diária de operação, no horário de São Paulo, igual para todos os dias. Base da disponibilidade, das horas paradas e do lucro cessante.</DialogDescription></DialogHeader>
  <form onSubmit={save}>
   <div className="form-grid">
    <Field label="Início da jornada"><Input type="time" required value={start} onChange={e=>{setStart(e.target.value);setError('')}}/></Field>
    <Field label="Fim da jornada"><Input type="time" required value={end} onChange={e=>{setEnd(e.target.value);setError('')}}/></Field>
   </div>
   <p className="kpi-sub" style={{marginTop:14}}>A mudança vale para os indicadores de qualquer período, já calculados ou não: não há histórico de jornadas. O lucro cessante já congelado nas corretivas concluídas não muda.</p>
   {issue&&<p className="kpi-warn" role="alert"><AlertTriangle size={14} aria-hidden="true"/> {issue}</p>}
   {error&&<p className="form-error" role="alert"><AlertTriangle size={16} aria-hidden="true"/> {error}</p>}
   <div className="modal-footer"><Button type="button" variant="outline" disabled={busy} onClick={onClose}>Cancelar</Button>
    <Button type="submit" className="primary-action" disabled={busy||!!issue||(start===jornada.start&&end===jornada.end)}>{busy&&<LoaderCircle size={15} className="animate-spin"/>} Salvar jornada</Button></div>
  </form>
 </DialogContent></Dialog>;
}

/* ───────────── textos de leitura (frota e página do equipamento) ───────────── */

/** Sem leitura confiável de MTBF: o motivo no lugar do número (sem falhas, sem horímetro, leitura inconsistente) ou o texto bruto da amostra pequena. */
export function reading(t:Totals,small:boolean):{kind:'none'|'raw'|'ok',big:string,why:string}{
 if(t.failures===0)return {kind:'none',big:'sem falhas',why:t.validOpH>0?`mais de ${hoursText(t.validOpH)} de operação`:'nenhuma falha com parada no período'};
 if(t.validFailures===0)return t.noMeter>0?{kind:'none',big:'sem horímetro',why:'há falha, mas nenhuma leitura de horímetro no período'}:{kind:'none',big:'leitura inconsistente',why:'confira as leituras do horímetro'};
 if(small)return {kind:'raw',big:`${plural(t.validFailures,'falha','falhas')} em ${hoursText(t.validOpH)} de operação`,why:'amostra pequena: sem comparação'};
 return {kind:'ok',big:'',why:''};
}

/** Texto sob a utilização: os casos sem número (parado o período todo, sem horímetro, sem operação) e o aviso de acima de 100%. */
export function utilSub(t:Totals,util:number|null):string{
 if(util==null)return t.validJornadaH>0?'parado o período todo':'sem horímetro no período';
 if(t.validOpH===0)return 'sem operação no período';
 return util>1?'operou fora da jornada: acima de 100% das horas em que estava disponível':'das horas em que estava disponível na jornada';
}
