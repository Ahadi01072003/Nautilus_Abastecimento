// Planejamento › Planejamento de atividade, Rascunhos e Lista de OS; Operação › Ordens de serviço.
// Rascunho persistido com reservas provisórias, revisão pelo próprio planejador, lançamento idempotente e
// cancelamento. Planejamento por dia (P0): dia de início e dia de fim; equipamento em horas por dia (até
// 12 h somando as OS). O banco garante o intertravamento (reservation_guard). Atividade realizada mantém hora.
import {db,type Executor,type Row} from './db';
import {AppError,required,text} from './domain';
import {type Member,isManager,has,requireAny,canSeeOrders,canCancelOrders,hasScreen} from './permissions';
import {audit,idList} from './registry';
import {emitAlert,brShort} from './alerts';
import {osNumber} from './os-number';
import {preventiveRows} from './maintenance';
import {filterSectors} from './board';
import {onPlanLaunched,onPlanReplaced} from './recovery-link';
import {recNumber} from './recovery-quote';
import {dayRange,dayPeriod,isWholeDays,isDayBoundary,dayOf,daysOf,dayHours,dayText,DAY_MS,EQUIPMENT_DAY_HOURS} from './days';

const id=()=>crypto.randomUUID();
const now=()=>new Date().toISOString();
const all=(q:string,...v:unknown[])=>db().all(q,...v);
const first=(q:string,...v:unknown[])=>db().first(q,...v);
const idOf=(value:unknown,label:string)=>required(value,label,100);
type Actor=Member&{org_scope:string[]};

/** Data e hora completas com fuso; vazio vira null. */
export function instant(value:unknown,label:string):string|null{
 if(value==null||value==='')return null;
 if(typeof value!=='string'||value.length>40||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)||!/(Z|[+-]\d{2}:\d{2})$/.test(value))throw new AppError(`${label}: informe data e hora completas.`);
 const d=new Date(value);if(!Number.isFinite(d.valueOf()))throw new AppError(`${label}: data inválida.`);
 const y=d.getUTCFullYear();if(y<2000||y>2100)throw new AppError(`${label}: ano ${y} fora da faixa aceita (2000 a 2100).`);
 return d.toISOString();
}
const ms=(v:string|null|undefined)=>v?Date.parse(v):NaN;
const BR=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',day:'2-digit',month:'2-digit',year:'numeric'});
const HM=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const hm=(v:string)=>HM.format(new Date(v)).replace(':','h');
/** “14/10/2026 das 08h00 às 10h00” (ou com as duas datas quando atravessa dias). */
export function period(start:string,end:string){if(isWholeDays(start,end))return dayPeriod(start,end);const a=BR.format(new Date(start)),b=BR.format(new Date(end));return a===b?`${a} das ${hm(start)} às ${hm(end)}`:`${a} ${hm(start)} a ${b} ${hm(end)}`;}
export {osNumber};

/** Escopo de organizações: null = todas. O gestor sempre vê todas. */
const scopeOf=(a:Actor)=>isManager(a)||!a.org_scope.length?null:a.org_scope;
const inScope=(a:Actor,orgId:string|null)=>{const s=scopeOf(a);return !s||(!!orgId&&s.includes(orgId));};

async function refs(){
 const [activityTypes,orgs,people,locations,equipment,equipmentTypes,operators,functions,impediments,materials,codes,categories]=await Promise.all([
  all('SELECT t.id,t.code,t.name,t.active,t.system,t.current_version,v.id flow_version_id FROM activity_types t JOIN flow_versions v ON v.activity_type_id=t.id AND v.version=t.current_version ORDER BY t.name'),
  all("SELECT id,name,acronym,category,color,active,coalesce(bar,'equinor') bar FROM requester_orgs ORDER BY name"),
  all('SELECT id,org_id,name,role,active FROM requester_people ORDER BY name'),
  all('SELECT id,parent_id,kind,name,code,active FROM locations ORDER BY name'),
  all('SELECT id,tag,description,type_id,location_id,capacity,active FROM equipment ORDER BY tag'),
  all('SELECT id,name,active FROM equipment_types ORDER BY name'),
  all("SELECT o.id,o.name,o.badge,o.active,coalesce(array_agg(f.function_id) FILTER (WHERE f.function_id IS NOT NULL),'{}') function_ids FROM operators o LEFT JOIN operator_functions f ON f.operator_id=o.id GROUP BY o.id ORDER BY o.name"),
  all('SELECT id,name,active FROM job_functions ORDER BY name'),
  all('SELECT id,equipment_id,kind,reason,opened_at,opened_by_name FROM equipment_impediments WHERE released_at IS NULL ORDER BY opened_at'),
  all('SELECT id,name,unit,active FROM materials ORDER BY name'),
  all('SELECT id,code,name,active FROM sectors ORDER BY code'),
  all('SELECT id,kind,name,active FROM occurrence_categories ORDER BY kind,name'),
 ]);
 return {activityTypes,orgs,people,locations,equipment,equipmentTypes,operators,functions,impediments,materials,sectors:codes,codes:codes.filter(c=>c.active).map(c=>c.code as string),categories};
}

/** Planejamento completo: etapas, necessidades, pessoas, reservas ativas e documentos. */
export type PlanStep=Row&{needs:Row[],operator_ids:string[],equipment_ids:string[],reservations:Row[]};
export type Plan=Row&{steps:PlanStep[]};
export async function loadPlan(planId:string,ex:Executor=db()):Promise<Plan|null>{
 const plan=await ex.first('SELECT p.*,coalesce(nullif(p.code,\'\'),CASE WHEN t.system=1 THEN \'\' ELSE t.code END) activity_code,coalesce(nullif(p.title,\'\'),t.name) activity_name,t.system free,v.version flow_version,w.number os_number,w.status os_status FROM plans p JOIN activity_types t ON t.id=p.activity_type_id JOIN flow_versions v ON v.id=p.flow_version_id LEFT JOIN work_orders w ON w.id=p.work_order_id WHERE p.id=?',planId);
 if(!plan)return null;
 const [steps,needs,people,reservations]=await Promise.all([
  ex.all('SELECT * FROM plan_steps WHERE plan_id=? ORDER BY position',planId),
  ex.all('SELECT * FROM plan_step_needs WHERE plan_id=?',planId),
  ex.all('SELECT * FROM plan_step_people WHERE plan_id=?',planId),
  ex.all("SELECT * FROM reservations WHERE plan_id=? AND status<>'liberada'",planId),
 ]);
 return {...plan,third_party:Number(plan.third_party)===1,estimated_hours:plan.estimated_hours==null?null:Number(plan.estimated_hours),steps:steps.map(s=>({...s,needs:needs.filter(n=>n.plan_step_id===s.id).map(n=>({equipment_type_id:n.equipment_type_id,function_id:n.function_id,material_id:n.material_id,quantity:n.quantity,amount:n.amount==null?null:Number(n.amount),unit:n.unit})),operator_ids:people.filter(p=>p.plan_step_id===s.id).map(p=>p.operator_id),equipment_ids:reservations.filter(r=>r.plan_step_id===s.id).map(r=>r.equipment_id),reservations:reservations.filter(r=>r.plan_step_id===s.id)}))};
}

/** Quem vê o planejamento: rascunho só o autor e o gestor; lançado, quem consulta OS no escopo. */
function canView(a:Actor,plan:Row){
 if(plan.status==='draft'||plan.status==='discarded')return plan.author_id===a.id||isManager(a);
 return canSeeOrders(a)&&inScope(a,plan.org_id);
}
function canEdit(a:Actor,plan:Row){return plan.status==='draft'&&(plan.author_id===a.id||isManager(a));}

/** Conflitos de agenda de um equipamento num intervalo, com descrição segura para quem pergunta. */
type Ignore={planId?:string,stepId?:string,workOrderId?:string|null};
const hText=(h:number)=>`${Number(h).toLocaleString('pt-BR',{maximumFractionDigits:2})} h`;
/** Reservas que disputam um equipamento nos dias pedidos, quando as horas desejadas não cabem nas 12 h do dia. */
async function conflicts(a:Actor,equipmentId:string,start:string,end:string,hours:number,ignore:Ignore={}){
 return (await conflictsMany(a,[equipmentId],start,end,hours,ignore)).get(equipmentId)||[];
}
/** Uso de cada equipamento por dia no período: horas já reservadas por quem disputa (mesma regra do
 *  banco: só OS lançada disputa, rascunho não segura; dentro do mesmo planejamento todas contam). */
async function equipmentLoad(a:Actor,equipmentIds:string[],start:string,end:string,ignore:Ignore={}){
 const out=new Map<string,Map<string,{used:number,rows:Row[]}>>();
 if(!equipmentIds.length)return out;
 const rows=await all(`SELECT r.id,r.equipment_id,r.start_at,r.end_at,r.hours_per_day,r.status,r.plan_id,r.plan_step_id,p.status plan_status,p.author_id,p.author_name,p.org_id,p.work_order_id,s.name step_name,w.number
  FROM reservations r JOIN plans p ON p.id=r.plan_id JOIN plan_steps s ON s.id=r.plan_step_id LEFT JOIN work_orders w ON w.id=p.work_order_id
  WHERE r.equipment_id = ANY(?::text[]) AND r.status<>'liberada' AND p.mode<>'realizada' AND (r.status='confirmada' OR r.plan_id=?::text)
   AND r.start_at::timestamptz < ?::timestamptz AND r.end_at::timestamptz > ?::timestamptz ORDER BY r.start_at`,equipmentIds,ignore.planId||null,end,start);
 const wanted=new Set(daysOf(start,end));
 for(const r of labelled(a,rows,ignore)){
  const byDay=out.get(r.equipment_id)||new Map();out.set(r.equipment_id,byDay);
  for(const d of daysOf(r.start_at,r.end_at)){if(!wanted.has(d))continue;const x=byDay.get(d)||{used:0,rows:[]};x.used+=Number(r.hours_per_day);x.rows.push(r);byDay.set(d,x);}
 }
 return out;
}
/** Por equipamento: reservas dos dias em que as horas pedidas estouram as 12 h (com o dia e o uso no rótulo). */
async function conflictsMany(a:Actor,equipmentIds:string[],start:string,end:string,hours:number,ignore:Ignore={}){
 const out=new Map<string,Row[]>();
 for(const [eq,byDay] of await equipmentLoad(a,equipmentIds,start,end,ignore)){
  const full=[...byDay.entries()].filter(([,x])=>x.used+hours>EQUIPMENT_DAY_HOURS+1e-9).sort(([x],[y])=>x<y?-1:1);
  if(!full.length)continue;
  const [day,x]=full[0];
  out.set(eq,x.rows.map((r,i)=>({...r,label:`${i===0?`em ${dayText(day)} já há ${hText(x.used)} de ${EQUIPMENT_DAY_HOURS} h reservadas: `:''}${r.label}`})));
 }
 return out;
}
function labelled(a:Actor,rows:Row[],ignore:{planId?:string,stepId?:string,workOrderId?:string|null}):Row[]{
 // A revisão de uma OS não disputa com o planejamento vigente da própria OS (a troca é atômica no lançamento).
 return rows.filter(r=>!(ignore.stepId&&r.plan_step_id===ignore.stepId)&&!(ignore.workOrderId&&r.plan_id!==ignore.planId&&r.work_order_id===ignore.workOrderId)).map(r=>{
  const own=r.author_id===a.id||isManager(a);
  const when=`${period(r.start_at,r.end_at)}${r.hours_per_day!=null&&isWholeDays(r.start_at,r.end_at)?` (${hText(Number(r.hours_per_day))}/dia)`:''}`;
  const label=r.plan_status==='draft'
   ?(own?`reserva provisória de planejamento (${r.plan_id===ignore.planId?'neste rascunho, ':''}etapa “${r.step_name}”, responsável ${r.author_name}), em ${when}`:`reserva provisória de planejamento em ${when}`)
   :(inScope(a,r.org_id)?`reservado para a etapa “${r.step_name}” da ${osNumber(r.number)}, em ${when}`:`reservado para outra OS em ${when}`);
  return {...r,label};
 });
}

