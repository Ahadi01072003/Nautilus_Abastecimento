import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,addLocation,addActivityType,seedBooking,holdTx,waitForLockWait,servicePrices} from './helpers';
import {availability,addBlock,removeBlock,saveBerth,listBerths,freeBerths,occupancy,hourRange} from '../lib/berths';
import {saveService,listServices} from '../lib/portal-services';
import {freeType} from '../lib/planning';
import type {Database} from '../lib/db';
import type {Member} from '../lib/permissions';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database,actor:Member,loc:string,seq=0;
before(async()=>{ctx=await freshDatabase();db=ctx.database;actor=await addMember(db,'manager');loc=await addLocation(db);});
after(()=>ctx.drop());

const NOW=Date.parse('2030-01-10T12:00:00Z'); // 09h em São Paulo
const berth=async(active=true)=>(await saveBerth(db,actor,{name:'Berço '+(++seq),locationId:loc,active})).id;
const occupy=async(berthId:string,startsAt:string,endsAt:string,status='confirmada')=>{
 const b=await seedBooking(db,{startsAt,endsAt,status,berthId});
 await db.run('INSERT INTO berth_occupancy(id,berth_id,starts_at,ends_at,booking_id) VALUES(?,?,?,?,?)',crypto.randomUUID(),berthId,startsAt,endsAt,b.id);
 return b;
};
/** Cada teste usa um banco de berços próprio: desativa os anteriores. */
const reset=()=>db.run('UPDATE berths SET active=0');
const day=async(date:string,now=NOW)=>(await availability(db,date,1,now)).days[0].free;

test('hourRange valida hora cheia, ordem e 90 dias',()=>{
 const r=hourRange('2030-01-10T10:00:00Z','2030-01-10T13:00:00Z');
 assert.equal(r.hours,3);
 for(const [a,b] of [['2030-01-10T10:30:00Z','2030-01-10T13:00:00Z'],['2030-01-10T13:00:00Z','2030-01-10T13:00:00Z'],['2030-01-10T10:00:00Z','2030-04-20T10:00:00Z'],['x','y']])
  assert.throws(()=>hourRange(a,b),/Período inválido\./);
});

test('availability marca vermelho só quando todos os berços estão ocupados',async()=>{
 await reset();const a=await berth(),b=await berth();
 await occupy(a,'2030-01-15T11:00:00Z','2030-01-15T13:00:00Z'); // 08h–10h SP
 let free=await day('2030-01-15');
 assert.equal(free.length,24);
 assert.equal(free[8],true);assert.equal(free[9],true);
 await occupy(b,'2030-01-15T11:00:00Z','2030-01-15T13:00:00Z');
 free=await day('2030-01-15');
 assert.equal(free[8],false);assert.equal(free[9],false);assert.equal(free[10],true);assert.equal(free[7],true);
});

test('bloqueio também ocupa e berço inativo não conta como livre',async()=>{
 await reset();const a=await berth();
 await addBlock(db,actor,{berthId:a,startsAt:'2030-01-15T15:00:00Z',endsAt:'2030-01-15T16:00:00Z',reason:'Manutenção'}); // 12h SP
 let free=await day('2030-01-15');
 assert.equal(free[12],false);assert.equal(free[11],true);
 await saveBerth(db,actor,{id:a,name:(await db.first('SELECT name FROM berths WHERE id=?',a))!.name,locationId:loc,active:false,version:(await db.first('SELECT version FROM berths WHERE id=?',a))!.version});
 free=await day('2030-01-15');
 assert.ok(free.every(x=>x===false)); // nenhum berço ativo
});

test('hora passada e além de 90 dias vêm false',async()=>{
 await reset();await berth();
 let free=await day('2030-01-10'); // agora = 09h SP
 assert.equal(free[8],false);assert.equal(free[10],true);
 free=await day('2030-01-09');assert.ok(free.every(x=>!x));
 free=await day('2030-04-09'); // hoje+89
 assert.equal(free[0],true);
 free=await day('2030-04-10'); // hoje+90
 assert.ok(free.every(x=>!x));
});

test('availability usa o dia de São Paulo',async()=>{
 await reset();const a=await berth();
 await occupy(a,'2030-01-16T02:00:00Z','2030-01-16T03:00:00Z'); // 23h de 15/01 em SP
 const free=await day('2030-01-15');
 assert.equal(free[23],false);assert.equal(free[22],true);
 const next=await day('2030-01-16');assert.equal(next[0],true);
 assert.equal((await availability(db,'2030-01-15',99,NOW)).days.length,31);
 assert.equal((await availability(db,'2030-01-15',0,NOW)).days.length,1);
});

