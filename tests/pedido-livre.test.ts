import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,addLocation,addPortalClient,addPortalUser,addActivityType,seedBooking,servicePrices,priceType,asIsLines,ONBOARD} from './helpers';
import {submitBooking,listMyBookings,proposeBooking} from '../lib/bookings';
import {saveBerth,addBlock} from '../lib/berths';
import {saveService,documentsVersion} from '../lib/portal-services';
import {setClientClass,saveClientPrice} from '../lib/commercial-prices';
import type {ServiceDocument} from '../lib/booking-lines';
import type {Database,Row} from '../lib/db';
import type {Member} from '../lib/permissions';
import type {PortalSession} from '../lib/portal-auth';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database,actor:Member,com:Member,seq=0;
let service:string,plain:string,sRec:PortalSession,sSpot:PortalSession;
let tA:string,tB:string,tNoPrice:string,tInactive:string;
const NOW=Date.parse('2030-01-10T12:00:00Z');
const START='2030-01-16T12:00:00Z',END='2030-01-16T16:00:00Z'; // 4 h
const DOCS:ServiceDocument[]=[{name:'Seguro do casco',description:'Apólice vigente'},{name:'Certificado de arqueação',description:''}];
const rejects=(p:Promise<unknown>,status:number,pattern:RegExp)=>assert.rejects(p,(e:{status?:number;message:string})=>{assert.equal(e.status,status,e.message);assert.match(e.message,pattern);return true;});

async function session(orgId:string):Promise<PortalSession>{
 const u=await addPortalUser(db,orgId);
 return {user:{id:u.id,org_id:orgId,name:'Pessoa',email:u.email},sessionId:crypto.randomUUID()};
}
const ack=async(serviceId=service)=>({documentsAck:true,documentsVersion:documentsVersion((await db.first<{documents:ServiceDocument[]}>('SELECT documents FROM portal_services WHERE id=?',serviceId))!.documents)});
/** Envio válido por padrão (serviço com documentos, ciente da lista atual e responsável). */
const submit=async(s:PortalSession,extra:Row={},at:[string,string]=[START,END])=>submitBooking(db,s,{serviceId:service,vessel:{name:'Barco '+(++seq)},startsAt:at[0],endsAt:at[1],onboard:ONBOARD,...await ack(),...extra},NOW);
const row=(id:string)=>db.first('SELECT * FROM berth_bookings WHERE id=?',id) as Promise<Row>;
const lines=(id:string)=>db.all('SELECT * FROM berth_booking_lines WHERE booking_id=? ORDER BY position',id);
/** Próximo número de OS, sem gastar um. */
const sequence=async()=>{const r=await db.first<{last_value:string;is_called:boolean}>('SELECT last_value,is_called FROM work_order_number_seq');return Number(r!.last_value)+(r!.is_called?1:0);};

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;
 actor=await addMember(db,'manager');com=await addMember(db,'operator');
 await db.run('UPDATE members SET capabilities=? WHERE id=?',['comercial'],com.id);
 const at=await addActivityType(db);
 service=(await saveService(db,actor,{name:'Içamento',...servicePrices(150000),activityTypeId:at,active:true,documents:DOCS})).id;
 plain=(await saveService(db,actor,{name:'Apoio simples',...servicePrices(100000),activityTypeId:at,active:true})).id;
 await saveBerth(db,actor,{name:'Berço Único',locationId:await addLocation(db),active:true});
 const org=(await addPortalClient(db)).orgId;
 await setClientClass(db,actor,{orgId:org,clientClass:'recorrente'});
 sRec=await session(org);
 sSpot=await session((await addPortalClient(db)).orgId);
 const t=new Date().toISOString();
 for(const [id,name] of [['tA','Guindaste'],['tB','Empilhadeira'],['tN','Sem preço'],['tI','Inativo']])
  await db.run('INSERT INTO equipment_types(id,name,created_at,updated_at) VALUES(?,?,?,?)',id,name,t,t);
 [tA,tB,tNoPrice,tInactive]=['tA','tB','tN','tI'];
 await priceType(db,tA,100000);
 await priceType(db,tB,200000);
 await priceType(db,tInactive,100000);
 await db.run('UPDATE equipment_types SET active=0 WHERE id=?',tInactive);
 await saveClientPrice(db,actor,{orgId:org,kind:'equipamento',itemId:tB,hourlyCents:50000});
});
after(()=>ctx.drop());

