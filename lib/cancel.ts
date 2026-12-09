// Cancelamento de OS (planejador ou gestor, com justificativa): vale para OS programada e em
// andamento. Em andamento, as etapas abertas terminam como canceladas no momento do cancelamento e
// os períodos de trabalho já registrados ficam preservados (histórico). Todos os recursos voltam a
// ficar livres: as reservas de equipamento são liberadas e a equipe deixa de contar como ocupada.
import {db,type Executor,type Row} from './db';
import {AppError,required} from './domain';
import {type Member,isManager,requireAny,canCancelOrders} from './permissions';
import {audit} from './registry';
import {osNumber} from './planning';
import {event} from './operation';
import {closeOpenUses} from './finance';
import {onOrderCancelled} from './recovery-link';
import {emitAlert} from './alerts';

const now=()=>new Date().toISOString();
const idOf=(value:unknown,label:string)=>required(value,label,100);
type Actor=Member&{org_scope:string[]};
const inScope=(a:Actor,orgId:string)=>isManager(a)||!a.org_scope.length||a.org_scope.includes(orgId);
const OPEN=['nao_iniciada','em_execucao','bloqueada','pausada'];
/** Motivo que o cliente do portal vê quando a OS do pedido é cancelada no Planejamento ou na Operação. */
export const BOOKING_CANCELLED_BY_BASE='Agendamento cancelado pela base. O Comercial vai entrar em contato.';

export async function cancelOrder(b:Row,member:Member){
 const a=await requireAny(member,['planejamento']) as Actor;
 // Cancelar é do perfil Planejador ou Gestão; o acesso adicional ao Planejamento não basta.
 if(!canCancelOrders(a))throw new AppError('Só o perfil Planejador ou Gestão pode cancelar OS.',403);
 const reason=required(b.reason,'Justificativa do cancelamento',1200);
 // A tela da Lista de OS envia o planejamento; a dos Apontamentos, a OS.
 const ref=b.workOrderId?await db().first('SELECT id FROM work_orders WHERE id=?',idOf(b.workOrderId,'OS'))
  :await db().first('SELECT work_order_id id FROM plans WHERE id=?',idOf(b.id,'Planejamento'));
 if(!ref?.id)throw new AppError('OS não encontrada.',404);
 return db().tx(async tx=>{
  // OS de pedido do portal: o pedido é travado antes da OS (a mesma ordem de cancelBooking, sem deadlock).
  const booking=await tx.first<{id:string;status:string}>('SELECT id,status FROM berth_bookings WHERE work_order_id=? FOR UPDATE',ref.id);
  const w=await tx.first('SELECT * FROM work_orders WHERE id=? FOR UPDATE',ref.id);
  if(!w||!inScope(a,w.org_id))throw new AppError('OS não encontrada ou fora do seu acesso.',404);
  if(w.status==='cancelada')return {ok:true,repeated:true,message:`${osNumber(w.number)} já estava cancelada.`};
  if(b.version!=null&&b.version!==w.version)throw new AppError('A OS mudou. Atualize a tela antes de cancelar.',409);
  const result=await cancelOrderInTx(tx,a,w,reason);
  // Pedido confirmado desta OS: deixa de ocupar o berço e passa a cancelado (cancelBooking chama só cancelOrderInTx,
  // então esta liberação acontece uma vez, aqui). bookingId vai para a rota avisar o cliente; não sai na resposta.
  // O cliente vê só o texto neutro (cancel_reason, também no e-mail); a justificativa do Planejamento é interna e vai
  // para a nota interna do pedido, que o portal nunca devolve e o detalhe do Comercial mostra.
  if(booking?.status==='confirmada'){
   const internal='OS cancelada no Planejamento/Operação: '+reason;
   await tx.run('DELETE FROM berth_occupancy WHERE booking_id=?',booking.id);
   await tx.run(`UPDATE berth_bookings SET status='cancelada',cancel_reason=?,
     internal_note=CASE WHEN internal_note='' THEN ?::text ELSE internal_note||E'\n'||?::text END,
     closed_at=?,closed_by=?,closed_by_name=?,version=version+1
    WHERE id=? AND status='confirmada'`,BOOKING_CANCELLED_BY_BASE,internal,internal,now(),a.id,a.name,booking.id);
   return {...result,bookingId:booking.id};
  }
  return result;
 });
}

