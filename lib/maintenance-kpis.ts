// Manutenção: consulta dos indicadores da frota (seção 7.2, 7.3 e 7.5 do desenho). Um Block aditivo por equipamento e
// período; a tela soma os que estiverem no filtro. Consultas em lote (não há consulta por equipamento) e contas em
// TypeScript com as funções puras de maintenance-jornada, maintenance-cost e maintenance-kpis-calc.
import {type Executor,type Row,db} from './db';
import {AppError} from './domain';
import {requireAny,type Member} from './permissions';
import {canMaintain,jornadaSetting} from './maintenance';
import {MACRO_TYPES,type MacroType} from './maintenance-macro';
import {hoursInJornada,jornadaHours,type Interval,type Jornada} from './maintenance-jornada';
import {exclusiveHours,lostCents,type Span} from './maintenance-cost';
import {bucketsOf,emptyBlock,MAX_DAYS,type Block} from './maintenance-kpis-calc';
import {SP_OFFSET_HOURS,saoPauloDate} from './sp-date';

const HOUR=3600000,DAY=24*HOUR,OFF=SP_OFFSET_HOURS*HOUR;
const dayMs=(d:string)=>Date.parse(`${d}T00:00:00Z`);
const dayIso=(ms:number)=>new Date(ms).toISOString().slice(0,10);
const iso=(ms:number)=>new Date(ms).toISOString();
const round2=(v:number)=>Math.round(v*100)/100+0;// +0 troca -0 por 0

export type Period={from:string,to:string,days:number,startMs:number,endMs:number,prevFrom:string,prevTo:string,prevStartMs:number,prevEndMs:number};

function dayParam(v:string|null,fallback:string):string{
 if(v==null||v==='')return fallback;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||dayIso(dayMs(v))!==v)throw new AppError(`Período inválido: "${v.slice(0,20)}" não é uma data AAAA-MM-DD.`);
 return v;
}
/** Período da consulta em dias de São Paulo. Sem datas: os últimos 30 dias até hoje. O fim nunca passa de agora. */
export function periodOf(url:URL,nowMs:number):Period{
 const today=saoPauloDate(new Date(nowMs)),p=url.searchParams;
 const to=dayParam(p.get('to'),today);
 const from=dayParam(p.get('from'),dayIso(dayMs(to)-29*DAY));
 if(dayMs(to)<dayMs(from))throw new AppError('Período inválido: o fim é antes do início.');
 if(dayMs(from)>dayMs(today))throw new AppError('Período inválido: o início é depois de hoje.');
 const days=Math.round((dayMs(to)-dayMs(from))/DAY)+1;
 if(days>MAX_DAYS)throw new AppError(`Período inválido: no máximo ${MAX_DAYS} dias (pediu ${days}).`);
 const startMs=dayMs(from)+OFF,endMs=Math.min(nowMs,dayMs(to)+DAY+OFF);
 return {from,to,days,startMs,endMs,prevFrom:dayIso(dayMs(from)-days*DAY),prevTo:dayIso(dayMs(from)-DAY),prevStartMs:startMs-days*DAY,prevEndMs:startMs};
}

type Eq={id:string,hourlyCents:number|null};
type Corrective={id:string,equipmentId:string,failureMs:number,cents:number,questionId:string|null};
type Computed={blocks:Map<string,Block>,correctives:Corrective[],records:Row[]};

/** Corretivas e preventivas não anuladas cujo trecho (parada, ou início e fim) toca o período, e tudo o que começou até
 * agora: o valor "em curso" de uma corretiva aberta precisa das paradas já congeladas até agora. */
const RECORDS=`SELECT r.id,r.kind,r.equipment_id,r.status,r.started_at,r.ended_at,r.downtime_start,r.downtime_end,r.parts_cents,r.labor_cents,r.lost_hours::float8 lost_hours,r.lost_cents,
  r.checklist_question_id,r.failure,p.name plan_name
 FROM maintenance_records r LEFT JOIN maintenance_plans p ON p.id=r.plan_id
 WHERE r.equipment_id=ANY(?::text[]) AND r.status<>'anulada'
  AND coalesce(r.downtime_start,r.started_at)::timestamptz < ?::timestamptz
  AND coalesce(r.downtime_end,r.ended_at,'9999-12-31T00:00:00Z')::timestamptz >= ?::timestamptz`;