test('pedido sobreposto a outro pedido, a um confirmado e a um bloqueio é aceito',async()=>{
 const berthId=(await db.first<{id:string}>('SELECT id FROM berths WHERE active=1'))!.id;
 // Confirmado nas duas primeiras horas e bloqueio nas duas últimas: o único berço ativo está ocupado o período todo.
 const k=await seedBooking(db,{startsAt:START,endsAt:'2030-01-16T14:00:00Z',status:'confirmada',berthId});
 await db.run('INSERT INTO berth_occupancy(id,berth_id,starts_at,ends_at,booking_id) VALUES(?,?,?,?,?)',crypto.randomUUID(),berthId,START,'2030-01-16T14:00:00Z',k.id);
 await addBlock(db,actor,{berthId,startsAt:'2030-01-16T14:00:00Z',endsAt:END,reason:'Manutenção'});
 const first=await submit(sSpot);
 const second=await submit(sRec);
 const same=await submit(sSpot);
 assert.equal((await row(first.id)).status,'em_validacao');
 assert.equal((await row(second.id)).status,'em_validacao');
 assert.equal((await row(same.id)).status,'em_validacao');
 // O pedido não ocupa berço: continua só com a ocupação do confirmado e a do bloqueio.
 assert.equal((await db.first<{n:number}>('SELECT count(*)::int n FROM berth_occupancy WHERE booking_id IN (?,?,?)',first.id,second.id,same.id))!.n,0);
});

test('linhas: serviço e equipamentos com o preço da classe e o especial, total = soma',async()=>{
 const r=await submit(sRec,{equipment:[{typeId:tA,quantity:2,hours:3},{typeId:tB,quantity:1,hours:4}]});
 const b=await row(r.id),ls=await lines(r.id);
 assert.equal(ls.length,3);
 const [sv,a,bb]=ls;
 // Serviço: quantidade 1 × 4 h × Recorrente (150000 × 0,9 na dezena de reais = 135000).
 assert.deepEqual([sv.position,sv.kind,sv.origin,sv.quantity,sv.hours,sv.hourly_cents,sv.price_source,Number(sv.computed_cents)],[0,'servico','cliente',1,4,135000,'classe',540000]);
 // Tipo A: preço da classe (100000 × 0,9 = 90000).
 assert.deepEqual([a.position,a.kind,a.equipment_type_id,a.quantity,a.hours,a.hourly_cents,a.price_source,Number(a.computed_cents)],[1,'equipamento',tA,2,3,90000,'classe',540000]);
 // Tipo B: o preço especial do cliente vale no lugar do da classe.
 assert.deepEqual([bb.position,bb.equipment_type_id,bb.quantity,bb.hours,bb.hourly_cents,bb.price_source,Number(bb.computed_cents)],[2,tB,1,4,50000,'especial',200000]);
 for(const l of ls)assert.deepEqual([l.in_proposal,l.proposed_quantity,l.proposed_hours,l.proposed_cents],[null,null,null,null]);
 assert.equal(Number(b.computed_cents),540000+540000+200000);
 assert.equal(b.hourly_cents,135000);assert.equal(b.hours,4);assert.equal(b.client_class,'recorrente');
 assert.equal(new Date(b.requested_starts_at).toISOString(),'2030-01-16T12:00:00.000Z');
 assert.equal(new Date(b.requested_ends_at).toISOString(),'2030-01-16T16:00:00.000Z');
 // Sem equipamentos (ausente ou lista vazia): só a linha do serviço, pelo preço Spot do outro cliente.
 const s=await submit(sSpot,{equipment:[]});
 const [only,...rest]=await lines(s.id);
 assert.equal(rest.length,0);assert.equal(only.hourly_cents,150000);assert.equal(Number((await row(s.id)).computed_cents),600000);
 const n=await submit(sSpot);
 assert.equal((await lines(n.id)).length,1);
});

