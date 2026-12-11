// Pedidos de berço do portal: envio pelo cliente, proposta e recusa do Comercial, aceite do cliente,
// confirmação (ocupa o berço e lança a OS com o número reservado) e cancelamento. Toda transição é um
// UPDATE condicionado à versão e à situação; nenhuma linha alterada = 409.
import {env,type Executor,type Database,type Row} from './db';
import {AppError,required,text} from './domain';
import type {Member} from './permissions';
import type {PortalSession} from './portal-auth';
import {hourRange,freeBerths,bookingWindow} from './berths';
import {saveVessel} from './vessels';
import {createDraftFrom,launchDraft,osNumber,period} from './planning';
import {cancelOrderInTx} from './cancel';
import {portalMailer} from './portal-mail';
import {CLASS_RANK} from './commercial-pricing';
import {servicePriceFor,equipmentPricesFor} from './commercial-prices';
import {parseEquipment,parseOnboard,priceLines} from './booking-submit';
import {CHANGED,parseProposalLines,parseProposalAdded,parseProposalPeriod,planProposal} from './booking-proposal';
import {documentsVersion} from './portal-services';
import {periodHoursOf,type ServiceDocument} from './booking-lines';
import {emitAlert,brShort} from './alerts';
import {conflicts,type ConflictInfo} from './booking-conflicts';

export type BookingStatus='em_validacao'|'proposta_enviada'|'aceita'|'confirmada'|'recusada'|'recusada_cliente'|'cancelada';
export const BOOKING_STATUSES:BookingStatus[]=['em_validacao','proposta_enviada','aceita','confirmada','recusada','recusada_cliente','cancelada'];
/** Rótulos vistos pelo cliente. */
export const CLIENT_LABEL:Record<BookingStatus,string>={em_validacao:'Em análise',proposta_enviada:'Proposta recebida',aceita:'Aguardando confirmação',
 confirmada:'Confirmado',recusada:'Recusado',recusada_cliente:'Recusado por você',cancelada:'Cancelado'};

const NOT_FOUND='Não encontrado.';
const NOT_STARTED='O horário proposto já começou. Aguarde uma nova proposta do Comercial.';
const PROPOSAL_CHANGED='Esta proposta mudou ou já foi respondida. Atualize a tela.';
const OCCUPIED='Berço ocupado no período.';
const MAX_CENTS=100_000_000_000;

function atomic<T>(ex:Executor,fn:(tx:Executor)=>Promise<T>):Promise<T>{
 const d=ex as Partial<Database>;
 return typeof d.tx==='function'?d.tx(fn):fn(ex);
}
const nowIso=()=>new Date().toISOString();
const iso=(v:unknown)=>v==null?null:new Date(v as string).toISOString();
const versionOf=(v:unknown)=>{if(typeof v!=='number'||!Number.isInteger(v)||v<0)throw new AppError('Versão inválida. Atualize a tela.');return v;};
const idOf=(v:unknown)=>required(v,'Pedido',100);
/** 0 linhas: 404 se o pedido não existe, senão 409. */
async function noChange(ex:Executor,id:string,message=CHANGED):Promise<never>{
 if(!await ex.first('SELECT 1 FROM berth_bookings WHERE id=?',id))throw new AppError(NOT_FOUND,404);
 throw new AppError(message,409);
}

// ---------------------------------------------------------------- Cliente

/** Pedido livre: qualquer período futuro dentro do horizonte (sobreposição é aceita; o Comercial resolve o conflito depois), com equipamentos
 * opcionais, o "ciente" dos documentos do serviço e o responsável a bordo. Valida tudo, inclusive os preços das linhas, antes de reservar o
 * número da OS: envio recusado não gasta número. */
