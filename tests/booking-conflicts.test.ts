import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,addLocation,addPortalClient,seedBooking} from './helpers';
import {conflicts,type ConflictBooking,type Busy} from '../lib/booking-conflicts';
import {listBookings,bookingDetail} from '../lib/bookings';
import {saveBerth,addBlock} from '../lib/berths';
import {setClientClass} from '../lib/commercial-prices';
import type {Database,Row} from '../lib/db';
import type {Member} from '../lib/permissions';

const H=3600000,D0=Date.parse('2031-03-10T00:00:00Z');
const at=(h:number)=>D0+h*H;
const bk=(id:string,a:number,b:number):ConflictBooking=>({id,startsMs:at(a),endsMs:at(b)});
const busy=(berthId:string,a:number,b:number):Busy=>({berthId,startsMs:at(a),endsMs:at(b)});

test('cadeia A 08–12, B 11–15, C e D 13–15 com 2 berços: A Simultâneo; B, C e D Conflito',()=>{
 const m=conflicts([bk('A',8,12),bk('B',11,15),bk('C',13,15),bk('D',13,15)],[],2);
 assert.equal(m.get('A')!.state,'simultaneo');
 for(const id of ['B','C','D'])assert.equal(m.get(id)!.state,'conflito',id);
 // A só divide a hora 11 com B; os grupos são a cadeia inteira, mas só B está na hora de A
 assert.deepEqual(m.get('A')!.groupIds.sort(),['B','C','D']);
 assert.deepEqual(m.get('A')!.overlapIds,['B']);
 assert.deepEqual(m.get('C')!.overlapIds.sort(),['B','D']);
});

test('o pior trecho do conflito é 13h–15h com 3 pedidos para 2 berços',()=>{
 const m=conflicts([bk('A',8,12),bk('B',11,15),bk('C',13,15),bk('D',13,15)],[],2);
 for(const id of ['B','C','D'])assert.deepEqual(m.get(id)!.worst,{startsMs:at(13),endsMs:at(15),requests:3,occupied:0,capacity:2},id);
 // o trecho de A é o único em que ele divide hora com outro: 11h–12h, 2 pedidos
 assert.deepEqual(m.get('A')!.worst,{startsMs:at(11),endsMs:at(12),requests:2,occupied:0,capacity:2});
});

test('dois pedidos que cabem em 3 berços: Simultâneo',()=>{
 const m=conflicts([bk('A',8,12),bk('B',10,14)],[],3);
 assert.equal(m.get('A')!.state,'simultaneo');assert.equal(m.get('B')!.state,'simultaneo');
 assert.deepEqual(m.get('A')!.worst,{startsMs:at(10),endsMs:at(12),requests:2,occupied:0,capacity:3});
});

test('pedido sozinho com todos os berços ocupados numa hora: Conflito com occupied=capacity',()=>{
 const m=conflicts([bk('A',8,12)],[busy('b1',9,10),busy('b2',9,11)],2);
 const a=m.get('A')!;
 assert.equal(a.state,'conflito');
 assert.deepEqual(a.groupIds,[]);
 assert.deepEqual(a.worst,{startsMs:at(9),endsMs:at(10),requests:1,occupied:2,capacity:2});
});

test('pedido sozinho e livre: sem selo; ocupação em outra hora não pesa; berço repetido conta uma vez',()=>{
 assert.deepEqual(conflicts([bk('A',8,12)],[],2).get('A'),{state:null,groupIds:[],overlapIds:[],worst:null});
 // dois bloqueios do mesmo berço na mesma hora contam 1; fora do período não conta
 const m=conflicts([bk('A',8,12)],[busy('b1',9,11),busy('b1',10,12),busy('b2',12,14)],2);
 assert.equal(m.get('A')!.state,null);
});

test('pedidos que só se encostam não são do mesmo grupo',()=>{
 const m=conflicts([bk('A',8,12),bk('B',12,16)],[],1);
 assert.equal(m.get('A')!.state,null);assert.equal(m.get('B')!.state,null);
 assert.deepEqual(m.get('A')!.groupIds,[]);
});

test('o pedido não herda o conflito da outra ponta da cadeia, mas a ocupação conta',()=>{
 // B 11–15 com 1 berço e A 08–12: A vê 2 pedidos na hora 11 (Conflito); sem B a hora 8 seria livre
 const m=conflicts([bk('A',8,12),bk('B',11,15)],[busy('b1',14,15)],1);
 assert.equal(m.get('A')!.state,'conflito');
 assert.equal(m.get('B')!.state,'conflito');
 assert.deepEqual(m.get('B')!.worst,{startsMs:at(11),endsMs:at(12),requests:2,occupied:0,capacity:1});
});

test('capacidade zero: qualquer pedido é Conflito',()=>{
 assert.equal(conflicts([bk('A',8,9)],[],0).get('A')!.state,'conflito');
});

