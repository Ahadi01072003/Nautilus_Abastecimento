import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,addLocation,addPortalClient,addPortalUser,addActivityType,holdTx,waitForLockWait,seedBooking,servicePrices,asIsLines,ONBOARD} from './helpers';
import {submitBooking,listMyBookings,proposeBooking,refuseBooking,answerProposal,confirmBooking,cancelBooking,bookingDetail,listBookings,bookingCounts,bookingMail,sendBookingMail,mailData} from '../lib/bookings';
import {saveBerth,addBlock,availability,freeBerths} from '../lib/berths';
import {cancelOrder} from '../lib/cancel';
import {createDraftFrom,launchDraft} from '../lib/planning';
import {cancelOrderAndNotify} from '../lib/portal-admin';
import {saveService} from '../lib/portal-services';
import {setClientClass,saveClientPrice} from '../lib/commercial-prices';
import {flowsMutate} from '../lib/flows';
import {setPortalMailer} from '../lib/portal-mail';
import {audit} from '../lib/registry';
import type {Database,Row} from '../lib/db';
import type {Member} from '../lib/permissions';
import type {PortalSession} from '../lib/portal-auth';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database,actor:Member,loc:string,service:string,seq=0;
/** Comercial com só o acesso `comercial` (sem planejamento): propõe, recusa, confirma e cancela. */
let com:Member;
let sA:PortalSession,sB:PortalSession;
const NOW=Date.parse('2030-01-10T12:00:00Z'); // 09h em São Paulo; horizonte = 2030-04-10T03:00Z
const WINDOW=/Escolha um período a partir da próxima hora e em até 90 dias\./;
const CHANGED=/Esta proposta mudou ou já foi respondida\. Atualize a tela\./;
const rejects=(p:Promise<unknown>,status:number,pattern:RegExp)=>assert.rejects(p,(e:{status?:number;message:string})=>{assert.equal(e.status,status,e.message);assert.match(e.message,pattern);return true;});

async function session(orgId:string):Promise<PortalSession>{
 const u=await addPortalUser(db,orgId);
 return {user:{id:u.id,org_id:orgId,name:'Pessoa',email:u.email},sessionId:crypto.randomUUID()};
}
const berth=async(active=true,location=loc)=>(await saveBerth(db,actor,{name:'Berço '+(++seq),locationId:location,active})).id;
/** Cada teste usa os seus berços: desativa os anteriores. */
const reset=()=>db.run('UPDATE berths SET active=0');
const submit=(s:PortalSession,startsAt:string,endsAt:string,extra:Row={})=>submitBooking(db,s,{serviceId:service,onboard:ONBOARD,vessel:{name:'Barco '+(++seq)},startsAt,endsAt,...extra},NOW);
const row=(id:string)=>db.first('SELECT * FROM berth_bookings WHERE id=?',id) as Promise<Row>;
async function propose(id:string,cents=600000){const b=await row(id);return proposeBooking(db,com,{id,proposedCents:cents,proposalText:'Valor do período.',version:b.version,lines:await asIsLines(db,id)},NOW);}
async function accepted(s:PortalSession,startsAt:string,endsAt:string){
 const {id,osNumber}=await submit(s,startsAt,endsAt);
 await propose(id);
 await answerProposal(db,s,{id,accept:true,proposalVersion:(await row(id)).proposal_version});
 return {id,osNumber};
}
const NEUTRAL='Agendamento cancelado pela base. O Comercial vai entrar em contato.';
const confirm=async(id:string,berthId:string)=>confirmBooking(db,com,{id,berthId,version:(await row(id)).version});
/** OS comum, lançada pelo gestor e sem pedido do portal. */
const plainOrder=()=>db.tx(async tx=>{
 const at=(await tx.first('SELECT activity_type_id FROM portal_services WHERE id=?',service))!.activity_type_id;
 const {pid}=await createDraftFrom(tx,actor,at,{org_id:sA.user.org_id,location_id:loc,description:'OS comum'});
 await tx.run('UPDATE plans SET planned_start=?,planned_end=? WHERE id=?','2030-03-01T12:00:00.000Z','2030-03-01T14:00:00.000Z',pid);
 await tx.run('UPDATE plan_steps SET planned_start=?,planned_end=? WHERE plan_id=? AND included=1','2030-03-01T12:00:00.000Z','2030-03-01T14:00:00.000Z',pid);
 return (await launchDraft(tx,actor,pid,'plain:'+crypto.randomUUID())).workOrderId;
});

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;
 actor=await addMember(db,'manager');loc=await addLocation(db);
 com=await addMember(db,'operator');
 await db.run('UPDATE members SET capabilities=? WHERE id=?',['comercial'],com.id);
 const flow=(await flowsMutate('flows/save',{code:'ATR',name:'Atracação',steps:[
  {key:'atra-0001',name:'Atracação'},
  {key:'desa-0001',name:'Desatracação',dependsOn:['atra-0001']},
 ]},actor) as {id:string}).id;
 service=(await saveService(db,actor,{name:'Atracação',...servicePrices(150000),activityTypeId:flow,active:true})).id;
 sA=await session((await addPortalClient(db)).orgId);
 sB=await session((await addPortalClient(db)).orgId);
});
after(()=>{setPortalMailer(null);return ctx.drop();});