export async function submitBooking(ex:Executor,s:PortalSession,input:{serviceId:unknown;vesselId?:unknown;vessel?:{name:unknown;imo?:unknown;flag?:unknown;notes?:unknown};startsAt:string;endsAt:string;notes?:unknown;equipment?:unknown;documentsAck?:unknown;documentsVersion?:unknown;onboard?:unknown},nowMs:number=Date.now()):Promise<{id:string;osNumber:number}>{
 const orgId=s.user.org_id;
 const {starts,ends,hours}=hourRange(input.startsAt,input.endsAt);
 const win=bookingWindow(nowMs);
 if(starts.valueOf()<win.from||ends.valueOf()>win.until)throw new AppError('Escolha um período a partir da próxima hora e em até 90 dias.');
 const notes=text(input.notes,500);
 const service=await ex.first<{id:string;active:number;documents:ServiceDocument[]}>('SELECT id,active,documents FROM portal_services WHERE id=?',required(input.serviceId,'Serviço',100));
 if(!service||!service.active)throw new AppError('Serviço indisponível. Escolha outro serviço.');
 if(input.vesselId==null&&!input.vessel)throw new AppError('Informe a embarcação.');
 const equipment=parseEquipment(input.equipment,hours),onboard=parseOnboard(input.onboard);
 // Ciente: com lista, é obrigatório e a versão que o cliente viu tem de ser a atual (a lista pode ter mudado no meio do preenchimento).
 const docs=service.documents;
 if(docs.length){
  if(input.documentsAck!==true)throw new AppError('Marque que está ciente da documentação necessária.');
  if(input.documentsVersion!==documentsVersion(docs))throw new AppError('A documentação deste serviço mudou. Confira e marque de novo.',409);
 }
 return atomic(ex,async tx=>{
  // Preço de hoje do cliente (especial ou da classe) e a classe do envio: ficam congelados no pedido, linha a linha.
  const price=await servicePriceFor(tx,orgId,service.id);
  const {lines,total}=await priceLines(tx,orgId,price,hours,equipment);
  let vesselId:string;
  if(input.vesselId!=null){
   const v=await tx.first('SELECT id FROM vessels WHERE id=? AND org_id=? AND active=1',required(input.vesselId,'Embarcação',100),orgId);
   if(!v)throw new AppError(NOT_FOUND,404);
   vesselId=v.id;
  }else vesselId=(await saveVessel(tx,orgId,{name:input.vessel!.name,imo:input.vessel!.imo,flag:input.vessel!.flag,notes:input.vessel!.notes})).id;
  const seq=await tx.first<{n:number}>("SELECT nextval('work_order_number_seq')::int n");
  const id=crypto.randomUUID(),t=nowIso();
  await tx.run(`INSERT INTO berth_bookings(id,os_number,org_id,user_id,service_id,vessel_id,starts_at,ends_at,hours,hourly_cents,computed_cents,client_class,notes,created_at,
    requested_starts_at,requested_ends_at,onboard_name,onboard_phone,documents_ack,documents_ack_at)
   VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?::text::jsonb,?)`,id,seq!.n,orgId,s.user.id,service.id,vesselId,starts.toISOString(),ends.toISOString(),hours,price.hourlyCents,total,price.clientClass,notes,t,
   starts.toISOString(),ends.toISOString(),onboard.name,onboard.phone,docs.length?JSON.stringify(docs):null,docs.length?t:null);
  let position=0;
  for(const l of lines)await tx.run(`INSERT INTO berth_booking_lines(id,booking_id,position,kind,origin,equipment_type_id,quantity,hours,hourly_cents,price_source,computed_cents,created_at)
   VALUES(?,?,?,?,'cliente',?,?,?,?,?,?,?)`,crypto.randomUUID(),id,position++,l.kind,l.typeId,l.quantity,l.hours,l.hourlyCents,l.source,l.cents,t);
  await notifyCommercial(tx,'portal_pedido','portal_pedido:'+id,'Novo pedido do portal',id,async sp=>{
   const o=await sp.first<{acronym:string;service:string}>('SELECT o.acronym,sv.name service FROM requester_orgs o,portal_services sv WHERE o.id=? AND sv.id=?',orgId,service.id);
   return `${o?.acronym??'—'} · ${o?.service??''} · ${brShort(starts.toISOString())} a ${brShort(ends.toISOString())}`;
  });
  return {id,osNumber:seq!.n};
 });
}

/** Aviso do Comercial no sino (nunca com preço). Montar o detalhe e gravar rodam num ponto de salvamento: se algo falhar, registra e segue, a ação não cai por causa do aviso. */
async function notifyCommercial(tx:Executor,type:'portal_pedido'|'portal_resposta',dedupeKey:string,title:string,bookingId:string,detail:(sp:Executor)=>Promise<string>):Promise<void>{
 try{
  await tx.savepoint(async sp=>{await emitAlert(sp,{type,dedupeKey,title,detail:await detail(sp),refs:{booking:bookingId}});});
 }catch(e){console.error('[alertas] aviso não gravado:',type,dedupeKey,e instanceof Error?e.message:e);}
}

/** Pedidos do cliente da sessão, com as linhas. Nunca traz a classe, a origem do preço, o valor/hora congelado nem a nota interna: no portal o valor/hora
 * é `price_cents` e o calculado do pedido original, `estimate_cents`. O valor proposto, o período proposto e a proposta de cada linha só com proposta vigente. */
