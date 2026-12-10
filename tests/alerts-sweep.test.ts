// Notificações · rotina diária: aviso das preventivas atrasadas (uma vez por dia, só novidades) e limpeza de 90 dias.
import {test,before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,seedOperation} from './helpers';
import {maintenanceMutate} from '../lib/maintenance';
import {runDailySweep,sweepIfDue,resetSweepBrake} from '../lib/alert-jobs';
import {dateOf,localDay} from '../lib/maintenance-cycle';
import type {Member} from '../lib/permissions';
import type {Database,Row} from '../lib/db';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database;
let manager:Member,tech:Member;
let n=0;
const D1=new Date('2026-12-10T12:00:00Z'),D2=new Date('2026-12-11T12:00:00Z'),D3=new Date('2026-12-12T12:00:00Z');
const sweeps=()=>db.all('SELECT day FROM alert_sweeps ORDER BY day');
const prevAlerts=()=>db.all<Row>("SELECT * FROM alerts WHERE type='preventiva_atrasada' ORDER BY created_at");
/** Equipamento com um critério por dias vencido há 40 dias (atrasada). */
async function overdue(tag:string){
 const id='sw-eq'+(++n);
 await db.run("INSERT INTO equipment(id,tag,description,type,fuel_ids,active) VALUES(?,?,'Equipamento de teste','Empilhadeira',ARRAY['diesel'],1)",id,tag);
 await maintenanceMutate('maint/plan',{equipmentId:id,name:'Mensal',method:'dias',interval:30,tolerance:2,anchorDate:dateOf(localDay(Date.now())-40),tasks:['Lubrificar']},tech);
 return id;
}

before(async()=>{
 ctx=await freshDatabase();db=ctx.database;await seedOperation(db);
 manager=await addMember(db,'manager',{mustChange:false});
 tech=await addMember(db,'maintainer');
});
after(async()=>{await ctx.drop();});
beforeEach(async()=>{
 await db.run('DELETE FROM alert_sweeps');await db.run('DELETE FROM alert_preventive_seen');await db.run('DELETE FROM alerts');
 await db.run('DELETE FROM maintenance_plans');await db.run("DELETE FROM equipment WHERE id LIKE 'sw-eq%'");
});

test('rotina: um aviso para as atrasadas novas e nenhum no dia seguinte sem novidade',async()=>{
 await overdue('ED-16-02');
 const r1=await runDailySweep(D1);
 assert.deepEqual(r1,{ran:true,overdue:1});
 const a=await prevAlerts();
 assert.equal(a.length,1);
 assert.equal(a[0].title,'1 preventiva atrasada');
 assert.equal(a[0].detail,'ED-16-02');
 assert.equal(a[0].dedupe_key,'preventiva_atrasada:2026-12-10');
 assert.equal(a[0].created_at,D1.toISOString());
 const seen=await db.all<Row>('SELECT * FROM alert_preventive_seen');
 assert.equal(seen.length,1);assert.equal(seen[0].alert_id,a[0].id);
 assert.ok((await db.all('SELECT 1 FROM alert_receipts WHERE alert_id=?',a[0].id)).length>=1,'quem resolve recebe');

 assert.deepEqual(await runDailySweep(D1),{ran:false,overdue:0},'mesmo dia: não repete');
 assert.deepEqual(await runDailySweep(D2),{ran:true,overdue:0},'dia seguinte sem novidade: roda, não avisa');
 assert.equal((await prevAlerts()).length,1);

 await overdue('EG-4,5-01');
 assert.deepEqual(await runDailySweep(D3),{ran:true,overdue:1},'só a nova conta');
 const b=await prevAlerts();
 assert.equal(b.length,2);assert.equal(b[1].detail,'EG-4,5-01');
});

test('rotina: aviso não gravado desfaz tudo (dia não reservado, preventivas não marcadas) e o erro sobe',async()=>{
 await overdue('FALHA-01');
 await db.run('ALTER TABLE alert_receipts RENAME TO alert_receipts_off');
 try{await assert.rejects(runDailySweep(D1),/preventivas atrasadas/);}
 finally{await db.run('ALTER TABLE alert_receipts_off RENAME TO alert_receipts');}
 assert.equal((await sweeps()).length,0,'o dia não ficou reservado');
 assert.equal((await db.all('SELECT 1 FROM alert_preventive_seen')).length,0);
 assert.equal((await prevAlerts()).length,0);
 assert.deepEqual(await runDailySweep(D1),{ran:true,overdue:1},'refeita sem a falha, o aviso nasce');
 assert.equal((await prevAlerts()).length,1);
});

