// Operação: execução das OS por etapa (iniciar, bloquear, pausar, retomar, finalizar,
// dispensar), apontamentos, checklists na OS, NC crítica com bloqueio global do equipamento
// e encerramento automático. Cada comando trava a OS e a etapa; repetições não duplicam.
// A resposta, as pendências e a NC crítica de equipamento valem também no checklist do equipamento (Manutenção).
import {db,type Executor,type Row} from './db';
import {AppError,required,text} from './domain';
import {type Member,isManager,has,requireAny,canCancelOrders} from './permissions';
import {audit} from './registry';
import {emitAlert,orderContext} from './alerts';
import {loadPlan,instant,osNumber,period} from './planning';
import {closeOpenUses} from './finance';
import {onOrderClosed} from './recovery-link';
import {dayOf,dayAfter,daysOf,isWholeDays,EQUIPMENT_DAY_HOURS} from './days';

const id=()=>crypto.randomUUID();
const now=()=>new Date().toISOString();
const idOf=(value:unknown,label:string)=>required(value,label,100);
type Actor=Member&{org_scope:string[]};
const ACTIVE=['em_execucao','bloqueada','pausada'];
const inScope=(a:Actor,orgId:string)=>isManager(a)||!a.org_scope.length||a.org_scope.includes(orgId);

/** Detalhe completo da OS para a tela da Operação (planejamento vigente + execução autoritativa). */
export async function orderDetail(member:Member,workOrderId:string){
 const a=await requireAny(member,['planejamento','acompanhamento','operacao']);
 const wo=await db().first('SELECT w.*,coalesce(nullif(w.code,\'\'),CASE WHEN t.system=1 THEN \'\' ELSE t.code END) activity_code,coalesce(nullif(w.title,\'\'),t.name) activity_name,t.system free FROM work_orders w JOIN activity_types t ON t.id=w.activity_type_id WHERE w.id=?',idOf(workOrderId,'OS'));
 if(!wo||!inScope(a,wo.org_id))throw new AppError('OS não encontrada ou fora do seu acesso.',404);
 const plan=await loadPlan(wo.current_plan_id);
 const [steps,intervals,occurrences,events,requirements,instances,answers,impediments,categories]=await Promise.all([
  db().all('SELECT * FROM os_steps WHERE work_order_id=?',wo.id),
  db().all('SELECT i.*,e.kind start_kind FROM step_intervals i JOIN os_steps s ON s.id=i.os_step_id LEFT JOIN execution_events e ON e.id=i.start_event_id WHERE s.work_order_id=? ORDER BY i.start_at',wo.id),
  db().all('SELECT o.*,c.name category_name FROM occurrences o LEFT JOIN occurrence_categories c ON c.id=o.category_id WHERE o.work_order_id=? ORDER BY o.registered_at::timestamptz DESC,o.id DESC',wo.id),
  // Eventos antigos guardaram o detalhe como texto JSON: normaliza na leitura (o histórico não é reescrito).
  db().all("SELECT id,os_step_id,kind,occurred_at,registered_at,author_name,CASE WHEN jsonb_typeof(detail)='string' THEN (detail#>>'{}')::jsonb ELSE detail END detail FROM execution_events WHERE work_order_id=? ORDER BY registered_at DESC LIMIT 300",wo.id),
  db().all('SELECT r.*,v.title,v.version,v.template_id,t.code FROM checklist_requirements r JOIN checklist_versions v ON v.id=r.version_id JOIN checklist_templates t ON t.id=v.template_id WHERE r.work_order_id=? ORDER BY r.moment,t.code',wo.id),
  db().all('SELECT i.*,v.title,v.version,v.moment,t.code FROM checklist_instances i JOIN checklist_versions v ON v.id=i.version_id JOIN checklist_templates t ON t.id=v.template_id WHERE i.work_order_id=? ORDER BY i.created_at',wo.id),
  db().all('SELECT a.* FROM checklist_answers a JOIN checklist_instances i ON i.id=a.instance_id WHERE i.work_order_id=?',wo.id),
  db().all('SELECT i.*,e.tag FROM equipment_impediments i JOIN equipment e ON e.id=i.equipment_id WHERE i.released_at IS NULL'),
  db().all('SELECT id,kind,name FROM occurrence_categories WHERE active=1 ORDER BY name'),
 ]);
 // Atividade realizada: horas de uso informadas no registro (recobráveis ou não), pelo início.
 const ru=wo.origin==='realizada'?((await db().first('SELECT realized_uses FROM plans WHERE id=?',wo.original_plan_id))?.realized_uses||[]) as Row[]:[];
 const ruTags=ru.length?await db().all('SELECT id,tag FROM equipment WHERE id = ANY(?::text[])',[...new Set(ru.map(u=>u.equipmentId))]):[];
 const realizedUses=ru.map(u=>({equipmentId:u.equipmentId as string,tag:ruTags.find(e=>e.id===u.equipmentId)?.tag||'',start:u.start as string,end:u.end as string,recoverable:!!u.recoverable,
  hours:Math.round((Date.parse(u.end)-Date.parse(u.start))/36e4)/10})).sort((x,y)=>Date.parse(x.start)-Date.parse(y.start));
 const versionIds=[...new Set(instances.map(i=>i.version_id))];
 const questions=versionIds.length?await db().all('SELECT * FROM checklist_questions WHERE version_id = ANY(?::text[]) ORDER BY position',versionIds):[];
 // Modelos complementares disponíveis: uso geral ou aplicáveis à atividade/equipamentos da OS.
 const used=[...new Set(plan!.steps.flatMap(s=>s.equipment_ids))];
 const complementary=await db().all(`SELECT t.id template_id,t.code,v.id version_id,v.title,v.moment,v.general_use FROM checklist_templates t JOIN checklist_versions v ON v.template_id=t.id AND v.version=t.current_version
  WHERE t.active=1 AND (v.general_use=1 OR EXISTS (SELECT 1 FROM checklist_links l LEFT JOIN equipment e ON e.id = ANY(?::text[]) WHERE l.version_id=v.id AND (l.activity_type_id=? OR l.equipment_id = ANY(?::text[]) OR l.equipment_type_id=e.type_id))) ORDER BY t.code`,used,wo.activity_type_id,used);
 const people=[...new Set(plan!.steps.flatMap(s=>s.operator_ids))];
 const [equipmentTags,operatorNames,orgs]=await Promise.all([
  used.length?db().all('SELECT id,tag FROM equipment WHERE id = ANY(?::text[])',used):[],
  people.length?db().all('SELECT id,name FROM operators WHERE id = ANY(?::text[])',people):[],
  db().all('SELECT id,name,acronym,color FROM requester_orgs WHERE id=?',wo.org_id),
 ]);
 const caps=a.capabilities||[];
 // Selo "Recobrável REC-…": fornecedor e valor a faturar só para Financeiro e Gestão.
 const rec=await db().first('SELECT r.id,r.number,r.status,r.chosen_total_cents,s.name supplier FROM recovery_requests r LEFT JOIN recovery_quotes q ON q.id=r.chosen_quote_id LEFT JOIN suppliers s ON s.id=q.supplier_id WHERE r.work_order_id=?',wo.id);
 const recovery=rec?{id:rec.id as string,number:Number(rec.number),status:rec.status as string,...(has(a,'financeiro')?{supplier:rec.supplier as string|null,totalCents:rec.chosen_total_cents==null?null:Number(rec.chosen_total_cents)}:{})}:null;
 return {order:wo,plan,realizedUses,recovery,steps,equipmentTags,operatorNames,orgs,intervals,occurrences,events,requirements,instances:instances.map(i=>({...i,answers:answers.filter(x=>x.instance_id===i.id)})),questions,complementary,categories,
  impediments:impediments.filter(i=>used.includes(i.equipment_id)),serverNow:now(),
  can:{execute:isManager(a)||caps.includes('operacao'),plan:isManager(a)||caps.includes('planejamento'),cancel:canCancelOrders(a)}};
}