export async function listMyBookings(ex:Executor,s:PortalSession):Promise<Row[]>{
 const rows=await ex.all(
  `SELECT k.id,k.os_number,k.status,k.starts_at,k.ends_at,k.hours,k.notes,k.proposal_version,k.proposed_cents,k.proposal_text,
    k.refuse_reason,k.client_reason,k.cancel_reason,k.created_at,k.proposed_at,k.answered_at,k.confirmed_at,k.closed_at,
    k.onboard_name,k.onboard_phone,k.documents_ack,k.documents_ack_at,k.requested_starts_at,k.requested_ends_at,k.computed_cents estimate_cents,
    k.proposed_starts_at,k.proposed_ends_at,sv.name service_name,v.name vessel_name
   FROM berth_bookings k JOIN portal_services sv ON sv.id=k.service_id JOIN vessels v ON v.id=k.vessel_id
   WHERE k.org_id=? ORDER BY k.created_at DESC,k.os_number DESC`,s.user.org_id);
 // Linha incluída pelo Comercial (origem 'comercial') só existe para o cliente junto com a proposta.
 const lineRows=await ex.all(
  `SELECT l.id,l.booking_id,l.kind,l.origin,l.quantity,l.hours,l.hourly_cents,l.computed_cents,l.in_proposal,l.proposed_quantity,l.proposed_hours,l.proposed_cents,
    coalesce(t.name,sv.name) name
   FROM berth_booking_lines l JOIN berth_bookings k ON k.id=l.booking_id AND k.org_id=? JOIN portal_services sv ON sv.id=k.service_id
   LEFT JOIN equipment_types t ON t.id=l.equipment_type_id
   WHERE l.origin='cliente' OR k.proposal_version>0 ORDER BY l.position,l.created_at,l.id`,s.user.org_id);
 const byBooking=new Map<string,Row[]>();
 for(const l of lineRows)(byBooking.get(l.booking_id)||byBooking.set(l.booking_id,[]).get(l.booking_id)!).push(l);
 return rows.map(r=>{
  const shown=r.proposal_version>0;
  const lines=(byBooking.get(r.id)||[]).map(l=>({id:l.id,kind:l.kind,name:l.name,origin:l.origin,quantity:l.quantity,hours:l.hours,price_cents:l.hourly_cents,estimate_cents:Number(l.computed_cents),
   proposal:shown?{included:l.in_proposal===1,quantity:l.proposed_quantity??null,hours:l.proposed_hours??null,cents:l.proposed_cents==null?null:Number(l.proposed_cents)}:null}));
  return {...r,starts_at:iso(r.starts_at),ends_at:iso(r.ends_at),status_label:CLIENT_LABEL[r.status as BookingStatus],
   requested_starts_at:iso(r.requested_starts_at),requested_ends_at:iso(r.requested_ends_at),estimate_cents:Number(r.estimate_cents),
   proposed_starts_at:shown?iso(r.proposed_starts_at):null,proposed_ends_at:shown?iso(r.proposed_ends_at):null,
   proposed_cents:shown&&r.proposed_cents!=null?Number(r.proposed_cents):null,proposal_text:shown?r.proposal_text:'',lines};
 });
}

/** Aceite com período proposto: o pedido adota o período (início, fim e horas), guarda o pedido do cliente em `requested_*` se ainda não estava
 * e limpa o período proposto; a composição aceita é a das linhas na proposta (`in_proposal`). Se o período proposto já começou, 409 e nada muda. */
export async function answerProposal(ex:Executor,s:PortalSession,input:{id:unknown;accept:boolean;proposalVersion:unknown;reason?:unknown},nowMs:number=Date.now()){
 const id=idOf(input.id),reason=input.accept?'':text(input.reason,500);
 // Numa transação: a resposta e o aviso ao Comercial saem juntos (o aviso nunca a derruba).
 return atomic(ex,async tx=>{
  const b=await tx.first<{status:string;proposal_version:number;proposed_starts_at:string|null;proposed_ends_at:string|null}>(
   'SELECT status,proposal_version,proposed_starts_at,proposed_ends_at FROM berth_bookings WHERE id=? AND org_id=? FOR UPDATE',id,s.user.org_id);
  if(!b)throw new AppError(NOT_FOUND,404);
  const pv=input.proposalVersion;
  if(typeof pv!=='number'||!Number.isInteger(pv)||b.status!=='proposta_enviada'||b.proposal_version!==pv)throw new AppError(PROPOSAL_CHANGED,409);
  const newPeriod=input.accept&&b.proposed_starts_at!=null&&b.proposed_ends_at!=null?{startsAt:iso(b.proposed_starts_at)!,endsAt:iso(b.proposed_ends_at)!}:null;
  if(newPeriod&&Date.parse(newPeriod.startsAt)<=nowMs)throw new AppError(NOT_STARTED,409);
  const changed=newPeriod
   ?await tx.run(`UPDATE berth_bookings SET status='aceita',client_reason='',answered_at=?,version=version+1,
      requested_starts_at=coalesce(requested_starts_at,starts_at),requested_ends_at=coalesce(requested_ends_at,ends_at),
      starts_at=?,ends_at=?,hours=?,proposed_starts_at=NULL,proposed_ends_at=NULL
     WHERE id=? AND org_id=? AND status='proposta_enviada' AND proposal_version=?`,nowIso(),newPeriod.startsAt,newPeriod.endsAt,periodHoursOf(newPeriod.startsAt,newPeriod.endsAt),id,s.user.org_id,pv)
   :await tx.run(`UPDATE berth_bookings SET status=?,client_reason=?,answered_at=?,version=version+1
     WHERE id=? AND org_id=? AND status='proposta_enviada' AND proposal_version=?`,input.accept?'aceita':'recusada_cliente',reason,nowIso(),id,s.user.org_id,pv);
  if(changed!==1)throw new AppError(PROPOSAL_CHANGED,409);
  await notifyCommercial(tx,'portal_resposta',`portal_resposta:${id}:${pv}`,input.accept?'Proposta aceita pelo cliente':'Proposta recusada pelo cliente',id,async sp=>{
   const o=await sp.first<{acronym:string;os_number:number}>('SELECT o.acronym,k.os_number FROM berth_bookings k JOIN requester_orgs o ON o.id=k.org_id WHERE k.id=?',id);
   return `${o?.acronym??'—'} · ${o?osNumber(o.os_number):''}${newPeriod?' · aceitou o novo horário':''}`;
  });
  return {ok:true};
 });
}

// ---------------------------------------------------------------- Comercial