test('equipamento inválido, inativo ou sem preço é recusado; quantidade, horas e tipo repetido também',async()=>{
 const before=await sequence();
 const bad=/Equipamento indisponível\. Escolha outro tipo\./;
 for(const typeId of ['nao-existe',tInactive,tNoPrice,'',null,7])await rejects(submit(sSpot,{equipment:[{typeId,quantity:1,hours:1}]}),400,bad);
 const qty=/Quantidade inválida: de 1 a 10\./;
 for(const quantity of [0,11,-1,1.5,'2',null,Number.NaN])await rejects(submit(sSpot,{equipment:[{typeId:tA,quantity,hours:1}]}),400,qty);
 const hrs=/Horas de uso inválidas: de 1 até as horas do período\./;
 for(const hours of [0,5,-1,1.5,'2',null,Number.NaN])await rejects(submit(sSpot,{equipment:[{typeId:tA,quantity:1,hours}]}),400,hrs); // período de 4 h
 await rejects(submit(sSpot,{equipment:[{typeId:tA,quantity:1,hours:1},{typeId:tA,quantity:2,hours:2}]}),400,/Cada tipo de equipamento entra uma vez só\. Ajuste a quantidade\./);
 await rejects(submit(sSpot,{equipment:'guindaste'}),400,/Equipamento indisponível/);
 await rejects(submit(sSpot,{equipment:['x']}),400,/Equipamento indisponível/);
 // Limites aceitos: 10 unidades e as 4 h inteiras do período.
 const ok=await submit(sSpot,{equipment:[{typeId:tA,quantity:10,hours:4}]});
 assert.equal(Number((await lines(ok.id))[1].computed_cents),10*4*100000);
 // Tudo recusado acima não gastou número de OS: só o envio aceito avançou a sequência.
 assert.equal(await sequence(),before+1);
});

test('envio recusado não gasta número de OS',async()=>{
 const start=await sequence();
 await rejects(submit(sSpot,{equipment:[{typeId:tNoPrice,quantity:1,hours:1}]}),400,/Equipamento indisponível/);
 await rejects(submit(sSpot,{onboard:{name:'',phone:''}}),400,/Informe o nome e o telefone/);
 await rejects(submit(sSpot,{documentsAck:false}),400,/Marque que está ciente/);
 await rejects(submit(sSpot,{equipment:[{typeId:tA,quantity:10,hours:4}]},['2030-01-20T12:00:00Z','2030-01-20T15:00:00Z']),400,/Horas de uso inválidas/);
 assert.equal(await sequence(),start);
 const r=await submit(sSpot);
 assert.equal(r.osNumber,start);
});

test('valor muito alto recusa antes de gastar número de OS',async()=>{
 await db.run('UPDATE equipment_types SET hourly_cents=100000000,recorrente_cents=100000000,fixo_cents=100000000 WHERE id=?',tA);
 try{
  const start=await sequence();
  // 10 × 1000 h × R$ 1.000.000,00 passa de R$ 1.000.000.000,00 (limite da linha).
  await rejects(submit(sSpot,{equipment:[{typeId:tA,quantity:10,hours:1000}]},['2030-02-01T12:00:00Z','2030-04-01T12:00:00Z']),400,/Valor muito alto: confira quantidade e horas\./);
  assert.equal(await sequence(),start);
 }finally{await priceType(db,tA,100000);}
});

