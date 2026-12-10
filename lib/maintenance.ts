// Manutenção: critérios por equipamento, painel de preventivas (ciclos calculados), registros de
// preventiva e corretiva com apontamentos, leituras de horímetro/odômetro e parada do equipamento.
// A corretiva tem origem, parada própria (da falha até a volta à operação), lucro cessante congelado na
// conclusão e custos de peças e de mão de obra, que podem ser lançados depois de concluída.
// Quem tem "Manutenção" registra; Planejamento e Operação consultam o painel; Operação registra leituras.
import {db,type Executor,type Row} from './db';
import {AppError,required,text,isoDay} from './domain';
import {type Member,isManager,requireAny} from './permissions';
import {audit,hourlyCents} from './registry';
import {emitAlert,equipmentReleased,equipmentBlocked} from './alerts';
import type {AlertType} from './alert-types';
import {reaisToCents} from './finance-requests';
import {derivedPrices} from './commercial-pricing';
import {macroOf,ORIGIN_LABEL,type Origin} from './maintenance-macro';
import {exclusiveHours,frozenOf,lostCents,lostOf,type LostRow,type Span} from './maintenance-cost';
import {DEFAULT_JORNADA,hoursInJornada,jornadaOf,type Jornada} from './maintenance-jornada';
import {computeCycle,usageRate,localDay,dateOf,markLabel,unitOf,previewMarks,type CyclePlan,type CycleRecord,type CycleStatus,type Method} from './maintenance-cycle';

const id=()=>crypto.randomUUID();
const now=()=>new Date().toISOString();
const all=(q:string,...v:unknown[])=>db().all(q,...v);
const first=(q:string,...v:unknown[])=>db().first(q,...v);
const idOf=(value:unknown,label:string)=>required(value,label,100);
const METHODS:Method[]=['dias','horimetro','odometro'];
const VIEW=['manutencao','planejamento','operacao'] as const;
const HOUR=3600000;
type Actor=Member&{capabilities:string[]};
export const canMaintain=(a:Actor)=>isManager(a)||a.capabilities.includes('manutencao');

/** Lista de textos (itens do plano, pontos de atenção, inconformidades). */
function textList(value:unknown,label:string,max=60,len=300){
 if(value==null)return [] as string[];
 if(!Array.isArray(value)||value.length>max)throw new AppError(`${label}: lista inválida (até ${max} itens).`);
 const out=value.map(v=>text(v,len)).filter(Boolean);
 if(new Set(out.map(x=>x.toLocaleLowerCase('pt-BR'))).size!==out.length)throw new AppError(`${label}: item repetido.`);
 return out;
}
/** Origem da corretiva lançada pela tela: vazio vira "outro". "checklist" só vem do checklist do equipamento. */
const ORIGINS:Origin[]=['operacao','inspecao','outro'];
function originOf(value:unknown):Origin{
 if(value==null||value==='')return 'outro';
 if(typeof value!=='string'||!(ORIGINS as string[]).includes(value))throw new AppError('Origem inválida.');
 return value as Origin;
}
/** Custos e lucro cessante ficam em colunas integer (centavos): custo até R$ 20.000.000,00. */
const MAX_COST_CENTS=2000000000,INT_MAX=2147483647;
const PARTS='Custo de peças',LABOR='Custo de mão de obra';
/** Custo em reais (peças ou mão de obra) em centavos; vazio fica em branco. */
function costOf(value:unknown,label:string){
 if(value==null||value==='')return null;
 const cents=reaisToCents(value,label);
 if(cents>MAX_COST_CENTS)throw new AppError(`${label}: valor acima do limite.`);
 return cents;
}
const num=(value:unknown,label:string,min=0,max=100000000)=>{
 const n=Number(typeof value==='string'?value.replace(',','.'):value);
 if(value===''||value==null||!Number.isFinite(n)||n<min||n>max)throw new AppError(`${label}: valor inválido.`);
 return Math.round(n*10)/10;
};
/** Mensagens claras para as travas do banco nas leituras e registros. */
function dbError(e:unknown):never{
 const x=e as {message?:string,detail?:string};const m=x.message||'';
 const d=x.detail?Number(x.detail).toLocaleString('pt-BR'):'';
 if(/Leitura menor que a anterior/.test(m))throw new AppError(`A leitura é menor que a anterior (${d}). Leituras não voltam; confira o valor e a data.`,409);
 if(/Leitura maior que uma leitura posterior/.test(m))throw new AppError(`A leitura é maior que uma leitura registrada depois dessa data (${d}). Confira o valor e a data.`,409);
 if(/Horímetro avançou mais que o tempo decorrido/.test(m))throw new AppError('O horímetro avançou mais horas do que se passaram desde a leitura anterior. Confira o valor e a data.',409);
 if(/Leitura com data no futuro|com início no futuro|com fim no futuro/.test(m))throw new AppError('Data e hora não podem estar no futuro.',400);
 if(/Fim da manutenção deve ser depois do início/.test(m))throw new AppError('O fim da manutenção deve ser depois do início.',400);
 if(/record_downtime/.test(m))throw new AppError('O fim da parada deve ser depois do início.',400);
 if(/maintenance_records_cycle|maintenance_records_open_plan/.test(m))throw new AppError('Este marco já tem manutenção registrada ou em andamento. Atualize a tela.',409);
 throw e;
}

/* ───────────── leituras ───────────── */

/** Leitura mais recente de cada equipamento (horímetro e odômetro) e o ritmo de uso dos últimos 30 dias. */
async function meters(ex:Executor=db()){
 const [latest,recent]=await Promise.all([
  ex.all('SELECT DISTINCT ON (equipment_id,kind) equipment_id,kind,value::float8 value,read_at,source FROM equipment_meter ORDER BY equipment_id,kind,read_at::timestamptz DESC,value DESC'),
  ex.all("SELECT equipment_id,kind,value::float8 value,read_at FROM equipment_meter WHERE read_at::timestamptz > now() - interval '31 days'"),
 ]);
 const get=(eq:string,kind:string)=>latest.find(r=>r.equipment_id===eq&&r.kind===kind)||null;
 const rate=(eq:string,kind:string)=>usageRate(recent.filter(r=>r.equipment_id===eq&&r.kind===kind).map(r=>({value:Number(r.value),readAt:r.read_at})));
 return {latest,get,rate};
}

/* ───────────── ciclos ───────────── */

const cyclePlan=(p:Row):CyclePlan=>({method:p.method,interval:Number(p.interval_value),tolerance:Number(p.tolerance_value),anchorDate:p.anchor_date,anchorReading:p.anchor_reading==null?null:Number(p.anchor_reading),cycleMode:p.cycle_mode});
const cycleRecords=(records:Row[],planId:string):CycleRecord[]=>records.filter(r=>r.plan_id===planId&&r.status!=='anulada').map(r=>({id:r.id,cycle:r.cycle,status:r.status,endedAt:r.ended_at,reading:r.reading==null?null:Number(r.reading)}));
const RANK:Record<CycleStatus,number>={em_dia:0,sem_leitura:1,pendente:2,atrasada:3};