/** Por equipamento: maior leitura antes do início, primeira e maior do período, e a hora da última. */
const READINGS=`SELECT equipment_id,max(value) FILTER (WHERE ts<?::timestamptz) before,max(value) FILTER (WHERE ts>=?::timestamptz) last_value,
  (array_agg(value ORDER BY ts,value) FILTER (WHERE ts>=?::timestamptz))[1] first_value,(array_agg(read_at ORDER BY ts DESC,value DESC) FILTER (WHERE ts>=?::timestamptz))[1] last_at
 FROM (SELECT equipment_id,value::float8 value,read_at,read_at::timestamptz ts FROM equipment_meter WHERE kind='horimetro' AND equipment_id=ANY(?::text[]) AND read_at::timestamptz < ?::timestamptz) m
 GROUP BY equipment_id`;

/** Trecho de parada (corretiva com parada) ou de manutenção (preventiva), em ms. Fim nulo = aberto. */
function spanOf(r:Row):{s:number,e:number|null}{
 const s=Date.parse(r.kind==='corretiva'&&r.downtime_start?r.downtime_start:r.started_at);
 const end=r.kind==='corretiva'&&r.downtime_start?(r.downtime_end??(r.status==='concluida'?r.ended_at:null)):r.ended_at;
 return {s,e:end?Date.parse(end):null};
}

/** Block de um equipamento no período [S,E). `rows` são os registros dele que tocam o período. */
function blockOf(eq:Eq,read:Row|undefined,rows:Row[],S:number,E:number,now:number,j:Jornada){
 const b=emptyBlock(),corr:Corrective[]=[];
 b.jornadaH=jornadaHours(S,E,j);
 // Horas de operação (fórmula 2).
 if(read&&read.last_value!=null){
  const last=Number(read.last_value),base=read.before!=null?Number(read.before):Number(read.first_value);
  // Maior leitura até o fim menos a maior antes do início: leitura anterior maior que as do período não dá horas negativas.
  b.opH=round2(Math.max(read.before!=null?Number(read.before):last,last)-base);
  b.opNoAdvance=b.opH===0;
  b.opInconsistent=b.opH>(E-S)/HOUR;
  b.lastReadingAt=iso(Date.parse(read.last_at));
 }
 const corrIv:Interval[]=[],prevIv:Interval[]=[];
 const frozen:Span[]=rows.filter(r=>r.kind==='corretiva'&&r.lost_hours!=null&&r.downtime_start).map(r=>({id:r.id,start:r.downtime_start,end:r.downtime_end}));
 let stopCounted=0,lostBlank=false;
 for(const r of rows){
  const {s,e}=spanOf(r),stop=r.kind==='corretiva'&&!!r.downtime_start;
  if(r.kind==='preventiva'){prevIv.push([s,e??now]);continue;}
  if(stop){
   corrIv.push([s,e??now]);
   // MTTR (4): paradas que terminaram no período, inteiras. Parada aberta no fim do período fica de fora.
   if(e!=null&&e>=S&&e<E){b.repairN++;b.repairH+=hoursInJornada([[s,e]],s,e,j);}
   if(s<E&&(e==null||e>=E))b.openStops++;
  }
  // Falha (1) e valor (7): a corretiva entra no período em que a parada começou (ou o início, sem parada).
  const failure=stop?s:Date.parse(r.started_at);
  if(failure<S||failure>=E)continue;
  if(stop){b.failures++;stopCounted++;}else b.noStop++;
  const done=r.status==='concluida';
  let lost=0;
  if(done){
   lost=r.lost_cents??0;
   if(stop&&r.lost_cents==null)lostBlank=true;
  }else if(stop){
   // Em curso: parada até o fim dela (liberação técnica) ou até agora, descontando o já congelado, pelo valor/hora atual.
   b.inCourse++;
   const c=lostCents(exclusiveHours({id:r.id,start:r.downtime_start,end:r.downtime_end},frozen.filter(o=>o.id!==r.id),iso(now),j),eq.hourlyCents);
   if(c==null)lostBlank=true;else lost=c;
  }else b.inCourse++;
  if(done&&r.parts_cents==null&&r.labor_cents==null)b.noCost++;
  const parts=r.parts_cents??0,labor=r.labor_cents??0;
  b.partsCents+=parts;b.laborCents+=labor;b.lostCents+=lost;
  corr.push({id:r.id,equipmentId:eq.id,failureMs:failure,cents:parts+labor+lost,questionId:r.checklist_question_id??null});
 }
 b.noHourly=lostBlank||(eq.hourlyCents==null&&stopCounted>0);
 b.repairH=round2(b.repairH);
 // Paradas (5): união das corretivas e das preventivas, recortada pela jornada. A hora em comum fica com a corretiva.
 b.downCorrH=hoursInJornada(corrIv,S,E,j);
 b.downPrevH=round2(hoursInJornada([...corrIv,...prevIv],S,E,j)-b.downCorrH);
 return {block:b,corr};
}

