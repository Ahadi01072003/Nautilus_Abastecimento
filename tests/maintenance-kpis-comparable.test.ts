// Manutenção · Entrega 2: "comparável" só considera dado de manutenção (registros, checklists do equipamento e leituras), não
// abastecimento nem checklist de OS. Banco isolado: sem outros dados, o primeiro registro é o que o teste insere.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {freshDatabase,addMember,seedOperation,key} from './helpers';
import {maintenanceKpis} from '../lib/maintenance-kpis';
import type {Member} from '../lib/permissions';
import type {Database,Executor} from '../lib/db';

let ctx:Awaited<ReturnType<typeof freshDatabase>>,db:Database,tech:Member;
before(async()=>{ctx=await freshDatabase();db=ctx.database;await seedOperation(db);tech=await addMember(db,'maintainer');});
after(async()=>{await ctx.drop();});
const NOW=Date.parse('2026-11-20T15:00:00Z');
const comparable=async()=>(await maintenanceKpis(tech,new URL('http://x/api/maint/kpis?from=2026-11-10&to=2026-11-19'),NOW)).comparable;
const raw=(fn:(tx:Executor)=>Promise<unknown>)=>db.tx(async tx=>{await tx.run('SET LOCAL session_replication_role=replica');await fn(tx);});

test('sem nenhum dado: não comparável',async()=>{assert.equal(await comparable(),false);});

test('só abastecimento com horímetro e checklist de OS (de antes do período anterior): ainda não comparável',async()=>{
 await raw(tx=>tx.run("INSERT INTO supplies(id,operation_key,fuel_id,equipment_id,operator_id,quantity_milli,occurred_at,created_at,author_id,author_name,equipment_tag,equipment_name,operator_name,fuel_name,unit,hourmeter_milli,notes) VALUES('s1','k-s1','diesel','eq1','op1',2000,'2026-09-01T15:00:00Z','2026-09-01T15:00:00Z',?,'Gestor','EMP-01','Empilhadeira','Operador Um','Diesel','L',127000,'Teste')",tech.id));
 await raw(tx=>tx.run('INSERT INTO checklist_instances(id,work_order_id,version_id,equipment_id,status,created_at,created_by,created_by_name,completed_at,completed_by,completed_by_name,operation_key) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
  key(),'wo-1','v-x','eq1','concluido','2026-09-02T15:00:00Z',tech.id,tech.name,'2026-09-02T15:00:00Z',tech.id,tech.name,key()));
 assert.equal(await comparable(),false);
});

test('um registro de manutenção anulado não conta; um não anulado de antes do período anterior conta',async()=>{
 const rec=(status:string,at:string)=>raw(tx=>tx.run(`INSERT INTO maintenance_records(id,kind,equipment_id,status,started_at,responsible_name,failure,stopped,origin,operation_key,created_at,created_by,created_by_name,voided_at,voided_by,voided_by_name,void_reason)
  VALUES(?,'corretiva','eq1',?,?,'Equipe','Vazamento',0,'outro',?,?,?,?,?,?,?,?)`,key(),status,at,key(),at,tech.id,tech.name,status==='anulada'?at:null,status==='anulada'?tech.id:null,status==='anulada'?tech.name:null,status==='anulada'?'Engano':null));
 await rec('anulada','2026-09-03T15:00:00Z');
 assert.equal(await comparable(),false);
 await rec('em_andamento','2026-09-04T15:00:00Z');
 assert.equal(await comparable(),true);
});

test('leitura de horímetro registrada e checklist do equipamento também contam',async()=>{
 const base=async()=>{await raw(tx=>tx.run('DELETE FROM maintenance_records'));};
 await base();assert.equal(await comparable(),false);
 await raw(tx=>tx.run('INSERT INTO checklist_instances(id,version_id,equipment_id,hourmeter,reading_id,status,created_at,created_by,created_by_name,completed_at,completed_by,completed_by_name,operation_key) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
  key(),'v-x','eq1',10,key(),'concluido','2026-09-05T15:00:00Z',tech.id,tech.name,'2026-09-05T15:00:00Z',tech.id,tech.name,key()));
 assert.equal(await comparable(),true);
});