/** Quem planeja (OS lançadas). Quem só tem Operação registra atividades realizadas. */
const planner=(a:Member)=>isManager(a)||(a.capabilities||[]).includes('planejamento');
/** Prefixo da auditoria conforme o acesso de quem age (o banco confere o prefixo). */
const tag=(a:Member)=>planner(a)?'Planejamento':'Operação';

export async function planningState(member:Member,mode:'planejada'|'realizada'='planejada'){
 const a=await requireAny(member,mode==='realizada'?['planejamento','operacao']:['planejamento']);
 const [data,drafts]=await Promise.all([
  refs(),
  all(`SELECT p.id,p.description,p.org_id,p.planned_start,p.planned_end,p.updated_at,p.created_at,p.author_id,p.author_name,p.version,p.revision,p.work_order_id,(SELECT number FROM work_orders w WHERE w.id=p.work_order_id) os_number,coalesce(nullif(p.code,''),CASE WHEN t.system=1 THEN '' ELSE t.code END) activity_code,coalesce(nullif(p.title,''),t.name) activity_name,t.system free,p.mode,
   (SELECT count(*) FROM reservations r WHERE r.plan_id=p.id AND r.status='provisoria') reservations
   FROM plans p JOIN activity_types t ON t.id=p.activity_type_id WHERE p.status='draft' AND p.mode=?${isManager(a)?'':' AND p.author_id=?'} ORDER BY p.updated_at DESC`,mode,...(isManager(a)?[]:[a.id])),
 ]);
 // A mesma consulta serve à Lista de OS (só os cadastros): rascunhos só para quem vê a tela de planejar.
 const withDrafts=mode==='realizada'||hasScreen(a,'plan-atividade');
 return {...data,drafts:withDrafts?drafts:[],mode,actor:{id:a.id,manager:isManager(a),planner:planner(a)},generatedAt:now()};
}

export async function planDetail(member:Member,planId:string){
 const a=await requireAny(member,['planejamento','acompanhamento','operacao']);
 const plan=await loadPlan(idOf(planId,'Planejamento'));
 if(!plan||!canView(a,plan))throw new AppError('Planejamento não encontrado ou fora do seu acesso.',404);
 const impediments=await all("SELECT equipment_id,reason,opened_at FROM equipment_impediments WHERE released_at IS NULL AND equipment_id = ANY(?::text[])",plan.steps.flatMap(s=>s.equipment_ids));
 const revision=await revisionContext(plan);
 const revisions=plan.work_order_id?await revisionHistory(plan.work_order_id):[];
 return {plan,impediments,editable:canEdit(a,plan),osSteps:revision?.osSteps.map(o=>({step_key:o.step_key,status:o.status,actual_start:o.actual_start}))||null,revisions};
}

/** Versões lançadas da OS (original e revisões), da mais recente para a mais antiga. */
export async function revisionHistory(workOrderId:string){
 return all(`SELECT p.id,p.revision,p.revision_reason,p.revision_unchanged,p.status,p.launched_at,m.name launched_by_name FROM plans p LEFT JOIN members m ON m.id=p.launched_by
  WHERE p.work_order_id=? AND p.status IN ('launched','superseded') ORDER BY p.revision DESC`,workOrderId);
}

/** Situação de cada equipamento ativo no intervalo pedido (seletor da etapa). */
export async function availability(member:Member,url:URL){
 const a=await requireAny(member,['planejamento','operacao']);
 const stepId=url.searchParams.get('stepId')||undefined,planId=url.searchParams.get('planId')||undefined;
 const plan=planId?await first('SELECT p.work_order_id,p.base_plan_id,p.mode,s.step_key FROM plans p LEFT JOIN plan_steps s ON s.id=? AND s.plan_id=p.id WHERE p.id=?',stepId||'',planId):null;
 // Atividade realizada: registro do que já foi feito, sem agenda a respeitar (tudo livre, sem aviso).
 if(plan?.mode==='realizada'){const [eqs,ops]=await Promise.all([all('SELECT id FROM equipment WHERE active=1'),all('SELECT id FROM operators WHERE active=1')]);
  return {equipment:eqs.map(e=>({id:e.id,status:'livre',detail:''})),operators:ops.map(o=>({id:o.id,status:'livre',detail:''}))};}
 // Planejamento por dia: o período pedido vira dias inteiros; "hours" são as horas por dia desejadas (padrão 12).
 const [start,end]=dayRange(url.searchParams.get('start'),url.searchParams.get('end'),['Início','Fim']);
 if(!start||!end)throw new AppError('Informe um intervalo válido.');
 const hours=dayHours(url.searchParams.get('hours'),'Horas por dia');
 const [equipment,impediments,operators]=await Promise.all([all('SELECT id,tag FROM equipment WHERE active=1 ORDER BY tag'),all('SELECT equipment_id,reason FROM equipment_impediments WHERE released_at IS NULL AND opened_at::timestamptz < ?::timestamptz',end),all('SELECT id FROM operators WHERE active=1')]);
 const workOrderId=plan?.work_order_id||null,stepKey=plan?.step_key;
 // Revisão: equipamento já reservado na versão vigente para a mesma etapa continua aceito (é a mesma reserva).
 const carried=plan?.base_plan_id&&stepKey?await baseReservations(plan.base_plan_id):null;
 const out:Row[]=[];
 const load=await equipmentLoad(a,equipment.map(e=>e.id),start,end,{planId,stepId,workOrderId});
 for(const e of equipment){
  const blocked=impediments.filter(i=>i.equipment_id===e.id);
  const kept=blocked.length&&carried?.some(r=>r.equipment_id===e.id&&r.step_key===stepKey);
  const byDay=[...(load.get(e.id)||new Map<string,{used:number,rows:Row[]}>()).entries()].sort(([x],[y])=>x<y?-1:1);
  const peak=byDay.reduce((m,[,x])=>Math.max(m,x.used),0),free=Math.max(0,EQUIPMENT_DAY_HOURS-peak);
  const worst=byDay.find(([,x])=>x.used===peak);
  const uses=worst?`em ${dayText(worst[0])}, ${hText(peak)} de ${EQUIPMENT_DAY_HOURS} h reservadas: ${[...new Set(worst[1].rows.map((r:Row)=>r.label))].join(' · ')}`:'';
  if(blocked.length)out.push({id:e.id,status:'bloqueado',freeHours:0,detail:`Bloqueado por impedimento técnico: ${blocked.map(b=>b.reason).join('; ')}${kept?' (mantido da versão vigente)':''}`});
  else if(peak+hours>EQUIPMENT_DAY_HOURS+1e-9)out.push({id:e.id,status:'reservado',freeHours:free,detail:`Sem ${hText(hours)} livres por dia: ${uses}.`});
  else if(peak>0)out.push({id:e.id,status:'parcial',freeHours:free,detail:`${hText(free)} livres por dia (${uses}).`});
  else out.push({id:e.id,status:'livre',freeHours:EQUIPMENT_DAY_HOURS,detail:''});
 }
 // Colaboradores: só informativo (não há reserva exclusiva de pessoas e não impede o lançamento).
 // Conta etapas incluídas de OS lançadas (sem as canceladas, concluídas e etapas já encerradas) e rascunhos.
 const busy=await all(`SELECT pp.operator_id,pp.plan_step_id,st.name step_name,st.planned_start,st.planned_end,p.id plan_id,p.status plan_status,p.author_id,p.author_name,p.org_id,w.number
  FROM plan_step_people pp JOIN plan_steps st ON st.id=pp.plan_step_id AND st.included=1 JOIN plans p ON p.id=pp.plan_id
  LEFT JOIN work_orders w ON w.id=p.work_order_id LEFT JOIN os_steps o ON o.plan_step_id=st.id
  WHERE (p.status='launched' OR p.id IS NOT DISTINCT FROM ?::text) AND p.mode<>'realizada' AND st.planned_start IS NOT NULL AND st.planned_end IS NOT NULL
   AND st.planned_start::timestamptz < ?::timestamptz AND st.planned_end::timestamptz > ?::timestamptz
   AND (w.id IS NULL OR w.status NOT IN ('cancelada','concluida'))
   AND (o.id IS NULL OR o.status NOT IN ('concluida','dispensada','cancelada'))
   AND pp.plan_step_id IS DISTINCT FROM ?::text
   AND NOT (?::text IS NOT NULL AND p.work_order_id = ?::text AND p.id IS DISTINCT FROM ?::text)
  ORDER BY st.planned_start::timestamptz`,planId||null,end,start,stepId||null,workOrderId,workOrderId,planId||null);
 const people=operators.map(o=>{const mine=busy.filter(b=>b.operator_id===o.id);
  return {id:o.id,status:mine.length?'ocupado':'livre',detail:mine.map(b=>{const when=period(b.planned_start,b.planned_end);
   if(b.plan_status==='draft')return b.plan_id===planId?`nesta atividade, etapa “${b.step_name}”, em ${when}`:`rascunho de planejamento${b.author_id===a.id||isManager(a)?` de ${b.author_name}`:''}, em ${when}`;
   return inScope(a,b.org_id)?`etapa “${b.step_name}” da ${osNumber(b.number)}, em ${when}`:`outra OS, em ${when}`;}).join(' · ')};});
 return {equipment:out,operators:people};
}