test('envio calcula horas × valor/hora',async()=>{
 await reset();await berth();
 // 22h de 15/01 às 02h de 16/01 em São Paulo.
 const r=await submit(sA,'2030-01-16T01:00:00Z','2030-01-16T05:00:00Z');
 const b=await row(r.id);
 assert.equal(b.hours,4);assert.equal(b.hourly_cents,150000);assert.equal(Number(b.computed_cents),600000);
 assert.equal(b.status,'em_validacao');assert.equal(b.os_number,r.osNumber);assert.equal(b.org_id,sA.user.org_id);assert.equal(b.user_id,sA.user.id);
 assert.ok(!await db.first('SELECT 1 FROM work_orders WHERE number=?',r.osNumber));
});

test('pedido sobreposto é aceito; envio recusa passado, além de 90 dias, fim antes do início e minutos quebrados',async()=>{
 await reset();const a=await berth();
 await addBlock(db,actor,{berthId:a,startsAt:'2030-01-17T13:00:00Z',endsAt:'2030-01-17T14:00:00Z',reason:'Manutenção'});
 // Um bloqueio no meio do período já não recusa: o Comercial resolve o conflito depois.
 await submit(sA,'2030-01-17T12:00:00Z','2030-01-17T15:00:00Z');
 await rejects(submit(sA,'2030-01-10T11:00:00Z','2030-01-10T13:00:00Z'),400,WINDOW); // começa antes de agora
 await rejects(submitBooking(db,sA,{serviceId:service,onboard:ONBOARD,vessel:{name:'Barco X'},startsAt:'2030-01-10T12:00:00Z',endsAt:'2030-01-10T13:00:00Z'},NOW+30*60000),400,WINDOW); // hora em andamento
 await rejects(submit(sA,'2030-04-10T02:00:00Z','2030-04-10T04:00:00Z'),400,WINDOW); // passa do horizonte
 await submit(sA,'2030-04-10T02:00:00Z','2030-04-10T03:00:00Z'); // última hora do horizonte
 await rejects(submit(sA,'2030-01-17T15:00:00Z','2030-01-17T12:00:00Z'),400,/Período inválido\./);
 await rejects(submit(sA,'2030-01-17T12:30:00Z','2030-01-17T15:00:00Z'),400,/Período inválido\./);
 const inactive=(await saveService(db,actor,{name:'Serviço parado',...servicePrices(100),activityTypeId:await addActivityType(db),active:false})).id;
 await rejects(submit(sA,'2030-01-18T12:00:00Z','2030-01-18T13:00:00Z',{serviceId:inactive}),400,/Serviço/);
 const other=await submit(sB,'2030-01-18T12:00:00Z','2030-01-18T13:00:00Z');
 const vesselB=(await row(other.id)).vessel_id;
 await rejects(submit(sA,'2030-01-18T12:00:00Z','2030-01-18T13:00:00Z',{vessel:undefined,vesselId:vesselB}),404,/Não encontrado/);
});

test('envio com embarcação nova grava a embarcação do cliente da sessão',async()=>{
 await reset();await berth();
 const r=await submitBooking(db,sA,{serviceId:service,onboard:ONBOARD,vessel:{name:'Netuno',imo:'1234567',flag:'Brasil'},startsAt:'2030-01-19T12:00:00Z',endsAt:'2030-01-19T14:00:00Z',notes:'Chegada cedo'},NOW);
 const b=await row(r.id),v=await db.first('SELECT * FROM vessels WHERE id=?',b.vessel_id);
 assert.equal(v!.org_id,sA.user.org_id);assert.equal(v!.name,'Netuno');assert.equal(v!.imo,'1234567');
 assert.equal(b.notes,'Chegada cedo');
 // Embarcação já cadastrada do próprio cliente.
 const again=await submitBooking(db,sA,{serviceId:service,onboard:ONBOARD,vesselId:v!.id,startsAt:'2030-01-19T14:00:00Z',endsAt:'2030-01-19T15:00:00Z'},NOW);
 assert.equal((await row(again.id)).vessel_id,v!.id);
});