/** Proposta (ou revisão, também a partir de "aceita") por linha: o Comercial manda TODAS as linhas atuais do pedido (as do cliente e as que incluiu antes)
 * com se ficam na proposta, quantidade, horas e valor, mais os equipamentos novos e, se quiser, outro período. O pedido original do cliente nunca é
 * tocado: a proposta mora em `in_proposal` e `proposed_*`. A incluída que sai é apagada; a do cliente que sai fica com `in_proposal=0`. */
export async function proposeBooking(ex:Executor,actor:Member,input:{id:unknown;proposedCents:unknown;proposalText?:unknown;internalNote?:unknown;version:unknown;
 period?:{startsAt:string;endsAt:string}|null;lines:{id:string;included:boolean;quantity:number;hours:number;cents:number}[];added?:{typeId:string;quantity:number;hours:number;cents:number}[]},nowMs:number=Date.now()){
 const id=idOf(input.id),version=versionOf(input.version),cents=input.proposedCents;
 if(typeof cents!=='number'||!Number.isInteger(cents)||cents<0||cents>MAX_CENTS)throw new AppError('Valor proposto inválido.');
 const proposalText=text(input.proposalText,1000),note=text(input.internalNote,1000);
 const lines=parseProposalLines(input.lines),added=parseProposalAdded(input.added);
 return atomic(ex,async tx=>{
  const b=await tx.first<{org_id:string;status:string;version:number;starts_at:string;ends_at:string}>('SELECT org_id,status,version,starts_at,ends_at FROM berth_bookings WHERE id=? FOR UPDATE',id);
  if(!b)throw new AppError(NOT_FOUND,404);
  if(b.version!==version||!['em_validacao','proposta_enviada','aceita'].includes(b.status))throw new AppError(CHANGED,409);
  const startsAt=iso(b.starts_at)!,endsAt=iso(b.ends_at)!;
  const period=parseProposalPeriod(input.period,startsAt,endsAt,nowMs);
  const current=await tx.all<{id:string;kind:'servico'|'equipamento';origin:'cliente'|'comercial';equipment_type_id:string|null}>(
   'SELECT id,kind,origin,equipment_type_id FROM berth_booking_lines WHERE booking_id=? ORDER BY position,created_at,id',id);
  const plan=await planProposal(tx,b.org_id,current,period?period.hours:periodHoursOf(startsAt,endsAt),lines,added);
  const r=await tx.first<{proposal_version:number}>(`UPDATE berth_bookings SET status='proposta_enviada',proposed_cents=?,proposal_text=?,internal_note=?,
    proposal_version=proposal_version+1,proposed_at=?,proposed_by=?,proposed_by_name=?,proposed_starts_at=?,proposed_ends_at=?,version=version+1
   WHERE id=? AND version=? AND status IN ('em_validacao','proposta_enviada','aceita') RETURNING proposal_version`,
   cents,proposalText,note,nowIso(),actor.id,actor.name,period?period.starts.toISOString():null,period?period.ends.toISOString():null,id,version);
  if(!r)return noChange(tx,id);
  for(const l of plan.keep)await tx.run('UPDATE berth_booking_lines SET in_proposal=1,proposed_quantity=?,proposed_hours=?,proposed_cents=? WHERE id=? AND booking_id=?',l.quantity,l.hours,l.cents,l.id,id);
  for(const lid of plan.exclude)await tx.run('UPDATE berth_booking_lines SET in_proposal=0,proposed_quantity=NULL,proposed_hours=NULL,proposed_cents=NULL WHERE id=? AND booking_id=?',lid,id);
  for(const lid of plan.remove)await tx.run('DELETE FROM berth_booking_lines WHERE id=? AND booking_id=? AND origin=\'comercial\'',lid,id);
  let position=(await tx.first<{n:number}>('SELECT coalesce(max(position),0)::int n FROM berth_booking_lines WHERE booking_id=?',id))!.n;
  for(const a of plan.add)await tx.run(`INSERT INTO berth_booking_lines(id,booking_id,position,kind,origin,equipment_type_id,quantity,hours,hourly_cents,price_source,computed_cents,in_proposal,proposed_quantity,proposed_hours,proposed_cents,created_at)
   VALUES(?,?,?,'equipamento','comercial',?,?,?,?,?,?,1,?,?,?,?)`,crypto.randomUUID(),id,++position,a.typeId,a.quantity,a.hours,a.hourlyCents,a.source,a.computedCents,a.quantity,a.hours,a.cents,nowIso());
  return {id,proposalVersion:r.proposal_version,mail:await mailData(tx,id)};
 });
}

/** Responsável a bordo, corrigido pelo Comercial enquanto o pedido não está encerrado (recusado ou cancelado). */
export async function setOnboard(ex:Executor,actor:Member,input:{id:unknown;version:unknown;name:unknown;phone:unknown}):Promise<{id:string}>{
 void actor;
 const id=idOf(input.id),version=versionOf(input.version),o=parseOnboard({name:input.name,phone:input.phone});
 const changed=await ex.run(`UPDATE berth_bookings SET onboard_name=?,onboard_phone=?,version=version+1
  WHERE id=? AND version=? AND status NOT IN ('recusada','recusada_cliente','cancelada')`,o.name,o.phone,id,version);
 if(changed!==1)return noChange(ex,id);
 return {id};
}