/** Pendências (impedem o lançamento) e avisos. Só depende dos dados carregados. */
export function validatePlan(plan:Plan,ctx:{equipment:Row[],operators:Row[],impediments:Row[],orgs:Row[],locations:Row[],functions?:Row[],frozen?:Set<string>,carried?:(stepKey:string,equipmentId:string)=>boolean,keepLocations?:Set<string>}){
 // Atividade realizada: os recursos são o registro do que foi usado; não há aviso nem pendência deles.
 const resources=plan.mode!=='realizada';
 const errors:{step?:string,message:string}[]=[],warnings:{step?:string,kind?:string,message:string}[]=[];
 if(plan.free&&!String(plan.title||'').trim())errors.push({message:'Informe o título da atividade.'});
 if(!plan.org_id)errors.push({message:'Informe a organização solicitante.'});
 else if(!ctx.orgs.find(o=>o.id===plan.org_id)?.active)errors.push({message:'A organização solicitante está inativa.'});
 // Local que ficou inativo depois de escolhido só passa quando a revisão mantém o da versão vigente.
 const inactive=(l:string)=>!ctx.locations.find(x=>x.id===l)?.active&&!ctx.keepLocations?.has(l);
 if(!plan.location_id)errors.push({message:'Informe o local da atividade.'});
 else if(inactive(plan.location_id))errors.push({message:'O local da atividade está inativo. Escolha um local ativo.'});
 if(!plan.planned_start||!plan.planned_end)errors.push({message:plan.mode==='realizada'?'Informe o início e o fim reais da atividade.':'Informe início e fim previstos da atividade.'});
 else if(ms(plan.planned_end)<=ms(plan.planned_start))errors.push({message:plan.mode==='realizada'?'O fim deve ser depois do início.':'O fim previsto deve ser depois do início.'});
 else if(ms(plan.planned_end)-ms(plan.planned_start)>366*86400000)errors.push({message:'A atividade deve durar no máximo um ano. Confira as datas de início e fim.'});
 else if(plan.mode==='realizada'&&ms(plan.planned_end)>Date.now()+5*60000)errors.push({message:'Atividade realizada: o fim não pode estar no futuro. Para o que ainda vai acontecer, use o Planejamento.'});
 const included=plan.steps.filter(s=>s.included);
 if(!included.length)errors.push({message:'Inclua ao menos uma etapa.'});
 for(const s of included){
  const name=`Etapa “${s.name}”`;
  // Revisão: etapa concluída ou dispensada é histórico e não é revalidada.
  if(ctx.frozen?.has(s.step_key))continue;
  if(!s.planned_start||!s.planned_end){errors.push({step:s.step_key,message:`${name}: informe início e fim.`});continue;}
  if(ms(s.planned_end)<=ms(s.planned_start))errors.push({step:s.step_key,message:`${name}: o fim deve ser depois do início.`});
  if(s.location_id&&inactive(s.location_id))errors.push({step:s.step_key,message:`${name}: local inativo. Escolha um local ativo.`});
  if(plan.planned_start&&plan.planned_end&&(ms(s.planned_start)<ms(plan.planned_start)||ms(s.planned_end)>ms(plan.planned_end)))errors.push({step:s.step_key,message:`${name}: fora da janela prevista da atividade.`});
  for(const d of s.depends_on as string[]){
   const p=plan.steps.find(x=>x.step_key===d);if(!p)continue;
   if(!p.included){warnings.push({step:s.step_key,message:`${name} dependia de “${p.name}”, que não foi incluída: a dependência foi ignorada.`});continue;}
   // Por dia: a seguinte pode começar no mesmo dia em que a anterior termina (a ordem no dia é do líder).
   const limit=p.planned_end?(isWholeDays(p.planned_start,p.planned_end)?ms(p.planned_end)-DAY_MS:ms(p.planned_end)):NaN;
   if(p.planned_end&&ms(s.planned_start)<limit)errors.push({step:s.step_key,message:`${name}: começa antes do último dia de “${p.name}” (dependência término → início).`});
  }
  if(!resources)continue;
  for(const n of s.needs as Row[]){
   if(n.material_id)continue;
   if(n.equipment_type_id){
    const have=s.equipment_ids.filter((e:string)=>ctx.equipment.find(x=>x.id===e)?.type_id===n.equipment_type_id).length;
    if(have<n.quantity)errors.push({step:s.step_key,message:`${name}: faltam ${n.quantity-have} equipamento(s) do tipo exigido.`});
   }else{
    // Função e colaborador não bloqueiam o lançamento (só equipamento bloqueia): é aviso.
    const have=s.operator_ids.filter((o:string)=>(ctx.operators.find(x=>x.id===o)?.function_ids||[]).includes(n.function_id)).length;
    if(have<n.quantity)warnings.push({step:s.step_key,kind:'funcao',message:`${name}: faltam ${n.quantity-have} de ${n.quantity} colaborador(es) com a função ${ctx.functions?.find(f=>f.id===n.function_id)?.name||'exigida'} (${have} escolhido(s)).`});
   }
  }
  for(const e of s.equipment_ids as string[]){
   const eq=ctx.equipment.find(x=>x.id===e);
   if(!eq?.active&&!ctx.carried?.(s.step_key,e))errors.push({step:s.step_key,message:`${name}: equipamento ${eq?.tag||''} inativo.`});
   const block=ctx.impediments.find(i=>i.equipment_id===e&&(!i.opened_at||!s.planned_end||ms(i.opened_at)<ms(s.planned_end)));
   if(block&&ctx.carried?.(s.step_key,e))warnings.push({step:s.step_key,message:`${name}: equipamento ${eq?.tag} continua bloqueado por impedimento técnico (${block.reason}). A etapa só começa ou retoma após a liberação técnica ou a substituição.`});
   else if(block)errors.push({step:s.step_key,message:`${name}: equipamento ${eq?.tag} bloqueado por impedimento técnico (${block.reason}). Substitua o equipamento.`});
  }
  for(const o of s.operator_ids as string[])if(!ctx.operators.find(x=>x.id===o)?.active)warnings.push({step:s.step_key,kind:'colaborador',message:`${name}: colaborador inativo na seleção (revise a equipe).`});
 }
 return {errors,warnings};
}

/** Reservas ativas da versão vigente (para reconhecer o que a revisão apenas mantém). */
async function baseReservations(basePlanId:string){
 return all("SELECT r.equipment_id,r.start_at,r.end_at,r.hours_per_day,s.step_key FROM reservations r JOIN plan_steps s ON s.id=r.plan_step_id WHERE r.plan_id=? AND r.status='confirmada'",basePlanId);
}
/** Contexto de uma revisão em rascunho: situação das etapas da OS e o que é mantido da versão vigente. */
export async function revisionContext(plan:Plan){
 if(!plan.work_order_id||plan.status!=='draft'||!plan.base_plan_id)return null;
 const [osSteps,base,baseSteps]=await Promise.all([all('SELECT id,step_key,status,actual_start FROM os_steps WHERE work_order_id=?',plan.work_order_id),baseReservations(plan.base_plan_id),all('SELECT step_key,planned_start FROM plan_steps WHERE plan_id=?',plan.base_plan_id)]);
 const frozen=new Set(osSteps.filter(o=>o.status==='concluida'||o.status==='dispensada').map(o=>o.step_key as string));
 const stepOf=(key:string)=>plan.steps.find(s=>s.step_key===key);
 const carried=(stepKey:string,equipmentId:string)=>{const s=stepOf(stepKey);const r=base.find(x=>x.step_key===stepKey&&x.equipment_id===equipmentId);return !!(s&&r&&s.planned_start&&s.planned_end&&ms(r.start_at)<=ms(s.planned_start)&&ms(r.end_at)>=ms(s.planned_end));};
 const baseStart=(key:string)=>baseSteps.find(x=>x.step_key===key)?.planned_start??null;
 return {osSteps,frozen,carried,base,baseStart};
}

export async function validation(plan:Plan,a:Actor){
 const revision=await revisionContext(plan);
 const [equipment,operators,impediments,orgs,locations,functions]=await Promise.all([
  all('SELECT id,tag,type_id,active FROM equipment'),
  all("SELECT o.id,o.active,coalesce(array_agg(f.function_id) FILTER (WHERE f.function_id IS NOT NULL),'{}') function_ids FROM operators o LEFT JOIN operator_functions f ON f.operator_id=o.id GROUP BY o.id"),
  all('SELECT equipment_id,reason,opened_at FROM equipment_impediments WHERE released_at IS NULL'),
  all('SELECT id,active FROM requester_orgs'),all('SELECT id,active FROM locations'),all('SELECT id,name FROM job_functions'),
 ]);
 const keepLocations=new Set((plan.base_plan_id?await all('SELECT location_id FROM plans WHERE id=? UNION SELECT location_id FROM plan_steps WHERE plan_id=?',plan.base_plan_id,plan.base_plan_id):[]).map(r=>r.location_id as string).filter(Boolean));
 const result=validatePlan(plan,{equipment,operators,impediments,orgs,locations,functions,frozen:revision?.frozen,carried:revision?.carried,keepLocations});
 // Atividade realizada: sem conferência de agenda, preventiva ou equipe (só os dados do registro).
 if(plan.mode==='realizada')return result;
 // Manutenção: equipamento com preventiva vencida é aviso (o bloqueio, quando existe, já é pendência).
 const used=new Set(plan.steps.filter(s=>s.included&&!revision?.frozen.has(s.step_key)).flatMap(s=>s.equipment_ids as string[]));
 if(used.size)for(const r of (await preventiveRows()).filter(x=>used.has(x.equipmentId)&&(x.status==='atrasada'||x.status==='pendente')))
  result.warnings.push({message:`Equipamento ${r.tag}: preventiva “${r.name}” ${r.status==='atrasada'?'atrasada':'pendente'} (marco ${r.firstOpenLabel}). Combine com a Manutenção antes da atividade.`});
 // Equipamento é o único recurso que bloqueia: reserva do rascunho que hoje se sobrepõe a outra
 // (ex.: etapa de outra OS em uso além do fim reservado) é pendência e aparece antes de lançar,
 // com a mesma regra do banco (reservation_guard).
 const mine=await all(`SELECT r.equipment_id,r.start_at,r.end_at,r.hours_per_day,s.id step_id,s.step_key,s.name step_name,e.tag FROM reservations r JOIN plan_steps s ON s.id=r.plan_step_id JOIN equipment e ON e.id=r.equipment_id
  WHERE r.plan_id=? AND r.status<>'liberada' AND s.included=1`,plan.id);
 for(const r of mine){
  if(revision?.frozen.has(r.step_key)||revision?.carried(r.step_key,r.equipment_id))continue;
  const busy=await conflicts(a,r.equipment_id,r.start_at,r.end_at,Number(r.hours_per_day),{planId:plan.id,stepId:r.step_id,workOrderId:plan.work_order_id});
  if(busy.length)result.errors.push({step:r.step_key,message:`Etapa “${r.step_name}”: equipamento ${r.tag} sem ${hText(Number(r.hours_per_day))} livres por dia em ${period(r.start_at,r.end_at)}: ${busy[0].label}. Escolha outro equipamento, reduza as horas ou mude os dias.`});
 }
 // Início previsto no passado (OS nova planejada): aviso, a OS nasce com início vencido.
 if(plan.mode!=='realizada'&&!plan.work_order_id&&plan.planned_start&&dayOf(plan.planned_start)<dayOf(Date.now()))
  result.warnings.push({message:`O dia de início previsto (${dayText(dayOf(plan.planned_start))}) já passou: a OS será lançada com início vencido. Ajuste as datas se ela ainda não começou.`});
 // Colaborador em etapas sobrepostas: aviso (não há reserva exclusiva de pessoas).
 for(const s of plan.steps.filter(x=>x.included&&x.planned_start&&x.planned_end&&x.operator_ids.length&&!revision?.frozen.has(x.step_key))){
  const clash=await all(`SELECT DISTINCT o.name,st.name step_name,st.planned_start,st.planned_end,w.number FROM plan_step_people pp JOIN plan_steps st ON st.id=pp.plan_step_id JOIN plans p ON p.id=pp.plan_id JOIN operators o ON o.id=pp.operator_id LEFT JOIN work_orders w ON w.id=p.work_order_id
   WHERE pp.operator_id = ANY(?::text[]) AND pp.plan_step_id<>? AND p.status IN ('draft','launched') AND st.included=1 AND st.planned_start IS NOT NULL
   AND st.planned_start::timestamptz < ?::timestamptz AND st.planned_end::timestamptz > ?::timestamptz
   AND (p.status='launched' OR p.id=?) AND (p.id=? OR p.work_order_id IS DISTINCT FROM ?::text) AND p.mode<>'realizada'
   AND NOT EXISTS (SELECT 1 FROM work_orders cw WHERE cw.id=p.work_order_id AND cw.status='cancelada')`,s.operator_ids,s.id,s.planned_end,s.planned_start,plan.id,plan.id,plan.work_order_id||null);
  // Paralelismo de pessoas: só sinaliza (não bloqueia), dizendo quem, onde e quando.
  for(const c of clash)result.warnings.push({step:s.step_key,kind:'paralelismo',message:`Etapa “${s.name}”: ${c.name} também está na etapa “${c.step_name}”${c.number?` da ${osNumber(c.number)}`:' de um rascunho'}, em ${period(c.planned_start,c.planned_end)}.`});
 }
 return result;
}

export async function validateDraft(member:Member,planId:string){
 const a=await requireAny(member,['planejamento','operacao']);
 const plan=await loadPlan(idOf(planId,'Planejamento'));
 if(!plan||!canView(a,plan))throw new AppError('Planejamento não encontrado.',404);
 const result=await validation(plan,a);
 if(!plan.work_order_id||!plan.base_plan_id)return result;
 const base=await loadPlan(plan.base_plan_id);
 return {...result,changes:await revisionChanges(base!,plan)};
}