/** Situação de todos os critérios ativos (painel, painel central e avisos). */
export async function preventiveRows(ex:Executor=db()){
 const [plans,records,m]=await Promise.all([
  ex.all(`SELECT p.*,e.tag,e.description equipment_description,e.type_id,t.name type_name FROM maintenance_plans p JOIN equipment e ON e.id=p.equipment_id LEFT JOIN equipment_types t ON t.id=e.type_id
   WHERE p.active=1 AND e.active=1 ORDER BY e.tag,p.name`),
  ex.all("SELECT id,plan_id,cycle,status,started_at,ended_at,reading::float8 reading,responsible_name FROM maintenance_records WHERE kind='preventiva' AND status<>'anulada'"),
  meters(ex),
 ]);
 const today=localDay(Date.now());
 return plans.map(p=>{
  const method=p.method as Method;
  const meter=method==='dias'?null:m.get(p.equipment_id,method);
  const res=computeCycle(cyclePlan(p),cycleRecords(records,p.id),{current:meter?Number(meter.value):null,today,rate:meter?m.rate(p.equipment_id,method):null});
  const open=records.find(r=>r.id===res.openRecordId)||null;
  const last=records.filter(r=>r.plan_id===p.id&&r.status==='concluida').sort((a,b)=>b.cycle-a.cycle)[0]||null;
  const stale=method!=='dias'&&(!meter||Date.now()-Date.parse(meter.read_at)>15*24*HOUR);
  return {planId:p.id,equipmentId:p.equipment_id,tag:p.tag,equipmentDescription:p.equipment_description,typeId:p.type_id,typeName:p.type_name,name:p.name,method,unit:unitOf(method),
   interval:Number(p.interval_value),tolerance:Number(p.tolerance_value),cycleMode:p.cycle_mode,anchor:method==='dias'?p.anchor_date:Number(p.anchor_reading),
   status:res.status,current:res.current,currentLabel:res.current==null?null:markLabel(method,res.current),readingAt:meter?.read_at||null,readingSource:meter?.source||null,stale,
   target:res.target,targetDue:markLabel(method,res.marks.find(x=>x.cycle===res.target)?.due??res.firstOpenDue),firstOpen:res.firstOpen,firstOpenLabel:markLabel(method,res.firstOpenDue),
   remaining:res.remaining,projectedDate:res.projectedDay==null?null:dateOf(res.projectedDay),segment:res.segment,
   marks:res.marks,openRecord:open?{id:open.id,cycle:open.cycle,startedAt:open.started_at,responsible:open.responsible_name}:null,
   lastDone:last?{cycle:last.cycle,endedAt:last.ended_at}:null,
   tasks:p.tasks,attention:p.attention,nonconformities:p.nonconformities,estimatedMinutes:p.estimated_minutes};
 });
}

/** Horas de manutenção concluídas (duração e homem-hora) no período. */
async function hoursOf(kind:'preventiva'|'corretiva'|null,days:number|null){
 const r=await first(`SELECT count(*)::int n,coalesce(sum(extract(epoch FROM (ended_at::timestamptz-started_at::timestamptz))),0)::float8 s,
  coalesce(sum(extract(epoch FROM (ended_at::timestamptz-started_at::timestamptz))*(1+cardinality(team_ids))),0)::float8 hh
  FROM maintenance_records WHERE status='concluida'${kind?' AND kind=?':''}${days?" AND ended_at::timestamptz > now() - make_interval(days => ?)":''}`,...[kind,days].filter(v=>v!=null));
 return {count:r!.n as number,hours:Math.round(r!.s/36)/100,manHours:Math.round(r!.hh/36)/100};
}
const periodDays=(v:string|null)=>v==='todos'?null:[7,30,90,365].includes(Number(v))?Number(v):30;

export async function maintenancePanel(member:Member,url:URL){
 const a=await requireAny(member,[...VIEW]) as Actor;
 const days=periodDays(url.searchParams.get('periodo'));
 const [rows,hours,types,operators]=await Promise.all([preventiveRows(),hoursOf('preventiva',days),all('SELECT id,name FROM equipment_types WHERE active=1 ORDER BY name'),all('SELECT id,name FROM operators WHERE active=1 ORDER BY name')]);
 // Cartões por equipamento: vale a pior situação entre os critérios dele.
 const worst=new Map<string,CycleStatus>();
 for(const r of rows){const w=worst.get(r.equipmentId);if(!w||RANK[r.status]>RANK[w])worst.set(r.equipmentId,r.status);}
 const count=(s:CycleStatus)=>[...worst.values()].filter(v=>v===s).length;
 return {rows,types,operators,cards:{equipment:worst.size,emDia:count('em_dia'),pendentes:count('pendente'),atrasados:count('atrasada'),semLeitura:count('sem_leitura'),hours},
  period:days,canEdit:canMaintain(a),today:dateOf(localDay(Date.now())),generatedAt:now()};
}

/* ───────────── critérios ───────────── */

export async function maintenanceCriteria(member:Member){
 const a=await requireAny(member,['manutencao']) as Actor;
 const [equipment,types,plans,records,m,operators]=await Promise.all([
  all('SELECT e.id,e.tag,e.description,e.type_id,e.active,t.name type_name FROM equipment e LEFT JOIN equipment_types t ON t.id=e.type_id ORDER BY e.tag'),
  all('SELECT id,name FROM equipment_types ORDER BY name'),
  all('SELECT * FROM maintenance_plans ORDER BY name'),
  all("SELECT plan_id,count(*)::int n FROM maintenance_records WHERE kind='preventiva' AND status<>'anulada' GROUP BY plan_id"),
  meters(),
  all('SELECT id,name,active FROM operators ORDER BY name'),
 ]);
 return {equipment:equipment.map(e=>({...e,horimetro:m.get(e.id,'horimetro'),odometro:m.get(e.id,'odometro')})),types,operators,
  plans:plans.map((p):Row=>({...p,interval_value:Number(p.interval_value),tolerance_value:Number(p.tolerance_value),anchor_reading:p.anchor_reading==null?null:Number(p.anchor_reading),records:records.find(r=>r.plan_id===p.id)?.n||0,preview:previewMarks(cyclePlan(p))})),
  canEdit:canMaintain(a),generatedAt:now()};
}

async function savePlan(a:Actor,b:Row){
 const old=b.id?await first('SELECT * FROM maintenance_plans WHERE id=?',idOf(b.id,'Critério')):null;
 if(b.id&&!old)throw new AppError('Critério não encontrado.',404);
 if(old&&b.version!==old.version)throw new AppError('Este critério foi alterado por outra pessoa. Atualize a tela.',409);
 const equipment=await first('SELECT id,tag,active FROM equipment WHERE id=?',old?.equipment_id||idOf(b.equipmentId,'Equipamento'));
 if(!equipment)throw new AppError('Equipamento não encontrado.',404);
 if(!old&&!equipment.active)throw new AppError('Equipamento inativo.');
 const name=required(b.name,'Nome do plano',120);
 const method=b.method as Method;if(!METHODS.includes(method))throw new AppError('Escolha o método: tempo corrido (dias), horímetro ou odômetro.');
 const interval=method==='dias'?num(b.interval,'Intervalo (dias)',1,3650):num(b.interval,'Intervalo',0.1,10000000);
 if(method==='dias'&&!Number.isInteger(interval))throw new AppError('Intervalo em dias deve ser um número inteiro.');
 const tolerance=num(b.tolerance??0,'Abrangência',0,10000000);
 if(method==='dias'&&!Number.isInteger(tolerance))throw new AppError('Abrangência em dias deve ser um número inteiro.');
 if(tolerance>interval)throw new AppError('A abrangência não pode ser maior que o intervalo.');
 const anchorDate=method==='dias'?isoDay(b.anchorDate):null;
 const anchorReading=method==='dias'?null:num(b.anchorReading,'Leitura do marco zero',0);
 const cycleMode=b.cycleMode==='execucao'?'execucao':'fixo';
 const tasks=textList(b.tasks,'Itens do plano');if(!tasks.length)throw new AppError('Informe ao menos um item do plano de manutenção.');
 const attention=textList(b.attention,'Pontos de atenção'),nonconformities=textList(b.nonconformities,'Principais inconformidades');
 const estimated=b.estimatedMinutes==null||b.estimatedMinutes===''?null:Math.round(num(b.estimatedMinutes,'Duração estimada',1,100000));
 const active=b.active===false?0:1;
 const records=old?(await first("SELECT count(*)::int n FROM maintenance_records WHERE plan_id=? AND status<>'anulada'",old.id))!.n:0;
 // Mudar a regra do ciclo muda os marcos: exige motivo (auditoria com antes e depois).
 const ruleChanged=old&&(old.method!==method||Number(old.interval_value)!==interval||Number(old.tolerance_value)!==tolerance||old.anchor_date!==anchorDate||(old.anchor_reading==null?null:Number(old.anchor_reading))!==anchorReading||old.cycle_mode!==cycleMode);
 if(old&&records&&old.method!==method)throw new AppError('Este critério já tem manutenções registradas: o método não muda. Inative-o e cadastre um novo critério.',409);
 const reason=ruleChanged?required(b.reason,'Motivo da mudança da regra do ciclo',500):text(b.reason,500);
 const pid=old?.id||id(),t=now();
 await db().tx(async tx=>{
  if(old){
   const changed=await tx.run(`UPDATE maintenance_plans SET name=?,method=?,interval_value=?,tolerance_value=?,anchor_date=?,anchor_reading=?,cycle_mode=?,tasks=?::text::jsonb,attention=?::text::jsonb,nonconformities=?::text::jsonb,estimated_minutes=?,active=?,version=version+1,updated_at=? WHERE id=? AND version=?`,
    name,method,interval,tolerance,anchorDate,anchorReading,cycleMode,JSON.stringify(tasks),JSON.stringify(attention),JSON.stringify(nonconformities),estimated,active,t,pid,old.version);
   if(!changed)throw new AppError('Este critério foi alterado por outra pessoa. Atualize a tela.',409);
  }else await tx.run(`INSERT INTO maintenance_plans(id,equipment_id,name,method,interval_value,tolerance_value,anchor_date,anchor_reading,cycle_mode,tasks,attention,nonconformities,estimated_minutes,active,created_at,created_by,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?::text::jsonb,?::text::jsonb,?::text::jsonb,?,?,?,?,?)`,
   pid,equipment.id,name,method,interval,tolerance,anchorDate,anchorReading,cycleMode,JSON.stringify(tasks),JSON.stringify(attention),JSON.stringify(nonconformities),estimated,active,t,a.id,t);
  await audit(tx,a,old?'Manutenção: critério atualizado':'Manutenção: critério cadastrado',pid,{tag:equipment.tag,reason:reason||undefined,before:old?{name:old.name,method:old.method,interval:Number(old.interval_value),tolerance:Number(old.tolerance_value),anchorDate:old.anchor_date,anchorReading:old.anchor_reading,cycleMode:old.cycle_mode,active:old.active}:null,after:{name,method,interval,tolerance,anchorDate,anchorReading,cycleMode,active}});
 }).catch(e=>{if(/maintenance_plans_name_key/.test((e as Error).message))throw new AppError('Este equipamento já tem um critério com este nome.',409);throw e;});
 return {id:pid,message:old?'Critério atualizado.':`Critério cadastrado. 1º marco: ${previewMarks({method,interval,tolerance,anchorDate,anchorReading,cycleMode},1)[0]}.`};
}