test('documentos: ciente obrigatório, lista gravada, lista trocada no meio dá 409, serviço sem lista dispensa',async()=>{
 const NEEDS=/Marque que está ciente da documentação necessária\./;
 for(const extra of [{documentsAck:undefined},{documentsAck:false},{documentsAck:'true'},{documentsAck:1}])await rejects(submit(sSpot,extra),400,NEEDS);
 // Marcou, mas sem a versão (ou com outra): a lista vista não é a atual.
 const CHANGED=/A documentação deste serviço mudou\. Confira e marque de novo\./;
 await rejects(submit(sSpot,{documentsVersion:undefined}),409,CHANGED);
 await rejects(submit(sSpot,{documentsVersion:'0000000000000000'}),409,CHANGED);
 const r=await submit(sSpot);
 const b=await row(r.id);
 assert.deepEqual(b.documents_ack,DOCS);
 assert.ok(b.documents_ack_at&&!Number.isNaN(Date.parse(b.documents_ack_at)));
 assert.ok(Math.abs(Date.parse(b.documents_ack_at)-Date.now())<60000);
 // Lista trocada no meio: o cliente marcou a lista antiga.
 const seen=await ack();
 const sv=(await db.first<{version:number}>('SELECT version FROM portal_services WHERE id=?',service))!;
 const svc=await db.first('SELECT * FROM portal_services WHERE id=?',service);
 await saveService(db,actor,{id:service,name:svc!.name,...servicePrices(150000),activityTypeId:svc!.activity_type_id,active:true,version:sv.version,documents:[...DOCS,{name:'Licença nova',description:''}]});
 const start=await sequence();
 await rejects(submit(sSpot,seen),409,CHANGED);
 assert.equal(await sequence(),start);
 const again=await submit(sSpot);
 assert.equal((await row(again.id)).documents_ack.length,3);
 // O pedido antigo guarda a lista que o cliente viu, não a nova.
 assert.deepEqual((await row(r.id)).documents_ack,DOCS);
 // Serviço sem lista: ciente dispensado e nada gravado.
 const p=await submitBooking(db,sSpot,{serviceId:plain,vessel:{name:'Barco Livre'},startsAt:START,endsAt:END,onboard:ONBOARD},NOW);
 const pb=await row(p.id);
 assert.equal(pb.documents_ack,null);assert.equal(pb.documents_ack_at,null);
});

test('responsável a bordo obrigatório; telefone com máscara aceito; poucos dígitos recusado',async()=>{
 const MISSING=/Informe o nome e o telefone do responsável a bordo\./,PHONE=/Telefone do responsável inválido\./;
 for(const onboard of [undefined,null,'João',[],{},{name:'João'},{phone:'21999990000'},{name:'  ',phone:'21999990000'},{name:'João',phone:' '},{name:7,phone:'21999990000'},{name:'João',phone:21999990000}])
  await rejects(submit(sSpot,{onboard}),400,MISSING);
 for(const phone of ['1234567','(21) 9999','abc','+55 (21) 99999-0000 ramal 12345678'])await rejects(submit(sSpot,{onboard:{name:'João',phone}}),400,PHONE);
 await rejects(submit(sSpot,{onboard:{name:'João',phone:'1'.repeat(21)}}),400,PHONE);
 await rejects(submit(sSpot,{onboard:{name:'x'.repeat(121),phone:'21999990000'}}),400,/./);
 // Com máscara: aceito e guardado aparado, como digitado. 8 e 20 dígitos valem.
 const masked=await submit(sSpot,{onboard:{name:'  Comandante Silva ',phone:'  +55 (21) 99999-0000 '}});
 const b=await row(masked.id);
 assert.equal(b.onboard_name,'Comandante Silva');assert.equal(b.onboard_phone,'+55 (21) 99999-0000');
 await submit(sSpot,{onboard:{name:'João',phone:'1234-5678'}});
 await submit(sSpot,{onboard:{name:'João',phone:'12345678901234567890'}});
});

