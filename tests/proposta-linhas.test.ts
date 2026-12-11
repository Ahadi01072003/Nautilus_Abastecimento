import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,addLocation,addPortalClient,addPortalUser,servicePrices,priceType,asIsLines,ONBOARD} from './helpers';
import {submitBooking,listMyBookings,proposeBooking,answerProposal,confirmBooking,cancelBooking,refuseBooking,bookingDetail,bookingMail,setOnboard} from '../lib/bookings';
import {saveBerth} from '../lib/berths';
import {saveService} from '../lib/portal-services';
import {equipmentPriceFor,saveClientPrice} from '../lib/commercial-prices';
import {flowsMutate} from '../lib/flows';
import type {Database,Row} from '../lib/db';
import type {Member} from '../lib/permissions';
import type {PortalSession} from '../lib/portal-auth';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database,actor:Member,com:Member,seq=0;
let service:string,sA:PortalSession,berthId:string;
const [tA,tB,tC,tNoPrice,tInactive]=['tA','tB','tC','tN','tI'];
const NOW=Date.parse('2030-01-10T12:00:00Z'); // horizonte = 2030-04-10T03:00Z
const START='2030-01-16T12:00:00Z',END='2030-01-16T16:00:00Z'; // 4 h
const WINDOW=/Escolha um período a partir da próxima hora e em até 90 dias\./;
const MUDOU=/^Este pedido mudou\. Atualize a tela\.$/;
const rejects=(p:Promise<unknown>,status:number,pattern:RegExp)=>assert.rejects(p,(e:{status?:number;message:string})=>{assert.equal(e.status,status,e.message);assert.match(e.message,pattern);return true;});

async function session(orgId:string):Promise<PortalSession>{
 const u=await addPortalUser(db,orgId);
 return {user:{id:u.id,org_id:orgId,name:'Pessoa',email:u.email},sessionId:crypto.randomUUID()};
}
/** Pedido do cliente (4 h por padrão) com os equipamentos pedidos. */
const submit=(equipment:{typeId:string;quantity:number;hours:number}[]=[],at:[string,string]=[START,END])=>
 submitBooking(db,sA,{serviceId:service,vessel:{name:'Barco '+(++seq)},startsAt:at[0],endsAt:at[1],onboard:ONBOARD,equipment},NOW);
const row=(id:string)=>db.first('SELECT * FROM berth_bookings WHERE id=?',id) as Promise<Row>;
const lines=(id:string)=>db.all('SELECT l.*,t.name type_name FROM berth_booking_lines l LEFT JOIN equipment_types t ON t.id=l.equipment_type_id WHERE l.booking_id=? ORDER BY l.position',id);
const lineOf=async(id:string,typeId:string|null)=>(await lines(id)).find(l=>l.equipment_type_id===typeId)!;
type L={id:string;included:boolean;quantity:number;hours:number;cents:number};
type Added={typeId:string;quantity:number;hours:number;cents:number};
/** Proposta com as linhas "como pedido", ajustadas por `edit`. */
async function send(id:string,opts:{edit?:(ls:L[])=>L[];added?:Added[];period?:{startsAt:string;endsAt:string}|null;cents?:unknown;now?:number}={}){
 const b=await row(id);
 const ls=(opts.edit||(x=>x))(await asIsLines(db,id));
 return proposeBooking(db,com,{id,version:b.version,proposedCents:opts.cents??ls.filter(l=>l.included).reduce((a,l)=>a+l.cents,0)+(opts.added||[]).reduce((a,l)=>a+l.cents,0),
  proposalText:'Valor.',internalNote:'nota interna',period:opts.period,lines:ls,added:opts.added},opts.now??NOW);
}
const accept=async(s:PortalSession,id:string,nowMs=NOW)=>answerProposal(db,s,{id,accept:true,proposalVersion:(await row(id)).proposal_version},nowMs);

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;
 actor=await addMember(db,'manager');com=await addMember(db,'operator');
 await db.run('UPDATE members SET capabilities=? WHERE id=?',['comercial'],com.id);
 const flow=(await flowsMutate('flows/save',{code:'ATR',name:'Atracação',steps:[{key:'atra-0001',name:'Atracação'}]},actor) as {id:string}).id;
 service=(await saveService(db,actor,{name:'Atracação',...servicePrices(150000),activityTypeId:flow,active:true})).id;
 berthId=(await saveBerth(db,actor,{name:'Berço Um',locationId:await addLocation(db),active:true})).id;
 sA=await session((await addPortalClient(db)).orgId);
 const t=new Date().toISOString();
 for(const [id,name] of [[tA,'Guindaste'],[tB,'Empilhadeira'],[tC,'Rebocador'],[tNoPrice,'Sem preço'],[tInactive,'Inativo']])
  await db.run('INSERT INTO equipment_types(id,name,created_at,updated_at) VALUES(?,?,?,?)',id,name,t,t);
 await priceType(db,tA,100000);await priceType(db,tB,200000);await priceType(db,tC,50000);await priceType(db,tInactive,100000);
 await db.run('UPDATE equipment_types SET active=0 WHERE id=?',tInactive);
});
after(()=>ctx.drop());

