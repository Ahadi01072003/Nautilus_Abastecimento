import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {freshDatabase,addMember} from './helpers';
import {emitAlert,labels} from '../lib/alerts';
import {DEFAULT_PROFILE_TYPES} from '../lib/alert-types';

const recipients=async(db:Awaited<ReturnType<typeof freshDatabase>>['database'],id:string)=>(await db.all<{member_id:string}>('SELECT member_id FROM alert_receipts WHERE alert_id=? ORDER BY member_id',id)).map(r=>r.member_id);

test('migração 0043: tabela de etapas vistas e listas personalizadas',async()=>{
 const t=await freshDatabase();
 try{
  const db=t.database;
  assert.ok(await db.first("SELECT 1 AS ok FROM information_schema.tables WHERE table_schema=current_schema() AND table_name='alert_step_late_seen'"));
  const cols=(await db.all<{column_name:string}>("SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='alert_step_late_seen'")).map(c=>c.column_name).sort();
  assert.deepEqual(cols,['alert_id','created_at','os_step_id','planned_end']);
  for(const r of await db.all<{profile:string;types:string[]}>('SELECT profile,types FROM alert_profile_defaults'))assert.deepEqual(r.types,DEFAULT_PROFILE_TYPES[r.profile as keyof typeof DEFAULT_PROFILE_TYPES],r.profile);
  const plan=await addMember(db,'planner'),oper=await addMember(db,'operator'),maint=await addMember(db,'maintainer'),vazio=await addMember(db,'planner'),semLista=await addMember(db,'manager');
  for(const m of [plan,oper,maint])await db.run("UPDATE members SET alert_types=ARRAY['nc_critica']::text[] WHERE id=?",m.id);
  await db.run("UPDATE members SET alert_types='{}'::text[] WHERE id=?",vazio.id);
  // Roda de novo só os UPDATE da migração (padrões e listas personalizadas), como no teste da 0042.
  const sql=readFileSync(join(import.meta.dirname,'..','db','migrations','0043_novos_alertas.sql'),'utf8');
  const stmts=sql.match(/^UPDATE (?:alert_profile_defaults|members)[^;]*;/gm)||[];
  assert.ok(stmts.length>=6);
  const apply=async()=>{for(const s of stmts)await db.run(s);};
  const list=async(id:string)=>(await db.first('SELECT alert_types FROM members WHERE id=?',id))?.alert_types;
  await apply();
  assert.deepEqual(await list(plan.id),['nc_critica','equipamento_bloqueado','os_atraso','os_impacto_apontado']);
  assert.deepEqual(await list(oper.id),['nc_critica','equipamento_bloqueado','os_atraso']);
  await apply();
  assert.deepEqual(await list(plan.id),['nc_critica','equipamento_bloqueado','os_atraso','os_impacto_apontado']);
  assert.deepEqual(await list(oper.id),['nc_critica','equipamento_bloqueado','os_atraso']);
  assert.deepEqual(await list(maint.id),['nc_critica']);
  assert.deepEqual(await list(vazio.id),[]);
  assert.equal(await list(semLista.id),null);
  for(const r of await db.all<{profile:string;types:string[]}>('SELECT profile,types FROM alert_profile_defaults'))assert.deepEqual(r.types,DEFAULT_PROFILE_TYPES[r.profile as keyof typeof DEFAULT_PROFILE_TYPES],r.profile);
 }finally{await t.drop();}
});

test('emitAlert: skipIfGets tira quem também recebe o outro tipo',async()=>{
 const t=await freshDatabase();
 try{
  const db=t.database;
  const gestor=await addMember(db,'manager'),plan=await addMember(db,'planner');
  const emit=(extra:object,key:string)=>db.tx(tx=>emitAlert(tx,{type:'equipamento_bloqueado',dedupeKey:key,title:'EMP-03 bloqueado',...extra}));
  const a=await emit({skipIfGets:'corretiva_aberta'},'k1');
  assert.deepEqual(await recipients(db,a!),[plan.id]);
  const b=await emit({},'k2');
  assert.deepEqual(await recipients(db,b!),[gestor.id,plan.id].sort());
 }finally{await t.drop();}
});

test('labels: até o máximo "A, B e C"; acima, "A, B, C e mais k"',()=>{
 assert.equal(labels(['A']),'A');
 assert.equal(labels(['A','B','C']),'A, B e C');
 assert.equal(labels(['A','B','C','D','E']),'A, B, C e mais 2');
 assert.equal(labels(['A','B','C'],2),'A, B e mais 1');
});