test('listMyBookings: linhas com price_cents e estimate_cents, sem proposta antes da proposta',async()=>{
 const s=await session((await addPortalClient(db)).orgId);
 const r=await submit(s,{equipment:[{typeId:tA,quantity:2,hours:3}]});
 const [b]=await listMyBookings(db,s);
 assert.equal(b.id,r.id);
 assert.equal(b.onboard_name,ONBOARD.name);assert.equal(b.onboard_phone,ONBOARD.phone);
 assert.deepEqual(b.documents_ack,DOCS.length?(await row(r.id)).documents_ack:null);
 assert.ok(b.documents_ack_at);
 assert.equal(b.requested_starts_at,'2030-01-16T12:00:00.000Z');assert.equal(b.requested_ends_at,'2030-01-16T16:00:00.000Z');
 assert.equal(b.estimate_cents,600000+600000);
 assert.equal(b.proposed_starts_at??null,null);assert.equal(b.proposed_ends_at??null,null);
 const ls=b.lines as Row[];
 assert.equal(ls.length,2);
 assert.deepEqual(ls.map(l=>[l.kind,l.name,l.origin,l.quantity,l.hours,l.price_cents,l.estimate_cents,l.proposal]),[
  ['servico','Içamento','cliente',1,4,150000,600000,null],
  ['equipamento','Guindaste','cliente',2,3,100000,600000,null],
 ]);
 for(const l of ls)assert.ok(typeof l.id==='string');
 for(const k of ['computed_cents','hourly_cents','internal_note','client_class','price_source'])assert.ok(!(k in b),k);
 for(const l of ls)for(const k of ['computed_cents','hourly_cents','price_source','equipment_type_id','proposed_cents','in_proposal'])assert.ok(!(k in l),k);
 // Linha incluída pelo Comercial só aparece com proposta; a proposta da linha só depois do envio da proposta.
 await db.run("INSERT INTO berth_booking_lines(id,booking_id,position,kind,origin,equipment_type_id,quantity,hours,hourly_cents,computed_cents,in_proposal,proposed_quantity,proposed_hours,proposed_cents,created_at) VALUES(?,?,5,'equipamento','comercial',?,1,2,50000,100000,1,1,2,100000,?)",crypto.randomUUID(),r.id,tB,new Date().toISOString());
 assert.equal(((await listMyBookings(db,s))[0].lines as Row[]).length,2);
 await db.run("UPDATE berth_booking_lines SET in_proposal=1,proposed_quantity=1,proposed_hours=4,proposed_cents=600000 WHERE booking_id=? AND kind='servico'",r.id);
 await db.run("UPDATE berth_booking_lines SET in_proposal=0 WHERE booking_id=? AND equipment_type_id=? AND origin='cliente'",r.id,tA);
 const tAId=(await db.first<{id:string}>("SELECT id FROM berth_booking_lines WHERE booking_id=? AND equipment_type_id=?",r.id,tA))!.id;
 await db.run("UPDATE berth_bookings SET proposed_starts_at='2030-01-16T13:00:00Z',proposed_ends_at='2030-01-16T17:00:00Z' WHERE id=?",r.id);
 assert.equal((await listMyBookings(db,s))[0].proposed_starts_at??null,null); // período proposto sem proposta vigente não aparece
 const proposed=(await asIsLines(db,r.id)).map(l=>l.id===(tAId)?{...l,included:false}:l);
 await proposeBooking(db,com,{id:r.id,proposedCents:900000,proposalText:'Proposta.',version:(await row(r.id)).version,lines:proposed,period:{startsAt:'2030-01-16T13:00:00Z',endsAt:'2030-01-16T17:00:00Z'}},NOW);
 const [after]=await listMyBookings(db,s);
 assert.equal(after.proposed_starts_at,'2030-01-16T13:00:00.000Z');assert.equal(after.proposed_ends_at,'2030-01-16T17:00:00.000Z');
 assert.equal(after.estimate_cents,1200000); // o pedido original não muda
 const al=after.lines as Row[];
 assert.equal(al.length,3);
 assert.deepEqual(al.find(l=>l.kind==='servico')!.proposal,{included:true,quantity:1,hours:4,cents:600000});
 assert.deepEqual(al.find(l=>l.name==='Guindaste')!.proposal,{included:false,quantity:null,hours:null,cents:null});
 const added=al.find(l=>l.origin==='comercial')!;
 assert.equal(added.name,'Empilhadeira');assert.deepEqual(added.proposal,{included:true,quantity:1,hours:2,cents:100000});
 // Outro cliente nunca vê as linhas.
 assert.equal((await listMyBookings(db,sRec)).some(x=>x.id===r.id),false);
});