/** Fim do impacto (opcional): não antes do início e não no futuro. */
function impactEndOf(value:unknown,start:string){
 const end=instant(value,'Fim do impacto');if(!end)return null;
 if(Date.parse(end)<Date.parse(start))throw new AppError('O fim do impacto não pode ser antes do início (quando ocorreu).');
 if(Date.parse(end)>Date.now()+60000)throw new AppError('O fim do impacto não pode estar no futuro.');
 return end;
}

async function lockOrder(tx:Executor,a:Actor,workOrderId:string){
 const wo=await tx.first('SELECT * FROM work_orders WHERE id=? FOR UPDATE',workOrderId);
 if(!wo||!inScope(a,wo.org_id))throw new AppError('OS não encontrada ou fora do seu acesso.',404);
 if(wo.status==='cancelada')throw new AppError('OS cancelada: não aceita registros de execução.',409);
 return wo;
}
async function stepOf(tx:Executor,stepId:string){
 const s=await tx.first('SELECT o.*,p.name,p.depends_on,p.planned_start,p.planned_end,p.plan_id FROM os_steps o JOIN plan_steps p ON p.id=o.plan_step_id WHERE o.id=? FOR UPDATE OF o',stepId);
 if(!s)throw new AppError('Etapa não encontrada.',404);
 return s;
}
export async function event(tx:Executor,a:Member,wo:Row,stepId:string|null,kind:string,key:string,detail:Row={},occurredAt?:string){
 const eid=id();
 await tx.run('INSERT INTO execution_events(id,work_order_id,os_step_id,kind,occurred_at,registered_at,author_id,author_name,operation_key,detail) VALUES(?,?,?,?,?,?,?,?,?,?::text::jsonb)',eid,wo.id,stepId,kind,occurredAt||now(),now(),a.id,a.name,key,JSON.stringify(detail));
 return eid;
}
async function openInterval(tx:Executor,stepId:string,kind:'ativo'|'interrompido',eventId:string,at:string){await tx.run('INSERT INTO step_intervals(id,os_step_id,kind,start_at,start_event_id) VALUES(?,?,?,?,?)',id(),stepId,kind,at,eventId);}
async function closeInterval(tx:Executor,stepId:string,eventId:string,at:string){await tx.run('UPDATE step_intervals SET end_at=?,end_event_id=? WHERE os_step_id=? AND end_at IS NULL',at,eventId,stepId);}
const stepEquipment=(tx:Executor,s:Row)=>tx.all(`SELECT r.equipment_id,e.tag,r.start_at,r.end_at,r.hours_per_day,
 (r.start_at::timestamptz <= now() OR r.start_at::timestamptz <= p.planned_start::timestamptz) used_now
 FROM reservations r JOIN equipment e ON e.id=r.equipment_id JOIN plan_steps p ON p.id=r.plan_step_id WHERE r.plan_step_id=? AND r.status<>'liberada'`,s.plan_step_id);
const openBlocks=(tx:Executor,stepId:string)=>tx.all("SELECT * FROM occurrences WHERE os_step_id=? AND blocking=1 AND status='aberto'",stepId);
/** Impactos que pausam a OS ainda abertos: enquanto houver um, nenhuma etapa da OS inicia nem retoma. */
async function openPausingImpacts(tx:Executor,workOrderId:string):Promise<Row[]>{
 return tx.all("SELECT * FROM occurrences WHERE work_order_id=? AND pauses_os=1 AND status='aberto' ORDER BY impact_start,id",workOrderId);
}
const PAUSED_BY_IMPACT='OS pausada por impacto: finalize o impacto para retomar.';

/** Motivo que impede retomar a etapa (bloqueio aberto ou equipamento impedido), ou null se pode retomar. */
async function resumeBlocker(tx:Executor,s:Row):Promise<string|null>{
 const blocks=await openBlocks(tx,s.id);
 if(blocks.length)return `Resolva antes ${blocks.length===1?'o bloqueio aberto':`os ${blocks.length} bloqueios abertos`} desta etapa.`;
 for(const e of await stepEquipment(tx,s)){
  await tx.run('SELECT 1 FROM equipment WHERE id=? FOR UPDATE',e.equipment_id);
  const imp=await tx.first('SELECT reason FROM equipment_impediments WHERE equipment_id=? AND released_at IS NULL LIMIT 1',e.equipment_id);
  if(imp)return `Equipamento ${e.tag} continua bloqueado (${imp.reason}). Só a liberação técnica ou a substituição pelo Planejamento permitem retomar.`;
 }
 return null;
}

/** Equipamentos desta etapa que nenhuma outra etapa aberta da OS usa: o uso deles termina aqui. */
const lastUseOf=async(tx:Executor,wo:Row,s:Row)=>(await tx.all(`SELECT DISTINCT r.equipment_id FROM reservations r WHERE r.plan_step_id=?
 AND NOT EXISTS (SELECT 1 FROM reservations r2 JOIN os_steps o ON o.plan_step_id=r2.plan_step_id WHERE o.work_order_id=? AND o.id<>? AND r2.equipment_id=r.equipment_id
  AND r2.status<>'liberada' AND o.status IN ('nao_iniciada','em_execucao','pausada','bloqueada'))`,s.plan_step_id,wo.id,s.id)).map(r=>r.equipment_id as string);

/** Interrompe a etapa ativa (bloqueio/NC): fecha o intervalo ativo e abre o interrompido. */
async function interrupt(tx:Executor,s:Row,eventId:string,at:string){
 if(s.status==='em_execucao'){await closeInterval(tx,s.id,eventId,at);await openInterval(tx,s.id,'interrompido',eventId,at);}
 if(ACTIVE.includes(s.status))await tx.run("UPDATE os_steps SET status='bloqueada' WHERE id=?",s.id);
}

/** Impactos do episódio de pausa que termina com `o` (o último aberto, já resolvido): os encadeados até ele, cada
 * um registrado enquanto outro ainda estava aberto. Impacto de uma pausa anterior, já encerrada, fica de fora. */
async function pauseEpisodeOf(tx:Executor,workOrderId:string,o:Row):Promise<string[]>{
 const all=await tx.all('SELECT id,registered_at,resolved_at FROM occurrences WHERE work_order_id=? AND pauses_os=1 AND resolved_at IS NOT NULL',workOrderId);
 const episode=new Set<string>([o.id]);let from=Date.parse(o.registered_at);
 for(let grew=true;grew;){
  grew=false;
  for(const x of all)if(!episode.has(x.id)&&Date.parse(x.resolved_at)>from){episode.add(x.id);from=Math.min(from,Date.parse(x.registered_at));grew=true;}
 }
 return [...episode];
}