/** Miolo do cancelamento, dentro da transação do chamador. `w` é a linha da OS já travada (SELECT … FOR UPDATE);
 * quem chama confere permissão, escopo, versão e OS já cancelada. */
export async function cancelOrderInTx(tx:Executor,a:Member,w:Row,reason:string){
 if(!['programada','em_andamento'].includes(w.status))throw new AppError(w.status==='encerramento_pendente'?'A execução desta OS já terminou: conclua o checklist pendente para encerrá-la.':'Esta OS já foi encerrada.',409);
 const t=now(),running=w.status==='em_andamento';
 // Revisão em aberto deixaria reservas provisórias presas a uma OS cancelada.
 for(const d of await tx.all("SELECT id FROM plans WHERE work_order_id=? AND status='draft'",w.id)){
  await tx.run("UPDATE plans SET status='discarded',updated_at=?,version=version+1 WHERE id=?",t,d.id);
  await tx.run("UPDATE reservations SET status='liberada',released_at=?,release_reason='OS cancelada' WHERE plan_id=? AND status<>'liberada'",t,d.id);
 }
 const steps=await tx.all('SELECT * FROM os_steps WHERE work_order_id=? AND status = ANY(?::text[]) FOR UPDATE',w.id,OPEN);
 if(running){
  const ev=await event(tx,a,w,null,'cancelamento','cancel:'+w.id,{reason,steps:steps.length});
  await tx.run('UPDATE step_intervals SET end_at=?,end_event_id=? WHERE end_at IS NULL AND os_step_id = ANY(?::text[])',t,ev,steps.map(s=>s.id));
  // Bloqueios e impactos que pausam a OS terminam no cancelamento (o impacto que pausa, com o fim nesta hora).
  await tx.run("UPDATE occurrences SET status='resolvido',resolved_at=?,resolved_by=?,resolved_by_name=?,resolution=?,impact_end=CASE WHEN pauses_os=1 THEN ? ELSE impact_end END WHERE work_order_id=? AND (blocking=1 OR pauses_os=1) AND status='aberto'",t,a.id,a.name,'OS cancelada: '+reason,t,w.id);
 }
 for(const s of steps)await tx.run("UPDATE os_steps SET status='cancelada',actual_end=CASE WHEN actual_start IS NOT NULL THEN ? ELSE actual_end END WHERE id=?",t,s.id);
 // Todas as reservas da OS são liberadas (o uso real fica nos períodos de trabalho das etapas).
 await tx.run("UPDATE reservations SET status='liberada',released_at=?,release_reason='OS cancelada' WHERE plan_id=? AND status<>'liberada'",t,w.current_plan_id);
 await tx.run("UPDATE work_orders SET status='cancelada',cancelled_at=?,cancelled_by=?,cancel_reason=?,actual_end=CASE WHEN ?::boolean THEN ? ELSE actual_end END,version=version+1 WHERE id=?",t,a.id,reason,running,t,w.id);
 // Uso de equipamento recobrável ainda em aberto termina no cancelamento (fica a conferir).
 await closeOpenUses(tx,a,w.id,t,'cancelamento');
 // Solicitação de recobrável em execução volta a "Autorizada", sem OS.
 await onOrderCancelled(tx,a,w.id);
 const kind=await tx.first("SELECT coalesce(nullif(w.title,''),t.name) name FROM work_orders w JOIN activity_types t ON t.id=w.activity_type_id WHERE w.id=?",w.id);
 await emitAlert(tx,{type:'os_cancelada',dedupeKey:'os_cancelada:'+w.id,title:`${osNumber(w.number)} cancelada`,detail:`${kind?.name??''} · motivo: ${reason}`,refs:{os:w.id},orgId:w.org_id,actorId:a.id});
 await audit(tx,a,'Planejamento: OS cancelada',w.id,{number:w.number,reason,inProgress:running,openSteps:steps.length});
 return {ok:true,message:running?`${osNumber(w.number)} cancelada. As etapas abertas foram encerradas e os equipamentos liberados.`:`${osNumber(w.number)} cancelada. As reservas foram liberadas.`};
}