test('bloqueio sobre ocupação existente é recusado com 409',async()=>{
 await reset();const a=await berth();
 await occupy(a,'2030-01-15T11:00:00Z','2030-01-15T13:00:00Z');
 await assert.rejects(addBlock(db,actor,{berthId:a,startsAt:'2030-01-15T12:00:00Z',endsAt:'2030-01-15T14:00:00Z',reason:'x'}),(e:{status?:number;message:string})=>e.status===409&&/se sobrepõe/.test(e.message));
 assert.equal((await db.first('SELECT count(*)::int n FROM berth_blocks WHERE berth_id=?',a))!.n,0);
 const ok=await addBlock(db,actor,{berthId:a,startsAt:'2030-01-15T13:00:00Z',endsAt:'2030-01-15T14:00:00Z',reason:'encostado'});
 await removeBlock(db,actor,ok.id);
 assert.equal((await db.first('SELECT count(*)::int n FROM berth_occupancy WHERE block_id=?',ok.id))!.n,0);
 assert.ok((await db.first('SELECT removed_at FROM berth_blocks WHERE id=?',ok.id))!.removed_at);
 await assert.rejects(removeBlock(db,actor,ok.id),(e:{status?:number;message:string})=>e.status===404);
});

test('desativar berço com confirmado futuro é recusado; com confirmado passado é aceito',async()=>{
 await reset();
 const fut=await berth(),past=await berth(),other=await berth();
 const future=new Date(Date.now()+10*86400000);future.setUTCMinutes(0,0,0);
 const f2=new Date(future.getTime()+3600000);
 await occupy(fut,future.toISOString(),f2.toISOString());
 await occupy(past,'2020-01-15T11:00:00Z','2020-01-15T13:00:00Z');
 const row=async(id:string)=>(await db.first('SELECT name,version FROM berths WHERE id=?',id))!;
 let r=await row(fut);
 await assert.rejects(saveBerth(db,actor,{id:fut,name:r.name,locationId:loc,active:false,version:r.version}),(e:{status?:number;message:string})=>e.status===409&&/agendamentos confirmados/.test(e.message));
 r=await row(past);
 await saveBerth(db,actor,{id:past,name:r.name,locationId:loc,active:false,version:r.version});
 assert.equal((await db.first('SELECT active FROM berths WHERE id=?',past))!.active,0);
 // bloqueio futuro não impede desativar
 await addBlock(db,actor,{berthId:other,startsAt:future.toISOString(),endsAt:f2.toISOString(),reason:'b'});
 r=await row(other);
 await saveBerth(db,actor,{id:other,name:r.name,locationId:loc,active:false,version:r.version});
 assert.ok((await listBerths(db)).length>=3);
});

test('desativar berço durante uma confirmação espera o bloqueio e recusa',async()=>{
 await reset();const a=await berth();
 const b=await seedBooking(db,{startsAt:'2030-02-05T12:00:00Z',endsAt:'2030-02-05T14:00:00Z',status:'confirmada',berthId:a});
 // Tx A: confirma (a ocupação trava o berço pelo gatilho) e segura sem confirmar.
 const held=await holdTx(db,tx=>tx.run('INSERT INTO berth_occupancy(id,berth_id,starts_at,ends_at,booking_id) VALUES(?,?,?,?,?)',crypto.randomUUID(),a,'2030-02-05T12:00:00Z','2030-02-05T14:00:00Z',b.id));
 const cur=(await db.first('SELECT name,version FROM berths WHERE id=?',a))!;
 const pending=saveBerth(db,actor,{id:a,name:cur.name,locationId:loc,active:false,version:cur.version}).then(()=>null,(e:{status?:number;message:string})=>e);
 await waitForLockWait(db);
 held.release();await held.done;
 const err=await pending;
 assert.ok(err,'a desativação deveria ter sido recusada');
 assert.equal(err.status,409);assert.match(err.message,/Há agendamentos confirmados neste berço\./);
 assert.equal((await db.first('SELECT active FROM berths WHERE id=?',a))!.active,1);
});

test('freeBerths exclui ocupados e inativos',async()=>{
 await reset();const a=await berth(),b=await berth(),c=await berth(),d=await berth(false);
 await occupy(a,'2030-01-15T11:00:00Z','2030-01-15T13:00:00Z');
 await addBlock(db,actor,{berthId:b,startsAt:'2030-01-15T12:00:00Z',endsAt:'2030-01-15T14:00:00Z',reason:'x'});
 const ids=(await freeBerths(db,'2030-01-15T12:00:00Z','2030-01-15T13:00:00Z')).map(x=>x.id);
 assert.deepEqual(ids,[c]);assert.ok(!ids.includes(d));
 assert.equal((await freeBerths(db,'2030-01-15T13:00:00Z','2030-01-15T14:00:00Z')).length,2); // a fica livre (fim exclusivo), b ocupado
});

