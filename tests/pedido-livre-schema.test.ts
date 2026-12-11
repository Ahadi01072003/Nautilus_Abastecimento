import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import postgres from 'postgres';
import {ADMIN_URL,freshDatabase,seedBooking} from './helpers';
import type {Database} from '../lib/db';

const NOW='2026-12-10T12:00:00.000Z';
const code=async(p:Promise<unknown>)=>{try{await p;return null;}catch(e){return (e as {code?:string}).code??String(e);}};
const addType=(db:Database,id:string)=>db.run('INSERT INTO equipment_types(id,name,hourly_cents,recorrente_cents,fixo_cents,created_at,updated_at) VALUES(?,?,?,?,?,?,?)',id,'Tipo '+id,10000,9000,8000,NOW,NOW);
const addLine=(db:Database,id:string,bookingId:string,kind:string,typeId:string|null,quantity:number,position=1)=>db.run(
 "INSERT INTO berth_booking_lines(id,booking_id,position,kind,equipment_type_id,quantity,hours,hourly_cents,computed_cents,created_at) VALUES(?,?,?,?,?,?,2,10000,?,?)",id,bookingId,position,kind,typeId,quantity,quantity*20000,NOW);
/** O arquivo tem vários comandos: conexão própria (protocolo simples), no mesmo banco do teste. */
async function applyMigration(db:Database){
 const sql=readFileSync(join(import.meta.dirname,'..','db','migrations','0045_comercial_pedido_livre.sql'),'utf8');
 const url=new URL(ADMIN_URL);url.pathname='/'+(await db.first('SELECT current_database() AS n'))?.n;
 const raw=postgres(url.toString(),{max:1,onnotice:()=>{}});
 try{await raw.unsafe(sql);}finally{await raw.end();}
}

test('migração 0045: linha do serviço criada para pedidos antigos e reaplicação não duplica',async()=>{
 const t=await freshDatabase();
 try{
  const db=t.database;
  const bk=await seedBooking(db,{startsAt:'2030-01-15T13:00:00Z',endsAt:'2030-01-15T18:00:00Z'});
  const prop=await seedBooking(db,{startsAt:'2030-02-15T13:00:00Z',endsAt:'2030-02-15T15:00:00Z',status:'proposta_enviada'});
  await db.run('UPDATE berth_bookings SET proposal_version=1,proposed_cents=777 WHERE id=?',prop.id);
  // Estado de antes da migração: sem linhas e sem período pedido.
  await db.run('DELETE FROM berth_booking_lines');
  await db.run('UPDATE berth_bookings SET requested_starts_at=NULL,requested_ends_at=NULL');
  await applyMigration(db);
  const rows=await db.all('SELECT * FROM berth_booking_lines WHERE booking_id=?',bk.id);
  assert.equal(rows.length,1);
  assert.equal(rows[0].kind,'servico');
  assert.equal(rows[0].position,0);
  assert.equal(rows[0].quantity,1);
  assert.equal(rows[0].hours,5);
  assert.equal(rows[0].hourly_cents,10000);
  assert.equal(Number(rows[0].computed_cents),50000);
  assert.equal(rows[0].in_proposal,null);
  const b=await db.first("SELECT requested_starts_at=starts_at AS a,requested_ends_at=ends_at AS b FROM berth_bookings WHERE id=?",bk.id);
  assert.deepEqual([b?.a,b?.b],[true,true]);
  const p=await db.first('SELECT in_proposal,proposed_quantity,proposed_hours,proposed_cents FROM berth_booking_lines WHERE booking_id=?',prop.id);
  assert.deepEqual([p?.in_proposal,p?.proposed_quantity,p?.proposed_hours,Number(p?.proposed_cents)],[1,1,2,777]);
  await applyMigration(db);
  assert.equal((await db.first('SELECT count(*)::int n FROM berth_booking_lines WHERE kind=?','servico'))?.n,2);
 }finally{await t.drop();}
});