test('proposta grava valor por linha e total; cliente vê as linhas da proposta',async()=>{
 const r=await submit([{typeId:tA,quantity:2,hours:3}]); // serviço 4 h × 1500 = 6000; guindaste 2 × 3 h × 1000 = 6000
 const serviceLine=(await lines(r.id)).find(l=>l.kind==='servico')!,guindaste=await lineOf(r.id,tA);
 const out=await send(r.id,{cents:1100000,edit:ls=>ls.map(l=>l.id===serviceLine.id?{...l,cents:500000}:l)}); // 5000 + 6000, sem ajuste
 assert.equal(out.proposalVersion,1);
 const b=await row(r.id);
 assert.equal(b.status,'proposta_enviada');assert.equal(Number(b.proposed_cents),1100000);assert.equal(b.internal_note,'nota interna');
 assert.equal(b.proposed_starts_at,null);assert.equal(Number(b.computed_cents),1200000);
 const s=await lineOf(r.id,null),g=await lineOf(r.id,tA);
 assert.deepEqual([s.in_proposal,s.proposed_quantity,s.proposed_hours,Number(s.proposed_cents)],[1,1,4,500000]);
 assert.deepEqual([g.in_proposal,g.proposed_quantity,g.proposed_hours,Number(g.proposed_cents)],[1,2,3,600000]);
 const [mine]=await listMyBookings(db,sA);
 assert.equal(Number(mine.proposed_cents),1100000);
 const ml=mine.lines as Row[];
 assert.deepEqual(ml.find(l=>l.kind==='servico')!.proposal,{included:true,quantity:1,hours:4,cents:500000});
 assert.deepEqual(ml.find(l=>l.id===guindaste.id)!.proposal,{included:true,quantity:2,hours:3,cents:600000});
 // Nada interno chega ao portal.
 for(const l of ml)for(const k of ['price_source','hourly_cents','computed_cents','in_proposal','proposed_cents'])assert.ok(!(k in l),k);
 assert.ok(!('internal_note' in mine));
});

test('Comercial muda quantidade e horas, tira linha do cliente e inclui tipo novo',async()=>{
 await saveClientPrice(db,actor,{orgId:sA.user.org_id,kind:'equipamento',itemId:tC,hourlyCents:40000}); // preço especial de hoje do Rebocador
 const r=await submit([{typeId:tA,quantity:2,hours:3},{typeId:tB,quantity:1,hours:2}]);
 const before=await lines(r.id);
 const gId=before.find(l=>l.equipment_type_id===tA)!.id,eId=before.find(l=>l.equipment_type_id===tB)!.id;
 await send(r.id,{
  edit:ls=>ls.map(l=>l.id===gId?{...l,quantity:1,hours:2,cents:180000}:l.id===eId?{...l,included:false}:l),
  added:[{typeId:tC,quantity:1,hours:2,cents:80000}],cents:1000000});
 const after=await lines(r.id);
 assert.equal(after.length,4);
 const g=after.find(l=>l.id===gId)!,e=after.find(l=>l.id===eId)!,c=after.find(l=>l.equipment_type_id===tC)!;
 // Pedido original intacto.
 const orig=before.find(l=>l.id===gId)!;
 assert.deepEqual([g.quantity,g.hours,Number(g.computed_cents),g.hourly_cents],[orig.quantity,orig.hours,Number(orig.computed_cents),orig.hourly_cents]);
 assert.deepEqual([g.in_proposal,g.proposed_quantity,g.proposed_hours,Number(g.proposed_cents)],[1,1,2,180000]);
 assert.deepEqual([e.in_proposal,e.proposed_quantity,e.proposed_hours,e.proposed_cents],[0,null,null,null]);
 assert.deepEqual([e.quantity,e.hours,Number(e.computed_cents)],[1,2,400000]);
 // Incluída: origem Comercial, preço de hoje do cliente (o especial), valor da proposta.
 assert.deepEqual([c.origin,c.hourly_cents,c.price_source,c.quantity,c.hours,c.in_proposal,c.proposed_quantity,c.proposed_hours,Number(c.proposed_cents)],['comercial',40000,'especial',1,2,1,1,2,80000]);
 assert.equal(c.hourly_cents,(await equipmentPriceFor(db,sA.user.org_id,tC))!.hourlyCents);
 assert.equal(Number((await row(r.id)).computed_cents),1600000); // o calculado do pedido original não muda
 const ml=(await listMyBookings(db,sA)).find(m=>m.id===r.id)!.lines as Row[];
 assert.equal(ml.length,4);
 assert.deepEqual(ml.find(l=>l.id===gId)!.proposal,{included:true,quantity:1,hours:2,cents:180000});
 assert.deepEqual(ml.find(l=>l.id===eId)!.proposal,{included:false,quantity:null,hours:null,cents:null});
 const inc=ml.find(l=>l.origin==='comercial')!;
 assert.deepEqual([inc.name,inc.proposal],['Rebocador',{included:true,quantity:1,hours:2,cents:80000}]);
 assert.equal(ml.find(l=>l.id===eId)!.estimate_cents,400000); // o que o cliente pediu continua visível
});