// ---------------------------------------------------------------- com banco

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database,actor:Member,b1:string,b2:string;
const P=(h:number)=>new Date(at(h)).toISOString();
const seed=(a:number,b:number,status='em_validacao',orgId?:string)=>seedBooking(db,{startsAt:P(a),endsAt:P(b),status,orgId});
const stateOf=async(id:string)=>(await listBookings(db)).find(r=>r.id===id)!.conflict_state;

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;
 actor=await addMember(db,'manager');
 const loc=await addLocation(db);
 b1=(await saveBerth(db,actor,{name:'Berço 1',locationId:loc,active:true})).id;
 b2=(await saveBerth(db,actor,{name:'Berço 2',locationId:loc,active:true})).id;
 await saveBerth(db,actor,{name:'Berço inativo',locationId:loc,active:false});
});
after(()=>ctx.drop());

test('listBookings marca conflito e usa o período proposto',async()=>{
 // dia 0: A 08–12 e B 10–14 cabem em 2 berços; C 10–12 faz 3 na hora 10
 const A=await seed(8,12),B=await seed(10,14);
 assert.equal(await stateOf(A.id),'simultaneo');assert.equal(await stateOf(B.id),'simultaneo');
 const C=await seed(10,12);
 for(const x of [A,B,C])assert.equal(await stateOf(x.id),'conflito');
 // C pede outro horário (proposta pendente): sai do conflito
 await db.run('UPDATE berth_bookings SET proposed_starts_at=?,proposed_ends_at=? WHERE id=?',P(30),P(32),C.id);
 assert.equal(await stateOf(C.id),null);
 assert.equal(await stateOf(A.id),'simultaneo');
 await db.run("UPDATE berth_bookings SET status='cancelada' WHERE id IN (?,?,?)",A.id,B.id,C.id);
});

test('pedidos encerrados não entram e vêm sem selo',async()=>{
 const A=await seed(50,54),B=await seed(50,54),C=await seed(50,54,'aceita');
 const closed=await seed(50,54,'recusada');
 assert.equal(await stateOf(A.id),'conflito');
 assert.equal(await stateOf(closed.id),null);
 await db.run("UPDATE berth_bookings SET status='cancelada' WHERE id=?",C.id);
 assert.equal(await stateOf(A.id),'simultaneo');
 assert.equal(await stateOf(closed.id),null);
 await db.run("UPDATE berth_bookings SET status='recusada' WHERE id IN (?,?)",A.id,B.id);
 assert.equal(await stateOf(A.id),null);
});

test('bloqueio de berço conta como ocupado; berço inativo não entra',async()=>{
 const A=await seed(100,104);
 assert.equal(await stateOf(A.id),null);
 const block=await addBlock(db,actor,{berthId:b1,startsAt:P(101),endsAt:P(103),reason:'Dragagem'});
 assert.equal(await stateOf(A.id),null); // 1 pedido + 1 bloqueio cabem em 2 berços
 const block2=await addBlock(db,actor,{berthId:b2,startsAt:P(102),endsAt:P(106),reason:'Reparo'});
 assert.equal(await stateOf(A.id),'conflito');
 const d=await bookingDetail(db,A.id);
 assert.deepEqual(d.conflict!.worst,{startsMs:at(102),endsMs:at(103),requests:1,occupied:2,capacity:2});
 await db.run("UPDATE berth_bookings SET status='cancelada' WHERE id=?",A.id);
 for(const id of [block.id,block2.id])await db.run('UPDATE berth_blocks SET removed_at=now() WHERE id=?',id);
});

test('bookingDetail traz o grupo ordenado por classe de hoje e depois por quem pediu primeiro',async()=>{
 const spot=await addPortalClient(db),fixo=await addPortalClient(db),rec=await addPortalClient(db);
 await setClientClass(db,actor,{orgId:fixo.orgId,clientClass:'fixo'});
 await setClientClass(db,actor,{orgId:rec.orgId,clientClass:'recorrente'});
 const A=await seed(200,206,'em_validacao',spot.orgId),B=await seed(204,210,'proposta_enviada',fixo.orgId),C=await seed(209,212,'aceita',rec.orgId);
 const far=await seed(300,304); // fora do grupo
 const d=await bookingDetail(db,A.id);
 assert.equal(d.conflict!.state,'simultaneo');
 assert.deepEqual(d.conflict!.group.map((g:Row)=>g.id),[B.id,C.id]);
 assert.deepEqual(d.conflict!.group.map((g:Row)=>g.overlaps),[true,false]);
 assert.deepEqual(d.conflict!.group.map((g:Row)=>g.org_class),['fixo','recorrente']);
 assert.equal(d.conflict!.group[0].os_number,B.osNumber);
 assert.equal(d.conflict!.group[0].status,'proposta_enviada');
 // sem grupo e sem conflito: nulo
 assert.equal((await bookingDetail(db,far.id)).conflict,null);
 // encerrado: nulo
 await db.run("UPDATE berth_bookings SET status='recusada' WHERE id=?",A.id);
 assert.equal((await bookingDetail(db,A.id)).conflict,null);
});