export async function refuseBooking(ex:Executor,actor:Member,input:{id:unknown;reason:unknown;version:unknown}){
 const id=idOf(input.id),version=versionOf(input.version),reason=required(input.reason,'Motivo',500);
 return atomic(ex,async tx=>{
  const changed=await tx.run(`UPDATE berth_bookings SET status='recusada',refuse_reason=?,closed_at=?,closed_by=?,closed_by_name=?,version=version+1
   WHERE id=? AND version=? AND status='em_validacao'`,reason,nowIso(),actor.id,actor.name,id,version);
  if(changed!==1)return noChange(tx,id);
  return {id,mail:await mailData(tx,id)};
 });
}

/** Confirma no berço escolhido e lança a OS com o número reservado, tudo na mesma transação. */
export async function confirmBooking(ex:Executor,actor:Member,input:{id:unknown;berthId:unknown;version:unknown},nowMs:number=Date.now()){
 const id=idOf(input.id),version=versionOf(input.version),berthId=required(input.berthId,'Berço',100);
 return atomic(ex,async tx=>{
  const b=await tx.first('SELECT * FROM berth_bookings WHERE id=? FOR UPDATE',id);
  if(!b)throw new AppError(NOT_FOUND,404);
  if(b.status!=='aceita'||b.version!==version)throw new AppError(CHANGED,409);
  const startsAt=iso(b.starts_at)!,endsAt=iso(b.ends_at)!;
  // Período já começado não vira OS (a OS nasceria atrasada e a hora em andamento não é reservável).
  if(Date.parse(startsAt)<=nowMs)throw new AppError('O horário do pedido já passou.',409);
  // Trava o berço antes de conferir (ordem pedido → berço). Desativar o berço pega o mesmo bloqueio, então a situação
  // e a ocupação lidas daqui em diante já são as finais; o bloqueio do gatilho da ocupação vira repetição.
  const berth=await tx.first('SELECT id,name,location_id,active FROM berths WHERE id=? FOR NO KEY UPDATE',berthId);
  if(!berth)throw new AppError(NOT_FOUND,404);
  if(!berth.active)throw new AppError('Berço inativo.',409);
  const free=await freeBerths(tx,startsAt,endsAt);
  if(!free.length)throw new AppError('Nenhum berço livre no período.',409);
  if(!free.some(f=>f.id===berthId))throw new AppError(OCCUPIED,409);
  try{
   await tx.run('INSERT INTO berth_occupancy(id,berth_id,starts_at,ends_at,booking_id) VALUES(?,?,?,?,?)',crypto.randomUUID(),berthId,startsAt,endsAt,id);
  }catch(e){
   if((e as {code?:string}).code==='23P01')throw new AppError(OCCUPIED,409);
   throw e;
  }
  const info=await tx.first('SELECT sv.name service_name,sv.activity_type_id,v.name vessel_name FROM portal_services sv,vessels v WHERE sv.id=? AND v.id=?',b.service_id,b.vessel_id);
  // Sem datas no cabeçalho: createDraftFrom arredondaria para dias inteiros. O período por hora vai logo abaixo.
  // Equipamentos da proposta aceita (quantidade e horas propostas) e o responsável a bordo vão na descrição, para o Planejamento ver.
  const eq=await tx.all<{name:string;q:number;h:number}>(`SELECT t.name,l.proposed_quantity q,l.proposed_hours h FROM berth_booking_lines l JOIN equipment_types t ON t.id=l.equipment_type_id
   WHERE l.booking_id=? AND l.kind='equipamento' AND l.in_proposal=1 ORDER BY l.position,l.created_at,l.id`,id);
  const description=[`Pedido do portal · ${info!.service_name} · ${info!.vessel_name} · ${berth.name}`,
   eq.length?`Equipamentos: ${eq.map(e=>`${e.q}× ${e.name} (${e.h} h)`).join(', ')}`:'',
   b.onboard_name?`Responsável a bordo: ${b.onboard_name} (${b.onboard_phone})`:''].filter(Boolean).join(' · ').slice(0,2000);
  const {pid}=await createDraftFrom(tx,actor,info!.activity_type_id,{org_id:b.org_id,location_id:berth.location_id,description});
  await tx.run('UPDATE plans SET planned_start=?,planned_end=? WHERE id=?',startsAt,endsAt,pid);
  await tx.run('UPDATE plan_steps SET planned_start=?,planned_end=? WHERE plan_id=? AND included=1',startsAt,endsAt,pid);
  const w=await launchDraft(tx,actor,pid,'booking:'+id,b.os_number);
  const t=nowIso();
  const changed=await tx.run(`UPDATE berth_bookings SET status='confirmada',berth_id=?,work_order_id=?,confirmed_at=?,confirmed_by=?,confirmed_by_name=?,version=version+1
   WHERE id=? AND version=? AND status='aceita'`,berthId,w.workOrderId,t,actor.id,actor.name,id,version);
  if(changed!==1)throw new AppError(CHANGED,409);
  return {id,workOrderId:w.workOrderId,number:w.number,mail:await mailData(tx,id)};
 });
}