test('revisão apaga a incluída que saiu e mantém a do cliente com in_proposal=0',async()=>{
 const r=await submit([{typeId:tB,quantity:1,hours:2}]);
 await send(r.id,{added:[{typeId:tC,quantity:1,hours:1,cents:50000}]});
 assert.equal((await lines(r.id)).length,3);
 const bId=(await lineOf(r.id,tB)).id;
 // Revisão: sai a linha do cliente; depois, a incluída pelo Comercial.
 await send(r.id,{edit:ls=>ls.map(l=>l.id===bId?{...l,included:false}:l)});
 let ls=await lines(r.id);
 assert.equal(ls.length,3); // a incluída continua: a revisão a manteve
 const cId=(await lineOf(r.id,tC)).id;
 await send(r.id,{edit:l=>l.map(x=>x.id===cId||x.id===bId?{...x,included:false}:x)});
 ls=await lines(r.id);
 assert.equal(ls.length,2);assert.ok(!ls.some(l=>l.equipment_type_id===tC));
 const b=await lineOf(r.id,tB);
 assert.equal(b.in_proposal,0);assert.equal(b.origin,'cliente');assert.deepEqual([b.quantity,b.hours],[1,2]);
 // A do cliente volta, a partir do pedido original.
 await send(r.id,{edit:l=>l.map(x=>x.id===bId?{...x,included:true,quantity:3,cents:123}:x)});
 const back=await lineOf(r.id,tB);
 assert.deepEqual([back.in_proposal,back.proposed_quantity,back.proposed_hours,Number(back.proposed_cents),back.quantity],[1,3,2,123,1]);
 const p=await row(r.id);
 assert.equal(p.proposal_version,4);assert.equal(p.status,'proposta_enviada');
});

test('serviço não sai da proposta',async()=>{
 const r=await submit();
 await rejects(send(r.id,{edit:ls=>ls.map(l=>({...l,included:false}))}),400,/^O serviço não sai da proposta\.$/);
 assert.equal((await row(r.id)).status,'em_validacao');
 // Horas e quantidade enviadas para o serviço são ignoradas: valem 1 × horas do período.
 await send(r.id,{edit:ls=>ls.map(l=>({...l,quantity:7,hours:99}))});
 const s=await lineOf(r.id,null);
 assert.deepEqual([s.in_proposal,s.proposed_quantity,s.proposed_hours],[1,1,4]);
});