/** Finaliza agora um impacto que pausa a OS. Se era o último aberto, retoma as etapas que os impactos
 * pausaram e que continuam pausadas; a etapa que uma regra de hoje impede de retomar fica pausada, com o motivo. */
async function finishPausingImpact(tx:Executor,a:Actor,wo:Row,o:Row,resolution:string|null,t:string):Promise<{ok:true,message:string}>{
 await tx.run("UPDATE occurrences SET status='resolvido',resolved_at=?,resolved_by=?,resolved_by_name=?,resolution=?,impact_end=? WHERE id=?",t,a.id,a.name,resolution,t,o.id);
 const stillPaused=(await openPausingImpacts(tx,wo.id)).length>0;
 const resumed:string[]=[],held:string[]=[],reasons:string[]=[];
 if(!stillPaused){
  // Pausada por impacto desta pausa: o trecho aberto da etapa começou na pausa por um impacto do episódio.
  const steps=await tx.all(`SELECT s.*,p.name FROM os_steps s JOIN plan_steps p ON p.id=s.plan_step_id JOIN step_intervals i ON i.os_step_id=s.id AND i.end_at IS NULL
   JOIN execution_events e ON e.id=i.start_event_id WHERE s.work_order_id=? AND s.status='pausada' AND e.detail->>'impact' = ANY(?::text[]) ORDER BY p.position FOR UPDATE OF s`,wo.id,await pauseEpisodeOf(tx,wo.id,o));
  for(const s of steps){
   const why=await resumeBlocker(tx,s);
   if(why){held.push(s.step_key);reasons.push(`Etapa “${s.name}” continua pausada: ${why}`);continue;}
   const ev=await event(tx,a,wo,s.id,'retomada',`impact-resume:${o.id}:${s.id}`,{impact:o.id},t);
   await closeInterval(tx,s.id,ev,t);await openInterval(tx,s.id,'ativo',ev,t);
   await tx.run("UPDATE os_steps SET status='em_execucao' WHERE id=?",s.id);
   resumed.push(s.step_key);
  }
 }
 await audit(tx,a,'Operação: impacto finalizado',wo.id,{number:wo.number,occurrence:o.id,impactEnd:t,resolution,resumed,held});
 return {ok:true,message:stillPaused?'Impacto finalizado. A OS continua pausada por outro impacto.':[`Impacto finalizado. ${resumed.length} etapa(s) retomada(s).`,...reasons].join(' ')};
}

/** Encerra a OS quando todas as etapas aplicáveis e obrigações estão atendidas (uma única vez). */
export async function checkClosure(tx:Executor,a:Member,wo:Row){
 const steps=await tx.all('SELECT status,actual_end FROM os_steps WHERE work_order_id=?',wo.id);
 if(!steps.length||steps.some(s=>!['concluida','dispensada'].includes(s.status)))return null;
 if(await tx.first('SELECT 1 FROM step_intervals i JOIN os_steps s ON s.id=i.os_step_id WHERE s.work_order_id=? AND i.end_at IS NULL',wo.id))return null;
 // Etapas encerradas (as pausadas por impacto foram finalizadas ou dispensadas): o impacto que pausa a OS ainda
 // aberto termina agora, com a OS. Só os abertos: repetir o encerramento não muda nada. Os demais seguem como estão.
 const t=now();
 await tx.run("UPDATE occurrences SET status='resolvido',resolved_at=?,resolved_by=?,resolved_by_name=?,resolution=?,impact_end=? WHERE work_order_id=? AND pauses_os=1 AND status='aberto'",
  t,a.id,a.name,'Etapas encerradas: impacto finalizado com a OS.',t,wo.id);
 const pending=await tx.all("SELECT r.id,v.title FROM checklist_requirements r JOIN checklist_versions v ON v.id=r.version_id WHERE r.work_order_id=? AND r.mandatory=1 AND r.waived_at IS NULL AND NOT EXISTS (SELECT 1 FROM checklist_instances i WHERE i.requirement_id=r.id AND i.status='concluido')",wo.id);
 const physicalEnd=steps.map(s=>s.actual_end).filter(Boolean).sort().pop()||null;
 if(pending.length){
  if(wo.status!=='encerramento_pendente'){
   await tx.run("UPDATE work_orders SET status='encerramento_pendente',actual_end=coalesce(?,actual_end),version=version+1 WHERE id=?",physicalEnd,wo.id);
   await event(tx,a,wo,null,'encerramento_pendente','pending:'+wo.id+':'+Date.now(),{pending:pending.map(p=>p.title)});
  }
  return 'encerramento_pendente';
 }
 // Chave fixa: o encerramento acontece uma vez, mesmo com comandos concorrentes ou repetidos.
 if(await tx.first('SELECT 1 FROM execution_events WHERE operation_key=?','close:'+wo.id))return 'concluida';
 // Uso de equipamento ainda aberto não segue numa OS concluída (fim automático, a conferir).
 await closeOpenUses(tx,a,wo.id,now(),'etapa');
 await tx.run("UPDATE work_orders SET status='concluida',actual_end=coalesce(?,actual_end),closed_at=?,version=version+1 WHERE id=?",physicalEnd,now(),wo.id);
 await event(tx,a,wo,null,'encerramento','close:'+wo.id,{physicalEnd});
 // Encerramento por dispensa ou revisão vem do Planejamento: a auditoria segue o acesso de quem age.
 const origin=has(a,'operacao')?'Operação':'Planejamento';
 await audit(tx,a,`${origin}: OS encerrada`,wo.id,{number:wo.number,physicalEnd});
 // Solicitação de recobrável em execução ligada à OS passa a "Concluída".
 await onOrderClosed(tx,a,wo.id,origin);
 return 'concluida';
}