/* ───────────── registros ───────────── */

async function operatorsOf(ids:unknown,label:string){
 if(ids==null)return [] as Row[];
 if(!Array.isArray(ids)||ids.length>30)throw new AppError(`${label}: seleção inválida.`);
 const list=[...new Set(ids.map(v=>idOf(v,label)))];
 const rows=list.length?await all('SELECT id,name,active FROM operators WHERE id = ANY(?::text[])',list):[];
 if(rows.length!==list.length)throw new AppError(`${label}: colaborador inexistente.`);
 return rows;
}
async function responsibleOf(b:Row){
 if(b.responsibleId){const r=await first('SELECT id,name,active FROM operators WHERE id=?',idOf(b.responsibleId,'Responsável'));if(!r)throw new AppError('Responsável não encontrado.',404);if(!r.active)throw new AppError('Responsável inativo.');return {id:r.id as string,name:r.name as string};}
 return {id:null,name:required(b.responsibleName,'Responsável',120)};
}
/** Data e hora completas com fuso (mesma regra do planejamento). */
function instant(value:unknown,label:string){
 if(value==null||value==='')return null;
 if(typeof value!=='string'||value.length>40||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)||!/(Z|[+-]\d{2}:\d{2})$/.test(value))throw new AppError(`${label}: informe data e hora completas.`);
 const d=new Date(value);if(!Number.isFinite(d.valueOf()))throw new AppError(`${label}: data inválida.`);
 const y=d.getUTCFullYear();if(y<2000||y>2100)throw new AppError(`${label}: ano ${y} fora da faixa aceita (2000 a 2100).`);
 return d.toISOString();
}
export const when=(value:unknown,label:string)=>{const v=instant(value,label);if(!v)throw new AppError(`${label}: informe data e hora.`);if(Date.parse(v)>Date.now()+5*60000)throw new AppError(`${label}: não pode estar no futuro.`);return v;};
/** Como `when`, mas vazio fica em branco. */
const whenOptional=(value:unknown,label:string)=>value==null||value===''?null:when(value,label);

/** Para a operação: o equipamento fica bloqueado para reservas e início de etapas até o fim da manutenção. Avisa "equipamento bloqueado";
 * a corretiva passa `'corretiva_aberta'` (quem recebe o aviso dela, que já diz "equipamento parado", não recebe os dois). */
async function stopEquipment(tx:Executor,a:Member,equipmentId:string,reason:string,ref:string,skipIfGets?:AlertType){
 const iid=id();
 await tx.run("INSERT INTO equipment_impediments(id,equipment_id,kind,reason,source_ref,opened_at,opened_by,opened_by_name) VALUES(?,?,'manutencao',?,?,?,?,?)",iid,equipmentId,reason,ref,now(),a.id,a.name);
 await equipmentBlocked(tx,a,equipmentId,iid,reason,skipIfGets);
 return iid;
}
/** Liberação técnica do impedimento pela Manutenção: a parada das corretivas abertas ligadas a ele termina aqui. */
async function release(tx:Executor,a:Actor,impedimentId:string,reason:string,evidence:string){
 const t=now();
 const n=await tx.run('UPDATE equipment_impediments SET released_at=?,released_by=?,released_by_name=?,release_reason=?,release_evidence=? WHERE id=? AND released_at IS NULL',t,a.id,a.name,reason,evidence,impedimentId);
 if(n){
  await endDowntime(tx,impedimentId,t);
  const imp=(await tx.first<{equipment_id:string}>('SELECT equipment_id FROM equipment_impediments WHERE id=?',impedimentId))!;
  await equipmentReleased(tx,a,imp.equipment_id,impedimentId,reason);
 }
 return n;
}
/** O equipamento voltou a operar na liberação técnica do impedimento: termina a parada das corretivas em andamento
 * ligadas a ele, mesmo sem concluí-las. Uma parada que começa depois da liberação (início informado à frente)
 * continua aberta e termina na conclusão. Registro sem parada (início nulo) não muda. */
export async function endDowntime(tx:Executor,impedimentId:string,at:string):Promise<number>{
 return tx.run("UPDATE maintenance_records SET downtime_end=? WHERE impediment_id=? AND status='em_andamento' AND downtime_end IS NULL AND downtime_start::timestamptz < ?::timestamptz",at,impedimentId,at);
}
/** Congelamentos do mesmo equipamento em fila: duas conclusões simultâneas não deixam de ver uma à outra. */
const lockEquipment=(tx:Executor,equipmentId:string)=>tx.run('SELECT 1 FROM equipment WHERE id=? FOR UPDATE',equipmentId);
/** Linha da jornada (`columns` da tabela maintenance_settings). `undefined` quando a tabela ainda não existe: o código pode ir ao ar
 * antes da migração 0040. Só "tabela inexistente" (42P01) é tolerado; qualquer outro erro continua falhando. O `to_regclass` evita
 * o erro dentro de uma transação, que a deixaria abortada. */
export async function jornadaRow(ex:Executor,columns:string):Promise<Row|null|undefined>{
 if(!(await ex.first("SELECT to_regclass('maintenance_settings') t"))?.t)return undefined;
 try{return (await ex.first(`SELECT ${columns} FROM maintenance_settings WHERE id=?`,'frota'))??null;}
 catch(e){if((e as {code?:string}).code==='42P01')return undefined;throw e;}
}
/** Jornada da frota (janela diária de trabalho); sem linha ou sem a tabela (migração ainda não aplicada), a padrão. Passa por
 * `jornadaOf`: valor inválido no banco falha alto em vez de virar 00:00 sem aviso. */
export async function jornadaSetting(ex:Executor):Promise<Jornada>{
 const row=await jornadaRow(ex,'jornada_start,jornada_end');
 return row?jornadaOf({start:row.jornada_start,end:row.jornada_end}):DEFAULT_JORNADA;
}
/** Horas paradas da corretiva sem a parte já congelada em outra corretiva do mesmo equipamento (não anulada, com
 * `lost_hours`) e o lucro cessante pelo valor/hora atual do tipo. São gravados ao concluir e não mudam. Paradas
 * ainda abertas não entram: elas descontam esta quando congelarem. */