/** O que a revisão muda em relação à versão vigente, em frases curtas (tela de revisão e auditoria). */
export async function revisionChanges(base:Plan,draft:Plan,ex:Executor=db()){
 const ids=(f:(s:PlanStep)=>string[])=>[...new Set([...base.steps,...draft.steps].flatMap(f))];
 const [equipment,operators,locations,people]=await Promise.all([
  ex.all('SELECT id,tag name FROM equipment WHERE id = ANY(?::text[])',ids(s=>s.equipment_ids)),
  ex.all('SELECT id,name FROM operators WHERE id = ANY(?::text[])',ids(s=>s.operator_ids)),
  ex.all('SELECT id,name FROM locations WHERE id = ANY(?::text[])',[base.location_id,draft.location_id,...base.steps.map(s=>s.location_id),...draft.steps.map(s=>s.location_id)].filter(Boolean)),
  ex.all('SELECT id,name FROM requester_people WHERE id = ANY(?::text[])',[base.requester_person_id,draft.requester_person_id].filter(Boolean)),
 ]);
 const nameOf=(list:Row[],id:unknown)=>id?list.find(x=>x.id===id)?.name||'—':'—';
 const when=(a:unknown,b:unknown)=>a&&b?period(a as string,b as string):'sem horário';
 const out:string[]=[];
 if(base.planned_start!==draft.planned_start||base.planned_end!==draft.planned_end)out.push(`Janela prevista: ${when(base.planned_start,base.planned_end)} → ${when(draft.planned_start,draft.planned_end)}.`);
 if(base.location_id!==draft.location_id)out.push(`Local: ${nameOf(locations,base.location_id)} → ${nameOf(locations,draft.location_id)}.`);
 if(base.requester_person_id!==draft.requester_person_id)out.push(`Pessoa solicitante: ${nameOf(people,base.requester_person_id)} → ${nameOf(people,draft.requester_person_id)}.`);
 if((base.code||'')!==(draft.code||''))out.push(`Código: ${base.code||'—'} → ${draft.code||'—'}.`);
 if(Number(base.estimated_hours??0)!==Number(draft.estimated_hours??0))out.push(`Duração estimada: ${base.estimated_hours==null?'—':String(Number(base.estimated_hours)).replace('.',',')+' h'} → ${draft.estimated_hours==null?'—':String(Number(draft.estimated_hours)).replace('.',',')+' h'}.`);
 if(!!base.third_party!==!!draft.third_party)out.push(`Executada por terceiros: ${base.third_party?'sim':'não'} → ${draft.third_party?'sim':'não'}.`);
 const teamText=(t:unknown)=>((t||[]) as Row[]).map(x=>`${x.quantity}×${x.functionId}`).sort().join(',');
 if(teamText(base.team)!==teamText(draft.team))out.push('Equipe da atividade alterada.');
 if((base.title||'')!==(draft.title||''))out.push(`Título: ${base.title||'—'} → ${draft.title||'—'}.`);
 if(base.description!==draft.description)out.push('Descrição alterada.');
 for(const d of draft.steps){
  const b=base.steps.find(x=>x.step_key===d.step_key);if(!b)continue;
  const label=`Etapa “${d.name}”`;
  if(b.included&&!d.included){out.push(`${label}: retirada da OS (fica registrada como dispensada).`);continue;}
  if(!b.included&&d.included)out.push(`${label}: incluída na OS.`);
  if(!d.included)continue;
  if(b.included&&(b.planned_start!==d.planned_start||b.planned_end!==d.planned_end))out.push(`${label}: ${when(b.planned_start,b.planned_end)} → ${when(d.planned_start,d.planned_end)}.`);
  if(b.included&&b.location_id!==d.location_id)out.push(`${label}: local ${nameOf(locations,b.location_id)} → ${nameOf(locations,d.location_id)}.`);
  const diff=(list:Row[],before:string[],after:string[],what:string)=>{
   const added=after.filter(x=>!before.includes(x)),removed=before.filter(x=>!after.includes(x));
   if(added.length)out.push(`${label}: ${what} incluído(s): ${added.map(x=>nameOf(list,x)).join(', ')}.`);
   if(removed.length)out.push(`${label}: ${what} retirado(s): ${removed.map(x=>nameOf(list,x)).join(', ')}.`);
  };
  const needs=(x:PlanStep)=>JSON.stringify((x.needs as Row[]).map(n=>[n.equipment_type_id,n.function_id,n.material_id,n.quantity,n.amount,n.unit]).sort());
  if(b.included&&needs(b)!==needs(d))out.push(`${label}: necessidades de recursos alteradas.`);
  diff(equipment,b.included?b.equipment_ids:[],d.equipment_ids,'equipamento');
  diff(operators,b.included?b.operator_ids:[],d.operator_ids,'colaborador');
 }
 return out;
}

const LIST_LIMIT=1000;
/** Lista de OS lançadas (mesma fonte para Planejamento, Operação e contagens). */
export async function ordersList(member:Member,url:URL){
 const a=await requireAny(member,['planejamento','acompanhamento','operacao']);
 // Período: dias (AAAA-MM-DD, do início do primeiro ao fim do último) ou data e hora.
 const fromQ=url.searchParams.get('from'),toQ=url.searchParams.get('to'),ymd=/^\d{4}-\d{2}-\d{2}$/;
 const from=fromQ&&ymd.test(fromQ)?dayRange(fromQ,null,['Período inicial','Período final'])[0]:instant(fromQ,'Período inicial');
 const to=toQ&&ymd.test(toQ)?dayRange(null,toQ,['Período inicial','Período final'])[1]:instant(toQ,'Período final');
 const where:string[]=[],values:unknown[]=[];
 const scope=scopeOf(a);if(scope){where.push('w.org_id = ANY(?::text[])');values.push(scope);}
 if(from){where.push('w.planned_end::timestamptz > ?::timestamptz');values.push(from);}
 if(to){where.push('w.planned_start::timestamptz < ?::timestamptz');values.push(to);}
 for(const [param,col] of [['org','w.org_id'],['type','w.activity_type_id'],['location','w.location_id'],['person','p.requester_person_id']] as const){const v=url.searchParams.get(param);if(v){where.push(col+'=?');values.push(v);}}
 const status=url.searchParams.get('status');
 if(status&&status!=='todas'){where.push('w.status=?');values.push(status);}else if(!status)where.push("w.status<>'cancelada'");
 const code=url.searchParams.get('code');if(code){where.push("coalesce(w.code,t.code) ILIKE ?");values.push(code.replace(/[%_]/g,'')+'%');}
 const sector=url.searchParams.get('sector');if(sector){where.push('w.code=?');values.push(sector);}
 const number=url.searchParams.get('number');if(number){const n=Number(number.replace(/\D/g,''));if(Number.isSafeInteger(n)&&n>0){where.push('w.number=?');values.push(n);}}
 const rows=await all(`SELECT w.*,p.description,p.requester_person_id,coalesce(nullif(w.code,''),CASE WHEN t.system=1 THEN '' ELSE t.code END) activity_code,coalesce(nullif(w.title,''),t.name) activity_name,t.system free,nullif(w.code,'') sector_code,(SELECT sc.name FROM sectors sc WHERE sc.code=w.code) sector_name,
  (SELECT count(*) FROM os_steps s WHERE s.work_order_id=w.id) steps_total,(SELECT count(*) FROM os_steps s WHERE s.work_order_id=w.id AND s.status IN ('concluida','dispensada')) steps_done,
  (SELECT count(*) FROM reservations r JOIN equipment_impediments i ON i.equipment_id=r.equipment_id AND i.released_at IS NULL WHERE r.plan_id=w.current_plan_id AND r.status='confirmada') blocked_resources,
  rr.number recovery_number,rr.chosen_total_cents recovery_total_cents,(SELECT s.name FROM recovery_quotes q JOIN suppliers s ON s.id=q.supplier_id WHERE q.id=rr.chosen_quote_id) recovery_supplier
  FROM work_orders w JOIN plans p ON p.id=w.current_plan_id JOIN activity_types t ON t.id=w.activity_type_id LEFT JOIN recovery_requests rr ON rr.work_order_id=w.id${where.length?' WHERE '+where.join(' AND '):''}
  ORDER BY CASE WHEN w.status IN ('em_andamento','encerramento_pendente') THEN 0 WHEN w.status='programada' THEN (CASE WHEN w.planned_start::timestamptz < now() THEN 1 ELSE 2 END) WHEN w.status='concluida' THEN 3 ELSE 4 END,
   CASE WHEN w.status IN ('concluida','cancelada') THEN -extract(epoch FROM coalesce(w.actual_end,w.planned_end)::timestamptz) ELSE extract(epoch FROM w.planned_start::timestamptz) END,w.number
  LIMIT ${LIST_LIMIT+1}`,...values);
 // Ordem padrão (no banco, antes do limite): em andamento → não iniciadas atrasadas → futuras → concluídas → canceladas.
 const more=rows.length>LIST_LIMIT;if(more)rows.length=LIST_LIMIT;
 const counted=await all(`SELECT w.org_id,count(*)::int n FROM work_orders w JOIN plans p ON p.id=w.current_plan_id JOIN activity_types t ON t.id=w.activity_type_id${where.length?' WHERE '+where.join(' AND '):''} GROUP BY w.org_id`,...values);
 const counts:Record<string,number>=Object.fromEntries(counted.map(r=>[r.org_id,r.n]));
 const t=Date.now(),money=has(a,'financeiro');
 // Selo "Recobrável REC-…" para todos; fornecedor e valor a faturar só para Financeiro e Gestão.
 return {orders:rows.map((r):Row=>{const o:Row={...r,late:r.status==='programada'&&ms(r.planned_start)<t};if(!money){delete o.recovery_total_cents;delete o.recovery_supplier;}return o;}),counts,total:counted.reduce((n,r)=>n+r.n,0),more,scoped:!!scope};
}

/** Agenda de uso dos recursos das OS da lista (mesmos filtros): equipamentos (reservas), funções e
 * materiais das etapas incluídas, cada alocação com a OS, a etapa e o período planejado. */
export async function ordersResources(member:Member,url:URL){
 const list=await ordersList(member,url);
 const orders=(list.orders as Row[]).filter(o=>o.status!=='cancelada');
 const plans=orders.map(o=>o.current_plan_id);
 if(!plans.length)return {allocations:[],more:list.more};
 const byPlan=new Map(orders.map(o=>[o.current_plan_id,o]));
 const [eq,needs]=await Promise.all([
  all(`SELECT r.plan_id,r.start_at,r.end_at,r.hours_per_day,e.id,e.tag,e.description,et.name type_name,s.name step_name
   FROM reservations r JOIN equipment e ON e.id=r.equipment_id LEFT JOIN equipment_types et ON et.id=e.type_id JOIN plan_steps s ON s.id=r.plan_step_id
   WHERE r.plan_id = ANY(?::text[]) AND r.status<>'liberada' ORDER BY r.start_at::timestamptz`,plans),
  all(`SELECT n.plan_id,n.function_id,n.material_id,n.quantity,n.amount::float8 amount,n.unit,f.name function_name,m.name material_name,s.name step_name,s.planned_start,s.planned_end
   FROM plan_step_needs n JOIN plan_steps s ON s.id=n.plan_step_id AND s.included=1 LEFT JOIN job_functions f ON f.id=n.function_id LEFT JOIN materials m ON m.id=n.material_id
   WHERE n.plan_id = ANY(?::text[]) AND (n.function_id IS NOT NULL OR n.material_id IS NOT NULL)`,plans),
 ]);
 const os=(planId:string)=>{const o=byPlan.get(planId)!;return {orderId:o.id,number:o.number,activity:o.activity_name,status:o.status,orgId:o.org_id,sector:o.sector_code||null};};
 const allocations=[
  ...eq.map(r=>({kind:'equipamento',key:r.id,label:r.tag,sub:[r.type_name,r.description].filter(Boolean).join(' · '),start:r.start_at,end:r.end_at,step:r.step_name,quantity:1,unit:null,hoursPerDay:isWholeDays(r.start_at,r.end_at)?Number(r.hours_per_day):null,...os(r.plan_id)})),
  ...needs.map(n=>{const o=byPlan.get(n.plan_id)!;const start=n.planned_start||o.planned_start,end=n.planned_end||o.planned_end;
   return n.function_id?{kind:'funcao',key:n.function_id,label:n.function_name,sub:'Função',start,end,step:n.step_name,quantity:n.quantity,unit:'pessoa(s)',...os(n.plan_id)}
    :{kind:'material',key:`${n.material_id}|${n.unit}`,label:n.material_name,sub:`Material · ${n.unit}`,start,end,step:n.step_name,quantity:Number(n.amount),unit:n.unit,...os(n.plan_id)};}),
 ];
 return {allocations,more:list.more};
}