test('horas acima do período proposto recusadas',async()=>{
 const r=await submit([{typeId:tA,quantity:1,hours:3}]);
 const gId=(await lineOf(r.id,tA)).id;
 const edit=(patch:Partial<L>)=>(ls:L[])=>ls.map(l=>l.id===gId?{...l,...patch}:l);
 await rejects(send(r.id,{edit:edit({hours:5})}),400,/^Horas de uso inválidas: de 1 até as horas do período\.$/);
 await rejects(send(r.id,{edit:edit({hours:0})}),400,/Horas de uso inválidas/);
 await rejects(send(r.id,{edit:edit({quantity:11})}),400,/^Quantidade inválida: de 1 a 10\.$/);
 await rejects(send(r.id,{edit:edit({quantity:0})}),400,/Quantidade inválida/);
 await rejects(send(r.id,{edit:edit({cents:-1})}),400,/./);
 await rejects(send(r.id,{edit:edit({cents:1.5})}),400,/./);
 await rejects(send(r.id,{cents:1,edit:edit({cents:100_000_000_001})}),400,/^Valor muito alto: confira quantidade e horas\.$/);
 // Período proposto de 2 h: 3 h de uso passa a ser demais.
 await rejects(send(r.id,{period:{startsAt:START,endsAt:'2030-01-16T14:00:00Z'}}),400,/Horas de uso inválidas/);
 await send(r.id,{period:{startsAt:START,endsAt:'2030-01-16T14:00:00Z'},edit:edit({hours:2})});
 // Incluída: mesmos limites.
 await rejects(send(r.id,{added:[{typeId:tC,quantity:1,hours:9,cents:1}],edit:edit({hours:2})}),400,/Horas de uso inválidas/);
 await rejects(send(r.id,{added:[{typeId:tC,quantity:11,hours:1,cents:1}]}),400,/Quantidade inválida/);
 await rejects(send(r.id,{cents:-5}),400,/Valor proposto inválido\./);
 assert.equal((await lines(r.id)).length,2);
});

test('tipo repetido na proposta recusado',async()=>{
 const r=await submit([{typeId:tA,quantity:1,hours:2}]);
 await rejects(send(r.id,{added:[{typeId:tA,quantity:1,hours:1,cents:1}]}),400,/^Esse tipo já está no pedido: use a linha dele\.$/);
 await rejects(send(r.id,{added:[{typeId:tC,quantity:1,hours:1,cents:1},{typeId:tC,quantity:1,hours:1,cents:1}]}),400,/Esse tipo já está no pedido/);
 for(const t of [tNoPrice,tInactive,'nao-existe'])await rejects(send(r.id,{added:[{typeId:t,quantity:1,hours:1,cents:1}]}),400,/^Equipamento indisponível\. Escolha outro tipo\.$/);
 assert.equal((await lines(r.id)).length,2);
 assert.equal((await row(r.id)).status,'em_validacao');
});

test('linha de outro pedido ou linha faltando dá 409 Este pedido mudou. Atualize a tela.',async()=>{
 const r=await submit([{typeId:tA,quantity:1,hours:2}]),other=await submit([{typeId:tA,quantity:1,hours:2}]);
 const version=(await row(r.id)).version;
 const mine=await asIsLines(db,r.id),theirs=await asIsLines(db,other.id);
 const call=(ls:unknown[])=>proposeBooking(db,com,{id:r.id,version,proposedCents:1,lines:ls as L[]},NOW);
 await rejects(call([mine[0],theirs[1]]),409,MUDOU); // linha de outro pedido no lugar de uma minha
 await rejects(call([mine[0]]),409,MUDOU); // linha faltando
 await rejects(call([...mine,theirs[1]]),409,MUDOU); // linha a mais
 await rejects(call([...mine,{...mine[0],id:'nao-existe'}]),409,MUDOU);
 await rejects(call([mine[0],mine[0]]),409,MUDOU); // repetida
 const b=await row(r.id);
 assert.equal(b.version,version);assert.equal(b.status,'em_validacao');assert.equal(b.proposal_version,0);
 // Versão desatualizada: 409 também; pedido que não existe: 404.
 await rejects(proposeBooking(db,com,{id:r.id,version:version+5,proposedCents:1,lines:mine},NOW),409,MUDOU);
 await rejects(proposeBooking(db,com,{id:'nada',version:0,proposedCents:1,lines:mine},NOW),404,/Não encontrado/);
 // Lista que nem é lista: 400.
 await rejects(proposeBooking(db,com,{id:r.id,version,proposedCents:1,lines:undefined as unknown as L[]},NOW),400,/./);
});