/** Proposta enviada ou aceita: só muda a situação. Confirmado: só com a OS programada; cancela a OS e libera o berço. */
export async function cancelBooking(ex:Executor,actor:Member,input:{id:unknown;reason:unknown;version:unknown}){
 const id=idOf(input.id),version=versionOf(input.version),reason=required(input.reason,'Motivo',500);
 return atomic(ex,async tx=>{
  const b=await tx.first('SELECT id,status,version,work_order_id FROM berth_bookings WHERE id=? FOR UPDATE',id);
  if(!b)throw new AppError(NOT_FOUND,404);
  if(b.version!==version||!['proposta_enviada','aceita','confirmada'].includes(b.status))throw new AppError(CHANGED,409);
  if(b.status==='confirmada'){
   const w=await tx.first('SELECT * FROM work_orders WHERE id=? FOR UPDATE',b.work_order_id);
   // OS já cancelada pela Operação: só libera o berço.
   if(w&&w.status!=='cancelada'){
    if(w.status!=='programada')throw new AppError('A OS já começou. Trate o cancelamento pela Operação.',409);
    await cancelOrderInTx(tx,actor,w,reason);
   }
   await tx.run('DELETE FROM berth_occupancy WHERE booking_id=?',id);
  }
  const changed=await tx.run(`UPDATE berth_bookings SET status='cancelada',cancel_reason=?,closed_at=?,closed_by=?,closed_by_name=?,version=version+1
   WHERE id=? AND version=? AND status=?`,reason,nowIso(),actor.id,actor.name,id,version,b.status);
  if(changed!==1)throw new AppError(CHANGED,409);
  return {id,mail:await mailData(tx,id)};
 });
}

const DETAIL_SELECT=`SELECT k.*,o.name org_name,u.name user_name,u.email user_email,sv.name service_name,v.name vessel_name,v.imo vessel_imo,v.flag vessel_flag,
  br.name berth_name,w.number work_order_number,w.status work_order_status,
  coalesce(pc.client_class,'spot') org_class,
  coalesce(cp.hourly_cents,CASE pc.client_class WHEN 'fixo' THEN sv.fixo_cents WHEN 'recorrente' THEN sv.recorrente_cents ELSE sv.hourly_cents END) current_hourly_cents
 FROM berth_bookings k LEFT JOIN portal_clients pc ON pc.org_id=k.org_id LEFT JOIN portal_client_prices cp ON cp.org_id=k.org_id AND cp.service_id=k.service_id
 JOIN requester_orgs o ON o.id=k.org_id JOIN portal_users u ON u.id=k.user_id JOIN portal_services sv ON sv.id=k.service_id
 JOIN vessels v ON v.id=k.vessel_id LEFT JOIN berths br ON br.id=k.berth_id LEFT JOIN work_orders w ON w.id=k.work_order_id`;
const internalRow=(r:Row)=>({...r,starts_at:iso(r.starts_at),ends_at:iso(r.ends_at),requested_starts_at:iso(r.requested_starts_at),requested_ends_at:iso(r.requested_ends_at),
 proposed_starts_at:iso(r.proposed_starts_at),proposed_ends_at:iso(r.proposed_ends_at),computed_cents:Number(r.computed_cents),proposed_cents:r.proposed_cents==null?null:Number(r.proposed_cents),current_hourly_cents:Number(r.current_hourly_cents)});

/** Detalhe para o Comercial (com preço calculado e nota interna): o pedido com as linhas (serviço e equipamentos, o pedido do cliente e a proposta de cada uma),
 * a ciência dos documentos, o responsável a bordo e os períodos pedido e proposto. `today_hourly_cents` é o valor/hora de hoje do cliente
 * (nulo: tipo inativo ou sem preço); as linhas guardam o valor da época. */
export async function bookingDetail(ex:Executor,id:string):Promise<Row>{
 const r=await ex.first(`${DETAIL_SELECT} WHERE k.id=?`,id);
 if(!r)throw new AppError(NOT_FOUND,404);
 const ls=await ex.all(`SELECT l.id,l.position,l.kind,l.origin,l.equipment_type_id,l.quantity,l.hours,l.hourly_cents,l.price_source,l.computed_cents,l.in_proposal,
   l.proposed_quantity,l.proposed_hours,l.proposed_cents,t.name type_name,t.active type_active
  FROM berth_booking_lines l LEFT JOIN equipment_types t ON t.id=l.equipment_type_id WHERE l.booking_id=? ORDER BY l.position,l.created_at,l.id`,id);
 const options=await equipmentPricesFor(ex,r.org_id);
 const today=new Map(options.map(p=>[p.id,p.hourlyCents]));
 const lines=ls.map(l=>({...l,computed_cents:Number(l.computed_cents),proposed_cents:l.proposed_cents==null?null:Number(l.proposed_cents),
  type_name:l.type_name??null,type_active:l.type_active??null,
  today_hourly_cents:l.kind==='servico'?Number(r.current_hourly_cents):today.get(l.equipment_type_id)??null}));
 // `equipment_options`: tipos ativos com preço e o valor/hora de hoje do cliente (especial ou da classe), para o "Incluir equipamento" da proposta.
 return {...internalRow(r),lines,equipment_options:options.map(p=>({id:p.id,name:p.name,hourly_cents:p.hourlyCents})),conflict:await conflictBox(ex,id)};
}