/** Blocks de todos os equipamentos para um período: duas consultas em lote (leituras e registros). */
async function computeBlocks(ex:Executor,eqs:Eq[],S:number,E:number,now:number,j:Jornada):Promise<Computed>{
 const ids=eqs.map(e=>e.id);
 const [reads,records]=await Promise.all([
  ex.all(READINGS,iso(S),iso(S),iso(S),iso(S),ids,iso(E)),
  ex.all(RECORDS,ids,iso(Math.max(E,now)),iso(S)),
 ]);
 const readOf=new Map(reads.map(r=>[r.equipment_id as string,r]));
 const byEq=new Map<string,Row[]>();
 for(const r of records){const l=byEq.get(r.equipment_id);if(l)l.push(r);else byEq.set(r.equipment_id,[r]);}
 const blocks=new Map<string,Block>(),correctives:Corrective[]=[];
 for(const eq of eqs){
  const {block,corr}=blockOf(eq,readOf.get(eq.id),byEq.get(eq.id)||[],S,E,now,j);
  blocks.set(eq.id,block);correctives.push(...corr);
 }
 return {blocks,correctives,records};
}

/** Block de cada equipamento no período [startMs,endMs) (fim exclusivo, já limitado a agora). Reaproveitado na página do equipamento. */
export async function blocksFor(ex:Executor,equipmentIds:string[],startMs:number,endMs:number,nowMs:number,j:Jornada):Promise<Map<string,Block>>{
 const rows=await ex.all('SELECT e.id,t.hourly_cents FROM equipment e LEFT JOIN equipment_types t ON t.id=e.type_id WHERE e.id=ANY(?::text[])',equipmentIds);
 const eqs=rows.map(r=>({id:r.id as string,hourlyCents:r.hourly_cents as number|null}));
 return (await computeBlocks(ex,eqs,startMs,endMs,nowMs,j)).blocks;
}

const macroOf=(v:unknown):MacroType|null=>(MACRO_TYPES as readonly string[]).includes(v as string)?v as MacroType:null;
/** Menor instante com dado no sistema (manutenção, checklist ou leitura): antes dele não há com o que comparar. */
const FIRST_DATA=`SELECT extract(epoch FROM least((SELECT min(started_at::timestamptz) FROM maintenance_records),(SELECT min(completed_at::timestamptz) FROM checklist_instances WHERE completed_at IS NOT NULL),
 (SELECT min(read_at::timestamptz) FROM equipment_meter)))::float8*1000 first_ms`;
/** Respostas Conforme e Não conforme (Não se aplica fica fora) de checklists concluídos, por equipamento e item. Nos checklists de OS só
 * entram perguntas sobre o equipamento (as da atividade não são dele); nos do equipamento (sem OS) entram todas. */
const NCS=`SELECT i.equipment_id,lower(btrim(q.text)) item_key,(array_agg(q.text ORDER BY i.completed_at::timestamptz DESC))[1] item_text,bool_or(q.critical=1) critical,
  (count(*) FILTER (WHERE a.answer='NC'))::int nc,count(*)::int answered
 FROM checklist_answers a JOIN checklist_instances i ON i.id=a.instance_id AND i.status='concluido' JOIN checklist_questions q ON q.id=a.question_id
 WHERE i.equipment_id=ANY(?::text[]) AND a.answer IN ('C','NC') AND (i.work_order_id IS NULL OR q.target='equipamento') AND i.completed_at::timestamptz >= ?::timestamptz AND i.completed_at::timestamptz < ?::timestamptz
 GROUP BY i.equipment_id,lower(btrim(q.text))`;
/** Impedimentos abertos que não são de uma manutenção em andamento (essa já aparece como corretiva ou preventiva). */
const IMPEDIMENTS=`SELECT i.equipment_id,i.reason,i.opened_at FROM equipment_impediments i
 WHERE i.released_at IS NULL AND i.equipment_id=ANY(?::text[]) AND NOT EXISTS (SELECT 1 FROM maintenance_records r WHERE r.impediment_id=i.id AND r.status='em_andamento')`;

export type NcRow={equipmentId:string,itemKey:string,itemText:string,critical:boolean,nc:number,answered:number,correctives:number,valueCents:number};
export type NowRow={equipmentId:string,tag:string,kind:'corretiva'|'impedimento'|'preventiva',text:string,since:string,staleDays:number|null};