test('contraproposta de período: aceite adota período e composição e guarda o pedido',async()=>{
 const r=await submit([{typeId:tA,quantity:2,hours:3},{typeId:tB,quantity:1,hours:2}]);
 const gId=(await lineOf(r.id,tA)).id,eId=(await lineOf(r.id,tB)).id;
 const novo={startsAt:'2030-01-17T12:00:00Z',endsAt:'2030-01-17T18:00:00Z'}; // 6 h
 const out=await send(r.id,{period:novo,cents:900000,edit:ls=>ls.map(l=>l.id===gId?{...l,quantity:1,hours:5,cents:500000}:l.id===eId?{...l,included:false}:l)});
 let b=await row(r.id);
 // Antes do aceite o pedido ainda tem o período do cliente.
 assert.equal(new Date(b.starts_at).toISOString(),'2030-01-16T12:00:00.000Z');
 assert.equal(new Date(b.proposed_starts_at).toISOString(),'2030-01-17T12:00:00.000Z');assert.equal(new Date(b.proposed_ends_at).toISOString(),'2030-01-17T18:00:00.000Z');
 assert.equal((await lineOf(r.id,null)).proposed_hours,6); // serviço = horas do período proposto
 const [seen]=await listMyBookings(db,sA);
 assert.equal(seen.proposed_starts_at,'2030-01-17T12:00:00.000Z');assert.equal(seen.starts_at,'2030-01-16T12:00:00.000Z');
 assert.equal(out.mail.proposedCents,900000);
 await accept(sA,r.id);
 b=await row(r.id);
 assert.equal(b.status,'aceita');
 assert.equal(new Date(b.starts_at).toISOString(),'2030-01-17T12:00:00.000Z');assert.equal(new Date(b.ends_at).toISOString(),'2030-01-17T18:00:00.000Z');assert.equal(b.hours,6);
 assert.equal(b.proposed_starts_at,null);assert.equal(b.proposed_ends_at,null);
 // O pedido original: período pedido, calculado do pedido e das linhas.
 assert.equal(new Date(b.requested_starts_at).toISOString(),'2030-01-16T12:00:00.000Z');assert.equal(new Date(b.requested_ends_at).toISOString(),'2030-01-16T16:00:00.000Z');
 assert.equal(Number(b.computed_cents),600000+600000+400000);assert.equal(Number(b.proposed_cents),900000);
 const g=await lineOf(r.id,tA),e=await lineOf(r.id,tB),s=await lineOf(r.id,null);
 assert.deepEqual([g.quantity,g.hours,Number(g.computed_cents)],[2,3,600000]);
 assert.deepEqual([e.quantity,e.hours,Number(e.computed_cents),e.in_proposal],[1,2,400000,0]);
 assert.deepEqual([s.hours,Number(s.computed_cents),s.proposed_hours],[4,600000,6]);
 // Composição aceita no detalhe.
 const d=await bookingDetail(db,r.id);
 assert.equal(new Date(d.requested_starts_at as string).toISOString(),'2030-01-16T12:00:00.000Z');assert.equal(d.proposed_starts_at,null);
 // Confirmação usa o período adotado.
 const c=await confirmBooking(db,com,{id:r.id,berthId,version:(await row(r.id)).version},NOW);
 const w=await db.first('SELECT planned_start,planned_end FROM work_orders WHERE id=?',c.workOrderId);
 assert.deepEqual([w!.planned_start,w!.planned_end],['2030-01-17T12:00:00.000Z','2030-01-17T18:00:00.000Z']);
 await cancelBooking(db,com,{id:r.id,reason:'Fim do teste',version:(await row(r.id)).version}); // libera o berço
});

test('período igual ao atual grava nulo',async()=>{
 const r=await submit();
 await send(r.id,{period:{startsAt:START,endsAt:END}});
 const b=await row(r.id);
 assert.equal(b.proposed_starts_at,null);assert.equal(b.proposed_ends_at,null);
 await send(r.id,{period:null});
 assert.equal((await row(r.id)).proposed_starts_at,null);
 // Uma revisão sem período limpa o período que a proposta anterior sugeria.
 await send(r.id,{period:{startsAt:'2030-01-18T12:00:00Z',endsAt:'2030-01-18T14:00:00Z'}});
 assert.ok((await row(r.id)).proposed_starts_at);
 await send(r.id,{period:undefined});
 assert.equal((await row(r.id)).proposed_starts_at,null);
});