/** Quadro do detalhe: situação, pior trecho e os outros pedidos do grupo (classe de hoje, depois quem pediu primeiro). Nulo: pedido encerrado ou sem conflito nem grupo. */
async function conflictBox(ex:Executor,id:string){
 const me=(await conflictInfo(ex)).get(id);
 if(!me||(!me.state&&!me.groupIds.length))return null;
 const rows=me.groupIds.length?await ex.all(`SELECT k.id,k.os_number,o.name org_name,coalesce(pc.client_class,'spot') org_class,k.status,
   coalesce(k.proposed_starts_at,k.starts_at) starts_at,coalesce(k.proposed_ends_at,k.ends_at) ends_at
  FROM berth_bookings k LEFT JOIN portal_clients pc ON pc.org_id=k.org_id JOIN requester_orgs o ON o.id=k.org_id
  WHERE k.id=ANY(?::text[]) ORDER BY ${RANK_SQL},k.created_at,k.os_number`,me.groupIds):[];
 const near=new Set(me.overlapIds);
 return {state:me.state,worst:me.worst,group:rows.map(r=>({id:r.id,os_number:r.os_number,org_name:r.org_name,org_class:r.org_class,status:r.status,
  starts_at:iso(r.starts_at),ends_at:iso(r.ends_at),overlaps:near.has(r.id)}))};
}

/** Os que esperam o Comercial vêm primeiro: classe atual do cliente (Fixo > Recorrente > Spot, de CLASS_RANK) e quem pediu primeiro;
 * os demais, do mais novo para o mais antigo. Feito no SQL, antes de qualquer limite. */
const WAITING="k.status IN ('em_validacao','proposta_enviada','aceita')";
const RANK_SQL=`CASE coalesce(pc.client_class,'spot') ${(Object.entries(CLASS_RANK) as [string,number][]).map(([c,n])=>`WHEN '${c}' THEN ${n}`).join(' ')} END`;
const QUEUE_ORDER=`ORDER BY (${WAITING}) DESC,CASE WHEN ${WAITING} THEN ${RANK_SQL} END,CASE WHEN ${WAITING} THEN k.created_at END,CASE WHEN ${WAITING} THEN k.os_number END,k.created_at DESC,k.os_number DESC`;

/** Conflitos de horário entre os pedidos ativos (§6.6), só para o Comercial. Uma consulta dos pedidos ativos (período efetivo: o proposto, se houver)
 * e outra da ocupação dos berços ativos na janela deles; o resto, hora a hora, é em memória (no máximo 90 dias por pedido). */
async function conflictInfo(ex:Executor):Promise<Map<string,ConflictInfo>>{
 const act=await ex.all<{id:string;s:unknown;e:unknown}>(`SELECT k.id,coalesce(k.proposed_starts_at,k.starts_at) s,coalesce(k.proposed_ends_at,k.ends_at) e
  FROM berth_bookings k WHERE ${WAITING}`);
 if(!act.length)return new Map();
 const list=act.map(r=>({id:r.id,startsMs:Date.parse(iso(r.s)!),endsMs:Date.parse(iso(r.e)!)}));
 const lo=new Date(Math.min(...list.map(b=>b.startsMs))).toISOString(),hi=new Date(Math.max(...list.map(b=>b.endsMs))).toISOString();
 const occ=await ex.all<{berth_id:string;s:unknown;e:unknown}>(`SELECT o.berth_id,o.starts_at s,o.ends_at e FROM berth_occupancy o JOIN berths b ON b.id=o.berth_id
  WHERE b.active=1 AND o.starts_at<? AND o.ends_at>?`,hi,lo);
 const cap=await ex.first<{n:number}>('SELECT count(*)::int n FROM berths WHERE active=1');
 return conflicts(list,occ.map(r=>({berthId:r.berth_id,startsMs:Date.parse(iso(r.s)!),endsMs:Date.parse(iso(r.e)!)})),cap?.n??0);
}

export async function listBookings(ex:Executor,opts:{status?:string}={}):Promise<Row[]>{
 if(opts.status&&!BOOKING_STATUSES.includes(opts.status as BookingStatus))throw new AppError('Situação inválida.');
 const rows=await ex.all(`${DETAIL_SELECT} ${opts.status?'WHERE k.status=?':''} ${QUEUE_ORDER}`,...(opts.status?[opts.status]:[]));
 const info=await conflictInfo(ex);
 return rows.map(r=>({...internalRow(r),conflict_state:info.get(r.id)?.state??null}));
}

/** Pedidos esperando ação do Comercial: em validação (proposta) e aceitos (confirmação). */
export async function bookingCounts(ex:Executor):Promise<{pending:number}>{
 const r=await ex.first<{n:number}>("SELECT count(*)::int n FROM berth_bookings WHERE status IN ('em_validacao','aceita')");
 return {pending:r?.n??0};
}

// ---------------------------------------------------------------- E-mail