/** Pendências para iniciar a etapa (dependências, checklists, recursos, bloqueios). */
async function startBlockers(tx:Executor,wo:Row,s:Row,lock=true){
 const out:string[]=[];
 const siblings=await tx.all('SELECT o.step_key,o.status,p.name FROM os_steps o JOIN plan_steps p ON p.id=o.plan_step_id WHERE o.work_order_id=?',wo.id);
 for(const d of s.depends_on as string[]){const dep=siblings.find(x=>x.step_key===d);if(dep&&!['concluida','dispensada'].includes(dep.status))out.push(`Aguardando a conclusão de “${dep.name}”.`);}
 const equipment=await stepEquipment(tx,s);
 const reqs=await tx.all(`SELECT r.*,v.title FROM checklist_requirements r JOIN checklist_versions v ON v.id=r.version_id WHERE r.work_order_id=? AND r.mandatory=1 AND r.waived_at IS NULL AND ((r.moment='pre_atividade' AND r.equipment_id IS NULL) OR (r.moment='pre_uso' AND r.equipment_id = ANY(?::text[])))
  AND NOT EXISTS (SELECT 1 FROM checklist_instances i WHERE i.requirement_id=r.id AND i.status='concluido')`,wo.id,equipment.map(e=>e.equipment_id));
 for(const r of reqs)out.push(`Checklist obrigatório pendente: ${r.title}${r.equipment_id?' ('+equipment.find(e=>e.equipment_id===r.equipment_id)?.tag+')':''}.`);
 for(const e of equipment){
  if(lock)await tx.run('SELECT 1 FROM equipment WHERE id=? FOR UPDATE',e.equipment_id);
  const imp=await tx.first('SELECT reason,kind FROM equipment_impediments WHERE equipment_id=? AND released_at IS NULL LIMIT 1',e.equipment_id);
  if(imp)out.push(`Equipamento ${e.tag} bloqueado (${imp.kind==='nc_critica'?'NC crítica':'impedimento técnico'}: ${imp.reason}). Aguarda liberação técnica ou substituição pelo Planejamento.`);
  // Horas de uso que começam depois (OS sem fluxo): o equipamento não é usado agora, então não
  // impede o início; a reserva dele já garante o período planejado.
  if(!e.used_now)continue;
  // Por dia: se a reserva desta etapa cobre hoje, a capacidade do dia já foi conferida no planejamento
  // (as OS dividem as 12 h do equipamento; a ordem dentro do dia é do líder).
  const today=dayOf(Date.now());
  const mineToday=isWholeDays(e.start_at,e.end_at)?daysOf(e.start_at,e.end_at).includes(today):Date.parse(e.start_at)<=Date.now()&&Date.parse(e.end_at)>Date.now();
  if(mineToday)continue;
  // Início fora dos dias reservados (antecipado ou atrasado): só se as horas desta etapa couberem no que
  // as outras OS já reservaram para hoje.
  const held=await tx.all(`SELECT w.number,p.name,r.start_at,r.end_at,r.hours_per_day FROM reservations r JOIN plans pl ON pl.id=r.plan_id JOIN work_orders w ON w.id=pl.work_order_id JOIN plan_steps p ON p.id=r.plan_step_id
   WHERE r.equipment_id=? AND r.status='confirmada' AND w.id<>? AND pl.mode<>'realizada' AND w.status IN ('programada','em_andamento','encerramento_pendente')
    AND r.start_at::timestamptz <= now() AND r.end_at::timestamptz > now() ORDER BY r.start_at`,e.equipment_id,wo.id);
  const usedToday=held.reduce((sum,h)=>sum+(isWholeDays(h.start_at,h.end_at)?Number(h.hours_per_day):EQUIPMENT_DAY_HOURS),0);
  if(held.length&&usedToday+Number(e.hours_per_day??EQUIPMENT_DAY_HOURS)>EQUIPMENT_DAY_HOURS)
   out.push(`Equipamento ${e.tag} está reservado hoje para a etapa “${held[0].name}” da ${osNumber(held[0].number)} (${period(held[0].start_at,held[0].end_at)}; ${usedToday} h de ${EQUIPMENT_DAY_HOURS} h no dia). Inicie nos dias da sua reserva (${period(e.start_at,e.end_at)}) ou peça ao Planejamento para ajustar.`);
 }
 if((await openBlocks(tx,s.id)).length)out.push('Há bloqueio aberto registrado nesta etapa.');
 return out;
}

export async function startCheck(member:Member,stepId:string){
 const a=await requireAny(member,['operacao','planejamento','acompanhamento']);
 // Só consulta: sem travar etapa nem equipamento (a conferência com trava acontece no “Iniciar”).
 const ex=db();
 const s=await ex.first('SELECT o.*,p.name,p.depends_on,p.planned_start,p.planned_end,p.plan_id FROM os_steps o JOIN plan_steps p ON p.id=o.plan_step_id WHERE o.id=?',idOf(stepId,'Etapa'));
 if(!s)throw new AppError('Etapa não encontrada.',404);
 const wo=await ex.first('SELECT * FROM work_orders WHERE id=?',s.work_order_id);if(!inScope(a,wo!.org_id))throw new AppError('Etapa fora do seu acesso.',404);
 return {blockers:s.status==='nao_iniciada'?await startBlockers(ex,wo!,s,false):[]};
}