async function frozenLoss(tx:Executor,equipmentId:string,own:Span){
 const frozen=await tx.all("SELECT id,downtime_start,downtime_end FROM maintenance_records WHERE equipment_id=? AND status<>'anulada' AND lost_hours IS NOT NULL AND id<>?",equipmentId,own.id);
 const type=await tx.first('SELECT t.hourly_cents FROM equipment e LEFT JOIN equipment_types t ON t.id=e.type_id WHERE e.id=?',equipmentId);
 const hours=exclusiveHours(own,frozen.map(o=>({id:o.id,start:o.downtime_start,end:o.downtime_end})),now(),await jornadaSetting(tx));
 const cents=lostCents(hours,type?.hourly_cents??null);
 if(cents!=null&&cents>INT_MAX)throw new AppError('Lucro cessante acima do limite: confira o valor/hora do tipo.');
 return {hours,cents};
}

/** Ação da auditoria da corretiva aberta por outra tela: a NC crítica (que o operador também grava, ao concluir o
 * checklist) e a não conformidade comum tratada na Manutenção; sem `trigger`, "corretiva iniciada". */
const OPENED_BY={nc_critica:'Manutenção: corretiva aberta por NC crítica',nc_comum:'Manutenção: corretiva aberta por não conformidade'} as const;

/** Aviso da corretiva aberta (a que nasce de NC crítica não avisa: o aviso da NC já cobriu). */
const correctiveAlert=(tx:Executor,a:Member,rid:string,tag:string,equipmentId:string,failure:string,origin:Origin,stopped:boolean)=>emitAlert(tx,{type:'corretiva_aberta',dedupeKey:'corretiva_aberta:'+rid,title:`Corretiva aberta · ${tag}`,
 detail:`${failure||'Falha não descrita'} · ${ORIGIN_LABEL[origin]??origin} · ${stopped?'equipamento parado':'sem parada'}`,refs:{registro:rid,equipment:equipmentId},actorId:a.id});

/** Abre uma corretiva em andamento a partir de outra tela (checklist do equipamento, não conformidade comum).
 * O responsável é quem abriu. Parada: começa na falha informada (ou no início); com a chave `impedimentId`, adota
 * esse impedimento (nulo quando já foi liberado, e aí vem o fim da parada); sem a chave, impede o equipamento até o
 * fim, como a corretiva aberta pela tela. Sem parada, nada de impedimento. `trigger` escolhe a ação da auditoria. */
export async function openCorrective(tx:Executor,a:Member,o:{equipmentId:string,origin:Origin,failure:string,reading:number|null,stopped:boolean,startedAt?:string|null,downtimeStart?:string|null,downtimeEnd?:string|null,impedimentId?:string|null,checklistInstanceId?:string|null,checklistQuestionId?:string|null,operationKey:string,trigger?:keyof typeof OPENED_BY}):Promise<string>{
 const e=await tx.first('SELECT id,tag FROM equipment WHERE id=?',o.equipmentId);
 if(!e)throw new AppError('Equipamento não encontrado.',404);
 const rid=id(),t=now(),startedAt=o.startedAt||o.downtimeStart||t;
 const downtimeStart=o.stopped?o.downtimeStart||startedAt:null,downtimeEnd=o.stopped?o.downtimeEnd||null:null;
 const impediment=!o.stopped?null:'impedimentId' in o?o.impedimentId??null
  :await stopEquipment(tx,a,e.id,`Em manutenção corretiva${o.failure?': '+o.failure.slice(0,200):''}`,rid,'corretiva_aberta');
 await tx.run(`INSERT INTO maintenance_records(id,kind,equipment_id,status,started_at,responsible_name,reading,reading_kind,failure,stopped,impediment_id,origin,checklist_instance_id,checklist_question_id,downtime_start,downtime_end,operation_key,created_at,created_by,created_by_name)
  VALUES(?,'corretiva',?,'em_andamento',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,rid,e.id,startedAt,a.name,o.reading,o.reading==null?null:'horimetro',o.failure,o.stopped?1:0,impediment,
  o.origin,o.checklistInstanceId??null,o.checklistQuestionId??null,downtimeStart,downtimeEnd,o.operationKey,t,a.id,a.name);
 await audit(tx,a,o.trigger?OPENED_BY[o.trigger]:'Manutenção: corretiva iniciada',rid,
  {tag:e.tag,origin:o.origin,startedAt,stopped:o.stopped,downtimeStart,downtimeEnd,impediment,checklist:o.checklistInstanceId||undefined});
 if(o.trigger!=='nc_critica')await correctiveAlert(tx,a,rid,e.tag,e.id,o.failure,o.origin,o.stopped);
 return rid;
}

async function startPreventive(a:Actor,b:Row){
 const key=required(b.operationKey,'Identificador da operação',100);
 const again=await first('SELECT id FROM maintenance_records WHERE operation_key=?',key);if(again)return {id:again.id,repeated:true};
 const planId=idOf(b.planId,'Critério');
 const startedAt=when(b.startedAt,'Início');
 const resp=await responsibleOf(b),team=await operatorsOf(b.teamIds,'Equipe');
 try{
  return await db().tx(async tx=>{
   const plan=await tx.first('SELECT p.*,e.tag,e.active equipment_active FROM maintenance_plans p JOIN equipment e ON e.id=p.equipment_id WHERE p.id=? FOR UPDATE OF p',planId);
   if(!plan)throw new AppError('Critério não encontrado.',404);
   if(!plan.active||!plan.equipment_active)throw new AppError('Critério ou equipamento inativo.',409);
   const row=(await preventiveRows(tx)).find(r=>r.planId===plan.id)!;
   if(row.openRecord)throw new AppError(`Já há uma preventiva em andamento neste critério (marco ${row.openRecord.cycle}).`,409);
   if(b.cycle!=null&&Number(b.cycle)!==row.target)throw new AppError('Os marcos mudaram desde que a tela foi aberta. Atualize e tente de novo.',409);
   const rid=id(),t=now();
   const impediment=b.stopped?await stopEquipment(tx,a,plan.equipment_id,`Em manutenção preventiva: ${plan.name}`,rid):null;
   await tx.run(`INSERT INTO maintenance_records(id,kind,equipment_id,plan_id,cycle,due_label,status,started_at,responsible_id,responsible_name,team_ids,items,stopped,impediment_id,operation_key,created_at,created_by,created_by_name)
    VALUES(?,'preventiva',?,?,?,?,'em_andamento',?,?,?,?::text[],?::text::jsonb,?,?,?,?,?,?)`,rid,plan.equipment_id,plan.id,row.target,row.targetDue,startedAt,resp.id,resp.name,team.map(x=>x.id),JSON.stringify((plan.tasks as string[]).map(text=>({text,done:false}))),b.stopped?1:0,impediment,key,t,a.id,a.name);
   await audit(tx,a,'Manutenção: preventiva iniciada',rid,{tag:plan.tag,plan:plan.name,cycle:row.target,due:row.targetDue,startedAt,stopped:!!b.stopped});
   return {id:rid,message:`Preventiva do marco ${row.target} (${row.targetDue}) iniciada${b.stopped?'; equipamento bloqueado para reservas até o fim':''}.`};
  });
 }catch(e){dbError(e);}
}

async function createCorrective(a:Actor,b:Row){
 const key=required(b.operationKey,'Identificador da operação',100);
 const again=await first('SELECT id FROM maintenance_records WHERE operation_key=?',key);if(again)return {id:again.id,repeated:true};
 const equipment=await first('SELECT id,tag,active FROM equipment WHERE id=?',idOf(b.equipmentId,'Equipamento'));
 if(!equipment)throw new AppError('Equipamento não encontrado.',404);
 const origin=originOf(b.origin);
 const startedAt=when(b.startedAt,'Início'),endedAt=b.endedAt?when(b.endedAt,'Fim'):null;
 if(endedAt&&Date.parse(endedAt)<=Date.parse(startedAt))throw new AppError('O fim da manutenção deve ser depois do início.');
 // Parada: aberta, começa na falha informada (ou no início) e impede o equipamento até o fim; registrada já
 // concluída, informa o início e o fim e não impede nada. Sem "parado", não há parada.
 const stopped=!!b.stopped;
 const downtimeStart=!stopped?null:endedAt?when(b.downtimeStart,'Início da parada'):whenOptional(b.downtimeStart,'Início da parada')||startedAt;
 const downtimeEnd=stopped&&endedAt?when(b.downtimeEnd,'Fim da parada'):null;
 if(downtimeEnd&&Date.parse(downtimeEnd)<=Date.parse(downtimeStart!))throw new AppError('O fim da parada deve ser depois do início.');
 const points=textList(b.points,'Pontos manutenidos',80,500);
 if(endedAt&&!points.length)throw new AppError('Informe ao menos um ponto manutenido.');
 const resp=await responsibleOf(b),team=await operatorsOf(b.teamIds,'Equipe');
 const notes=text(b.notes,4000),failure=text(b.failure,1000);
 const reading=readingOf(b);
 const parts=costOf(b.partsCost,PARTS),labor=costOf(b.laborCost,LABOR);
 try{
  return await db().tx(async tx=>{
   const rid=id(),t=now();
   if(endedAt)await lockEquipment(tx,equipment.id);// concluída: congela horas e libera impedimentos (equipamento → registro → impedimento)
   const impediment=stopped&&!endedAt?await stopEquipment(tx,a,equipment.id,`Em manutenção corretiva${failure?': '+failure.slice(0,200):''}`,rid,'corretiva_aberta'):null;
   const loss=downtimeEnd?await frozenLoss(tx,equipment.id,{id:rid,start:downtimeStart!,end:downtimeEnd}):null;
   await tx.run(`INSERT INTO maintenance_records(id,kind,equipment_id,status,started_at,ended_at,responsible_id,responsible_name,team_ids,reading,reading_kind,items,notes,failure,stopped,impediment_id,late,operation_key,created_at,created_by,created_by_name,closed_at,closed_by,closed_by_name,
    origin,downtime_start,downtime_end,parts_cents,labor_cents,lost_hours,lost_cents)
    VALUES(?,'corretiva',?,?,?,?,?,?,?::text[],?,?,?::text::jsonb,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,rid,equipment.id,endedAt?'concluida':'em_andamento',startedAt,endedAt,resp.id,resp.name,team.map(x=>x.id),reading?.value??null,reading?.kind??null,
    JSON.stringify(points.map(text=>({text}))),notes,failure,stopped?1:0,impediment,endedAt&&Date.now()-Date.parse(endedAt)>24*HOUR?1:0,key,t,a.id,a.name,endedAt?t:null,endedAt?a.id:null,endedAt?a.name:null,
    origin,downtimeStart,downtimeEnd,parts,labor,loss?.hours??null,loss?.cents??null);
   if(reading&&endedAt)await insertReading(tx,a,equipment.id,reading.kind,reading.value,endedAt,'manutencao',rid,'Leitura na manutenção corretiva');
   const released=endedAt?await releaseOthers(tx,a,equipment.id,b,rid):0;
   if(!endedAt)await correctiveAlert(tx,a,rid,equipment.tag,equipment.id,failure,origin,stopped);
   await audit(tx,a,endedAt?'Manutenção: corretiva registrada':'Manutenção: corretiva iniciada',rid,{tag:equipment.tag,origin,startedAt,endedAt,points:points.length,stopped,downtimeStart,downtimeEnd,
    lostHours:loss?.hours,lostCents:loss?.cents,parts,labor,released});
   return {id:rid,message:endedAt?`Corretiva de ${equipment.tag} registrada${released?' e equipamento liberado':''}.`:`Corretiva de ${equipment.tag} aberta${impediment?'; equipamento bloqueado para reservas até o fim':''}.`};
  });
 }catch(e){dbError(e);}
}