/** Tela da frota: Blocks do período e do anterior por equipamento ativo, NC por item, valor por intervalo e situação agora. */
export async function maintenanceKpis(member:Member,url:URL,nowMs:number=Date.now()){
 const a=await requireAny(member,['manutencao']);
 const period=periodOf(url,nowMs),ex=db();
 const [j,setting,equipment,first]=await Promise.all([
  jornadaSetting(ex),
  ex.first('SELECT updated_at FROM maintenance_settings WHERE id=?','frota'),
  ex.all('SELECT e.id,e.tag,e.description,coalesce(t.name,e.type) type_name,t.macro_type,t.hourly_cents FROM equipment e LEFT JOIN equipment_types t ON t.id=e.type_id WHERE e.active=1 ORDER BY e.tag'),
  ex.first(FIRST_DATA),
 ]);
 const eqs=equipment.map(e=>({id:e.id as string,hourlyCents:e.hourly_cents as number|null})),ids=eqs.map(e=>e.id);
 const [cur,prev,ncRows,impediments]=await Promise.all([
  computeBlocks(ex,eqs,period.startMs,period.endMs,nowMs,j),
  computeBlocks(ex,eqs,period.prevStartMs,period.prevEndMs,nowMs,j),
  ex.all(NCS,ids,iso(period.startMs),iso(period.endMs)),
  ex.all(IMPEDIMENTS,ids),
 ]);

 // Não conformidades por item (texto normalizado), com as corretivas ligadas à pergunta e o valor delas.
 const linked=[...new Set(cur.correctives.map(c=>c.questionId).filter((q):q is string=>!!q))];
 const questions=linked.length?await ex.all('SELECT id,lower(btrim(text)) item_key,text,critical FROM checklist_questions WHERE id=ANY(?::text[])',linked):[];
 const qOf=new Map(questions.map(q=>[q.id as string,q]));
 const ncs=new Map<string,NcRow>();
 const rowOf=(equipmentId:string,key:string,text:string,critical:boolean)=>{
  const k=`${equipmentId}\u0000${key}`;let n=ncs.get(k);
  if(!n){n={equipmentId,itemKey:key,itemText:text,critical,nc:0,answered:0,correctives:0,valueCents:0};ncs.set(k,n);}
  return n;
 };
 for(const r of ncRows){const n=rowOf(r.equipment_id,r.item_key,r.item_text,!!r.critical);n.nc=r.nc;n.answered=r.answered;}
 for(const c of cur.correctives){
  const q=c.questionId?qOf.get(c.questionId):null;
  if(!q)continue;
  const n=rowOf(c.equipmentId,q.item_key,q.text,q.critical===1);n.correctives++;n.valueCents+=c.cents;
 }

 // Valor das corretivas por intervalo do gráfico (o primeiro mês pode começar antes do período: o dia da falha decide).
 const buckets=bucketsOf(period.from,period.to);
 const valueByEq=new Map<string,number[]>(eqs.map(e=>[e.id,buckets.starts.map(()=>0)]));
 for(const c of cur.correctives){
  const day=dayIso(c.failureMs-OFF);let i=0;
  while(i+1<buckets.starts.length&&buckets.starts[i+1]<=day)i++;
  valueByEq.get(c.equipmentId)![i]+=c.cents;
 }

 // Situação agora (não segue o período): parada aberta, preventiva em andamento e impedimento aberto.
 const tagOf=new Map(equipment.map(e=>[e.id as string,e.tag as string]));
 const now:NowRow[]=[];
 for(const r of cur.records){
  if(r.status!=='em_andamento')continue;
  if(r.kind==='preventiva')now.push({equipmentId:r.equipment_id,tag:tagOf.get(r.equipment_id)!,kind:'preventiva',text:r.plan_name||'Preventiva',since:iso(Date.parse(r.started_at)),staleDays:Math.max(0,Math.floor((nowMs-Date.parse(r.started_at))/DAY))});
  else if(r.downtime_start&&!r.downtime_end)now.push({equipmentId:r.equipment_id,tag:tagOf.get(r.equipment_id)!,kind:'corretiva',text:r.failure,since:iso(Date.parse(r.downtime_start)),staleDays:null});
 }
 for(const i of impediments)now.push({equipmentId:i.equipment_id,tag:tagOf.get(i.equipment_id)!,kind:'impedimento',text:i.reason,since:iso(Date.parse(i.opened_at)),staleDays:null});
 now.sort((x,y)=>Date.parse(x.since)-Date.parse(y.since));

 return {
  period,jornada:j,jornadaUpdatedAt:(setting?.updated_at??null) as string|null,canEdit:canMaintain(a as Parameters<typeof canMaintain>[0]),
  comparable:first?.first_ms!=null&&period.prevStartMs>=Number(first.first_ms),
  equipment:equipment.map(e=>({id:e.id as string,tag:e.tag as string,description:e.description as string,macro:macroOf(e.macro_type),typeName:(e.type_name??'') as string,cur:cur.blocks.get(e.id)!,prev:prev.blocks.get(e.id)!})),
  ncs:[...ncs.values()],buckets,valueByBucket:eqs.map(e=>({equipmentId:e.id,cents:valueByEq.get(e.id)!})),now,generatedAt:iso(nowMs),
 };
}