test('período proposto no passado ou além do horizonte recusado na proposta',async()=>{
 const r=await submit();
 const at=(startsAt:string,endsAt:string)=>send(r.id,{period:{startsAt,endsAt}});
 await rejects(at('2030-01-10T11:00:00Z','2030-01-10T13:00:00Z'),400,WINDOW); // começa antes de agora
 await rejects(at('2030-04-10T02:00:00Z','2030-04-10T04:00:00Z'),400,WINDOW); // passa do horizonte
 await rejects(at('2030-01-17T12:30:00Z','2030-01-17T14:00:00Z'),400,/Período inválido\./);
 await rejects(at('2030-01-17T14:00:00Z','2030-01-17T12:00:00Z'),400,/Período inválido\./);
 await rejects(send(r.id,{period:{startsAt:5,endsAt:6} as never}),400,/./);
 await rejects(send(r.id,{period:'x' as never}),400,/./);
 await at('2030-04-10T02:00:00Z','2030-04-10T03:00:00Z'); // última hora do horizonte
 assert.equal((await row(r.id)).status,'proposta_enviada');
});

test('aceite com período já começado dá 409 e o pedido fica em proposta_enviada',async()=>{
 const r=await submit();
 await send(r.id,{period:{startsAt:'2030-01-17T12:00:00Z',endsAt:'2030-01-17T16:00:00Z'}});
 const pv=(await row(r.id)).proposal_version;
 await rejects(answerProposal(db,sA,{id:r.id,accept:true,proposalVersion:pv},Date.parse('2030-01-17T12:00:00Z')),409,/^O horário proposto já começou\. Aguarde uma nova proposta do Comercial\.$/);
 await rejects(answerProposal(db,sA,{id:r.id,accept:true,proposalVersion:pv},Date.parse('2030-01-17T13:30:00Z')),409,/O horário proposto já começou/);
 const b=await row(r.id);
 assert.equal(b.status,'proposta_enviada');assert.equal(new Date(b.starts_at).toISOString(),'2030-01-16T12:00:00.000Z');assert.ok(b.proposed_starts_at);
 assert.equal(b.answered_at,null);
 // Recusar continua possível; com uma hora de folga o aceite passa.
 await answerProposal(db,sA,{id:r.id,accept:true,proposalVersion:pv},Date.parse('2030-01-17T11:00:00Z'));
 assert.equal((await row(r.id)).status,'aceita');
});

test('revisar a partir de aceita volta a proposta_enviada e o aceite antigo dá 409',async()=>{
 const r=await submit([{typeId:tA,quantity:1,hours:2}]);
 await send(r.id);
 await accept(sA,r.id);
 assert.equal((await row(r.id)).status,'aceita');
 await send(r.id,{period:{startsAt:'2030-01-18T12:00:00Z',endsAt:'2030-01-18T14:00:00Z'},edit:ls=>ls.map(l=>l.hours>2?{...l,hours:2}:l)});
 const b=await row(r.id);
 assert.equal(b.status,'proposta_enviada');assert.equal(b.proposal_version,2);
 await rejects(answerProposal(db,sA,{id:r.id,accept:true,proposalVersion:1},NOW),409,/Esta proposta mudou ou já foi respondida\./);
 await answerProposal(db,sA,{id:r.id,accept:true,proposalVersion:2},NOW);
 assert.equal(new Date((await row(r.id)).starts_at).toISOString(),'2030-01-18T12:00:00.000Z');
 // Confirmado já não revisa.
 await confirmBooking(db,com,{id:r.id,berthId,version:(await row(r.id)).version},NOW);
 await rejects(send(r.id),409,MUDOU);
 await cancelBooking(db,com,{id:r.id,reason:'Fim do teste',version:(await row(r.id)).version});
});

test('tipo desativado depois do envio: linha mantém o valor; detalhe traz today_hourly_cents nulo; aceite funciona',async()=>{
 const r=await submit([{typeId:tB,quantity:1,hours:2}]);
 await send(r.id);
 const d0=await bookingDetail(db,r.id);
 const e0=(d0.lines as Row[]).find(l=>l.equipment_type_id===tB)!;
 assert.deepEqual([e0.type_name,e0.type_active,e0.today_hourly_cents],['Empilhadeira',1,200000]);
 assert.equal((d0.lines as Row[]).find(l=>l.kind==='servico')!.today_hourly_cents,150000);
 await db.run('UPDATE equipment_types SET active=0 WHERE id=?',tB);
 try{
  const d=await bookingDetail(db,r.id);
  const e=(d.lines as Row[]).find(l=>l.equipment_type_id===tB)!;
  assert.deepEqual([e.type_name,e.type_active,e.today_hourly_cents,e.hourly_cents,Number(e.proposed_cents)],['Empilhadeira',0,null,200000,400000]);
  // A revisão mantém a linha, com o valor gravado.
  await send(r.id);
  const kept=await lineOf(r.id,tB);
  assert.deepEqual([kept.hourly_cents,kept.in_proposal,Number(kept.proposed_cents)],[200000,1,400000]);
  await accept(sA,r.id);
  assert.equal((await row(r.id)).status,'aceita');
 }finally{await db.run('UPDATE equipment_types SET active=1 WHERE id=?',tB);}
});