test('listMyBookings não expõe preço antes da proposta',async()=>{
 await reset();await berth();
 const s=await session((await addPortalClient(db)).orgId);
 const r=await submit(s,'2030-01-20T12:00:00Z','2030-01-20T14:00:00Z');
 const mine=await listMyBookings(db,s);
 assert.equal(mine.length,1);
 let item=mine[0];
 assert.equal(item.id,r.id);assert.equal(item.os_number,r.osNumber);assert.equal(item.status,'em_validacao');
 for(const k of ['computed_cents','hourly_cents','internal_note'])assert.ok(!(k in item),k);
 assert.equal(item.proposed_cents??null,null);assert.equal(item.proposal_text??'','');
 await proposeBooking(db,com,{id:r.id,proposedCents:250000,proposalText:'Inclui rebocador.',internalNote:'Desconto de cliente antigo',version:(await row(r.id)).version,lines:await asIsLines(db,r.id)},NOW);
 [item]=await listMyBookings(db,s);
 assert.equal(item.status,'proposta_enviada');assert.equal(Number(item.proposed_cents),250000);assert.equal(item.proposal_text,'Inclui rebocador.');
 for(const k of ['computed_cents','hourly_cents','internal_note'])assert.ok(!(k in item),k);
 assert.ok(!(await listMyBookings(db,sB)).some(x=>x.id===r.id));
});

test('revisar proposta troca a versão e o aceite da versão antiga dá 409',async()=>{
 await reset();await berth();
 const {id}=await submit(sA,'2030-01-21T12:00:00Z','2030-01-21T14:00:00Z');
 await propose(id,300000);
 assert.equal((await row(id)).proposal_version,1);
 await propose(id,280000);
 const b=await row(id);
 assert.equal(b.proposal_version,2);assert.equal(Number(b.proposed_cents),280000);assert.equal(b.status,'proposta_enviada');
 await rejects(answerProposal(db,sA,{id,accept:true,proposalVersion:1}),409,CHANGED);
 await answerProposal(db,sA,{id,accept:true,proposalVersion:2});
 assert.equal((await row(id)).status,'aceita');
 // Depois do aceite o Comercial ainda pode revisar (o pedido volta a esperar o cliente); o aceite da versão 2 deixa de valer.
 await propose(id,270000);
 assert.equal((await row(id)).status,'proposta_enviada');
 await rejects(answerProposal(db,sA,{id,accept:true,proposalVersion:2}),409,CHANGED);
 // Pedido encerrado não recebe proposta.
 const closed=await submit(sA,'2030-01-21T14:00:00Z','2030-01-21T15:00:00Z');
 await refuseBooking(db,com,{id:closed.id,reason:'Sem vaga',version:(await row(closed.id)).version});
 await rejects(propose(closed.id,1),409,/./);
});

test('aceite duplo dá 409 na segunda vez',async()=>{
 await reset();await berth();
 const {id}=await submit(sA,'2030-01-22T12:00:00Z','2030-01-22T14:00:00Z');
 await rejects(answerProposal(db,sA,{id,accept:true,proposalVersion:0}),409,CHANGED); // ainda sem proposta
 await propose(id);
 await answerProposal(db,sA,{id,accept:true,proposalVersion:1});
 await rejects(answerProposal(db,sA,{id,accept:true,proposalVersion:1}),409,CHANGED);
 // Recusa do cliente em outro pedido.
 const other=await submit(sA,'2030-01-22T14:00:00Z','2030-01-22T15:00:00Z');
 await propose(other.id);
 await answerProposal(db,sA,{id:other.id,accept:false,proposalVersion:1,reason:'Caro'});
 const b=await row(other.id);
 assert.equal(b.status,'recusada_cliente');assert.equal(b.client_reason,'Caro');
});