export async function ordersRefs(member:Member){
 const a=await requireAny(member,['planejamento','acompanhamento','operacao']);
 const scope=scopeOf(a);
 const data=await refs();
 // Filtros: setor inativo sem nenhuma OS com o seu código não aparece (o formulário usa refs()).
 const sectors=await filterSectors();
 return {sectors,orgs:data.orgs.filter(o=>!scope||scope.includes(o.id)),people:data.people.filter(p=>!scope||scope.includes(p.org_id)),locations:data.locations,activityTypes:data.activityTypes,equipment:data.equipment,equipmentTypes:data.equipmentTypes,operators:data.operators,functions:data.functions,materials:data.materials,scoped:!!scope,canPlan:isManager(a)||(a.capabilities||[]).includes('planejamento'),canCancel:canCancelOrders(a)};
}

/** Tipo de atividade de sistema da OS sem fluxo: criado na primeira vez, com uma etapa de execução
 * cujo início e fim acompanham as datas macro da OS. Não aparece no Cadastro de fluxo. */
export const FREE_CODE='SYS.SEM-FLUXO';
export async function freeType(tx:Executor,a:Member){
 const find=()=>tx.first("SELECT t.*,v.id flow_version_id FROM activity_types t JOIN flow_versions v ON v.activity_type_id=t.id AND v.version=t.current_version WHERE t.code=? AND t.system=1",FREE_CODE);
 const found=await find();if(found)return found;
 const tid=id(),vid=id(),t=now();
 const made=await tx.first("INSERT INTO activity_types(id,code,name,description,active,current_version,created_at,created_by,updated_at,system) VALUES(?,?,?,?,1,1,?,?,?,1) ON CONFLICT DO NOTHING RETURNING id",tid,FREE_CODE,'Atividade sem fluxo','OS planejada sem fluxo cadastrado: título próprio, início e fim pelas datas macro da OS.',t,a.id,t);
 if(made){
  await tx.run('INSERT INTO flow_versions(id,activity_type_id,version,name,description,notes,created_at,created_by,created_by_name) VALUES(?,?,1,?,?,?,?,?,?)',vid,tid,'Atividade sem fluxo','','Criado pelo sistema',t,a.id,a.name);
  await tx.run('INSERT INTO flow_steps(id,flow_version_id,step_key,position,name,description,default_minutes,required) VALUES(?,?,?,1,?,?,NULL,1)',id(),vid,'execucao','Execução','Início e fim acompanham as datas macro da OS.');
 }
 const r=await find();if(!r)throw new AppError('Não foi possível preparar a OS sem fluxo. Tente de novo.',409);
 return r;
}

export async function createDraftFrom(tx:Executor,a:Member,activityTypeId:string,header:Row={}){
 const type=await tx.first('SELECT t.*,v.id flow_version_id FROM activity_types t JOIN flow_versions v ON v.activity_type_id=t.id AND v.version=t.current_version WHERE t.id=?',activityTypeId);
 if(!type)throw new AppError('Tipo de atividade não encontrado.',404);
 if(!type.active)throw new AppError('Este tipo de atividade está inativo.');
 const steps=await tx.all('SELECT * FROM flow_steps WHERE flow_version_id=? ORDER BY position',type.flow_version_id);
 const deps=await tx.all('SELECT s.step_key,p.step_key depends_on FROM flow_dependencies d JOIN flow_steps s ON s.id=d.step_id JOIN flow_steps p ON p.id=d.depends_on_id WHERE d.flow_version_id=?',type.flow_version_id);
 const needs=await tx.all('SELECT * FROM flow_step_needs WHERE flow_version_id=?',type.flow_version_id);
 const pid=id(),t=now();
 // Dados trazidos (troca de tipo, solicitação de recobrável): o planejamento é por dia.
 if(header.planned_start&&header.planned_end){const [hs,he]=dayRange(header.planned_start,header.planned_end,['Início previsto','Fim previsto']);header={...header,planned_start:hs,planned_end:he};}
 await tx.run('INSERT INTO plans(id,status,activity_type_id,flow_version_id,description,org_id,requester_person_id,location_id,planned_start,planned_end,author_id,author_name,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',pid,'draft',type.id,type.flow_version_id,header.description||'',header.org_id||null,header.requester_person_id||null,header.location_id||null,header.planned_start||null,header.planned_end||null,a.id,a.name,t,t);
 for(const s of steps){
  const sid=id();
  await tx.run('INSERT INTO plan_steps(id,plan_id,step_key,position,name,description,required,included,default_minutes,depends_on) VALUES(?,?,?,?,?,?,?,1,?,?::text[])',sid,pid,s.step_key,s.position,s.name,s.description,s.required,s.default_minutes,deps.filter(d=>d.step_key===s.step_key).map(d=>d.depends_on));
  for(const n of needs.filter(x=>x.step_id===s.id))await tx.run('INSERT INTO plan_step_needs(id,plan_id,plan_step_id,equipment_type_id,function_id,quantity) VALUES(?,?,?,?,?,?)',id(),pid,sid,n.equipment_type_id,n.function_id,n.quantity);
 }
 return {pid,type};
}

/** Checklists previstos na OS, com a versão vigente fixada no lançamento: os vinculados ao tipo
 * de atividade (um por OS) e os vinculados a equipamento/tipo (um por equipamento alocado). */
export async function createRequirements(tx:Executor,workOrderId:string,plan:Plan){
 const versions=await tx.all(`SELECT v.*,coalesce(array_agg(l.activity_type_id) FILTER (WHERE l.activity_type_id IS NOT NULL),'{}') activity_ids,
  coalesce(array_agg(l.equipment_id) FILTER (WHERE l.equipment_id IS NOT NULL),'{}') equipment_ids,coalesce(array_agg(l.equipment_type_id) FILTER (WHERE l.equipment_type_id IS NOT NULL),'{}') type_ids
  FROM checklist_versions v JOIN checklist_templates t ON t.id=v.template_id AND t.current_version=v.version AND t.active=1 LEFT JOIN checklist_links l ON l.version_id=v.id GROUP BY v.id`);
 const used=[...new Set(plan.steps.filter(s=>s.included).flatMap(s=>s.equipment_ids))];
 const equipment=used.length?await tx.all('SELECT id,type_id FROM equipment WHERE id = ANY(?::text[])',used):[];
 let n=0;const t=now();
 for(const v of versions){
  const rows:(string|null)[]=[];
  if((v.activity_ids as string[]).includes(plan.activity_type_id))rows.push(null);
  for(const e of equipment)if((v.equipment_ids as string[]).includes(e.id)||(e.type_id&&(v.type_ids as string[]).includes(e.type_id)))rows.push(e.id);
  for(const eq of rows){
   // Revisão: o checklist já previsto (em qualquer versão) para a mesma OS e equipamento não ganha outra exigência.
   if(await tx.first("SELECT 1 FROM checklist_requirements r JOIN checklist_versions x ON x.id=r.version_id WHERE r.work_order_id=? AND x.template_id=? AND coalesce(r.equipment_id,'')=coalesce(?,'')",workOrderId,v.template_id,eq))continue;
   await tx.run('INSERT INTO checklist_requirements(id,work_order_id,version_id,equipment_id,mandatory,moment,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING',id(),workOrderId,v.id,eq,v.mandatory,v.moment,t);n++;
  }
 }
 return n;
}

/** Miolo do lançamento, dentro da transação do chamador: cria a OS (com `number`, usa o número já reservado),
 * congela o rascunho, confirma as reservas, cria as etapas e os checklists. Quem chama confere permissão e versão. */
export async function launchDraft(tx:Executor,a:Member,planId:string,key:string,number?:number):Promise<{workOrderId:string;number:number}>{
 const plan=await loadPlan(planId,tx);
 if(!plan)throw new AppError('Planejamento não encontrado.',404);
 if(plan.status!=='draft')throw new AppError('Este planejamento não é um rascunho.',409);
 const wid=id(),t=now();
 const w=await tx.first("INSERT INTO work_orders(id,number,current_plan_id,original_plan_id,activity_type_id,org_id,location_id,planned_start,planned_end,launched_at,launched_by,launched_by_name,title,code) VALUES(?,coalesce(?::int,nextval('work_order_number_seq')),?,?,?,?,?,?,?,?,?,?,?,?) RETURNING number",wid,number??null,plan.id,plan.id,plan.activity_type_id,plan.org_id,plan.location_id,plan.planned_start,plan.planned_end,t,a.id,a.name,plan.free?plan.title:null,plan.code||null);
 await tx.run("UPDATE plans SET status='launched',work_order_id=?,launch_key=?,launched_at=?,launched_by=?,updated_at=?,version=version+1 WHERE id=?",wid,key,t,a.id,t,plan.id);
 // Promove as reservas provisórias (o banco revalida conflito e condição técnica).
 await tx.run("UPDATE reservations SET status='confirmada' WHERE plan_id=? AND status='provisoria'",plan.id);
 for(const s of plan.steps.filter(x=>x.included))await tx.run('INSERT INTO os_steps(id,work_order_id,step_key,plan_step_id) VALUES(?,?,?,?)',id(),wid,s.step_key,s.id);
 const required=await createRequirements(tx,wid,plan);
 // Rascunho ligado a uma solicitação de recobrável autorizada: a solicitação passa a "Em execução".
 await onPlanLaunched(tx,a,plan.id,wid);
 const org=await tx.first('SELECT acronym FROM requester_orgs WHERE id=?',plan.org_id);
 await emitAlert(tx,{type:'os_lancada',dedupeKey:'os_lancada:'+wid,title:`${osNumber(w!.number)} lançada`,detail:`${plan.activity_name} · ${org?.acronym??'—'} · início ${isDayBoundary(plan.planned_start)?dayText(dayOf(plan.planned_start)).slice(0,5):brShort(plan.planned_start)}`,refs:{os:wid},orgId:plan.org_id,actorId:a.id});
 await audit(tx,a,'Planejamento: OS lançada',wid,{number:w!.number,planId:plan.id,steps:plan.steps.filter(x=>x.included).length,reservations:plan.steps.flatMap(s=>s.equipment_ids).length,checklists:required});
 return {workOrderId:wid,number:w!.number as number};
}

/** Libera as reservas ativas do planejamento (rascunho descartado, gestor, cancelamento). */
async function releaseAll(tx:Executor,planId:string,reason:string,statuses=['provisoria']){
 return tx.run(`UPDATE reservations SET status='liberada',released_at=?,release_reason=? WHERE plan_id=? AND status = ANY(?::text[])`,now(),reason,planId,statuses);
}