function readingOf(b:Row){
 if(b.reading==null||b.reading==='')return null;
 const kind=b.readingKind;if(kind!=='horimetro'&&kind!=='odometro')throw new AppError('Informe se a leitura é de horímetro ou odômetro.');
 return {kind:kind as 'horimetro'|'odometro',value:num(b.reading,'Leitura',0)};
}
/** Leitura de horímetro ou odômetro (a trava do banco confere a ordem e o ritmo). Também usada pelo checklist do equipamento. */
export async function insertReading(tx:Executor,a:Member,equipmentId:string,kind:string,value:number,readAt:string,source:'manual'|'manutencao'|'checklist',recordId:string|null,note:string){
 const rid=id();
 await tx.run('INSERT INTO equipment_readings(id,equipment_id,kind,value,read_at,registered_at,source,record_id,note,author_id,author_name) VALUES(?,?,?,?,?,?,?,?,?,?,?)',rid,equipmentId,kind,value,readAt,now(),source,recordId,note,a.id,a.name);
 return rid;
}
/** Liberação técnica de outros impedimentos do equipamento (ex.: NC crítica) ao fim da manutenção. */
async function releaseOthers(tx:Executor,a:Actor,equipmentId:string,b:Row,recordId:string){
 if(!Array.isArray(b.releaseImpedimentIds)||!b.releaseImpedimentIds.length)return 0;
 const reason=required(b.releaseReason,'Justificativa da liberação técnica',500);
 let n=0;
 for(const iid of b.releaseImpedimentIds.slice(0,10)){
  const imp=await tx.first('SELECT id,kind,reason FROM equipment_impediments WHERE id=? AND equipment_id=? AND released_at IS NULL',idOf(iid,'Impedimento'),equipmentId);
  if(!imp)throw new AppError('Impedimento não encontrado ou já liberado. Atualize a tela.',409);
  n+=await release(tx,a,imp.id,reason,`Registro de manutenção ${recordId.slice(0,8)}`);
  await audit(tx,a,'Condição técnica: liberação técnica',equipmentId,{impediment:imp.id,reason,evidence:`Registro de manutenção ${recordId}`});
 }
 return n;
}

/** Trava o equipamento do registro antes de travar o registro (o equipamento do registro não muda). Registro inexistente: nada a travar, lockRecord dá o 404. */
async function lockEquipmentOf(tx:Executor,recordId:string){
 const r=await tx.first<{equipment_id:string}>('SELECT equipment_id FROM maintenance_records WHERE id=?',recordId);
 if(r)await lockEquipment(tx,r.equipment_id);
}
async function lockRecord(tx:Executor,recordId:string){
 const r=await tx.first('SELECT r.*,p.method,p.name plan_name,e.tag FROM maintenance_records r LEFT JOIN maintenance_plans p ON p.id=r.plan_id JOIN equipment e ON e.id=r.equipment_id WHERE r.id=? FOR UPDATE OF r',recordId);
 if(!r)throw new AppError('Registro de manutenção não encontrado.',404);
 return r;
}

/** Itens executados (preventiva: textos do registro, marcação vinda da tela) ou pontos (corretiva). */
function itemsFor(r:Row,raw:unknown){
 if(r.kind==='preventiva'){
  const done=Array.isArray(raw)?raw:[];
  return (r.items as Row[]).map((it,i)=>({text:it.text,done:!!(done[i] as Row)?.done}));
 }
 return textList(Array.isArray(raw)?raw.map(x=>typeof x==='string'?x:(x as Row)?.text):raw,'Pontos manutenidos',80,500).map(text=>({text}));
}

async function updateRecord(a:Actor,b:Row){
 return db().tx(async tx=>{
  const r=await lockRecord(tx,idOf(b.id,'Registro'));
  if(r.status!=='em_andamento')throw new AppError('Só manutenções em andamento podem ser alteradas.',409);
  const items=b.items===undefined?r.items:itemsFor(r,b.items);
  const ncs=b.nonconformities===undefined?r.nonconformities:textList(b.nonconformities,'Inconformidades encontradas',60,300);
  const team=b.teamIds===undefined?r.team_ids:(await operatorsOf(b.teamIds,'Equipe')).map(x=>x.id);
  await tx.run('UPDATE maintenance_records SET items=?::text::jsonb,nonconformities=?::text::jsonb,notes=?,failure=?,team_ids=?::text[] WHERE id=?',JSON.stringify(items),JSON.stringify(ncs),b.notes===undefined?r.notes:text(b.notes,4000),b.failure===undefined?r.failure:text(b.failure,1000),team,r.id);
  return {ok:true};
 });
}