test('migração 0045: uma linha de serviço por pedido e um tipo por pedido',async()=>{
 const t=await freshDatabase();
 try{
  const db=t.database;
  const bk=await seedBooking(db,{startsAt:'2030-01-15T13:00:00Z',endsAt:'2030-01-15T15:00:00Z'});
  await addType(db,'t1');
  // O seedBooking já cria a linha do serviço; o teste parte de um pedido sem linhas.
  await db.run('DELETE FROM berth_booking_lines WHERE booking_id=?',bk.id);
  assert.equal((await db.first('SELECT count(*)::int n FROM berth_booking_lines WHERE booking_id=? AND kind=?',bk.id,'servico'))?.n,0);
  await addLine(db,'l0',bk.id,'servico',null,1,0);
  assert.equal(await code(addLine(db,'l1',bk.id,'servico',null,1,1)),'23505');
  await addLine(db,'l2',bk.id,'equipamento','t1',3,1);
  assert.equal(await code(addLine(db,'l3',bk.id,'equipamento','t1',1,2)),'23505');
  await addType(db,'t2');
  assert.equal(await code(addLine(db,'l4',bk.id,'servico','t2',1,3)),'23514');
  assert.equal(await code(addLine(db,'l5',bk.id,'equipamento','t2',11,3)),'23514');
  assert.equal(await code(addLine(db,'l6',bk.id,'servico',null,2,3)),'23514');
  assert.equal(await code(db.run("UPDATE berth_booking_lines SET origin='comercial' WHERE id='l0'")),'23514');
 }finally{await t.drop();}
});

test('migração 0045: período proposto anda junto',async()=>{
 const t=await freshDatabase();
 try{
  const db=t.database;
  const bk=await seedBooking(db,{startsAt:'2030-01-15T13:00:00Z',endsAt:'2030-01-15T15:00:00Z'});
  assert.equal(await code(db.run("UPDATE berth_bookings SET proposed_starts_at='2030-01-16T13:00:00Z' WHERE id=?",bk.id)),'23514');
  assert.equal(await code(db.run("UPDATE berth_bookings SET proposed_starts_at='2030-01-16T13:30:00Z',proposed_ends_at='2030-01-16T15:00:00Z' WHERE id=?",bk.id)),'23514');
  assert.equal(await code(db.run("UPDATE berth_bookings SET proposed_starts_at='2030-01-16T15:00:00Z',proposed_ends_at='2030-01-16T13:00:00Z' WHERE id=?",bk.id)),'23514');
  // O pedido semeado já tem os dois requested_*; só um deles preenchido viola o CHECK (os dois nulos, não).
  assert.equal(await code(db.run('UPDATE berth_bookings SET requested_starts_at=NULL WHERE id=?',bk.id)),'23514');
  assert.equal(await code(db.run('UPDATE berth_bookings SET requested_starts_at=NULL,requested_ends_at=NULL WHERE id=?',bk.id)),null);
  assert.equal(await code(db.run("UPDATE berth_bookings SET requested_ends_at='2030-01-16T13:00:00Z' WHERE id=?",bk.id)),'23514');
  assert.equal(await code(db.run("UPDATE berth_bookings SET proposed_starts_at='2030-01-16T13:00:00Z',proposed_ends_at='2030-01-16T15:00:00Z' WHERE id=?",bk.id)),null);
 }finally{await t.drop();}
});

test('migração 0045: documentos do serviço e ciência no pedido',async()=>{
 const t=await freshDatabase();
 try{
  const db=t.database;
  const bk=await seedBooking(db,{startsAt:'2030-01-15T13:00:00Z',endsAt:'2030-01-15T15:00:00Z'});
  const s=await db.first('SELECT documents,documents_suggested FROM portal_services WHERE id=?',bk.serviceId);
  assert.deepEqual([s?.documents,s?.documents_suggested],[[],0]);
  assert.equal(await code(db.run("UPDATE portal_services SET documents='{}'::jsonb WHERE id=?",bk.serviceId)),'23514');
  assert.equal(await code(db.run('UPDATE portal_services SET documents_suggested=2 WHERE id=?',bk.serviceId)),'23514');
  assert.equal(await code(db.run("UPDATE berth_bookings SET documents_ack='{}'::jsonb WHERE id=?",bk.id)),'23514');
  assert.equal(await code(db.run("UPDATE berth_bookings SET documents_ack='[]'::jsonb WHERE id=?",bk.id)),null);
  const b=await db.first('SELECT onboard_name,onboard_phone FROM berth_bookings WHERE id=?',bk.id);
  assert.deepEqual([b?.onboard_name,b?.onboard_phone],['','']);
 }finally{await t.drop();}
});