test('cliente B não aceita pedido do cliente A (404)',async()=>{
 await reset();await berth();
 const {id}=await submit(sA,'2030-01-23T12:00:00Z','2030-01-23T14:00:00Z');
 await propose(id);
 await rejects(answerProposal(db,sB,{id,accept:true,proposalVersion:1}),404,/Não encontrado/);
 await rejects(answerProposal(db,sB,{id,accept:false,proposalVersion:1}),404,/Não encontrado/);
 assert.equal((await row(id)).status,'proposta_enviada');
});

test('recusa do Comercial exige motivo e só vale em validação',async()=>{
 await reset();await berth();
 const {id}=await submit(sA,'2030-01-24T12:00:00Z','2030-01-24T14:00:00Z');
 await rejects(refuseBooking(db,com,{id,reason:'',version:0}),400,/Motivo/);
 await refuseBooking(db,com,{id,reason:'Sem calado',version:0});
 const b=await row(id);
 assert.equal(b.status,'recusada');assert.equal(b.refuse_reason,'Sem calado');assert.equal(b.closed_by,com.id);
 await rejects(refuseBooking(db,com,{id,reason:'De novo',version:b.version}),409,/./);
});

test('confirmação lança a OS com o número reservado, o local do berço e o período por hora',async()=>{
 await reset();
 const loc2=await addLocation(db),a=await berth(true,loc2),off=await berth(false);
 const startsAt='2030-01-25T13:00:00.000Z',endsAt='2030-01-25T20:00:00.000Z'; // 10h às 17h SP
 const {id,osNumber}=await accepted(sA,startsAt,endsAt);
 const before=(await bookingCounts(db)).pending;
 await rejects(confirm(id,off),409,/Berço inativo\./);
 const r=await confirm(id,a);
 assert.equal(r.number,osNumber);
 const w=await db.first('SELECT * FROM work_orders WHERE id=?',r.workOrderId);
 assert.equal(w!.number,osNumber);assert.equal(w!.status,'programada');
 assert.equal(w!.planned_start,startsAt);assert.equal(w!.planned_end,endsAt);
 assert.equal(w!.location_id,loc2);assert.equal(w!.org_id,sA.user.org_id);assert.equal(w!.launched_by,com.id);
 const steps=await db.all('SELECT o.step_key,p.planned_start,p.planned_end FROM os_steps o JOIN plan_steps p ON p.id=o.plan_step_id WHERE o.work_order_id=? ORDER BY p.position',r.workOrderId);
 assert.deepEqual(steps.map(s=>s.step_key),['atra-0001','desa-0001']);
 assert.ok(steps.every(s=>s.planned_start===startsAt&&s.planned_end===endsAt));
 const plan=await db.first('SELECT * FROM plans WHERE work_order_id=?',r.workOrderId);
 assert.equal(plan!.status,'launched');assert.equal(plan!.planned_start,startsAt);assert.equal(plan!.launch_key,'booking:'+id);
 const b=await row(id);
 assert.equal(b.status,'confirmada');assert.equal(b.berth_id,a);assert.equal(b.work_order_id,r.workOrderId);assert.equal(b.confirmed_by,com.id);
 const occ=await db.first('SELECT * FROM berth_occupancy WHERE booking_id=?',id);
 assert.equal(occ!.berth_id,a);assert.equal(new Date(occ!.starts_at).toISOString(),startsAt);
 assert.equal((await bookingCounts(db)).pending,before-1);
 const detail=await bookingDetail(db,id);
 assert.equal(detail.berth_id,a);assert.equal(detail.work_order_number,osNumber);assert.equal(Number(detail.computed_cents),7*150000);
 assert.ok((await listBookings(db,{status:'confirmada'})).some(x=>x.id===id));
 assert.ok(!(await listBookings(db,{status:'aceita'})).some(x=>x.id===id));
 await rejects(confirm(id,a),409,/./); // já confirmado
});