async function addNote(a:Actor,b:Row){
 const note=required(b.text,'Apontamento',2000);
 return db().tx(async tx=>{
  const recordId=idOf(b.id,'Registro');
  await lockEquipmentOf(tx,recordId);
  const r=await lockRecord(tx,recordId);
  if(r.status==='anulada')throw new AppError('Registro anulado.',409);
  const nid=id();
  await tx.run('INSERT INTO maintenance_notes(id,record_id,text,noted_at,author_id,author_name) VALUES(?,?,?,?,?,?)',nid,r.id,note,now(),a.id,a.name);
  await audit(tx,a,'Manutenção: apontamento registrado',r.id,{tag:r.tag,late:r.status==='concluida'});
  return {id:nid,message:'Apontamento registrado.'};
 });
}

async function finish(a:Actor,b:Row){
 const endedAt=when(b.endedAt,'Fim'),recordId=idOf(b.id,'Registro');
 // Custos da corretiva (opcionais): campo ausente mantém o que havia.
 const parts=b.partsCost===undefined?undefined:costOf(b.partsCost,PARTS),labor=b.laborCost===undefined?undefined:costOf(b.laborCost,LABOR);
 try{
  return await db().tx(async tx=>{
   // Ordem de travas: equipamento → registro → impedimento. O equipamento serializa as horas congeladas e as liberações (e o aviso de liberado).
   await lockEquipmentOf(tx,recordId);
   const r=await lockRecord(tx,recordId);
   if(r.status==='concluida')return {ok:true,repeated:true};
   if(r.status!=='em_andamento')throw new AppError('Este registro foi anulado.',409);
   if(Date.parse(endedAt)<=Date.parse(r.started_at))throw new AppError('O fim da manutenção deve ser depois do início.');
   const items=itemsFor(r,b.items);
   if(r.kind==='corretiva'&&!items.length)throw new AppError('Informe ao menos um ponto manutenido.');
   const ncs=textList(b.nonconformities,'Inconformidades encontradas',60,300);
   // Preventiva por horímetro/odômetro: a leitura no fim é obrigatória (base dos próximos marcos).
   const reading=r.kind==='preventiva'&&r.method!=='dias'
    ?{kind:r.method as 'horimetro'|'odometro',value:num(b.reading,`Leitura do ${r.method==='horimetro'?'horímetro':'odômetro'} no fim`,0)}
    :readingOf(b);
   // Corretiva concluída sem leitura: fica a que ela já tinha (o horímetro da falha, de quando foi aberta pelo
   // checklist ou por um grupo de NC). Leitura nova na conclusão substitui e entra nas leituras do equipamento.
   const kept=reading?{value:reading.value,kind:reading.kind}:r.kind==='corretiva'?{value:r.reading,kind:r.reading_kind}:{value:null,kind:null};
   const t=now(),late=Date.now()-Date.parse(endedAt)>24*HOUR?1:0;
   // Corretiva parada: a parada termina na liberação técnica ou na conclusão, o que veio primeiro. As horas
   // paradas e o lucro cessante congelam aqui.
   const corrective=r.kind==='corretiva',stop=corrective&&!!r.stopped&&!!r.downtime_start;
   const downtimeEnd:string|null=!stop?r.downtime_end:r.downtime_end&&Date.parse(r.downtime_end)<Date.parse(endedAt)?r.downtime_end:endedAt;
   if(stop&&Date.parse(downtimeEnd!)<=Date.parse(r.downtime_start))throw new AppError('O fim da manutenção deve ser depois do início da parada.');
   const loss=stop?await frozenLoss(tx,r.equipment_id,{id:r.id,start:r.downtime_start,end:downtimeEnd}):null;
   const partsCents=corrective&&parts!==undefined?parts:r.parts_cents,laborCents=corrective&&labor!==undefined?labor:r.labor_cents;
   await tx.run(`UPDATE maintenance_records SET status='concluida',ended_at=?,items=?::text::jsonb,nonconformities=?::text::jsonb,notes=?,failure=?,reading=?,reading_kind=?,late=?,closed_at=?,closed_by=?,closed_by_name=?,
    downtime_end=?,lost_hours=?,lost_cents=?,parts_cents=?,labor_cents=? WHERE id=?`,
    endedAt,JSON.stringify(items),JSON.stringify(ncs),b.notes===undefined?r.notes:text(b.notes,4000),b.failure===undefined?r.failure:text(b.failure,1000),kept.value??null,kept.kind??null,late,t,a.id,a.name,
    downtimeEnd,loss?.hours??null,loss?.cents??null,partsCents,laborCents,r.id);
   if(reading)await insertReading(tx,a,r.equipment_id,reading.kind,reading.value,endedAt,'manutencao',r.id,r.kind==='preventiva'?`Preventiva: ${r.plan_name}`:'Manutenção corretiva');
   let released=0;
   if(r.impediment_id)released+=await release(tx,a,r.impediment_id,`Fim da manutenção ${r.kind}`,`Registro de manutenção ${r.id.slice(0,8)}`);
   released+=await releaseOthers(tx,a,r.equipment_id,b,r.id);
   const hours=Math.round((Date.parse(endedAt)-Date.parse(r.started_at))/36000)/100;
   await audit(tx,a,r.kind==='preventiva'?'Manutenção: preventiva concluída':'Manutenção: corretiva concluída',r.id,{tag:r.tag,plan:r.plan_name||undefined,cycle:r.cycle||undefined,endedAt,hours,done:items.filter(x=>(x as Row).done).length,nonconformities:ncs.length,released,late:!!late,
    downtimeEnd:stop?downtimeEnd:undefined,lostHours:loss?.hours,lostCents:loss?.cents,parts:corrective?partsCents:undefined,labor:corrective?laborCents:undefined});
   return {ok:true,hours,message:`Manutenção concluída: ${hours.toLocaleString('pt-BR')} h${released?' · equipamento liberado':''}${late?' · registrada como tardia':''}.`};
  });
 }catch(e){dbError(e);}
}

/** Custos de peças e de mão de obra lançados depois da conclusão: na corretiva concluída, só eles mudam, com
 * auditoria de antes e depois. Campo ausente mantém o que havia; vazio limpa, desde que o outro venha preenchido. */
async function saveCosts(a:Actor,b:Row){
 const recordId=idOf(b.id,'Registro');
 const parts=b.partsCost===undefined?undefined:costOf(b.partsCost,PARTS),labor=b.laborCost===undefined?undefined:costOf(b.laborCost,LABOR);
 if(parts==null&&labor==null)throw new AppError('Informe o custo de peças ou de mão de obra.');
 return db().tx(async tx=>{
  const r=await lockRecord(tx,recordId);
  if(r.kind!=='corretiva'||r.status!=='concluida')throw new AppError('Custos só se lançam em corretiva concluída.',409);
  const after={parts:parts===undefined?r.parts_cents:parts,labor:labor===undefined?r.labor_cents:labor};
  // Envio repetido com os mesmos valores (toque duplo) não grava nem audita de novo.
  if(after.parts===r.parts_cents&&after.labor===r.labor_cents)return {id:r.id,repeated:true,message:'Custos lançados.'};
  await tx.run('UPDATE maintenance_records SET parts_cents=?,labor_cents=? WHERE id=?',after.parts,after.labor,r.id);
  await audit(tx,a,'Manutenção: custos lançados',r.id,{tag:r.tag,before:{parts:r.parts_cents,labor:r.labor_cents},after});
  return {id:r.id,message:'Custos lançados.'};
 });
}