export type BookingMailKind='proposta'|'confirmado'|'recusado'|'cancelado';
export type BookingMailData={id:string;to:string;name:string;osNumber:number;serviceName:string;vesselName:string;startsAt:string;endsAt:string;
 proposedCents:number|null;proposalText:string;proposalVersion:number;berthName:string|null;reason:string;
 /** Linhas da proposta vigente (as que estão nela, com os valores propostos); vazio sem proposta. */
 lines:{kind:'servico'|'equipamento';name:string;quantity:number;hours:number;cents:number}[];
 /** Período proposto, quando a proposta vigente muda o horário. */
 proposedPeriod:{startsAt:string;endsAt:string}|null};

/** Dados do e-mail ao cliente, com a situação atual do pedido. */
export async function mailData(ex:Executor,id:string):Promise<BookingMailData>{
 const r=(await ex.first(`${DETAIL_SELECT} WHERE k.id=?`,id))!;
 const ls=r.proposal_version>0?await ex.all<{kind:'servico'|'equipamento';name:string;q:number;h:number;c:number|string}>(
  `SELECT l.kind,coalesce(t.name,?) name,l.proposed_quantity q,l.proposed_hours h,l.proposed_cents c FROM berth_booking_lines l LEFT JOIN equipment_types t ON t.id=l.equipment_type_id
   WHERE l.booking_id=? AND l.in_proposal=1 ORDER BY l.position,l.created_at,l.id`,r.service_name,id):[];
 return {id,to:r.user_email,name:r.user_name,osNumber:r.os_number,serviceName:r.service_name,vesselName:r.vessel_name,startsAt:iso(r.starts_at)!,endsAt:iso(r.ends_at)!,
  proposedCents:r.proposed_cents==null?null:Number(r.proposed_cents),proposalText:r.proposal_text||'',proposalVersion:r.proposal_version,berthName:r.berth_name??null,
  reason:r.status==='recusada'?r.refuse_reason:r.status==='cancelada'?r.cancel_reason:'',
  lines:ls.map(l=>({kind:l.kind,name:l.name,quantity:l.q,hours:l.h,cents:Number(l.c)})),
  proposedPeriod:r.status==='proposta_enviada'&&r.proposed_starts_at!=null&&r.proposed_ends_at!=null?{startsAt:iso(r.proposed_starts_at)!,endsAt:iso(r.proposed_ends_at)!}:null};
}

const money=(cents:number)=>(cents/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});

/** Novo horário (quando há), linhas da proposta e, se o total difere da soma delas, o ajuste do Comercial; termina em linha em branco. */
function proposalLines(m:BookingMailData):string{
 let out=m.proposedPeriod?`Novo horário proposto: ${period(m.proposedPeriod.startsAt,m.proposedPeriod.endsAt)}\n\n`:'';
 if(m.lines.length){
  out+=m.lines.map(l=>`${l.kind==='servico'?l.name:`${l.quantity}× ${l.name}`} (${l.hours} h): ${money(l.cents)}`).join('\n')+'\n';
  const diff=(m.proposedCents??0)-m.lines.reduce((a,l)=>a+l.cents,0);
  if(diff)out+=`Ajuste do Comercial: ${diff>0?'+':''}${money(diff)}\n`;
 }
 return out&&!out.endsWith('\n\n')?out+'\n':out;
}

/** Assunto e corpo do e-mail ao cliente. O envio fica na rota (after()), por sendBookingMail. */
export function bookingMail(kind:BookingMailKind,m:BookingMailData):{subject:string;body:string}{
 const os=osNumber(m.osNumber),when=period(m.startsAt,m.endsAt);
 const base=(env().APP_URL||'').replace(/\/+$/,'');
 const link=base?`Acompanhe em Meus pedidos: ${base}/portal/pedidos`:'Acompanhe em Meus pedidos, no portal.';
 const head=`Olá, ${m.name}.\n\n${os} · ${m.serviceName} · ${m.vesselName}\nPeríodo: ${when}\n\n`;
 const subjects:Record<BookingMailKind,string>={proposta:'Proposta recebida',confirmado:'Agendamento confirmado',recusado:'Pedido recusado',cancelado:'Pedido cancelado'};
 let text='';
 if(kind==='proposta')text=`${proposalLines(m)}Valor proposto: ${money(m.proposedCents??0)}\nImpostos conforme a legislação, destacados na nota fiscal.\n${m.proposalText?`\n${m.proposalText}\n`:''}\nAceite ou recuse a proposta no portal.`;
 else if(kind==='confirmado')text=`Seu agendamento está confirmado${m.berthName?` no ${m.berthName}`:''}.`;
 else if(kind==='recusado')text=`Seu pedido foi recusado.${m.reason?`\nMotivo: ${m.reason}`:''}`;
 else text=`Seu pedido foi cancelado.${m.reason?`\nMotivo: ${m.reason}`:''}`;
 return {subject:`${subjects[kind]} · ${os}`,body:`${head}${text}\n\n${link}\n`};
}

/** Envia o e-mail quando o e-mail está ligado; senão não faz nada. */
export async function sendBookingMail(kind:BookingMailKind,m:BookingMailData):Promise<void>{
 const mailer=portalMailer();
 if(!mailer.available())return;
 const {subject,body}=bookingMail(kind,m);
 await mailer.send(m.to,subject,body,kind==='proposta'?`booking:${m.id}:proposta:${m.proposalVersion}`:`booking:${m.id}:${kind}`);
}