export async function planningMutate(path:string,b:Row,member:Member){
 const a=await requireAny(member,['planejamento','operacao']);
 const needPlanner=()=>{if(!planner(a))throw new AppError('Seu acesso não permite esta ação.',403);};

 if(path==='planning/create-free'){
  // Atividade realizada (Operação): mesmo formulário da OS sem fluxo, registrada depois de feita.
  const mode=b.mode==='realizada'?'realizada':'planejada';
  if(mode==='planejada')needPlanner();
  const res=await db().tx(async tx=>{const type=await freeType(tx,a);const r=await createDraftFrom(tx,a,type.id);await tx.run('UPDATE plans SET title=?,mode=? WHERE id=?','',mode,r.pid);
   await audit(tx,a,mode==='realizada'?`${tag(a)}: registro de atividade realizada iniciado`:'Planejamento: rascunho criado',r.pid,{activity:FREE_CODE,free:true,mode});return r;});
  return {id:res.pid};
 }
 if(path==='planning/resource')return createResource(a,b);

 if(path==='planning/create'){
  needPlanner();
  const res=await db().tx(async tx=>{const r=await createDraftFrom(tx,a,idOf(b.activityTypeId,'Tipo de atividade'));await audit(tx,a,'Planejamento: rascunho criado',r.pid,{activity:r.type.code,version:r.type.current_version});return r;});
  return {id:res.pid};
 }

 const plan=await loadPlan(idOf(b.id,'Planejamento'));
 if(!plan||!canView(a,plan))throw new AppError('Planejamento não encontrado.',404);
 if(plan.mode!=='realizada')needPlanner();

 if(path==='planning/launch'){
  if(plan.mode==='realizada')throw new AppError('Este rascunho é de atividade realizada: use “Registrar atividade”.',409);
  const key=required(b.launchKey,'Identificador do lançamento',100);
  // Idempotência: reenvio, duplo clique ou falha de rede devolvem a mesma OS.
  if(plan.status==='launched'||plan.status==='superseded'){const w=await first('SELECT id,number FROM work_orders WHERE id=?',plan.work_order_id);return {workOrderId:w!.id,number:w!.number,repeated:true,message:`${osNumber(w!.number)} já está lançada.`};}
  if(plan.work_order_id)throw new AppError('Este rascunho é uma revisão: use “Lançar revisão”.',409);
  if(!canEdit(a,plan))throw new AppError('Somente o autor do rascunho ou o gestor lança esta OS.',403);
  if(b.version!==plan.version)throw new AppError('O rascunho mudou desde a sua revisão. Revise novamente antes de lançar.',409);
  const check=await validation(plan,a);
  if(check.errors.length)throw new AppError(`Há ${check.errors.length} pendência(s) que impedem o lançamento. Revise o planejamento.`,409);
  const result=await db().tx(async tx=>{
   const locked=await tx.first('SELECT status,version FROM plans WHERE id=? FOR UPDATE',plan.id);
   if(locked!.status!=='draft'){const w=await tx.first('SELECT w.id,w.number FROM work_orders w JOIN plans p ON p.work_order_id=w.id WHERE p.id=?',plan.id);return {workOrderId:w!.id,number:w!.number,repeated:true};}
   if(locked!.version!==plan.version)throw new AppError('O rascunho mudou desde a sua revisão. Revise novamente antes de lançar.',409);
   return launchDraft(tx,a,plan.id,key);
  });
  return {...result,message:`${osNumber(result.number)} lançada e disponível na Operação.`};
 }

 if(path==='planning/release'){
  needPlanner();
  // Gestor libera reservas provisórias de um rascunho esquecido de outra pessoa.
  if(!isManager(a))throw new AppError('Somente o gestor libera reservas de rascunhos.',403);
  if(plan.status!=='draft')throw new AppError('Este planejamento não é um rascunho.',409);
  const reason=required(b.reason,'Motivo',500);
  const n=await db().tx(async tx=>{const n=await releaseAll(tx,plan.id,'Liberada pelo gestor: '+reason);await tx.run('UPDATE plans SET version=version+1,updated_at=? WHERE id=?',now(),plan.id);await audit(tx,a,'Planejamento: reservas do rascunho liberadas',plan.id,{author:plan.author_name,reason,released:n});return n;});
  return {ok:true,message:`${n} reserva(s) liberada(s). O autor verá os equipamentos retirados do rascunho.`};
 }

 if(!canEdit(a,plan))throw new AppError(plan.status==='draft'?'Somente o autor do rascunho ou o gestor pode alterá-lo.':'Planejamento lançado não pode ser alterado.',plan.status==='draft'?403:409);
 if(b.version!==plan.version)throw new AppError('Este rascunho foi alterado em outra tela. Atualize para continuar.',409);

 if(path==='planning/discard'){
  await db().tx(async tx=>{
   const changed=await tx.run("UPDATE plans SET status='discarded',updated_at=?,version=version+1 WHERE id=? AND version=? AND status='draft'",now(),plan.id,plan.version);
   if(!changed)throw new AppError('Este rascunho foi alterado em outra tela. Atualize para continuar.',409);
   const n=await releaseAll(tx,plan.id,'Rascunho descartado');
   await audit(tx,a,plan.mode==='realizada'?`${tag(a)}: registro de atividade realizada descartado`:`${tag(a)}: rascunho descartado`,plan.id,{released:n});
  });
  return {ok:true,message:'Rascunho descartado. As reservas provisórias foram liberadas.'};
 }

 if(path==='planning/change-type'){
  if(plan.work_order_id)throw new AppError('O tipo de atividade de uma OS lançada não muda na revisão.',409);
  if(plan.free)throw new AppError('A OS sem fluxo não troca de tipo. Descarte o rascunho e comece um planejamento com fluxo.',409);
  // Troca de tipo: novo rascunho com os dados gerais; etapas, horários e alocações do anterior são descartados.
  const res=await db().tx(async tx=>{
   const changed=await tx.run("UPDATE plans SET status='discarded',updated_at=?,version=version+1 WHERE id=? AND version=? AND status='draft'",now(),plan.id,plan.version);
   if(!changed)throw new AppError('Este rascunho foi alterado em outra tela. Atualize para continuar.',409);
   await releaseAll(tx,plan.id,'Tipo de atividade trocado');
   const r=await createDraftFrom(tx,a,idOf(b.activityTypeId,'Tipo de atividade'),plan);
   await onPlanReplaced(tx,a,plan.id,r.pid);
   await audit(tx,a,'Planejamento: tipo de atividade trocado',r.pid,{from:plan.activity_code,to:r.type.code,previousPlan:plan.id});
   return r;
  });
  return {id:res.pid,message:'Tipo trocado. Etapas carregadas do novo fluxo; os dados gerais foram mantidos.'};
 }

 if(path==='planning/save')return saveDraft(a,plan,b);
 throw new AppError('Ação não encontrada.',404);
}

/** Recurso cadastrado na hora pelo planejamento (tipo de equipamento, função ou material).
 * Nome já existente devolve o cadastro atual em vez de duplicar. */
async function createResource(a:Actor,b:Row){
 const kind=b.kind as string;
 if(kind==='sector'){
  const code=activityCode(b.code);if(!code)throw new AppError('Código do setor é obrigatório.');
  const found=await first('SELECT * FROM sectors WHERE code=?',code);
  if(found){
   if(!found.active)throw new AppError(`O setor ${code} já existe, mas está inativo. Peça a quem cuida dos Cadastros gerais para reativá-lo.`,409);
   return {id:found.id,kind,code,name:found.name,existing:true,message:`O setor ${code} já estava cadastrado e foi selecionado.`};
  }
  const name=required(b.name,'Nome do setor',120),sid=id(),t=now();
  await db().tx(async tx=>{
   await tx.run('INSERT INTO sectors(id,code,name,description,active,created_at,updated_at) VALUES(?,?,?,?,1,?,?)',sid,code,name,'',t,t);
   await audit(tx,a,`${tag(a)}: setor cadastrado`,sid,{code,name});
  });
  return {id:sid,kind,code,name,message:`Setor ${code} cadastrado. Ele também aparece em Cadastros gerais › Setores.`};
 }
 const table=({equipment_type:'equipment_types',function:'job_functions',material:'materials'} as Record<string,string>)[kind];
 if(!table)throw new AppError('Tipo de recurso inválido.');
 const name=required(b.name,'Nome do recurso',100),unit=kind==='material'?required(b.unit,'Unidade de medida',12):null;
 const found=await first(`SELECT * FROM ${table} WHERE lower(name)=lower(?)`,name);
 if(found){
  if(!found.active)throw new AppError(`“${found.name}” já existe, mas está inativo. Peça a quem cuida dos Cadastros gerais para reativá-lo.`,409);
  return {id:found.id,kind,name:found.name,unit:found.unit||null,existing:true,message:`“${found.name}” já estava cadastrado e foi selecionado.`};
 }
 const rid=id(),t=now();
 await db().tx(async tx=>{
  if(kind==='material')await tx.run('INSERT INTO materials(id,name,unit,description,active,created_at,updated_at) VALUES(?,?,?,?,1,?,?)',rid,name,unit,'',t,t);
  else await tx.run(`INSERT INTO ${table}(id,name,description,active,created_at,updated_at) VALUES(?,?,?,1,?,?)`,rid,name,'',t,t);
  await audit(tx,a,`${tag(a)}: recurso cadastrado`,rid,{kind,name,unit});
 });
 return {id:rid,kind,name,unit,message:`“${name}” cadastrado. Ele também aparece em Cadastros gerais.`};
}

/** Código da atividade (vinculado ao setor): maiúsculas, letras, números, ponto, barra, hífen e sublinhado. */
export function activityCode(value:unknown){
 const v=text(value,30).toUpperCase().replace(/\s+/g,'');
 if(!v)return null;
 if(!/^[A-Z0-9][A-Z0-9./_-]{0,29}$/.test(v))throw new AppError('Código do setor: use letras, números, ponto, barra, hífen ou sublinhado (até 30).');
 return v;
}

/** Apontamentos da atividade realizada: dentro do período real; bloqueio com início e fim (para o
 * tempo efetivo) e sem sobreposição. Gravados no rascunho e lançados junto com o registro. */
export async function realizedNotes(value:unknown,start:string|null,end:string|null){
 if(value==null)return [];
 if(!Array.isArray(value)||value.length>30)throw new AppError('Apontamentos inválidos (até 30 por registro).');
 const categories=await all('SELECT id,kind,name,active FROM occurrence_categories');
 const out=(value as Row[]).map((n,i)=>{
  const label=`Apontamento ${i+1}`;
  if(!n||typeof n!=='object')throw new AppError(`${label}: inválido.`);
  const kind=n.kind as string;if(!['ocorrencia','impacto','bloqueio'].includes(kind))throw new AppError(`${label}: escolha o tipo.`);
  const description=required(n.description,`${label} · descrição`,2000);
  const at=instant(n.at,`${label} · quando ocorreu`);if(!at)throw new AppError(`${label}: informe quando ocorreu.`);
  const until=kind==='bloqueio'?instant(n.until,`${label} · fim do bloqueio`):kind==='impacto'?instant(n.until,`${label} · fim do impacto`):null;
  if(kind==='bloqueio'&&!until)throw new AppError(`${label}: informe até quando a atividade ficou parada.`);
  // Impacto: igual ao apontamento, com fim opcional (sem fim, fica em aberto para registrar a solução depois).
  if(kind==='impacto'&&until&&ms(until)<ms(at))throw new AppError(`${label}: o fim do impacto não pode ser antes do início (quando ocorreu).`);
  if(kind==='impacto'&&until&&ms(until)>Date.now()+60000)throw new AppError(`${label}: o fim do impacto não pode estar no futuro.`);
  const cat=n.categoryId?categories.find(c=>c.id===n.categoryId):null;
  if(n.categoryId&&(!cat||cat.kind!==kind||!cat.active))throw new AppError(`${label}: categoria inválida para este tipo.`);
  if(kind==='bloqueio'&&!cat)throw new AppError(`${label}: escolha a categoria do bloqueio.`);
  if(start&&end){
   if(kind==='bloqueio'){if(!(ms(at)>ms(start)&&ms(until)>ms(at)&&ms(until)<ms(end)))throw new AppError(`${label}: o bloqueio deve começar depois do início real e terminar antes do fim real.`);}
   else if(ms(at)<ms(start)||ms(at)>ms(end))throw new AppError(`${label}: o momento deve estar entre o início e o fim reais.`);
  }
  return {key:typeof n.key==='string'&&n.key.length<=60?n.key:id(),kind,categoryId:cat?.id||null,categoryName:cat?.name||null,description,at,until};
 });
 const blocks=out.filter(n=>n.kind==='bloqueio').sort((x,y)=>ms(x.at)-ms(y.at));
 for(let i=1;i<blocks.length;i++)if(ms(blocks[i].at)<ms(blocks[i-1].until!))throw new AppError('Há bloqueios sobrepostos nos apontamentos. Ajuste os horários.');
 return out.sort((x,y)=>ms(x.at)-ms(y.at));
}