async function voidRecord(a:Actor,b:Row){
 if(!isManager(a))throw new AppError('Somente o gestor anula registros de manutenção.',403);
 const reason=required(b.reason,'Motivo da anulação',500);
 return db().tx(async tx=>{
  const recordId=idOf(b.id,'Registro');
  await lockEquipmentOf(tx,recordId);
  const r=await lockRecord(tx,recordId);
  if(r.status==='anulada')return {ok:true,repeated:true};
  await tx.run("UPDATE maintenance_records SET status='anulada',voided_at=?,voided_by=?,voided_by_name=?,void_reason=? WHERE id=?",now(),a.id,a.name,reason,r.id);
  if(r.impediment_id)await release(tx,a,r.impediment_id,'Registro de manutenção anulado: '+reason,`Registro de manutenção ${r.id.slice(0,8)}`);
  await audit(tx,a,'Manutenção: registro anulado',r.id,{tag:r.tag,kind:r.kind,cycle:r.cycle||undefined,reason});
  return {ok:true,message:r.kind==='preventiva'?'Registro anulado. O marco volta a ficar em aberto.':'Registro anulado.'};
 });
}

async function registerReading(a:Actor,b:Row){
 const equipment=await first('SELECT id,tag,active FROM equipment WHERE id=?',idOf(b.equipmentId,'Equipamento'));
 if(!equipment)throw new AppError('Equipamento não encontrado.',404);
 const kind=b.kind;if(kind!=='horimetro'&&kind!=='odometro')throw new AppError('Escolha horímetro ou odômetro.');
 const value=num(b.value,'Leitura',0),readAt=when(b.readAt,'Data da leitura'),note=text(b.note,300);
 try{
  return await db().tx(async tx=>{
   const rid=await insertReading(tx,a,equipment.id,kind,value,readAt,'manual',null,note);
   await audit(tx,a,'Manutenção: leitura registrada',equipment.id,{tag:equipment.tag,kind,value,readAt});
   return {id:rid,message:`Leitura de ${equipment.tag} registrada: ${value.toLocaleString('pt-BR')} ${kind==='horimetro'?'h':'km'}.`};
  });
 }catch(e){dbError(e);}
}

async function voidReading(a:Actor,b:Row){
 if(!isManager(a))throw new AppError('Somente o gestor anula leituras.',403);
 const reason=required(b.reason,'Motivo da anulação',500);
 return db().tx(async tx=>{
  const r=await tx.first('SELECT r.*,e.tag FROM equipment_readings r JOIN equipment e ON e.id=r.equipment_id WHERE r.id=? FOR UPDATE OF r',idOf(b.id,'Leitura'));
  if(!r)throw new AppError('Leitura não encontrada (leituras de abastecimento são corrigidas no próprio abastecimento).',404);
  if(r.voided_at)return {ok:true,repeated:true};
  await tx.run('UPDATE equipment_readings SET voided_at=?,voided_by=?,void_reason=? WHERE id=?',now(),a.id,reason,r.id);
  await audit(tx,a,'Manutenção: leitura anulada',r.equipment_id,{tag:r.tag,kind:r.kind,value:Number(r.value),readAt:r.read_at,reason});
  return {ok:true,message:'Leitura anulada.'};
 });
}

/** Tipo macro e valor/hora do tipo de equipamento: o gestor e a Manutenção mudam sem o acesso a Cadastros gerais,
 * só esses dois campos. Campo ausente mantém o que havia; vazio limpa. */
async function saveEquipmentType(a:Actor,b:Row){
 const old=await first('SELECT * FROM equipment_types WHERE id=?',idOf(b.id,'Tipo de equipamento'));
 if(!old)throw new AppError('Tipo de equipamento não encontrado.',404);
 const stale=()=>new AppError('Este cadastro foi alterado por outra pessoa. Atualize a tela e confira antes de salvar.',409);
 if(b.updatedAt!==undefined&&b.updatedAt!==old.updated_at)throw stale();
 const macroType=b.macroType===undefined?old.macro_type:macroOf(b.macroType);
 const hourly=b.hourlyValue===undefined?old.hourly_cents:hourlyCents(b.hourlyValue);
 await db().tx(async tx=>{
  // Os três valores andam juntos (CHECK da 0044): Spot novo refaz Recorrente e Fixo; Spot igual mantém os atuais.
  const d=hourly==null?null:derivedPrices(hourly),same=hourly===old.hourly_cents;
  const changed=await tx.run('UPDATE equipment_types SET macro_type=?,hourly_cents=?,recorrente_cents=?,fixo_cents=?,updated_at=? WHERE id=? AND updated_at=?',macroType,hourly,same?old.recorrente_cents:d?.recorrenteCents??null,same?old.fixo_cents:d?.fixoCents??null,now(),old.id,old.updated_at);
  if(!changed)throw stale();
  await audit(tx,a,'Manutenção: tipo de equipamento atualizado',old.id,{name:old.name,before:{macroType:old.macro_type,hourlyCents:old.hourly_cents},after:{macroType,hourlyCents:hourly}});
 });
 return {id:old.id,message:'Tipo de equipamento atualizado.'};
}

/** Jornada da frota: a Manutenção e o gestor mudam. Vale para os próximos congelamentos; o que já foi congelado não muda. */
async function saveJornada(a:Actor,b:Row){
 const next=jornadaOf({start:b.start,end:b.end});
 const stale=()=>new AppError('A jornada foi alterada por outra pessoa. Atualize a tela e confira antes de salvar.',409);
 return db().tx(async tx=>{
  if(!(await tx.first("SELECT to_regclass('maintenance_settings') t"))?.t)throw new AppError('A jornada ainda não pode ser salva: falta aplicar a atualização do banco (migração 0040). Tente de novo depois da publicação.',503);
  const old=await tx.first('SELECT jornada_start,jornada_end,updated_at FROM maintenance_settings WHERE id=? FOR UPDATE','frota');
  if(!old)throw new AppError('Jornada da frota não encontrada.',404);
  if(b.updatedAt!==old.updated_at)throw stale();
  const t=now();
  const changed=await tx.run('UPDATE maintenance_settings SET jornada_start=?,jornada_end=?,updated_at=?,updated_by=?,updated_by_name=? WHERE id=? AND updated_at=?',next.start,next.end,t,a.id,a.name,'frota',old.updated_at);
  if(!changed)throw stale();
  await audit(tx,a,'Manutenção: jornada da frota atualizada','frota',{before:{start:old.jornada_start,end:old.jornada_end},after:next});
  return {jornada:next,updatedAt:t};
 });
}

export async function maintenanceMutate(path:string,b:Row,member:Member){
 if(path==='maint/reading')return registerReading(await requireAny(member,['manutencao','operacao']) as Actor,b);
 const a=await requireAny(member,['manutencao']) as Actor;
 if(path==='maint/plan')return savePlan(a,b);
 if(path==='maint/start')return startPreventive(a,b);
 if(path==='maint/corrective')return createCorrective(a,b);
 if(path==='maint/update')return updateRecord(a,b);
 if(path==='maint/note')return addNote(a,b);
 if(path==='maint/finish')return finish(a,b);
 if(path==='maint/costs')return saveCosts(a,b);
 if(path==='maint/void')return voidRecord(a,b);
 if(path==='maint/reading/void')return voidReading(a,b);
 if(path==='maint/equipment-type')return saveEquipmentType(a,b);
 if(path==='maint/jornada')return saveJornada(a,b);
 throw new AppError('Ação não encontrada.',404);
}

/* ───────────── consultas de registros e leituras ───────────── */

const durationH=(r:Row)=>r.ended_at?Math.round((Date.parse(r.ended_at)-Date.parse(r.started_at))/36000)/100:null;
/** Horas da parada própria do registro (aberta conta até agora); sem parada, null. */
const downtimeH=(r:Row)=>r.downtime_start?Math.max(0,Math.round(((r.downtime_end?Date.parse(r.downtime_end):Date.now())-Date.parse(r.downtime_start))/36000)/100):null;

/** Horas da parada dentro da jornada e, na corretiva aberta com parada, o lucro cessante "em curso" (mesma regra dos indicadores:
 * só a jornada e sem a parte já congelada em outra corretiva do equipamento). Os registros precisam de `hourly_cents`. */
