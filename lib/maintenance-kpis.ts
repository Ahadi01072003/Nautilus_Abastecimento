// Manutenção: consulta dos indicadores da frota (seção 7.2, 7.3 e 7.5 do desenho). Um Block aditivo por equipamento e
// período; a tela soma os que estiverem no filtro. Consultas em lote (não há consulta por equipamento) e contas em
// TypeScript com as funções puras de maintenance-jornada, maintenance-cost e maintenance-kpis-calc.
import {type Executor,type Row,db} from './db';
import {AppError} from './domain';
import {requireAny,type Member} from './permissions';
import {canMaintain,jornadaRow,jornadaSetting,preventiveRows} from './maintenance';
import {MACRO_TYPES,type MacroType} from './maintenance-macro';
import {hoursInJornada,jornadaHours,type Interval,type Jornada} from './maintenance-jornada';
import {frozenOf,lostOf,type LostRow} from './maintenance-cost';
import {bucketsOf,emptyBlock,MAX_DAYS,monthsOf,type Block} from './maintenance-kpis-calc';
import {SP_OFFSET_HOURS,saoPauloDate} from './sp-date';

const HOUR=3600000,DAY=24*HOUR,OFF=SP_OFFSET_HOURS*HOUR;
const dayMs=(d:string)=>Date.parse(`${d}T00:00:00Z`);
const dayIso=(ms:number)=>new Date(ms).toISOString().slice(0,10);
const iso=(ms:number)=>new Date(ms).toISOString();
const round2=(v:number)=>Math.round(v*100)/100+0;// +0 troca -0 por 0

export type Period={from:string,to:string,days:number,limited:boolean,startMs:number,endMs:number,prevFrom:string,prevTo:string,prevStartMs:number,prevEndMs:number};

function dayParam(v:string|null,fallback:string):string{
 if(v==null||v==='')return fallback;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(v)||dayIso(dayMs(v))!==v)throw new AppError(`Período inválido: "${v.slice(0,20)}" não é uma data AAAA-MM-DD.`);
 return v;
}
/** Período da consulta em dias de São Paulo. Sem datas: os últimos 30 dias até hoje. O fim nunca passa de agora: data de fim no futuro
 * vira hoje (`limited`). O período anterior tem o mesmo tamanho do atual já limitado a agora e termina onde o atual começa. */
export function periodOf(url:URL,nowMs:number):Period{
 const today=saoPauloDate(new Date(nowMs)),p=url.searchParams;
 const asked=dayParam(p.get('to'),today),limited=dayMs(asked)>dayMs(today),to=limited?today:asked;
 const from=dayParam(p.get('from'),dayIso(dayMs(to)-29*DAY));
 if(dayMs(asked)<dayMs(from))throw new AppError('Período inválido: o fim é antes do início.');
 if(dayMs(from)>dayMs(today))throw new AppError('Período inválido: o início é depois de hoje.');
 const days=Math.round((dayMs(to)-dayMs(from))/DAY)+1;
 if(days>MAX_DAYS)throw new AppError(`Período inválido: no máximo ${MAX_DAYS} dias (pediu ${days}).`);
 const startMs=dayMs(from)+OFF,endMs=Math.min(nowMs,dayMs(to)+DAY+OFF),prevStartMs=startMs-(endMs-startMs);
 return {from,to,days,limited,startMs,endMs,prevFrom:saoPauloDate(new Date(prevStartMs)),prevTo:saoPauloDate(new Date(startMs-1)),prevStartMs,prevEndMs:startMs};
}

export type Eq={id:string,hourlyCents:number|null};
export type Corrective={id:string,equipmentId:string,failureMs:number,cents:number,questionId:string|null,downH:number,stopped:boolean};
export type Computed={blocks:Map<string,Block>,correctives:Corrective[],records:Row[]};

/** Corretivas e preventivas não anuladas cujo trecho (parada, ou início e fim) toca o período, e tudo o que começou até
 * agora: o valor "em curso" de uma corretiva aberta precisa das paradas já congeladas até agora. */