test('detalhe traz linhas, ciência, responsável e períodos',async()=>{
 const r=await submit([{typeId:tA,quantity:1,hours:2}]);
 const d=await bookingDetail(db,r.id);
 assert.deepEqual([d.onboard_name,d.onboard_phone],[ONBOARD.name,ONBOARD.phone]);
 assert.ok('documents_ack' in d&&'documents_ack_at' in d);
 assert.equal(new Date(d.requested_starts_at as string).toISOString(),'2030-01-16T12:00:00.000Z');
 assert.equal(d.proposed_starts_at??null,null);
 const ls=d.lines as Row[];
 assert.deepEqual(ls.map(l=>l.kind),['servico','equipamento']);
 assert.equal(ls[1].type_name,'Guindaste');
});

test('responsável: Comercial corrige; pedido cancelado recusa',async()=>{
 const r=await submit();
 const v0=(await row(r.id)).version;
 assert.deepEqual(await setOnboard(db,com,{id:r.id,version:v0,name:'  Maria Souza ',phone:'(21) 98888-7777'}),{id:r.id});
 let b=await row(r.id);
 assert.deepEqual([b.onboard_name,b.onboard_phone,b.version],['Maria Souza','(21) 98888-7777',v0+1]);
 await rejects(setOnboard(db,com,{id:r.id,version:v0,name:'X',phone:'21988887777'}),409,MUDOU); // versão velha
 await rejects(setOnboard(db,com,{id:r.id,version:v0+1,name:'',phone:'21988887777'}),400,/^Informe o nome e o telefone do responsável a bordo\.$/);
 await rejects(setOnboard(db,com,{id:r.id,version:v0+1,name:'X',phone:'123'}),400,/^Telefone do responsável inválido\.$/);
 await rejects(setOnboard(db,com,{id:'nada',version:0,name:'X',phone:'21988887777'}),404,/Não encontrado/);
 // Com proposta enviada ainda corrige (e a proposta vigente segue valendo).
 await send(r.id);
 const pv=(await row(r.id)).proposal_version;
 await setOnboard(db,com,{id:r.id,version:(await row(r.id)).version,name:'João',phone:'21977776666'});
 assert.equal((await row(r.id)).proposal_version,pv);
 await accept(sA,r.id);
 // Cancelado, recusado pelo cliente: recusa.
 await cancelBooking(db,com,{id:r.id,reason:'Desistência',version:(await row(r.id)).version});
 b=await row(r.id);
 await rejects(setOnboard(db,com,{id:r.id,version:b.version,name:'Z',phone:'21977776666'}),409,MUDOU);
 const c=await submit();await send(c.id);
 await answerProposal(db,sA,{id:c.id,accept:false,proposalVersion:1,reason:'Caro'});
 await rejects(setOnboard(db,com,{id:c.id,version:(await row(c.id)).version,name:'Z',phone:'21977776666'}),409,MUDOU);
 const d=await submit();
 await refuseBooking(db,com,{id:d.id,reason:'Sem vaga',version:(await row(d.id)).version});
 await rejects(setOnboard(db,com,{id:d.id,version:(await row(d.id)).version,name:'Z',phone:'21977776666'}),409,MUDOU);
});