export async function operationMutate(path:string,b:Row,member:Member){
 if(path==='ops/dispense')return dispense(b,await requireAny(member,['planejamento']));
 const a=await requireAny(member,['operacao']);
 const key=required(b.operationKey,'Identificador da operação',100);
 const repeated=async()=>(await db().first('SELECT 1 FROM execution_events WHERE operation_key=?',key))||(await db().first('SELECT 1 FROM occurrences WHERE operation_key=?',key))||(await db().first('SELECT 1 FROM checklist_instances WHERE operation_key=?',key));
 if(path!=='ops/checklist/answer'&&path!=='ops/checklist/complete'&&path!=='ops/resolve'&&path!=='ops/impact/finish'&&await repeated())return {ok:true,repeated:true};
 const t=now();

 if(path.startsWith('ops/checklist/'))return checklistMutate(path,b,a,key);

 if(path==='ops/resolve'){
  return db().tx(async tx=>{
   // Ordem das travas: OS primeiro, depois o apontamento (a mesma de checkClosure e do cancelamento), para não dar deadlock.
   const oid=idOf(b.id,'Apontamento'),pre=await tx.first('SELECT work_order_id FROM occurrences WHERE id=?',oid);
   if(!pre)throw new AppError('Apontamento não encontrado.',404);
   const wo=await lockOrder(tx,a,pre.work_order_id);
   const o=await tx.first('SELECT * FROM occurrences WHERE id=? FOR UPDATE',oid);
   if(!o)throw new AppError('Apontamento não encontrado.',404);
   if(o.status==='resolvido')return {ok:true,repeated:true};
   const resolution=required(b.resolution,'Como foi resolvido',1200);
   // Impacto que pausa a OS: a solução o finaliza agora (o fim informado não vale) e pode retomar as etapas.
   if(o.pauses_os)return finishPausingImpact(tx,a,wo,o,resolution,t);
   // Impacto em aberto: a solução registra também quando ele terminou (agora ou antes).
   const impactEnd=o.kind==='impacto'&&!o.impact_end?impactEndOf(b.impactEnd,o.impact_start||o.occurred_at)||t:null;
   await tx.run("UPDATE occurrences SET status='resolvido',resolved_at=?,resolved_by=?,resolved_by_name=?,resolution=?,impact_end=coalesce(impact_end,?) WHERE id=?",t,a.id,a.name,resolution,impactEnd,o.id);
   await audit(tx,a,'Operação: apontamento resolvido',o.work_order_id,{occurrence:o.id,resolution,...(impactEnd?{impactEnd}:{})});
   return {ok:true,message:o.impediment_id?'Bloqueio local resolvido. O equipamento continua bloqueado até a liberação técnica.':o.blocking?'Bloqueio resolvido. Use “Retomar” quando a etapa puder continuar.':o.kind==='impacto'?'Solução do impacto registrada.':'Apontamento resolvido.'};
  });
 }

 if(path==='ops/impact/finish'){
  return db().tx(async tx=>{
   // Ordem das travas: OS primeiro, depois o apontamento (a mesma de checkClosure e do cancelamento), para não dar deadlock.
   const oid=idOf(b.id,'Impacto'),pre=await tx.first('SELECT work_order_id FROM occurrences WHERE id=?',oid);
   if(!pre)throw new AppError('Impacto não encontrado.',404);
   const wo=await lockOrder(tx,a,pre.work_order_id);
   const o=await tx.first('SELECT * FROM occurrences WHERE id=? FOR UPDATE',oid);
   if(!o)throw new AppError('Impacto não encontrado.',404);
   if(o.status==='resolvido')return {ok:true,repeated:true};
   if(o.kind!=='impacto'||!o.pauses_os)throw new AppError('Só o impacto que pausa a OS é finalizado aqui. Para os demais, registre a solução.',409);
   return finishPausingImpact(tx,a,wo,o,text(b.resolution,1200)||null,t);
  });
 }

 const stepId=idOf(b.stepId,'Etapa');
 return db().tx(async tx=>{
  const pre=await tx.first('SELECT work_order_id FROM os_steps WHERE id=?',stepId);if(!pre)throw new AppError('Etapa não encontrada.',404);
  const wo=await lockOrder(tx,a,pre.work_order_id);
  const s=await stepOf(tx,stepId);
  const label=`Etapa “${s.name}”`;

  if(path==='ops/start'){
   if((await openPausingImpacts(tx,wo.id)).length)throw new AppError(PAUSED_BY_IMPACT,409);
   if(s.status!=='nao_iniciada')throw new AppError(`${label} já foi iniciada ou encerrada. Atualize a tela.`,409);
   if(!['programada','em_andamento'].includes(wo.status))throw new AppError('Esta OS não aceita novos inícios.',409);
   const blockers=await startBlockers(tx,wo,s);
   if(blockers.length)throw new AppError(`Não é possível iniciar: ${blockers.join(' ')}`,409);
   const ev=await event(tx,a,wo,s.id,'inicio',key,{early:s.planned_start&&t<s.planned_start?Math.round((Date.parse(s.planned_start)-Date.parse(t))/60000):0});
   await openInterval(tx,s.id,'ativo',ev,t);
   await tx.run("UPDATE os_steps SET status='em_execucao',actual_start=? WHERE id=?",t,s.id);
   if(wo.status==='programada')await tx.run("UPDATE work_orders SET status='em_andamento',actual_start=?,version=version+1 WHERE id=?",t,wo.id);
   await audit(tx,a,'Operação: etapa iniciada',wo.id,{number:wo.number,step:s.step_key});
   return {ok:true,message:`${label} iniciada.`};
  }

  if(path==='ops/block'||path==='ops/note'){
   const kind=path==='ops/block'?'bloqueio':b.kind;
   if(!['ocorrencia','impacto','bloqueio'].includes(kind))throw new AppError('Escolha o tipo de apontamento.');
   // Impacto não bloqueia mais a etapa: a pergunta passou a ser se ele pausa a OS.
   if(kind==='impacto'&&b.blocking===true)throw new AppError('Impacto não bloqueia mais a etapa: responda se ele pausa a OS.');
   // Bloqueio para a etapa. Impacto é registrado como o apontamento: o "quando ocorreu" é o início e
   // o fim é opcional (sem fim, fica em aberto até alguém registrar a solução). Impacto que pausa a OS
   // pausa todas as etapas em execução desde o "quando ocorreu" e termina só em "Finalizar impacto".
   const pausesOs=kind==='impacto'&&b.pausesOs===true;
   const blocking=kind==='bloqueio'?1:0;
   const description=required(b.description,blocking?'Justificativa do bloqueio':'Descrição',2000);
   const category=b.categoryId?await tx.first('SELECT * FROM occurrence_categories WHERE id=? AND active=1',idOf(b.categoryId,'Categoria')):null;
   if(b.categoryId&&!category)throw new AppError('Categoria inativa ou inexistente.');
   if(category&&category.kind!==kind)throw new AppError('A categoria escolhida é de outro tipo de apontamento.');
   if(blocking&&!category)throw new AppError('Escolha a categoria do bloqueio.');
   if(pausesOs&&!category)throw new AppError('Escolha a categoria do impacto que pausa a OS.');
   if(pausesOs&&b.impactEnd)throw new AppError('Impacto que pausa a OS termina em "Finalizar impacto": deixe o fim em branco.');
   const informed=instant(b.occurredAt,'Momento ocorrido')||t;
   if(Date.parse(informed)>Date.now()+60000)throw new AppError('O momento ocorrido não pode estar no futuro.');
   // A tolerância de 1 min é do relógio do aparelho: o impacto que pausa a OS não começa depois do registro.
   const occurred=pausesOs&&Date.parse(informed)>Date.parse(t)?t:informed;
   if(blocking&&!['nao_iniciada','em_execucao','pausada','bloqueada'].includes(s.status))throw new AppError(`${label} já foi encerrada: não aceita bloqueio.`,409);
   const late=['concluida','dispensada'].includes(s.status)?1:0;
   // Etapas em execução da OS (com o início do trecho atual): são as que o impacto pausa.
   const running=pausesOs?await tx.all(`SELECT s.id,s.step_key,i.start_at FROM os_steps s LEFT JOIN step_intervals i ON i.os_step_id=s.id AND i.end_at IS NULL
    WHERE s.work_order_id=? AND s.status='em_execucao' FOR UPDATE OF s`,wo.id):[];
   if(pausesOs){
    // Sem etapa em execução, o impacto só se junta a uma pausa por impacto que já está aberta.
    if(!running.length&&!(await openPausingImpacts(tx,wo.id)).length)throw new AppError('Nenhuma etapa em execução: o impacto não tem o que pausar.',409);
    if(wo.status!=='em_andamento')throw new AppError('Esta OS não está em andamento: registre o impacto sem pausar a OS.',409);
   }
   const impactEnd=kind==='impacto'&&!pausesOs?impactEndOf(b.impactEnd,occurred):null;
   const oid=id();
   await tx.run('INSERT INTO occurrences(id,work_order_id,os_step_id,kind,blocking,pauses_os,category_id,description,impact_start,impact_end,occurred_at,registered_at,late,author_id,author_name,operation_key,status,resolved_at,resolved_by,resolved_by_name) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    oid,wo.id,s.id,kind,blocking,pausesOs?1:0,category?.id||null,description,kind==='impacto'?occurred:null,impactEnd,occurred,t,late,a.id,a.name,key,impactEnd?'resolvido':'aberto',impactEnd?t:null,impactEnd?a.id:null,impactEnd?a.name:null);
   if(blocking){
    const ev=await event(tx,a,wo,s.id,'bloqueio','block:'+key,{occurrence:oid,category:category?.name});
    await interrupt(tx,s,ev,t);
   }
   for(const r of running){
    // A pausa começa no "quando ocorreu" ou no início do trecho atual, o que for mais tarde: trecho fechado não muda.
    const latest=r.start_at&&Date.parse(r.start_at)>Date.parse(occurred)?r.start_at as string:occurred;
    const from=Date.parse(latest)>Date.parse(t)?t:latest;
    const ev=await event(tx,a,wo,r.id,'pausa',`impact-pause:${oid}:${r.id}`,{reason:`Impacto: ${category!.name}`,impact:oid},from);
    await closeInterval(tx,r.id,ev,from);await openInterval(tx,r.id,'interrompido',ev,from);
    await tx.run("UPDATE os_steps SET status='pausada' WHERE id=?",r.id);
   }
   if(kind==='impacto'){
    // Todo impacto apontado avisa; no que pausa, quem já recebe "OS pausada por impacto" fica só com ele (`skipIfGets`). O marcador vai antes da descrição, que o corte dos 240 caracteres pode encurtar.
    const ctx=await orderContext(tx,wo.id),what=`${category?category.name+': ':''}${description}`;
    if(pausesOs)await emitAlert(tx,{type:'os_impacto',dedupeKey:'os_impacto:'+oid,title:`${osNumber(wo.number)} pausada por impacto`,detail:`${ctx} · ${category!.name}: ${description}`,refs:{os:wo.id,occurrence:oid},orgId:wo.org_id,actorId:a.id});
    await emitAlert(tx,{type:'os_impacto_apontado',dedupeKey:'os_impacto_apontado:'+oid,title:`Impacto apontado na ${osNumber(wo.number)}`,detail:`${ctx} · ${pausesOs?'pausou a OS · ':impactEnd?'':'em aberto · '}${what}`,refs:{os:wo.id,occurrence:oid},orgId:wo.org_id,actorId:a.id,skipIfGets:pausesOs?'os_impacto':undefined});
   }
   await audit(tx,a,`Operação: ${kind==='bloqueio'?'bloqueio registrado':pausesOs?'impacto que pausa a OS registrado':kind==='impacto'?'impacto registrado':'ocorrência registrada'}`,wo.id,{number:wo.number,step:s.step_key,occurrence:oid,late:!!late,...(kind==='impacto'?{impactEnd}:{}),...(pausesOs?{paused:running.map(r=>r.step_key)}:{})});
   return {ok:true,id:oid,message:blocking?`${label} bloqueada. O tempo efetivo parou; o prazo continua correndo.`:pausesOs?(running.length?`OS pausada por impacto: ${running.length} etapa(s) pausada(s).`:'Impacto registrado. A OS continua pausada.'):kind==='impacto'&&!impactEnd?'Impacto registrado em aberto. Registre a solução quando ele terminar.':'Apontamento registrado.'};
  }

  if(path==='ops/pause'){
   if(s.status!=='em_execucao')throw new AppError(`${label} não está em execução.`,409);
   const reason=required(b.reason,'Justificativa da pausa',1200);
   const ev=await event(tx,a,wo,s.id,'pausa',key,{reason});
   await closeInterval(tx,s.id,ev,t);await openInterval(tx,s.id,'interrompido',ev,t);
   await tx.run("UPDATE os_steps SET status='pausada' WHERE id=?",s.id);
   await audit(tx,a,'Operação: etapa pausada',wo.id,{number:wo.number,step:s.step_key,reason});
   return {ok:true,message:`${label} pausada.`};
  }

  if(path==='ops/resume'){
   if((await openPausingImpacts(tx,wo.id)).length)throw new AppError(PAUSED_BY_IMPACT,409);
   if(!['pausada','bloqueada'].includes(s.status))throw new AppError(`${label} não está pausada nem bloqueada.`,409);
   const why=await resumeBlocker(tx,s);
   if(why)throw new AppError(why,409);
   const ev=await event(tx,a,wo,s.id,'retomada',key);
   await closeInterval(tx,s.id,ev,t);await openInterval(tx,s.id,'ativo',ev,t);
   await tx.run("UPDATE os_steps SET status='em_execucao' WHERE id=?",s.id);
   await audit(tx,a,'Operação: etapa retomada',wo.id,{number:wo.number,step:s.step_key});
   return {ok:true,message:`${label} retomada.`};
  }

  if(path==='ops/finish'){
   if(!ACTIVE.includes(s.status))throw new AppError(`${label} não está em andamento.`,409);
   const blocks=await openBlocks(tx,s.id);
   if(s.status==='bloqueada'||blocks.length){
    const resolution=text(b.resolution,1200);
    if(!resolution)throw new AppError('Etapa bloqueada: informe como o impedimento foi resolvido ou como ocorreu a interrupção final.');
    for(const o of blocks)await tx.run("UPDATE occurrences SET status='resolvido',resolved_at=?,resolved_by=?,resolved_by_name=?,resolution=? WHERE id=?",t,a.id,a.name,resolution,o.id);
   }
   const ev=await event(tx,a,wo,s.id,'termino',key,{resolution:b.resolution||null});
   await closeInterval(tx,s.id,ev,t);
   await tx.run("UPDATE os_steps SET status='concluida',actual_end=? WHERE id=?",t,s.id);
   // O equipamento fica livre a partir do dia seguinte ao término real (se antes do previsto): o dia do
   // término continua com as horas reservadas (a reserva é por dia).
   const cut=dayAfter(dayOf(t));
   await tx.run("UPDATE reservations SET end_at=? WHERE plan_step_id=? AND status='confirmada' AND end_at::timestamptz > ?::timestamptz AND start_at::timestamptz < ?::timestamptz",cut,s.plan_step_id,cut,cut);
   // Terminou antes mesmo do primeiro dia reservado: os dias reservados voltam a ficar livres.
   await tx.run("UPDATE reservations SET status='liberada',released_at=?,release_reason='Etapa concluída antes dos dias reservados' WHERE plan_step_id=? AND status='confirmada' AND start_at::timestamptz >= ?::timestamptz",t,s.plan_step_id,cut);
   await audit(tx,a,'Operação: etapa concluída',wo.id,{number:wo.number,step:s.step_key});
   // Uso de equipamento recobrável esquecido em aberto: termina com a última etapa que o usa.
   await closeOpenUses(tx,a,wo.id,t,'etapa',await lastUseOf(tx,wo,s));
   const closed=await checkClosure(tx,a,wo);
   return {ok:true,closure:closed,message:closed==='concluida'?`${label} concluída. ${osNumber(wo.number)} encerrada automaticamente.`:closed==='encerramento_pendente'?`${label} concluída. A OS ficou em encerramento pendente: há checklist obrigatório a concluir.`:`${label} concluída.`};
  }
  throw new AppError('Ação não encontrada.',404);
 });
}

/** Dispensa formal de etapa não iniciada (Planejamento), com motivo. */
async function dispense(b:Row,a:Actor){
 const reason=required(b.reason,'Motivo da dispensa',1200);
 return db().tx(async tx=>{
  const pre=await tx.first('SELECT work_order_id FROM os_steps WHERE id=?',idOf(b.stepId,'Etapa'));if(!pre)throw new AppError('Etapa não encontrada.',404);
  const wo=await lockOrder(tx,a,pre.work_order_id);
  const s=await stepOf(tx,b.stepId);
  if(s.status==='dispensada')return {ok:true,repeated:true};
  if(s.status!=='nao_iniciada')throw new AppError('Só etapas não iniciadas podem ser dispensadas.',409);
  const ev=await event(tx,a,wo,s.id,'dispensa','dispense:'+s.id,{reason});void ev;
  await tx.run("UPDATE os_steps SET status='dispensada',dispensed_reason=? WHERE id=?",reason,s.id);
  await tx.run("UPDATE reservations SET status='liberada',released_at=?,release_reason='Etapa dispensada' WHERE plan_step_id=? AND status<>'liberada'",now(),s.plan_step_id);
  // Checklist de equipamento que só seria usado na etapa dispensada deixa de ser exigido (sem apagar).
  await tx.run(`UPDATE checklist_requirements r SET waived_at=?,waived_reason=? WHERE r.work_order_id=? AND r.waived_at IS NULL AND r.equipment_id IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM checklist_instances i WHERE i.requirement_id=r.id AND i.status='concluido')
   AND NOT EXISTS (SELECT 1 FROM os_steps o JOIN reservations x ON x.plan_step_id=o.plan_step_id AND x.status<>'liberada' WHERE o.work_order_id=r.work_order_id AND o.status NOT IN ('dispensada','cancelada') AND x.equipment_id=r.equipment_id)`,now(),'Etapa dispensada: '+reason,wo.id);
  await audit(tx,a,'Planejamento: etapa dispensada',wo.id,{number:wo.number,step:s.step_key,reason});
  await closeOpenUses(tx,a,wo.id,now(),'etapa',await lastUseOf(tx,wo,s));
  const closed=await checkClosure(tx,a,wo);
  return {ok:true,closure:closed,message:`Etapa “${s.name}” dispensada.`};
 });
}

/** Valida e grava a resposta (C, NC ou N/A, com observação): a mesma regra no checklist da OS e no do equipamento. */
export async function saveChecklistAnswer(tx:Executor,a:Member,inst:Row,questions:Row[],b:Row,t:string){
 const q=questions.find(x=>x.id===b.questionId);if(!q)throw new AppError('Pergunta não pertence a este checklist.',400);
 if(!['C','NC','NA'].includes(b.answer))throw new AppError('Responda C, NC ou N/A.');
 if(b.answer==='NA'&&!q.allow_na)throw new AppError('Esta pergunta não aceita N/A.');
 const note=text(b.note,1200);
 await tx.run('INSERT INTO checklist_answers(instance_id,version_id,question_id,answer,note,answered_at,answered_by,answered_by_name) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT (instance_id,question_id) DO UPDATE SET answer=excluded.answer,note=excluded.note,answered_at=excluded.answered_at,answered_by=excluded.answered_by,answered_by_name=excluded.answered_by_name',inst.id,inst.version_id,q.id,b.answer,note,t,a.id,a.name);
 return q;
}
/** Pendências para concluir o checklist (pergunta obrigatória sem resposta, observação exigida em branco). */
export function requireNoPendencies(questions:Row[],answers:Row[]){
 const missing:string[]=[];
 for(const q of questions){
  const ans=answers.find(x=>x.question_id===q.id);
  if(!ans){if(q.required)missing.push(`${q.position}. sem resposta`);continue;}
  if((q.note_on as string[]).includes(ans.answer)&&!ans.note.trim())missing.push(`${q.position}. observação obrigatória para ${ans.answer==='NA'?'N/A':ans.answer}`);
 }
 if(missing.length)throw new AppError(`Pendências: ${missing.join('; ')}.`,409);
}

/** NC crítica de equipamento: impedimento global imediato, antes de concluir o checklist, e interrupção das etapas em
 * andamento que usam o equipamento (em qualquer OS). Com a OS de origem, o motivo cita a OS e o evento fica nela; sem
 * OS (checklist do equipamento), o motivo cita o checklist. Com o impedimento desta resposta ainda aberto, nada muda. */
export async function criticalNcImpediment(tx:Executor,a:Member,e:{id:string,tag:string},q:{id:string,text:string},instanceId:string,wo:Row|null):Promise<{impedimentId:string,repeated:boolean,affected:number}>{
 const source=`checklist:${instanceId}:${q.id}`;
 const open=await tx.first('SELECT id FROM equipment_impediments WHERE source_ref=? AND released_at IS NULL',source);
 if(open)return {impedimentId:open.id,repeated:true,affected:0};
 const imp=id(),t=now();
 await tx.run("INSERT INTO equipment_impediments(id,equipment_id,kind,reason,source_ref,opened_at,opened_by,opened_by_name) VALUES(?,?,'nc_critica',?,?,?,?,?)",imp,e.id,`NC crítica: “${q.text}” (${wo?osNumber(wo.number):'checklist do equipamento'})`,source,t,a.id,a.name);
 if(wo){
  const inst=await tx.first('SELECT os_step_id FROM checklist_instances WHERE id=?',instanceId);
  await event(tx,a,wo,inst?.os_step_id??null,'nc_critica','nc:'+source,{equipment:e.tag,question:q.text,impediment:imp});
  await audit(tx,a,'Condição técnica: NC crítica',e.id,{tag:e.tag,question:q.text,workOrder:wo.number,impediment:imp});
 }else await audit(tx,a,'Condição técnica: NC crítica',e.id,{tag:e.tag,question:q.text,impediment:imp,checklist:instanceId});
 await emitAlert(tx,{type:'nc_critica',dedupeKey:'nc_critica:'+imp,title:`${e.tag} impedido por NC crítica`,detail:`“${q.text}” · checklist de ${a.name}${wo?' · '+osNumber(wo.number):''}`,
  refs:{equipment:e.id,impediment:imp},orgId:wo?.org_id??null,actorId:a.id});
 // Etapas em andamento que usam o equipamento (em qualquer OS) são interrompidas com o motivo.
 const affected=await tx.all(`SELECT o.*,w.id wid,w.number FROM os_steps o JOIN reservations r ON r.plan_step_id=o.plan_step_id AND r.status<>'liberada' JOIN work_orders w ON w.id=o.work_order_id
  WHERE r.equipment_id=? AND o.status = ANY(?::text[]) FOR UPDATE OF o`,e.id,ACTIVE);
 for(const s of affected){
  const ev=await event(tx,a,{id:s.wid},s.id,'interrupcao_tecnica',`ncstop:${imp}:${s.id}`,{equipment:e.tag,impediment:imp});
  await tx.run("INSERT INTO occurrences(id,work_order_id,os_step_id,kind,blocking,description,equipment_id,impediment_id,occurred_at,registered_at,author_id,author_name,operation_key) VALUES(?,?,?,'bloqueio',1,?,?,?,?,?,?,?,?)",id(),s.wid,s.id,`Equipamento ${e.tag} bloqueado por NC crítica: “${q.text}”.`,e.id,imp,t,t,a.id,a.name,`ncocc:${imp}:${s.id}`);
  await interrupt(tx,s,ev,t);
 }
 return {impedimentId:imp,repeated:false,affected:affected.length};
}
/** Resposta da NC crítica de equipamento para quem preencheu. */
export function criticalNcMessage(tag:string,r:{repeated:boolean,affected:number}){
 if(r.repeated)return `Equipamento ${tag} já está bloqueado por esta NC crítica.`;
 return `Equipamento ${tag} bloqueado em todo o sistema por NC crítica.${r.affected?` ${r.affected} etapa(s) em andamento foram interrompidas.`:''} A liberação é feita pela liberação técnica.`;
}

async function checklistMutate(path:string,b:Row,a:Actor,key:string){
 const t=now();
 if(path==='ops/checklist/start'){
  return db().tx(async tx=>{
   const wo=await lockOrder(tx,a,idOf(b.workOrderId,'OS'));
   if(b.requirementId){
    const r=await tx.first('SELECT * FROM checklist_requirements WHERE id=? AND work_order_id=?',idOf(b.requirementId,'Checklist previsto'),wo.id);
    if(!r)throw new AppError('Checklist previsto não encontrado.',404);
    if(r.waived_at)throw new AppError('Este checklist deixou de ser previsto na revisão da OS.',409);
    const existing=await tx.first('SELECT id FROM checklist_instances WHERE requirement_id=?',r.id);
    if(existing)return {id:existing.id,repeated:true};
    const iid=id();
    await tx.run('INSERT INTO checklist_instances(id,work_order_id,requirement_id,version_id,equipment_id,created_at,created_by,created_by_name,operation_key) VALUES(?,?,?,?,?,?,?,?,?)',iid,wo.id,r.id,r.version_id,r.equipment_id,t,a.id,a.name,key);
    await audit(tx,a,'Operação: checklist iniciado',wo.id,{number:wo.number,instance:iid});
    return {id:iid};
   }
   // Complementar: versão vigente de modelo ativo aplicável à OS (uso geral, atividade ou equipamento).
   const v=await tx.first('SELECT v.* FROM checklist_templates t JOIN checklist_versions v ON v.template_id=t.id AND v.version=t.current_version WHERE t.id=? AND t.active=1',idOf(b.templateId,'Checklist'));
   if(!v)throw new AppError('Checklist inativo ou inexistente.',404);
   const used=(await tx.all("SELECT DISTINCT r.equipment_id FROM reservations r JOIN plans p ON p.id=r.plan_id WHERE p.id=? AND r.status<>'liberada'",wo.current_plan_id)).map(r=>r.equipment_id as string);
   const equipmentId=b.equipmentId?idOf(b.equipmentId,'Equipamento'):null;
   if(equipmentId&&!used.includes(equipmentId))throw new AppError('Escolha um equipamento alocado nesta OS.');
   const links=await tx.all('SELECT l.*,e.type_id FROM checklist_links l LEFT JOIN equipment e ON e.id = ANY(?::text[]) WHERE l.version_id=?',used,v.id);
   const ok=v.general_use||links.some(l=>l.activity_type_id===wo.activity_type_id||(l.equipment_id&&used.includes(l.equipment_id))||(l.equipment_type_id&&l.equipment_type_id===l.type_id));
   if(!ok)throw new AppError('Este checklist não se aplica a esta OS.');
   const stepId=b.stepId?idOf(b.stepId,'Etapa'):null;
   if(stepId&&!await tx.first('SELECT 1 FROM os_steps WHERE id=? AND work_order_id=?',stepId,wo.id))throw new AppError('Etapa de outra OS.',400);
   const iid=id();
   await tx.run('INSERT INTO checklist_instances(id,work_order_id,version_id,equipment_id,os_step_id,created_at,created_by,created_by_name,operation_key) VALUES(?,?,?,?,?,?,?,?,?)',iid,wo.id,v.id,equipmentId,stepId,t,a.id,a.name,key);
   await audit(tx,a,'Operação: checklist complementar iniciado',wo.id,{number:wo.number,instance:iid});
   return {id:iid};
  });
 }
 return db().tx(async tx=>{
  const inst=await tx.first('SELECT * FROM checklist_instances WHERE id=? FOR UPDATE',idOf(b.instanceId,'Checklist'));
  if(!inst)throw new AppError('Checklist não encontrado.',404);
  // Checklist do equipamento (sem OS) é preenchido na Manutenção.
  if(!inst.work_order_id)throw new AppError('Este é um checklist do equipamento: preencha em Manutenção › Checklists.',409);
  const wo=await lockOrder(tx,a,inst.work_order_id);
  if(inst.status==='concluido')throw new AppError('Checklist concluído: as respostas não podem mais ser alteradas.',409);
  const questions=await tx.all('SELECT * FROM checklist_questions WHERE version_id=? ORDER BY position',inst.version_id);

  if(path==='ops/checklist/answer'){
   const q=await saveChecklistAnswer(tx,a,inst,questions,b,t);
   let message='Resposta salva.';
   if(b.answer==='NC'&&q.critical){
    if(q.target==='equipamento'){
     // NC crítica de equipamento: bloqueio global imediato, antes de concluir o checklist.
     const equipmentId=inst.equipment_id||(b.equipmentId?idOf(b.equipmentId,'Equipamento'):null);
     if(!equipmentId)throw new AppError('Informe qual equipamento apresentou a não conformidade crítica.');
     const e=await tx.first("SELECT e.id,e.tag FROM equipment e JOIN reservations r ON r.equipment_id=e.id JOIN plans p ON p.id=r.plan_id WHERE e.id=? AND p.id=? AND r.status<>'liberada' LIMIT 1",equipmentId,wo.current_plan_id)||(inst.equipment_id?await tx.first('SELECT id,tag FROM equipment WHERE id=?',equipmentId):null);
     if(!e)throw new AppError('Escolha um equipamento alocado nesta OS.');
     message=criticalNcMessage(e.tag,await criticalNcImpediment(tx,a,{id:e.id,tag:e.tag},{id:q.id,text:q.text},inst.id,wo));
    }else{
     // NC crítica da atividade: impedimento local na etapa informada.
     const stepId=inst.os_step_id||(b.stepId?idOf(b.stepId,'Etapa'):null);
     if(!stepId)throw new AppError('Informe qual etapa fica impedida por esta não conformidade crítica.');
     const s=await tx.first('SELECT * FROM os_steps WHERE id=? AND work_order_id=? FOR UPDATE',stepId,wo.id);
     if(!s)throw new AppError('Etapa de outra OS.',400);
     const okey=`ncact:${inst.id}:${q.id}`;
     if(!await tx.first('SELECT 1 FROM occurrences WHERE operation_key=?',okey)&&!['concluida','dispensada'].includes(s.status)){
      const ev=await event(tx,a,wo,s.id,'bloqueio','ev'+okey,{question:q.text});
      await tx.run("INSERT INTO occurrences(id,work_order_id,os_step_id,kind,blocking,description,occurred_at,registered_at,author_id,author_name,operation_key) VALUES(?,?,?,'bloqueio',1,?,?,?,?,?,?)",id(),wo.id,s.id,`NC crítica no checklist: “${q.text}”.`,t,t,a.id,a.name,okey);
      await interrupt(tx,s,ev,t);
      message='Etapa impedida pela NC crítica da atividade. Resolva o bloqueio para retomar.';
     }
    }
   }
   return {ok:true,message};
  }

  if(path==='ops/checklist/complete'){
   const answers=await tx.all('SELECT * FROM checklist_answers WHERE instance_id=?',inst.id);
   requireNoPendencies(questions,answers);
   await tx.run("UPDATE checklist_instances SET status='concluido',completed_at=?,completed_by=?,completed_by_name=? WHERE id=?",t,a.id,a.name,inst.id);
   const nc=answers.filter(x=>x.answer==='NC').length;
   await audit(tx,a,'Operação: checklist concluído',wo.id,{number:wo.number,instance:inst.id,nc});
   const closed=wo.status==='encerramento_pendente'?await checkClosure(tx,a,wo):null;
   return {ok:true,closure:closed,message:closed==='concluida'?`Checklist concluído. ${osNumber(wo.number)} encerrada automaticamente.`:`Checklist concluído${nc?` com ${nc} NC`:''}.`};
  }
  throw new AppError('Ação não encontrada.',404);
 });
}