const RECORDS=`SELECT r.id,r.kind,r.equipment_id,r.status,r.started_at,r.ended_at,r.downtime_start,r.downtime_end,r.parts_cents,r.labor_cents,r.lost_hours::float8 lost_hours,r.lost_cents,
  r.checklist_question_id,r.failure,r.stopped,p.name plan_name
 FROM maintenance_records r LEFT JOIN maintenance_plans p ON p.id=r.plan_id
 WHERE r.equipment_id=ANY(?::text[]) AND r.status<>'anulada'
  AND coalesce(r.downtime_start,r.started_at)::timestamptz < ?::timestamptz
  AND coalesce(r.downtime_end,r.ended_at,'9999-12-31T00:00:00Z')::timestamptz >= ?::timestamptz`;
/** Por equipamento: maior leitura antes do início, primeira, última (em ordem de tempo) e maior do período, e a hora da última. */
const READINGS=`SELECT equipment_id,max(value) FILTER (WHERE ts<?::timestamptz) before,max(value) FILTER (WHERE ts>=?::timestamptz) last_value,
  (array_agg(value ORDER BY ts,value) FILTER (WHERE ts>=?::timestamptz))[1] first_value,(array_agg(value ORDER BY ts DESC,value DESC) FILTER (WHERE ts>=?::timestamptz))[1] last_time_value,(array_agg(read_at ORDER BY ts DESC,value DESC) FILTER (WHERE ts>=?::timestamptz))[1] last_at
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
  // Leitura inconsistente: mais horas que o tempo corrido, ou leitura que volta (a anterior maior que todas do período, ou a primeira do período maior que a última).
  b.opInconsistent=b.opH>(E-S)/HOUR||(read.before!=null&&Number(read.before)>last)||Number(read.first_value)>Number(read.last_time_value);
  b.lastReadingAt=iso(Date.parse(read.last_at));
 }
 const corrIv:Interval[]=[],prevIv:Interval[]=[];
 const frozen=frozenOf(rows as LostRow[]);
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
  const done=r.status==='concluida',{lost,blank}=lostOf(r as LostRow,eq.hourlyCents,frozen,now,j,stop);
  if(blank)lostBlank=true;
  if(!done)b.inCourse++;
  if(done&&r.parts_cents==null&&r.labor_cents==null)b.noCost++;
  const parts=r.parts_cents??0,labor=r.labor_cents??0;
  b.partsCents+=parts;b.laborCents+=labor;b.lostCents+=lost;
  // Horas paradas da corretiva dentro do período e da jornada (a parada pode seguir além do fim do período).
  corr.push({id:r.id,equipmentId:eq.id,failureMs:failure,cents:parts+labor+lost,questionId:r.checklist_question_id??null,downH:stop?hoursInJornada([[s,e??now]],S,E,j):0,stopped:stop});
 }
 b.noHourly=lostBlank||(eq.hourlyCents==null&&stopCounted>0);
 b.repairH=round2(b.repairH);
 // Paradas (5): união das corretivas e das preventivas, recortada pela jornada. A hora em comum fica com a corretiva.
 b.downCorrH=hoursInJornada(corrIv,S,E,j);
 b.downPrevH=round2(hoursInJornada([...corrIv,...prevIv],S,E,j)-b.downCorrH);
 return {block:b,corr};
}

/** Blocks de todos os equipamentos para um período: duas consultas em lote (leituras e registros). */
export async function computeBlocks(ex:Executor,eqs:Eq[],S:number,E:number,now:number,j:Jornada):Promise<Computed>{
 const ids=eqs.map(e=>e.id);
 const [reads,records]=await Promise.all([
  ex.all(READINGS,iso(S),iso(S),iso(S),iso(S),iso(S),ids,iso(E)),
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

const macroOf=(v:unknown):MacroType|null=>(MACRO_TYPES as readonly string[]).includes(v as string)?v as MacroType:null;
/** Menor instante com dado de manutenção: registro não anulado, checklist concluído do equipamento (sem OS) ou leitura registrada
 * (não anulada). Abastecimento com horímetro e checklist de OS não contam: antes do primeiro dado de manutenção não há com o que comparar. */
const FIRST_DATA=`SELECT extract(epoch FROM least((SELECT min(started_at::timestamptz) FROM maintenance_records WHERE status<>'anulada'),
 (SELECT min(completed_at::timestamptz) FROM checklist_instances WHERE completed_at IS NOT NULL AND status='concluido' AND work_order_id IS NULL),
 (SELECT min(read_at::timestamptz) FROM equipment_readings WHERE voided_at IS NULL)))::float8*1000 first_ms`;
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

export type NcRow={equipmentId:string,itemKey:string,itemText:string,critical:boolean,nc:number,answered:number,correctives:number,failures:number,valueCents:number,downH:number};
export type NowRow={equipmentId:string,tag:string,kind:'corretiva'|'impedimento'|'preventiva',text:string,since:string,staleDays:number|null};

/** Não conformidades por item (texto normalizado), com as corretivas ligadas à pergunta, o valor e as horas paradas delas. */
async function ncGroups(ex:Executor,ncRows:Row[],correctives:Corrective[]):Promise<NcRow[]>{
 const linked=[...new Set(correctives.map(c=>c.questionId).filter((q):q is string=>!!q))];
 const questions=linked.length?await ex.all('SELECT id,lower(btrim(text)) item_key,text,critical FROM checklist_questions WHERE id=ANY(?::text[])',linked):[];
 const qOf=new Map(questions.map(q=>[q.id as string,q]));
 const ncs=new Map<string,NcRow>();
 const rowOf=(equipmentId:string,key:string,text:string,critical:boolean)=>{
  const k=`${equipmentId}\u0000${key}`;let n=ncs.get(k);
  if(!n){n={equipmentId,itemKey:key,itemText:text,critical,nc:0,answered:0,correctives:0,failures:0,valueCents:0,downH:0};ncs.set(k,n);}
  return n;
 };
 for(const r of ncRows){const n=rowOf(r.equipment_id,r.item_key,r.item_text,!!r.critical);n.nc=r.nc;n.answered=r.answered;}
 for(const c of correctives){
  const q=c.questionId?qOf.get(c.questionId):null;
  if(!q)continue;
  const n=rowOf(c.equipmentId,q.item_key,q.text,q.critical===1);n.correctives++;if(c.stopped)n.failures++;n.valueCents+=c.cents;n.downH=round2(n.downH+c.downH);
 }
 return [...ncs.values()];
}

/** Tela da frota: Blocks do período e do anterior por equipamento ativo, NC por item, valor por intervalo e situação agora. */
export async function maintenanceKpis(member:Member,url:URL,nowMs:number=Date.now()){
 const a=await requireAny(member,['manutencao']);
 const period=periodOf(url,nowMs),ex=db();
 const [j,setting,equipment,first]=await Promise.all([
  jornadaSetting(ex),
  jornadaRow(ex,'updated_at'),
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

 const ncs=await ncGroups(ex,ncRows,cur.correctives);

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
  ncs,buckets,valueByBucket:eqs.map(e=>({equipmentId:e.id,cents:valueByEq.get(e.id)!})),now,generatedAt:iso(nowMs),
 };
}

/* ───────────── página do equipamento (seção 7.4) ───────────── */

const CHECKLISTS_DONE=`SELECT count(*)::int n FROM checklist_instances WHERE equipment_id=? AND status='concluido' AND completed_at::timestamptz >= ?::timestamptz AND completed_at::timestamptz < ?::timestamptz`;
const METER=`SELECT value::float8 value,read_at FROM equipment_meter WHERE equipment_id=? AND kind='horimetro'`;

/** Horas de operação por intervalo do gráfico: última leitura (maior até o fim dele) menos a maior anterior, no intervalo da leitura. Sem leitura: null. */
function opByBucket(bounds:[number,number][],before:number|null,reads:{v:number,t:number}[]):(number|null)[]{
 let run=before;
 return bounds.map(([bs,be])=>{
  const inside=reads.filter(r=>r.t>=bs&&r.t<be);
  if(!inside.length)return null;
  const last=Math.max(...inside.map(r=>r.v)),base=run??inside[0].v;
  run=Math.max(run??last,last);
  return round2(Math.max(0,last-base));
 });
}

type EqStatus='operando'|'corretiva'|'impedido'|'preventiva';

/** Página do equipamento: os mesmos indicadores da frota para um equipamento, horas por intervalo, custo por mês, problemas do checklist, manutenções e próxima preventiva. */
export async function maintenanceKpisEquipment(member:Member,url:URL,nowMs:number=Date.now()){
 await requireAny(member,['manutencao']);
 const period=periodOf(url,nowMs),ex=db(),id=url.searchParams.get('id')||'';
 const e=id?await ex.first('SELECT e.id,e.tag,e.description,coalesce(t.name,e.type) type_name,t.macro_type,t.hourly_cents FROM equipment e LEFT JOIN equipment_types t ON t.id=e.type_id WHERE e.id=? AND e.active=1',id):null;
 if(!e)throw new AppError('Equipamento não encontrado.',404);
 const {startMs:S,endMs:E}=period,eq:Eq={id,hourlyCents:e.hourly_cents as number|null},ids=[id];
 const j=await jornadaSetting(ex);
 const [first,cur,prev,ncRows,impediments,checklists,beforeRow,reads,lastRead,rows]=await Promise.all([
  ex.first(FIRST_DATA),computeBlocks(ex,[eq],S,E,nowMs,j),computeBlocks(ex,[eq],period.prevStartMs,period.prevEndMs,nowMs,j),
  ex.all(NCS,ids,iso(S),iso(E)),ex.all(IMPEDIMENTS,ids),ex.first(CHECKLISTS_DONE,id,iso(S),iso(E)),
  ex.first(`SELECT max(value)::float8 v FROM equipment_meter WHERE equipment_id=? AND kind='horimetro' AND read_at::timestamptz < ?::timestamptz`,id,iso(S)),
  ex.all(`${METER} AND read_at::timestamptz >= ?::timestamptz AND read_at::timestamptz < ?::timestamptz ORDER BY read_at::timestamptz,value`,id,iso(S),iso(E)),
  ex.first(`${METER} AND read_at::timestamptz <= ?::timestamptz ORDER BY read_at::timestamptz DESC,value DESC LIMIT 1`,id,iso(nowMs)),
  preventiveRows(ex),
 ]);
 const block=cur.blocks.get(id)!,records=cur.records;

 // Intervalos do gráfico: o primeiro pode começar antes do período (mês) e o último termina no fim do período.
 const buckets=bucketsOf(period.from,period.to);
 const bounds=buckets.starts.map((d,i):[number,number]=>[Math.max(S,dayMs(d)+OFF),Math.min(E,i+1<buckets.starts.length?dayMs(buckets.starts[i+1])+OFF:E)]);
 const stops:Interval[]=[];
 for(const r of records){
  if(r.kind==='corretiva'&&!r.downtime_start)continue;
  const {s,e:end}=spanOf(r);stops.push([s,end??nowMs]);
 }
 const op=opByBucket(bounds,beforeRow?.v??null,reads.map(r=>({v:r.value as number,t:Date.parse(r.read_at)})));
 const down=bounds.map(([bs,be])=>be>bs?round2(hoursInJornada(stops,bs,be,j)):0);

 // Custo por mês: corretivas pelo mês (São Paulo) da falha, mesma regra de valor do Block.
 const months=monthsOf(period.from,period.to),cents=months.starts.map(()=>0);
 for(const c of cur.correctives){
  const k=dayIso(c.failureMs-OFF).slice(0,7),i=months.starts.findIndex(m=>m.slice(0,7)===k);
  if(i>=0)cents[i]+=c.cents;
 }

 const problems=(await ncGroups(ex,ncRows,cur.correctives)).filter(n=>n.nc>0)
  .sort((a,b)=>b.nc-a.nc||b.valueCents-a.valueCents||a.itemText.localeCompare(b.itemText,'pt-BR'))
  .map(n=>({itemText:n.itemText,critical:n.critical,nc:n.nc,answered:n.answered,failures:n.failures,downH:n.downH,valueCents:n.valueCents}));

  // Manutenções que tocam o período: corretiva cuja falha caiu nele ou cuja parada o atravessa; preventiva cujo trecho o atravessa.
 // `startedBefore`: começou antes do início (as horas dela contam no período, a falha e o valor não, porque seguem a data da falha).
 const corrOf=new Map(cur.correctives.map(c=>[c.id,c])),frozen=frozenOf(records as LostRow[]);
 const maintenance=records.map(r=>{
  const corrective=r.kind==='corretiva',stop=corrective&&!!r.downtime_start,c=corrOf.get(r.id),{s,e:end}=spanOf(r);
  const at=stop?s:Date.parse(r.started_at),touches=corrective?(!!c||(stop&&s<E&&(end??nowMs)>S)):(s<E&&(end??nowMs)>S);
  if(!touches||at>=E)return null;
  const downH=corrective&&!stop?0:round2(hoursInJornada([[s,end??nowMs]],S,E,j));
  // Corretiva que veio de antes não está nos Blocks do período: o valor dela segue a mesma regra do Block.
  const value=!corrective?null:c?c.cents:(r.parts_cents??0)+(r.labor_cents??0)+lostOf(r as LostRow,eq.hourlyCents,frozen,nowMs,j,stop).lost;
  return {id:r.id as string,kind:r.kind as 'corretiva'|'preventiva',at:iso(at),startedBefore:at<S,title:(corrective?r.failure:r.plan_name||'Preventiva') as string,
   stopped:corrective?stop:r.stopped===1,downH,valueCents:value,status:r.status as string};
 }).filter(m=>m!=null).sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)||a.id.localeCompare(b.id));

// Situação agora, na ordem: corretiva com parada aberta, impedimento aberto, preventiva em andamento, operando.
 const open=records.filter(r=>r.status==='em_andamento');
 const status:EqStatus=open.some(r=>r.kind==='corretiva'&&r.downtime_start&&!r.downtime_end)?'corretiva':impediments.length?'impedido':open.some(r=>r.kind==='preventiva')?'preventiva':'operando';

 // Próxima preventiva: critério ativo com menor folga (atrasado = folga negativa; sem leitura por último).
 const next=nextPreventiveOf(rows,id);

 return {
  period,jornada:j,
  equipment:{id,tag:e.tag as string,description:e.description as string,macro:macroOf(e.macro_type),typeName:(e.type_name??'') as string,hourlyCents:eq.hourlyCents,
   lastReading:lastRead?{value:lastRead.value as number,readAt:iso(Date.parse(lastRead.read_at))}:null,checklists:(checklists?.n??0) as number,status},
  cur:block,prev:prev.blocks.get(id)!,comparable:first?.first_ms!=null&&period.prevStartMs>=Number(first.first_ms),
  nextPreventive:next,hours:{unit:buckets.unit,labels:buckets.labels,op,down},monthly:{labels:months.labels,cents},problems,maintenance,
 };
}

type PreventiveRow=Awaited<ReturnType<typeof preventiveRows>>[number];
/** Ordem da próxima preventiva: atrasada primeiro; depois a data projetada (a mais cedo), que serve para dias e para horas; sem data
 * projetada por último. `remaining` só desempata entre planos da mesma unidade (unidades diferentes não se comparam). */
export function byNextPreventive(a:PreventiveRow,b:PreventiveRow):number{
 const late=(r:PreventiveRow)=>r.remaining!=null&&r.remaining<0;
 if(late(a)!==late(b))return late(a)?-1:1;
 if((a.projectedDate==null)!==(b.projectedDate==null))return a.projectedDate==null?1:-1;
 if(a.projectedDate!=null&&b.projectedDate!=null&&a.projectedDate!==b.projectedDate)return a.projectedDate<b.projectedDate?-1:1;
 return a.unit===b.unit?(a.remaining??Infinity)-(b.remaining??Infinity):0;
}
function nextPreventiveOf(rows:PreventiveRow[],id:string){
 const n=rows.filter(r=>r.equipmentId===id).sort(byNextPreventive)[0];
 return n?{name:n.name as string,remaining:n.remaining as number|null,interval:n.interval as number,unit:n.unit as string,label:n.firstOpenLabel as string}:null;
}