test('occupancy devolve rótulos de pedido e bloqueio',async()=>{
 await reset();const a=await berth();
 const bk=await occupy(a,'2030-01-15T11:00:00Z','2030-01-15T13:00:00Z');
 await addBlock(db,actor,{berthId:a,startsAt:'2030-01-15T13:00:00Z',endsAt:'2030-01-15T14:00:00Z',reason:'Dique seco'});
 const rows=(await occupancy(db,'2030-01-15',1)).filter(r=>r.berthId===a);
 assert.equal(rows.length,2);
 const p=rows.find(r=>r.kind==='pedido')!,k=rows.find(r=>r.kind==='bloqueio')!;
 const org=await db.first('SELECT name FROM requester_orgs WHERE id=?',bk.orgId);
 // Número da OS como no resto do sistema (6 dígitos), igual à fila do Comercial.
 assert.equal(p.label,`OS ${String(bk.osNumber).padStart(6,'0')} · ${org!.name}`);
 assert.equal(k.label,'Dique seco');
 assert.equal((await occupancy(db,'2030-01-20',1)).filter(r=>r.berthId===a).length,0);
});

test('saveService recusa valor negativo e tipo de atividade inativo',async()=>{
 const at=await addActivityType(db),off=await addActivityType(db,{active:false});
 const base={name:'Atracação',description:'',...servicePrices(5000),activityTypeId:at,active:true};
 await assert.rejects(saveService(db,actor,{...base,hourlyCents:-1}),/Valor/);
 await assert.rejects(saveService(db,actor,{...base,hourlyCents:1.5}),/Valor/);
 await assert.rejects(saveService(db,actor,{...base,activityTypeId:off}),/Tipo de atividade/);
 const {id}=await saveService(db,actor,base);
 const s=(await listServices(db,{activeOnly:true})).find(x=>x.id===id)!;
 assert.equal(s.hourly_cents,5000);
 await saveService(db,actor,{...base,id,...servicePrices(6000),version:s.version});
 await assert.rejects(saveService(db,actor,{...base,id,version:s.version}),(e:{status?:number;message:string})=>e.status===409);
 await saveService(db,actor,{...base,id,active:false,version:s.version+1});
 assert.equal((await listServices(db,{activeOnly:true})).some(x=>x.id===id),false);
 assert.equal((await listServices(db,{activeOnly:false})).some(x=>x.id===id),true);
});

test('serviço cujo tipo de atividade foi desativado: desativar e editar inativo funcionam; ativo ou troca de tipo exigem tipo ativo',async()=>{
 const at=await addActivityType(db),other=await addActivityType(db,{active:false});
 const base={name:'Reboque '+crypto.randomUUID().slice(0,6),description:'',...servicePrices(5000),activityTypeId:at,active:true};
 const {id}=await saveService(db,actor,base);
 await db.run('UPDATE activity_types SET active=0 WHERE id=?',at);
 const version=async()=>(await db.first<{version:number}>('SELECT version FROM portal_services WHERE id=?',id))!.version;
 // Ainda ativo com o tipo inativo: salvar ativo é recusado com a mensagem de sempre.
 await assert.rejects(saveService(db,actor,{...base,id,...servicePrices(7000),version:await version()}),/Tipo de atividade inválido ou inativo\./);
 await saveService(db,actor,{...base,id,active:false,version:await version()});
 await saveService(db,actor,{...base,id,active:false,description:'Fora de uso',version:await version()});
 const s=(await listServices(db,{activeOnly:false})).find(x=>x.id===id)!;
 assert.equal(s.active,0);assert.equal(s.description,'Fora de uso');assert.equal(s.activity_type_id,at);
 // Reativar com o tipo inativo, ou trocar para outro tipo inativo (mesmo inativo), é recusado.
 await assert.rejects(saveService(db,actor,{...base,id,active:true,version:await version()}),/Tipo de atividade inválido ou inativo\./);
 await assert.rejects(saveService(db,actor,{...base,id,active:false,activityTypeId:other,version:await version()}),/Tipo de atividade inválido ou inativo\./);
});

test('saveService recusa o tipo de atividade de sistema (OS sem fluxo)',async()=>{
 const sys=(await db.tx(tx=>freeType(tx,actor))).id as string;
 await assert.rejects(saveService(db,actor,{name:'Sem fluxo '+crypto.randomUUID().slice(0,6),...servicePrices(100),activityTypeId:sys,active:true}),/Tipo de atividade inválido ou inativo\./);
 await assert.rejects(saveService(db,actor,{name:'Sem fluxo '+crypto.randomUUID().slice(0,6),...servicePrices(100),activityTypeId:sys,active:false}),/Tipo de atividade inválido ou inativo\./);
});