test('rotina: roda uma vez por dia mesmo com duas chamadas simultâneas',async()=>{
 await overdue('SIM-01');
 const r=await Promise.all([runDailySweep(D1),runDailySweep(D1)]);
 assert.equal(r.filter(x=>x.ran).length,1);
 assert.equal((await prevAlerts()).length,1);
 assert.equal((await sweeps()).length,1);
});

test('rotina: texto com até 3 etiquetas e "e mais"',async()=>{
 for(const t of ['ED-16-02','EG-4,5-01','PTA-001'])await overdue(t);
 await runDailySweep(D1);
 let a=await prevAlerts();
 assert.equal(a[0].title,'3 preventivas atrasadas');
 assert.equal(a[0].detail,'ED-16-02, EG-4,5-01 e PTA-001');
 await overdue('PTA-002');await overdue('PTA-003');
 await runDailySweep(D2);
 a=await prevAlerts();
 assert.equal(a[1].title,'2 preventivas atrasadas');
 assert.equal(a[1].detail,'PTA-002 e PTA-003');
 await db.run('DELETE FROM alert_sweeps');await db.run('DELETE FROM alert_preventive_seen');await db.run('DELETE FROM alerts');
 await overdue('PTA-004');
 await runDailySweep(D3);
 a=await prevAlerts();
 assert.equal(a[0].title,'6 preventivas atrasadas');
 assert.equal(a[0].detail,'ED-16-02, EG-4,5-01, PTA-001 e mais 3');
});

test('sweepIfDue: antes das 08h de Brasília não roda',async()=>{
 await overdue('SD-01');
 await sweepIfDue(new Date('2026-12-10T10:30:00Z'));
 assert.equal((await sweeps()).length,0);
 await sweepIfDue(new Date('2026-12-10T11:05:00Z'));
 assert.deepEqual((await sweeps()).map(x=>x.day),['2026-12-10']);
 assert.equal((await prevAlerts()).length,1);
 await sweepIfDue(new Date('2026-12-10T15:00:00Z'));
 assert.equal((await sweeps()).length,1);
});

test('limpeza: aviso de 91 dias some com os recibos',async()=>{
 const old=new Date(D1.getTime()-91*86400000).toISOString(),recent=new Date(D1.getTime()-89*86400000).toISOString();
 for(const [id,at] of [['old',old],['recent',recent]]){
  await db.run("INSERT INTO alerts(id,type,severity,title,dedupe_key,created_at) VALUES(?,'os_cancelada','atencao','x',?,?)",id,'k-'+id,at);
  await db.run('INSERT INTO alert_receipts(alert_id,member_id,created_at) VALUES(?,?,?)',id,manager.id,at);
 }
 await runDailySweep(D1);
 assert.deepEqual((await db.all<Row>('SELECT id FROM alerts ORDER BY id')).map(r=>r.id),['recent']);
 assert.equal((await db.all('SELECT 1 FROM alert_receipts')).length,1);
});

test('sweepIfDue: falha não propaga e a segunda chamada não tenta de novo (freio de 10 min)',async()=>{
 resetSweepBrake();
 const logs:unknown[][]=[],orig=console.error;console.error=(...a:unknown[])=>{logs.push(a);};
 await db.run('ALTER TABLE alert_sweeps RENAME TO alert_sweeps_off');
 try{
  await sweepIfDue(D1);
  assert.equal(logs.length,1,'a falha foi só para o log');
  await db.run('ALTER TABLE alert_sweeps_off RENAME TO alert_sweeps');
  await sweepIfDue(new Date(D1.getTime()+60000));
  assert.deepEqual(await sweeps(),[],'dentro dos 10 min: não tentou de novo');
  await sweepIfDue(new Date(D1.getTime()+11*60000));
  assert.equal((await sweeps()).length,1,'passados os 10 min: tenta e roda');
 }finally{
  console.error=orig;resetSweepBrake();
  if(await db.first("SELECT 1 FROM pg_tables WHERE tablename='alert_sweeps_off'"))await db.run('ALTER TABLE alert_sweeps_off RENAME TO alert_sweeps');
 }
});

test('rotina: com a trava consultiva tomada por outra transação, devolve ran:false na hora',async()=>{
 let release=()=>{};const held=new Promise<void>(r=>{release=r;});
 let locked=()=>{};const ready=new Promise<void>(r=>{locked=r;});
 const holder=db.tx(async tx=>{await tx.first('SELECT pg_advisory_xact_lock(7420901)');locked();await held;});
 await ready;
 try{
  const r=await Promise.race([runDailySweep(D1),new Promise<string>(res=>setTimeout(()=>res('esperou'),3000))]);
  assert.deepEqual(r,{ran:false,overdue:0});
  assert.deepEqual(await sweeps(),[],'não reservou o dia');
 }finally{release();await holder;}
});