test('confirmação leva equipamentos aceitos e responsável na descrição do planejamento',async()=>{
 const r=await submit([{typeId:tA,quantity:1,hours:3},{typeId:tB,quantity:1,hours:2}]);
 const gId=(await lineOf(r.id,tA)).id,eId=(await lineOf(r.id,tB)).id;
 // Comercial: guindaste 1× 4 h, tira a empilhadeira e inclui 2× rebocador 3 h (a ordem é a das linhas).
 await send(r.id,{edit:ls=>ls.map(l=>l.id===gId?{...l,hours:4}:l.id===eId?{...l,included:false}:l),added:[{typeId:tC,quantity:2,hours:3,cents:300000}]});
 await accept(sA,r.id);
 const vessel=(await db.first<{name:string}>('SELECT v.name FROM vessels v JOIN berth_bookings k ON k.vessel_id=v.id WHERE k.id=?',r.id))!.name;
 const c=await confirmBooking(db,com,{id:r.id,berthId,version:(await row(r.id)).version},NOW);
 const p=await db.first<{description:string}>('SELECT description FROM plans WHERE work_order_id=?',c.workOrderId);
 assert.equal(p!.description,`Pedido do portal · Atracação · ${vessel} · Berço Um · Equipamentos: 1× Guindaste (4 h), 2× Rebocador (3 h) · Responsável a bordo: ${ONBOARD.name} (${ONBOARD.phone})`);
 await cancelBooking(db,com,{id:r.id,reason:'Fim do teste',version:(await row(r.id)).version});
 // Sem equipamentos e sem responsável (pedido antigo): só o cabeçalho.
 const old=await submit();
 await db.run("UPDATE berth_bookings SET onboard_name='',onboard_phone='' WHERE id=?",old.id);
 await send(old.id);await accept(sA,old.id);
 const c2=await confirmBooking(db,com,{id:old.id,berthId,version:(await row(old.id)).version},NOW);
 const p2=await db.first<{description:string}>('SELECT description FROM plans WHERE work_order_id=?',c2.workOrderId);
 assert.match(p2!.description,/^Pedido do portal · Atracação · Barco \d+ · Berço Um$/);
 await cancelBooking(db,com,{id:old.id,reason:'Fim do teste',version:(await row(old.id)).version});
});

test('aviso de resposta diz aceitou o novo horário',async()=>{
 const detail=async(id:string,pv:number)=>(await db.first<{detail:string}>('SELECT detail FROM alerts WHERE dedupe_key=?',`portal_resposta:${id}:${pv}`))!.detail;
 const a=await submit();
 await send(a.id,{period:{startsAt:'2030-01-19T12:00:00Z',endsAt:'2030-01-19T14:00:00Z'}});
 await accept(sA,a.id);
 assert.match(await detail(a.id,1),/ · aceitou o novo horário$/);
 const b=await submit();
 await send(b.id);
 await accept(sA,b.id);
 assert.doesNotMatch(await detail(b.id,1),/novo horário/);
 // Recusa não diz "aceitou".
 const c=await submit();
 await send(c.id,{period:{startsAt:'2030-01-19T12:00:00Z',endsAt:'2030-01-19T14:00:00Z'}});
 await answerProposal(db,sA,{id:c.id,accept:false,proposalVersion:1,reason:'Não'});
 assert.doesNotMatch(await detail(c.id,1),/novo horário/);
});

test('e-mail da proposta lista as linhas e o novo horário',async()=>{
 const r=await submit([{typeId:tA,quantity:2,hours:3},{typeId:tB,quantity:1,hours:2}]);
 const eId=(await lineOf(r.id,tB)).id;
 const {mail}=await send(r.id,{period:{startsAt:'2030-01-17T12:00:00Z',endsAt:'2030-01-17T16:00:00Z'},cents:1100000,edit:ls=>ls.map(l=>l.id===eId?{...l,included:false}:l)});
 assert.equal(mail.lines.length,2);
 assert.deepEqual(mail.proposedPeriod,{startsAt:'2030-01-17T12:00:00.000Z',endsAt:'2030-01-17T16:00:00.000Z'});
 const {body}=bookingMail('proposta',mail);
 assert.match(body,/Atracação/);assert.match(body,/2× Guindaste \(3 h\)/);assert.doesNotMatch(body,/Empilhadeira/);
 assert.match(body,/Novo horário proposto/);assert.match(body,/Valor proposto: R\$\s11\.000,00/);
 assert.match(body,/Ajuste do Comercial/); // 1.100.000 contra 600.000 + 600.000 de linhas
 // Sem linhas na proposta de um pedido antigo (mailData de recusa): a lista fica vazia.
 const plain=await submit();
 const {mail:m2}=await send(plain.id);
 assert.equal(m2.proposedPeriod,null);assert.doesNotMatch(bookingMail('proposta',m2).body,/Novo horário|Ajuste do Comercial/);
});