/** Horas de uso da atividade realizada: cada linha com um equipamento de "Recursos usados", início e
 * fim dentro do período real e sem sobreposição no mesmo equipamento. `recoverable` marca as que entram
 * no cálculo de recobráveis (viram usos no Financeiro ao registrar). Ordenadas pelo início. */
export function realizedUses(value:unknown,start:string|null,end:string|null,equipmentIds:string[],tagOf:(id:string)=>string){
 if(value==null)return [];
 if(!Array.isArray(value)||value.length>60)throw new AppError('Horas de uso inválidas (até 60 por registro).');
 const out=(value as Row[]).map((u,i)=>{
  const label=`Uso ${i+1}`;
  if(!u||typeof u!=='object')throw new AppError(`${label}: inválido.`);
  const equipmentId=typeof u.equipmentId==='string'?u.equipmentId:'';
  if(!equipmentIds.includes(equipmentId))throw new AppError(`${label}: escolha um equipamento de "Recursos usados".`);
  const s0=instant(u.start,`${label} · início`),e0=instant(u.end,`${label} · fim`);
  if(!s0||!e0)throw new AppError(`${label} (${tagOf(equipmentId)}): informe o início e o fim.`);
  if(ms(e0)<=ms(s0))throw new AppError(`${label} (${tagOf(equipmentId)}): o fim deve ser depois do início.`);
  if(start&&end&&(ms(s0)<ms(start)||ms(e0)>ms(end)))throw new AppError(`${label} (${tagOf(equipmentId)}): o uso deve ficar entre o início e o fim reais da atividade.`);
  return {key:typeof u.key==='string'&&u.key.length<=60?u.key:id(),equipmentId,start:s0,end:e0,recoverable:u.recoverable===true};
 }).sort((x,y)=>ms(x.start)-ms(y.start));
 for(const eq of new Set(out.map(u=>u.equipmentId))){
  const list=out.filter(u=>u.equipmentId===eq);
  for(let i=1;i<list.length;i++)if(ms(list[i].start)<ms(list[i-1].end))throw new AppError(`Equipamento ${tagOf(eq)}: há usos sobrepostos. Ajuste os horários.`);
 }
 return out;
}

/** Código da OS = código de um setor cadastrado (ativo, ou o mesmo que já estava no rascunho). */
async function sectorOf(value:unknown,keep:unknown){
 const code=activityCode(value);
 if(!code)return null;
 const r=await first('SELECT code,active FROM sectors WHERE code=?',code);
 if(!r)throw new AppError(`Código ${code} não está cadastrado em Setores. Escolha um código da lista ou cadastre o setor.`);
 if(!r.active&&code!==keep)throw new AppError(`O setor ${code} está inativo.`);
 return code;
}

async function activeOr(table:string,value:unknown,label:string,keep:unknown){
 if(!value)return null;
 const r=await first(`SELECT * FROM ${table} WHERE id=?`,idOf(value,label));
 if(!r)throw new AppError(`${label} não encontrado.`,404);
 if(!r.active&&r.id!==keep)throw new AppError(`${label} inativo.`);
 return r;
}

/** Equipe da atividade (para a OS inteira): funções cadastradas e quantidade de 1 a 99, sem repetir; vazio = sem equipe. */
async function teamOf(v:unknown,keep:unknown):Promise<{functionId:string,quantity:number}[]|null>{
 if(v==null)return null;
 if(!Array.isArray(v)||v.length>30)throw new AppError('Equipe da atividade inválida.');
 const out=v.map((x:Row)=>({functionId:String(x?.functionId||''),quantity:Number(x?.quantity)}));
 if(out.some(x=>!x.functionId||!Number.isInteger(x.quantity)||x.quantity<1||x.quantity>99))throw new AppError('Equipe da atividade: informe a função e a quantidade de pessoas (de 1 a 99).');
 if(new Set(out.map(x=>x.functionId)).size!==out.length)throw new AppError('Equipe da atividade: função repetida.');
 const known=new Set(((keep||[]) as Row[]).map(x=>x.functionId));
 const rows=out.length?await all('SELECT id,active FROM job_functions WHERE id=ANY(?::text[])',out.map(x=>x.functionId)):[];
 for(const x of out){const r=rows.find(f=>f.id===x.functionId);if(!r)throw new AppError('Equipe da atividade: função não encontrada.',404);if(!r.active&&!known.has(x.functionId))throw new AppError('Equipe da atividade: função inativa.');}
 return out.length?out:null;
}

/** Duração estimada de execução: horas de 0,25 a 24, de quarto em quarto; vazio = sem duração. */
function estimatedOf(v:unknown):number|null{
 if(v==null||String(v).trim()==='')return null;
 const h=Number(String(v).replace(',','.'));
 if(Number.isFinite(h)&&h>24)throw new AppError('Duração estimada: este campo é por dia (de 0,25 a 24 h). Para o total da OS, divida pelos dias.');
 if(!Number.isFinite(h)||h<0.25||Math.round(h*4)!==h*4)throw new AppError('Duração estimada: informe as horas de execução, de 0,25 a 24 (de quarto em quarto de hora).');
 return h;
}