async function jornadaFacts(ex:Executor,rows:Row[],j:Jornada){
 const nowMs=Date.now(),open=rows.filter(r=>r.kind==='corretiva'&&r.status==='em_andamento'&&r.downtime_start);
 const frozenRows=open.length?await ex.all("SELECT equipment_id,id,kind,status,downtime_start,downtime_end,lost_hours::float8 lost_hours,lost_cents FROM maintenance_records WHERE equipment_id=ANY(?::text[]) AND status<>'anulada' AND lost_hours IS NOT NULL AND downtime_start IS NOT NULL",[...new Set(open.map(r=>r.equipment_id as string))]):[];
 return new Map(rows.map(r=>{
  const stop=r.kind==='corretiva'&&!!r.downtime_start,end=r.downtime_end?Date.parse(r.downtime_end):nowMs;
  const downtimeJornadaH=stop?hoursInJornada([[Date.parse(r.downtime_start),end]],Date.parse(r.downtime_start),end,j):null;
  const est=stop&&r.status==='em_andamento'?lostOf(r as LostRow,r.hourly_cents??null,frozenOf(frozenRows.filter(f=>f.equipment_id===r.equipment_id) as LostRow[]),nowMs,j,true):null;
  return [r.id as string,{downtimeJornadaH,lostEstimateHours:est?.hours??null,lostEstimateCents:est&&!est.blank?est.lost:null}];
 }));
}

export async function maintenanceRecord(member:Member,recordId:string){
 const a=await requireAny(member,[...VIEW]) as Actor;
 // reading_at_end: a leitura do registro foi dada na conclusão (vira leitura "manutencao" ligada ao registro); sem ela,
 // a leitura da corretiva é o horímetro da falha, de quando foi aberta pelo checklist ou por um grupo de NC.
 const r=await first(`SELECT r.*,r.reading::float8 reading,r.lost_hours::float8 lost_hours,
  EXISTS(SELECT 1 FROM equipment_readings x WHERE x.record_id=r.id AND x.source='manutencao') reading_at_end,e.tag,e.description equipment_description,t.name type_name,t.hourly_cents,p.name plan_name,p.method,p.tasks plan_tasks,p.attention,p.nonconformities plan_nonconformities,p.estimated_minutes
  FROM maintenance_records r JOIN equipment e ON e.id=r.equipment_id LEFT JOIN equipment_types t ON t.id=e.type_id LEFT JOIN maintenance_plans p ON p.id=r.plan_id WHERE r.id=?`,idOf(recordId,'Registro'));
 if(!r)throw new AppError('Registro de manutenção não encontrado.',404);
 const [notes,team,impediments]=await Promise.all([
  all('SELECT * FROM maintenance_notes WHERE record_id=? ORDER BY noted_at',r.id),
  r.team_ids.length?all('SELECT id,name FROM operators WHERE id = ANY(?::text[])',r.team_ids):[],
  all('SELECT id,kind,reason,opened_at FROM equipment_impediments WHERE equipment_id=? AND released_at IS NULL AND id IS DISTINCT FROM ?',r.equipment_id,r.impediment_id),
 ]);
 const j=await jornadaSetting(db()),facts=(await jornadaFacts(db(),[r],j)).get(r.id)!;
 return {record:{...r,hours:durationH(r),manHours:r.ended_at?Math.round(durationH(r)!*(1+r.team_ids.length)*100)/100:null,downtimeHours:downtimeH(r),...facts},jornada:j,notes,team,impediments,canEdit:canMaintain(a),canVoid:isManager(a)};
}

export async function maintenanceRecords(member:Member,url:URL){
 const a=await requireAny(member,['manutencao']) as Actor;
 const kind=url.searchParams.get('kind')==='preventiva'?'preventiva':'corretiva';
 const days=periodDays(url.searchParams.get('periodo'));
 const where=['r.kind=?'],values:unknown[]=[kind];
 if(days){where.push("r.started_at::timestamptz > now() - make_interval(days => ?)");values.push(days);}
 for(const [param,col] of [['equipment','r.equipment_id'],['type','e.type_id'],['status','r.status'],['origin','r.origin']] as const){const v=url.searchParams.get(param);if(v){where.push(col+'=?');values.push(v);}}
 if(!url.searchParams.get('status'))where.push("r.status<>'anulada'");
 const rows=await all(`SELECT r.id,r.kind,r.equipment_id,r.plan_id,r.cycle,r.due_label,r.status,r.started_at,r.ended_at,r.responsible_name,r.team_ids,r.items,r.notes,r.failure,r.stopped,r.late,r.void_reason,r.reading::float8 reading,r.reading_kind,
  r.origin,r.checklist_instance_id,r.downtime_start,r.downtime_end,r.lost_hours::float8 lost_hours,r.lost_cents,r.parts_cents,r.labor_cents,
  e.tag,e.type_id,t.name type_name,t.hourly_cents,p.name plan_name,(SELECT count(*)::int FROM maintenance_notes n WHERE n.record_id=r.id) notes_count
  FROM maintenance_records r JOIN equipment e ON e.id=r.equipment_id LEFT JOIN equipment_types t ON t.id=e.type_id LEFT JOIN maintenance_plans p ON p.id=r.plan_id
  WHERE ${where.join(' AND ')} ORDER BY r.started_at DESC LIMIT 500`,...values);
 const j=await jornadaSetting(db()),facts=await jornadaFacts(db(),rows,j);
 const list:Row[]=rows.map(r=>({...r,hours:durationH(r),downtimeHours:downtimeH(r),...facts.get(r.id)}));
 const done=list.filter(r=>r.status==='concluida');
 const byEquipment=new Map<string,{tag:string,n:number}>();for(const r of list.filter(x=>x.status!=='anulada')){const v=byEquipment.get(r.equipment_id)||{tag:r.tag,n:0};v.n++;byEquipment.set(r.equipment_id,v);}
 const top=[...byEquipment.values()].sort((x,y)=>y.n-x.n)[0]||null;
 const hours=Math.round(done.reduce((s,r)=>s+(r.hours||0),0)*100)/100;
 // Tipos com tipo macro e valor/hora (editáveis pela Manutenção em maint/equipment-type).
 const [equipment,types,operators]=await Promise.all([all('SELECT id,tag,description,type_id,active FROM equipment ORDER BY tag'),all('SELECT id,name,macro_type,hourly_cents,updated_at FROM equipment_types ORDER BY name'),all('SELECT id,name,active FROM operators ORDER BY name')]);
 return {records:list,jornada:j,equipment,types,operators,period:days,
  cards:{total:list.filter(r=>r.status!=='anulada').length,open:list.filter(r=>r.status==='em_andamento').length,hours,mttr:done.length?Math.round(hours/done.length*100)/100:null,top,stopped:list.filter(r=>r.status==='em_andamento'&&r.stopped&&!r.downtime_end).length},
  canEdit:canMaintain(a),canVoid:isManager(a),generatedAt:now()};
}

export async function maintenanceReadings(member:Member,url:URL){
 const a=await requireAny(member,['manutencao','operacao']) as Actor;
 const [equipment,m,planned]=await Promise.all([
  all('SELECT e.id,e.tag,e.description,e.type_id,t.name type_name FROM equipment e LEFT JOIN equipment_types t ON t.id=e.type_id WHERE e.active=1 ORDER BY e.tag'),
  meters(),
  all("SELECT DISTINCT equipment_id,method FROM maintenance_plans WHERE active=1 AND method<>'dias'"),
 ]);
 const eq=url.searchParams.get('equipment');
 const history=eq?await all(`SELECT * FROM (SELECT r.id,r.kind,r.value::float8 value,r.read_at,r.source,r.note,r.author_name,r.voided_at,r.void_reason,true manual FROM equipment_readings r WHERE r.equipment_id=?
   UNION ALL SELECT s.id,'horimetro',greatest(s.hourmeter_milli,coalesce(s.hourmeter_end_milli,0))/1000.0,s.occurred_at,'abastecimento','',s.author_name,NULL,NULL,false FROM supplies s WHERE s.equipment_id=? AND s.status='confirmed' AND s.hourmeter_milli IS NOT NULL) x
   ORDER BY read_at::timestamptz DESC LIMIT 200`,eq,eq):[];
 return {equipment:equipment.map(e=>({...e,horimetro:m.get(e.id,'horimetro'),odometro:m.get(e.id,'odometro'),meters:planned.filter(p=>p.equipment_id===e.id).map(p=>p.method),
  rate:{horimetro:m.rate(e.id,'horimetro'),odometro:m.rate(e.id,'odometro')}})),history,canVoid:isManager(a),generatedAt:now()};
}