test('duas confirmações no mesmo berço e período: só uma passa',async()=>{
 await reset();const a=await berth();await berth();
 const x=await accepted(sA,'2030-01-26T12:00:00Z','2030-01-26T16:00:00Z');
 const y=await accepted(sB,'2030-01-26T14:00:00Z','2030-01-26T18:00:00Z');
 const vx=(await row(x.id)).version,vy=(await row(y.id)).version;
 const results=await Promise.allSettled([confirmBooking(db,com,{id:x.id,berthId:a,version:vx}),confirmBooking(db,com,{id:y.id,berthId:a,version:vy})]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 const failed=results.find(r=>r.status==='rejected') as PromiseRejectedResult;
 assert.equal(failed.reason.status,409);assert.match(failed.reason.message,/Berço ocupado no período\./);
 assert.equal((await db.first<{n:number}>('SELECT count(*)::int n FROM berth_occupancy WHERE berth_id=?',a))!.n,1);
 const loser=results[0].status==='rejected'?x:y;
 assert.equal((await row(loser.id)).status,'aceita');
 assert.ok(!await db.first('SELECT 1 FROM work_orders WHERE number=?',loser.osNumber));
});

test("confirmação sem berço livre dá 'Nenhum berço livre no período.'",async()=>{
 await reset();const a=await berth();
 const {id}=await accepted(sA,'2030-01-27T12:00:00Z','2030-01-27T16:00:00Z');
 await addBlock(db,actor,{berthId:a,startsAt:'2030-01-27T15:00:00Z',endsAt:'2030-01-27T17:00:00Z',reason:'Dragagem'});
 await rejects(confirm(id,a),409,/Nenhum berço livre no período\./);
 assert.equal((await row(id)).status,'aceita');
});

test('berço desativado durante a confirmação: a confirmação espera e responde Berço inativo',async()=>{
 await reset();const a=await berth();await berth();
 const {id}=await accepted(sA,'2030-01-31T12:00:00Z','2030-01-31T16:00:00Z');
 const version=(await row(id)).version;
 // Tx A: desativa o berço e segura o bloqueio da linha sem confirmar.
 const held=await holdTx(db,tx=>tx.run('UPDATE berths SET active=0,version=version+1 WHERE id=?',a));
 const pending=confirmBooking(db,com,{id,berthId:a,version}).then(()=>null,(e:{status?:number;message:string})=>e);
 await waitForLockWait(db); // a confirmação está parada no bloqueio do berço
 held.release();await held.done;
 const err=await pending;
 assert.ok(err,'a confirmação deveria ter sido recusada');
 assert.equal(err.status,409);assert.match(err.message,/Berço inativo\./);
 assert.equal((await row(id)).status,'aceita');
 assert.ok(!await db.first('SELECT 1 FROM berth_occupancy WHERE booking_id=?',id));
});

test('confirmação de pedido cujo horário já começou dá 409 e não grava nada',async()=>{
 await reset();const a=await berth();
 const PAST=/O horário do pedido já passou\./;
 // Semeado direto: o envio recusa período passado.
 const old=await seedBooking(db,{startsAt:'2026-01-05T12:00:00Z',endsAt:'2026-01-05T14:00:00Z',status:'aceita',orgId:sA.user.org_id,userId:sA.user.id});
 await rejects(confirmBooking(db,com,{id:old.id,berthId:a,version:0}),409,PAST);
 // Com o relógio do teste: início igual a agora já conta como começado; uma hora antes ainda confirma.
 const {id,osNumber}=await accepted(sA,'2030-02-02T12:00:00Z','2030-02-02T14:00:00Z');
 const version=(await row(id)).version;
 await rejects(confirmBooking(db,com,{id,berthId:a,version},Date.parse('2030-02-02T12:00:00Z')),409,PAST);
 await rejects(confirmBooking(db,com,{id,berthId:a,version},Date.parse('2030-02-02T13:30:00Z')),409,PAST);
 for(const b of [old.id,id]){
  const r=await row(b);
  assert.equal(r.status,'aceita');assert.equal(r.work_order_id,null);assert.equal(r.berth_id,null);
  assert.ok(!await db.first('SELECT 1 FROM berth_occupancy WHERE booking_id=?',b));
 }
 assert.ok(!await db.first('SELECT 1 FROM work_orders WHERE number IN (?,?)',old.osNumber,osNumber));
 await confirmBooking(db,com,{id,berthId:a,version},Date.parse('2030-02-02T11:00:00Z'));
 assert.equal((await row(id)).status,'confirmada');
});

test('cancelar confirmado com OS programada cancela a OS e libera o berço; com OS em andamento dá 409',async()=>{
 await reset();const a=await berth();
 const x=await accepted(sA,'2030-01-28T12:00:00Z','2030-01-28T16:00:00Z');
 const {workOrderId}=await confirm(x.id,a);
 await rejects(cancelBooking(db,com,{id:x.id,reason:'',version:(await row(x.id)).version}),400,/Motivo/);
 const v0=(await row(x.id)).version;
 await cancelBooking(db,com,{id:x.id,reason:'Navio atrasou',version:v0});
 // Uma transição só: a versão sobe 1, o motivo é o do Comercial e a OS tem uma única auditoria de cancelamento.
 assert.equal((await row(x.id)).version,v0+1);
 assert.equal((await db.first<{n:number}>("SELECT count(*)::int n FROM audits WHERE action='Planejamento: OS cancelada' AND entity_id=?",workOrderId))!.n,1);
 const w=await db.first('SELECT * FROM work_orders WHERE id=?',workOrderId);
 assert.equal(w!.status,'cancelada');assert.equal(w!.cancel_reason,'Navio atrasou');
 assert.ok((await db.all('SELECT status FROM os_steps WHERE work_order_id=?',workOrderId)).every(s=>s.status==='cancelada'));
 assert.ok(!await db.first('SELECT 1 FROM berth_occupancy WHERE booking_id=?',x.id));
 const b=await row(x.id);
 assert.equal(b.status,'cancelada');assert.equal(b.cancel_reason,'Navio atrasou');assert.equal(b.closed_by,com.id);
 // Cancelado pelo Comercial: o cliente continua vendo o motivo do próprio Comercial.
 assert.equal((await listMyBookings(db,sA)).find(r=>r.id===x.id)!.cancel_reason,'Navio atrasou');
 assert.match(bookingMail('cancelado',await mailData(db,x.id)).body,/Motivo: Navio atrasou/);
 // O berço voltou a ficar livre.
 const y=await accepted(sA,'2030-01-28T12:00:00Z','2030-01-28T16:00:00Z');
 const second=await confirm(y.id,a);
 await db.run("UPDATE work_orders SET status='em_andamento' WHERE id=?",second.workOrderId);
 await rejects(cancelBooking(db,com,{id:y.id,reason:'Desistiu',version:(await row(y.id)).version}),409,/A OS já começou\. Trate o cancelamento pela Operação\./);
 assert.equal((await row(y.id)).status,'confirmada');
 assert.ok(await db.first('SELECT 1 FROM berth_occupancy WHERE booking_id=?',y.id));
 // Proposta enviada e aceita: só muda a situação.
 const z=await submit(sA,'2030-01-29T12:00:00Z','2030-01-29T13:00:00Z');
 await propose(z.id);
 await cancelBooking(db,com,{id:z.id,reason:'Cliente desistiu',version:(await row(z.id)).version});
 assert.equal((await row(z.id)).status,'cancelada');
 const v=await submit(sA,'2030-01-29T13:00:00Z','2030-01-29T14:00:00Z');
 await rejects(cancelBooking(db,com,{id:v.id,reason:'Não',version:0}),409,/./); // em validação: recusar, não cancelar
});

test('OS do pedido cancelada fora do pedido (cancelOrder) cancela o pedido e libera o berço',async()=>{
 await reset();const a=await berth();
 const startsAt='2030-02-03T12:00:00.000Z',endsAt='2030-02-03T16:00:00.000Z'; // 09h às 13h SP
 const x=await accepted(sA,startsAt,endsAt);
 const {workOrderId}=await confirm(x.id,a);
 const hours=async()=>(await availability('2030-02-03',1,NOW)).days[0].free.slice(9,13);
 assert.deepEqual(await hours(),[true,true,true,true]); // a agenda do portal não mostra ocupação
 assert.ok(!(await freeBerths(db,startsAt,endsAt)).some(f=>f.id===a)); // a ocupação existe: o berço não está livre
 const planner=await addMember(db,'planner');
 const v0=(await row(x.id)).version;
 await cancelOrder({workOrderId,reason:'Cais interditado'},planner);
 assert.equal((await db.first('SELECT status FROM work_orders WHERE id=?',workOrderId))!.status,'cancelada');
 const b=await row(x.id);
 assert.equal(b.status,'cancelada');assert.equal(b.version,v0+1);
 // O cliente vê só o texto neutro; o motivo do planejador fica na nota interna (só o Comercial vê).
 assert.equal(b.cancel_reason,NEUTRAL);
 assert.match(b.internal_note,/OS cancelada no Planejamento\/Operação: Cais interditado/);
 assert.match((await bookingDetail(db,x.id)).internal_note,/OS cancelada no Planejamento\/Operação: Cais interditado/);
 const mine=(await listMyBookings(db,sA)).find(r=>r.id===x.id)!;
 assert.equal(mine.cancel_reason,NEUTRAL);assert.ok(!JSON.stringify(mine).includes('Cais interditado'));
 const mail=bookingMail('cancelado',await mailData(db,x.id));
 assert.match(mail.body,/Agendamento cancelado pela base\. O Comercial vai entrar em contato\./);assert.ok(!mail.body.includes('Cais interditado'));
 assert.equal(b.closed_by,planner.id);assert.equal(b.closed_by_name,planner.name);assert.ok(b.closed_at);
 assert.ok(!await db.first('SELECT 1 FROM berth_occupancy WHERE booking_id=?',x.id));
 assert.deepEqual(await hours(),[true,true,true,true]);
 assert.ok((await freeBerths(db,startsAt,endsAt)).some(f=>f.id===a));
 assert.equal((await listMyBookings(db,sA)).find(r=>r.id===x.id)!.status_label,'Cancelado');
 // Cancelar de novo: OS já cancelada, nada muda no pedido.
 const again=await cancelOrder({workOrderId,reason:'De novo'},planner) as {repeated?:boolean};
 assert.equal(again.repeated,true);assert.equal((await row(x.id)).version,v0+1);
 // O Comercial também não cancela de novo.
 await rejects(cancelBooking(db,com,{id:x.id,reason:'X',version:v0+1}),409,/./);
});

test('cancelamento da OS pela rota do Planejamento avisa o cliente do pedido por e-mail',async()=>{
 await reset();const a=await berth();
 const sent:{to:string;subject:string;body:string;key:string}[]=[];
 setPortalMailer({available:()=>true,send:async(to,subject,body,key)=>{sent.push({to,subject,body,key});}});
 try{
  const x=await accepted(sA,'2030-02-04T12:00:00Z','2030-02-04T16:00:00Z');
  const {workOrderId}=await confirm(x.id,a);
  const r=await cancelOrderAndNotify({workOrderId,reason:'Maré'},actor) as Row;
  assert.equal(r.ok,true);assert.equal(r.bookingId,undefined);
  assert.equal(sent.length,1);
  assert.equal(sent[0].to,sA.user.email);assert.match(sent[0].subject,/Pedido cancelado/);assert.equal(sent[0].key,`booking:${x.id}:cancelado`);
  assert.match(sent[0].body,/Agendamento cancelado pela base\. O Comercial vai entrar em contato\./);assert.ok(!sent[0].body.includes('Maré'));
  // OS sem pedido: nenhum e-mail.
  const plain=await plainOrder();
  const r2=await cancelOrderAndNotify({workOrderId:plain,reason:'Sem pedido'},actor) as Row;
  assert.equal(r2.ok,true);assert.equal(sent.length,1);
  assert.equal((await db.first('SELECT status FROM work_orders WHERE id=?',plain))!.status,'cancelada');
 }finally{setPortalMailer(null);}
});

test('proposta envia e-mail quando o e-mail está disponível',async()=>{
 await reset();await berth();
 const sent:{to:string;subject:string;body:string;key:string}[]=[];
 let available=true;
 setPortalMailer({available:()=>available,send:async(to,subject,body,key)=>{sent.push({to,subject,body,key});}});
 const {id,osNumber}=await submit(sA,'2030-01-30T12:00:00Z','2030-01-30T16:00:00Z');
 const r=await propose(id,600000);
 await sendBookingMail('proposta',r.mail);
 assert.equal(sent.length,1);
 assert.equal(sent[0].to,sA.user.email);
 assert.match(sent[0].subject,/Proposta recebida/);
 assert.match(sent[0].body,new RegExp(String(osNumber)));
 assert.match(sent[0].body,/6\.000,00/);
 assert.match(sent[0].body,/Impostos conforme a legislação, destacados na nota fiscal/);
 const m=bookingMail('confirmado',r.mail);
 assert.match(m.subject,/Agendamento confirmado/);
 available=false;
 await sendBookingMail('proposta',r.mail);
 assert.equal(sent.length,1);
});

test('Comercial sem planejamento só grava as auditorias do pedido (OS lançada e cancelada), nenhuma outra de Planejamento',async()=>{
 const denied=(action:string)=>assert.rejects(db.tx(tx=>audit(tx,com,action,crypto.randomUUID(),{})),(e:{message:string})=>{assert.match(e.message,/Auditoria sem autorização/);return true;});
 for(const action of ['Planejamento: rascunho criado','Planejamento: reservas do rascunho liberadas','Planejamento: tipo de atividade trocado','Fluxo: publicado','Operação: etapa iniciada'])await denied(action);
 // Sem o acesso comercial, nem as duas do pedido.
 const op=await addMember(db,'operator');
 await db.run('UPDATE members SET capabilities=? WHERE id=?',[],op.id);
 await assert.rejects(db.tx(tx=>audit(tx,op,'Planejamento: OS lançada',crypto.randomUUID(),{})),/Auditoria sem autorização/);
 // Com o acesso comercial, só para OS de pedido do portal: OS comum (sem pedido) é recusada.
 const plain=await plainOrder();
 for(const action of ['Planejamento: OS lançada','Planejamento: OS cancelada'])
  await assert.rejects(db.tx(tx=>audit(tx,com,action,plain,{})),/Auditoria sem autorização/,action);
});

const withClass=async(klass:'spot'|'recorrente'|'fixo')=>{
 const s=await session((await addPortalClient(db)).orgId);
 if(klass!=='spot')await setClientClass(db,com,{orgId:s.user.org_id,clientClass:klass});
 return s;
};

test('pedido: congela o preço da classe e a classe do envio',async()=>{
 await reset();await berth();
 const s=await withClass('recorrente');
 const {id}=await submit(s,'2030-02-05T12:00:00Z','2030-02-05T15:00:00Z');
 const rec=servicePrices(150000).recorrenteCents,fixo=servicePrices(150000).fixoCents;
 let b=await row(id);
 assert.equal(b.hourly_cents,rec);assert.equal(Number(b.computed_cents),3*rec);assert.equal(b.client_class,'recorrente');
 await setClientClass(db,com,{orgId:s.user.org_id,clientClass:'fixo'});
 b=await row(id);
 assert.equal(b.hourly_cents,rec);assert.equal(Number(b.computed_cents),3*rec);assert.equal(b.client_class,'recorrente');
 for(const d of [await bookingDetail(db,id),(await listBookings(db)).find(x=>x.id===id)!]){
  assert.equal(d.current_hourly_cents,fixo);assert.equal(d.org_class,'fixo');assert.equal(d.client_class,'recorrente');assert.equal(d.hourly_cents,rec);
 }
 // Preço especial vale no envio seguinte e no preço de hoje.
 await saveClientPrice(db,com,{orgId:s.user.org_id,kind:'servico',itemId:service,hourlyCents:111000});
 assert.equal((await bookingDetail(db,id)).current_hourly_cents,111000);
 const again=await submit(s,'2030-02-06T12:00:00Z','2030-02-06T14:00:00Z');
 b=await row(again.id);
 assert.equal(b.hourly_cents,111000);assert.equal(Number(b.computed_cents),222000);assert.equal(b.client_class,'fixo');
});

test('pedidos: ordem Fixo > Recorrente > Spot nos que esperam o Comercial',async()=>{
 await reset();await berth();await berth();
 const sSpot=await withClass('spot'),sFixo=await withClass('fixo'),sRec=await withClass('recorrente');
 const a=(await submit(sSpot,'2030-02-10T12:00:00Z','2030-02-10T13:00:00Z')).id;
 const b=(await submit(sFixo,'2030-02-11T12:00:00Z','2030-02-11T13:00:00Z')).id;
 const c=(await submit(sRec,'2030-02-12T12:00:00Z','2030-02-12T13:00:00Z')).id;
 // Mais novo e já confirmado: vem depois dos que esperam.
 const sDone=await withClass('fixo');
 const d=(await accepted(sDone,'2030-02-13T12:00:00Z','2030-02-13T13:00:00Z')).id;
 const berthId=(await db.first<{id:string}>('SELECT id FROM berths WHERE active=1 LIMIT 1'))!.id;
 await confirm(d,berthId);
 const mine=[a,b,c,d];
 const order=(rows:Row[])=>rows.map(r=>r.id as string).filter(i=>mine.includes(i));
 assert.deepEqual(order(await listBookings(db)),[b,c,a,d]);
 assert.deepEqual(order(await listBookings(db,{status:'em_validacao'})),[b,c,a]);
 // Mesma classe: quem pediu primeiro passa na frente; classe atual (não a do envio) decide.
 const e=(await submit(sSpot,'2030-02-14T12:00:00Z','2030-02-14T13:00:00Z')).id;
 assert.deepEqual(order(await listBookings(db,{status:'em_validacao'})),[b,c,a]);
 await setClientClass(db,com,{orgId:sSpot.user.org_id,clientClass:'fixo'});
 const all=(await listBookings(db,{status:'em_validacao'})).map(r=>r.id as string).filter(i=>[a,b,c,e].includes(i));
 assert.deepEqual(all,[a,b,e,c]);
});