async function saveDraft(a:Actor,plan:Plan,b:Row){
 // Duração estimada de execução (h por dia da OS): de 0,25 a 24, de quarto em quarto; vazio mantém a atual.
 const estimated=b.estimatedHours===undefined?(plan.estimated_hours==null?null:Number(plan.estimated_hours)):estimatedOf(b.estimatedHours);
 const thirdParty=b.thirdParty===undefined?!!plan.third_party:!!b.thirdParty;
 const team=b.team===undefined?(plan.team??null):await teamOf(b.team,plan.team);
 const description=text(b.description,2000);
 const org=await activeOr('requester_orgs',b.orgId,'Organização',plan.org_id);
 if(org&&!inScope(a,org.id))throw new AppError('Organização fora do seu acesso.',403);
 // Planejador por barra (P1): quem planeja só a OCP (ou só a Equinor) lança OS só da sua barra.
 const myBars=((a as Actor&{planning_bars?:string[]}).planning_bars)||[],barName=(x:string)=>x==='ocp'?'OCP':'Equinor';
 if(org&&plan.mode!=='realizada'&&!isManager(a)&&myBars.length&&!myBars.includes(org.bar))
  throw new AppError(`Você planeja a barra ${myBars.map(barName).join(' e ')}: ${org.name} é da barra ${barName(org.bar)}.`,403);
 const revision=await revisionContext(plan);
 if(plan.work_order_id&&(org?.id||null)!==plan.org_id)throw new AppError('A organização solicitante da OS não muda na revisão.');
 // Rascunho de uma solicitação de recobrável autorizada: o cliente é o que autorizou a cotação.
 if(!plan.work_order_id&&(org?.id||null)!==plan.org_id){const rec=await first("SELECT number FROM recovery_requests WHERE plan_id=? AND status='autorizada'",plan.id);
  if(rec)throw new AppError(`Este rascunho é da solicitação de recobrável ${recNumber(Number(rec.number))}: o cliente não muda. Para outro cliente, reabra a solicitação no Financeiro.`,409);}
 const person=await activeOr('requester_people',b.requesterPersonId,'Pessoa solicitante',plan.requester_person_id);
 if(person&&person.org_id!==org?.id)throw new AppError('A pessoa solicitante deve pertencer à organização escolhida.');
 const location=await activeOr('locations',b.locationId,'Local',plan.location_id);
 // Planejamento: dia de início e dia de fim (dia inteiro). Atividade realizada: data e hora reais.
 const realized=plan.mode==='realizada';
 const [start,end]=realized?[instant(b.plannedStart,'Início previsto'),instant(b.plannedEnd,'Fim previsto')]:dayRange(b.plannedStart,b.plannedEnd,['Início previsto','Fim previsto']);
 if(start&&end&&ms(end)<=ms(start))throw new AppError('O fim previsto deve ser depois do início.');
 if(!Array.isArray(b.steps)||b.steps.length!==plan.steps.length)throw new AppError('Etapas inválidas. Atualize a tela.');
 const [equipment,operators,types,functions,materials]=await Promise.all([all('SELECT id,tag,active,type_id FROM equipment'),all('SELECT id,active FROM operators'),all('SELECT id,active FROM equipment_types'),all('SELECT id,active FROM job_functions'),all('SELECT id,active FROM materials')]);
 // OS sem fluxo: título próprio; a etapa única acompanha as datas macro da OS.
 const title=plan.free?text(b.title,160):null;
 const code=await sectorOf(b.code,plan.code);
 const steps=plan.steps.map(s=>{
  const raw=(b.steps as Row[]).find(x=>x?.key===s.step_key);if(!raw)throw new AppError('Etapas inválidas. Atualize a tela.');
  const label=`Etapa “${s.name}”`;
  const os=revision?.osSteps.find(o=>o.step_key===s.step_key);
  // Revisão: etapa concluída ou dispensada fica como está (o que vier da tela é ignorado).
  if(os&&revision!.frozen.has(s.step_key))return {s,included:s.included,ps:s.planned_start,pe:s.planned_end,loc:s.location_id,equipmentIds:s.equipment_ids,operatorIds:s.operator_ids,needs:(s.needs as Row[]).map(n=>({et:n.equipment_type_id,fn:n.function_id,mt:n.material_id,q:n.quantity,amount:n.amount,unit:n.unit})),label,frozen:true,
   win:(e:string):[string|null,string|null]=>{const r=(s.reservations as Row[]).find(x=>x.equipment_id===e);return r?[r.start_at,r.end_at]:[s.planned_start,s.planned_end];},
   hrs:(e:string)=>Number((s.reservations as Row[]).find(x=>x.equipment_id===e)?.hours_per_day??EQUIPMENT_DAY_HOURS)};
  const included=s.required?1:raw.included===false?0:1;
  const [ps,pe]=plan.free?[start,end]:realized?[instant(raw.plannedStart,`${label} · início`),instant(raw.plannedEnd,`${label} · fim`)]:dayRange(raw.plannedStart,raw.plannedEnd,[`${label} · início`,`${label} · fim`]);
  if(os&&os.status!=='nao_iniciada'){
   if(!included)throw new AppError(`${label}: etapa já iniciada não pode ser retirada da OS.`);
   if(ps!==revision!.baseStart(s.step_key))throw new AppError(`${label}: etapa já iniciada mantém o início previsto (é a referência do desvio).`);
  }
  if(ps&&pe&&ms(pe)<=ms(ps))throw new AppError(`${label}: o fim deve ser depois do início.`);
  const loc=raw.locationId?idOf(raw.locationId,'Local da etapa'):null;
  const equipmentIds=included?idList(raw.equipmentIds,`${label} · equipamentos`,30):[];
  const operatorIds=included?idList(raw.operatorIds,`${label} · colaboradores`,60):[];
  for(const e of equipmentIds){const r=equipment.find(x=>x.id===e);if(!r||(!r.active&&!s.equipment_ids.includes(e)))throw new AppError(`${label}: equipamento inativo ou inexistente.`);}
  for(const o of operatorIds){const r=operators.find(x=>x.id===o);if(!r||(!r.active&&!s.operator_ids.includes(o)))throw new AppError(`${label}: colaborador inativo ou inexistente.`);}
  if(equipmentIds.length&&(!ps||!pe))throw new AppError(`${label}: informe os dias de início e fim antes de alocar equipamento identificado (são os dias que ficam reservados).`);
  // Horas de uso por dia de cada equipamento (padrão: o dia todo, 12 h). A soma no dia, entre as OS, não passa de 12 h.
  if(raw.equipmentHours!=null&&(typeof raw.equipmentHours!=='object'||Array.isArray(raw.equipmentHours)))throw new AppError(`${label}: horas de uso inválidas.`);
  // Horas do equipamento por dia: as informadas para ele (integrações e telas antigas) ou a duração estimada da OS (12 h sem duração).
  const typedHours=(raw.equipmentHours as Row|undefined)||{};
  const hoursOf=new Map(equipmentIds.map(e=>[e,realized?EQUIPMENT_DAY_HOURS:typedHours[e]!=null&&typedHours[e]!==''?dayHours(typedHours[e],`Equipamento ${equipment.find(y=>y.id===e)?.tag||''}`):(estimated??EQUIPMENT_DAY_HOURS)]));
  if(raw.needs!=null&&(!Array.isArray(raw.needs)||raw.needs.length>30))throw new AppError(`${label}: necessidades inválidas.`);
  const needs=((raw.needs||[]) as Row[]).map(n=>{
   const et=n?.equipmentTypeId?idOf(n.equipmentTypeId,'Tipo'):null,fn=n?.functionId?idOf(n.functionId,'Função'):null,mt=n?.materialId?idOf(n.materialId,'Material'):null;
   if((et?1:0)+(fn?1:0)+(mt?1:0)!==1)throw new AppError(`${label}: necessidade inválida.`);
   if(mt){
    // Material: quantidade decimal (até 3 casas) e unidade de medida.
    const amount=Number(n.amount),unit=required(n.unit,`${label} · unidade de medida`,12);
    if(!Number.isFinite(amount)||amount<=0||amount>99999999||Math.round(amount*1000)!==amount*1000)throw new AppError(`${label}: quantidade do material inválida (maior que zero, até 3 casas decimais).`);
    if(!materials.some(x=>x.id===mt))throw new AppError(`${label}: material inexistente.`);
    return {et,fn,mt,q:null,amount,unit};
   }
   const q=Number(n?.quantity);
   if(!Number.isInteger(q)||q<1||q>99)throw new AppError(`${label}: quantidade deve ser de 1 a 99.`);
   if(et&&!types.some(x=>x.id===et))throw new AppError(`${label}: tipo de equipamento inexistente.`);
   if(fn&&!functions.some(x=>x.id===fn))throw new AppError(`${label}: função inexistente.`);
   return {et,fn,mt:null,q,amount:null,unit:null};
  });
  if(new Set(needs.map(n=>(n.et||'')+'|'+(n.fn||'')+'|'+(n.mt||''))).size!==needs.length)throw new AppError(`${label}: recurso repetido.`);
  // OS sem fluxo: cada equipamento pode ter os próprios dias de uso (dentro dos dias da OS); sem dias
  // informados, a reserva cobre a OS inteira. Nas OS com fluxo, valem os dias da etapa.
  const windows=new Map<string,[string,string]>();
  if(plan.free&&raw.equipmentWindows!=null&&!realized){
   if(typeof raw.equipmentWindows!=='object'||Array.isArray(raw.equipmentWindows))throw new AppError(`${label}: períodos de uso inválidos.`);
   for(const e of equipmentIds){const w=(raw.equipmentWindows as Row)[e];if(!w)continue;
    const tg=equipment.find(y=>y.id===e)!.tag,[ws,we]=dayRange(w.start,w.end,[`Equipamento ${tg} · primeiro dia de uso`,`Equipamento ${tg} · último dia de uso`]);
    if(!ws||!we)continue;
    if(!ps||!pe||ms(ws)<ms(ps)||ms(we)>ms(pe))throw new AppError(`Equipamento ${tg}: os dias de uso devem ficar dentro dos dias da OS.`);
    if(ws!==ps||we!==pe)windows.set(e,[ws,we]);}
  }
  const win=(e:string):[string|null,string|null]=>windows.get(e)||[ps,pe];
  const hrs=(e:string)=>hoursOf.get(e)??EQUIPMENT_DAY_HOURS;
  return {s,included,ps,pe,loc,equipmentIds,operatorIds,needs,label,frozen:false,win,hrs};
 });
 if(steps.some(x=>x.loc)){const locs=await all('SELECT id,active FROM locations WHERE id = ANY(?::text[])',steps.map(x=>x.loc).filter(Boolean));for(const x of steps)if(x.loc){const l=locs.find(y=>y.id===x.loc);if(!l||(!l.active&&x.loc!==x.s.location_id))throw new AppError(`${x.label}: local inativo ou inexistente.`);}}
 // Atividade realizada: horas de uso por equipamento. O período ocupado na agenda vai do primeiro
 // início ao último fim das linhas do equipamento (sem linhas, vale o período informado).
 const uses=plan.mode==='realizada'&&b.uses!==undefined?realizedUses(b.uses,start,end,steps.filter(x=>x.included).flatMap(x=>x.equipmentIds),e=>equipment.find(y=>y.id===e)?.tag||e):null;
 if(uses?.length)for(const x of steps){const base=x.win;x.win=(e:string)=>{const list=uses.filter(u=>u.equipmentId===e);
  return list.length?[list[0].start,list.reduce((m,u)=>ms(u.end)>ms(m)?u.end:m,list[0].end)]:base(e);};}
 // Confere a agenda antes de gravar, para devolver o motivo detalhado (o banco garante na gravação).
 for(const x of steps)for(const e of x.equipmentIds){
  const current=x.s.reservations.find((r:Row)=>r.equipment_id===e);
  const [ws,we]=x.win(e),h=x.hrs(e);
  if(x.frozen||(current&&current.start_at===ws&&current.end_at===we&&Number(current.hours_per_day)===h))continue;
  // Revisão: manter o equipamento da versão vigente dentro dos mesmos dias e horas não é reserva nova.
  if(revision?.base.some(r=>r.step_key===x.s.step_key&&r.equipment_id===e&&ms(r.start_at)<=ms(ws)&&ms(r.end_at)>=ms(we)&&Number(r.hours_per_day)>=h))continue;
  // Atividade realizada: registro do que já foi feito, sem intertravamento.
  if(plan.mode==='realizada')continue;
  const tag=equipment.find(y=>y.id===e)!.tag;
  // Impedimento aberto depois do fim do período não afeta o período.
  const block=await first('SELECT reason FROM equipment_impediments WHERE equipment_id=? AND released_at IS NULL AND opened_at::timestamptz < ?::timestamptz LIMIT 1',e,we);
  if(block)throw new AppError(`Equipamento ${tag} bloqueado por impedimento técnico: ${block.reason}. Escolha outro equipamento.`,409);
  const busy=(await conflicts(a,e,ws!,we!,h,{planId:plan.id,stepId:x.s.id,workOrderId:plan.work_order_id}));
  if(busy.length)throw new AppError(`Equipamento ${tag} indisponível para ${hText(h)} por dia em ${period(ws!,we!)}: ${busy[0].label}. Reduza as horas, mude os dias ou escolha outro equipamento.`,409);
 }
 const notes=plan.mode==='realizada'&&b.notes!==undefined?await realizedNotes(b.notes,start,end):null;
 const t=now();let reservationChanges=0;
 try{
  await db().tx(async tx=>{
   const changed=await tx.run('UPDATE plans SET description=?,org_id=?,requester_person_id=?,location_id=?,planned_start=?,planned_end=?,title=coalesce(?,title),code=?,estimated_hours=?,team=?::text::jsonb,third_party=?,updated_at=?,version=version+1 WHERE id=? AND version=? AND status=\'draft\'',description,org?.id||null,person?.id||null,location?.id||null,start,end,title,code,estimated,team==null?null:JSON.stringify(team),thirdParty?1:0,t,plan.id,plan.version);
   if(!changed)throw new AppError('Este rascunho foi alterado em outra tela. Atualize para continuar.',409);
   if(notes)await tx.run('UPDATE plans SET realized_notes=?::text::jsonb WHERE id=?',JSON.stringify(notes),plan.id);
   if(uses)await tx.run('UPDATE plans SET realized_uses=?::text::jsonb WHERE id=?',JSON.stringify(uses),plan.id);
   for(const x of steps){
    if(x.frozen)continue;
    await tx.run('UPDATE plan_steps SET included=?,planned_start=?,planned_end=?,location_id=? WHERE id=?',x.included,x.ps,x.pe,x.loc,x.s.id);
    await tx.run('DELETE FROM plan_step_needs WHERE plan_step_id=?',x.s.id);
    for(const n of x.needs)await tx.run('INSERT INTO plan_step_needs(id,plan_id,plan_step_id,equipment_type_id,function_id,material_id,quantity,amount,unit) VALUES(?,?,?,?,?,?,?,?,?)',id(),plan.id,x.s.id,n.et,n.fn,n.mt,n.q,n.amount,n.unit);
    await tx.run('DELETE FROM plan_step_people WHERE plan_step_id=?',x.s.id);
    for(const o of x.operatorIds)await tx.run('INSERT INTO plan_step_people(plan_id,plan_step_id,operator_id) VALUES(?,?,?)',plan.id,x.s.id,o);
    // Reservas: retira as que saíram, ajusta intervalo das que ficaram e cria as novas.
    for(const r of x.s.reservations as Row[]){
     if(!x.equipmentIds.includes(r.equipment_id)){await tx.run("UPDATE reservations SET status='liberada',released_at=?,release_reason=? WHERE id=?",t,'Retirada do rascunho',r.id);reservationChanges++;}
     else{const [ws,we]=x.win(r.equipment_id),h=x.hrs(r.equipment_id);if(r.start_at!==ws||r.end_at!==we||Number(r.hours_per_day)!==h){await tx.run('UPDATE reservations SET start_at=?,end_at=?,hours_per_day=? WHERE id=?',ws,we,h,r.id);reservationChanges++;}}
    }
    for(const e of x.equipmentIds.filter(e=>!x.s.equipment_ids.includes(e))){const [ws,we]=x.win(e);await tx.run("INSERT INTO reservations(id,plan_id,plan_step_id,equipment_id,start_at,end_at,hours_per_day,status,created_at) VALUES(?,?,?,?,?,?,?,'provisoria',?)",id(),plan.id,x.s.id,e,ws,we,x.hrs(e),t);reservationChanges++;}
   }
   if(reservationChanges)await audit(tx,a,`${tag(a)}: reservas provisórias atualizadas`,plan.id,{reservations:steps.flatMap(x=>x.equipmentIds.map(e=>({step:x.s.step_key,equipment:equipment.find(y=>y.id===e)?.tag,start:x.win(e)[0],end:x.win(e)[1],hoursPerDay:x.hrs(e)})))});
  });
 }catch(e){
  // Corrida com outra reserva ou bloqueio: o banco recusou; a mensagem orienta a atualizar.
  const msg=(e as {message?:string}).message||'';
  if(/Equipamento reservado no período/.test(msg))throw new AppError('Outro planejamento reservou horas de um dos equipamentos agora há pouco. Atualize a disponibilidade e reduza as horas, mude os dias ou escolha outro equipamento.',409);
  if(/impedimento técnico/.test(msg))throw new AppError('Um dos equipamentos acabou de ser bloqueado por impedimento técnico. Escolha outro equipamento.',409);
  throw e;
 }
 return {ok:true,version:plan.version+1,savedAt:t};
}

/** Etapas (planejado e real) de várias OS de uma vez, para o Gantt. Respeita o escopo. */
export async function ordersSteps(member:Member,url:URL){
 const a=await requireAny(member,['planejamento','acompanhamento','operacao']);
 const ids=(url.searchParams.get('ids')||'').split(',').filter(Boolean);
 if(!ids.length)return {steps:[]};
 if(ids.length>100||ids.some(i=>i.length>100))throw new AppError('Seleção grande demais.');
 const scope=scopeOf(a);
 const rows=await all(`SELECT o.id,o.work_order_id,o.step_key,o.status,o.actual_start,o.actual_end,p.name,p.position,p.planned_start,p.planned_end,p.depends_on
  FROM os_steps o JOIN plan_steps p ON p.id=o.plan_step_id JOIN work_orders w ON w.id=o.work_order_id
  WHERE o.work_order_id = ANY(?::text[])${scope?' AND w.org_id = ANY(?::text[])':''} ORDER BY p.position`,ids,...(scope?[scope]:[]));
 return {steps:rows};
}
